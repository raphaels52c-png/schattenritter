"""Headless Blender 5.2 post-texture GLB optimizer.

Usage:
    blender.exe --background --python tools/optimize_glb_blender.py -- \
        <input_glb> <output_glb> \
        [--target-faces 15000] [--min-island-ratio 0.02] [--weld-dist 1e-5] \
        [--no-ground] [--render-preview preview.png]
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
from collections import deque
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(description="Optimize a textured GLB in headless Blender.")
    parser.add_argument("input_glb", help="Path to source textured .glb file.")
    parser.add_argument("output_glb", help="Path to destination optimized .glb file.")
    parser.add_argument(
        "--mode",
        choices=["voxel", "decimate", "polish", "material"],
        default="polish",
        help="Optimization mode: 'voxel' (pre-texture OpenVDB remesh), 'polish' (post-texture weld + gentle decimate + PBR + ground), 'material' (PBR material/normal enhancement only, geometry untouched), or 'decimate'.",
    )
    parser.add_argument(
        "--voxel-size",
        type=float,
        default=0.0,
        help="Voxel size for --mode voxel (0 = auto 1.4%% of longest edge).",
    )
    parser.add_argument(
        "--smooth-iterations",
        type=int,
        default=2,
        help="Light smooth iterations after voxel remesh (default: 2).",
    )
    parser.add_argument("--target-faces", type=int, default=15000, help="Target triangle count (0 to skip decimation).")
    parser.add_argument(
        "--min-island-ratio",
        type=float,
        default=0.02,
        help="Drop disconnected islands whose surface area is below this fraction of the largest island (default: 0.02).",
    )
    parser.add_argument(
        "--weld-dist",
        type=float,
        default=1e-5,
        help="Weld modifier merge distance (default: 1e-5).",
    )
    parser.add_argument("--no-ground", action="store_true", help="Do not center X/Y and drop min Z to 0.")
    parser.add_argument(
        "--no-enhance-pbr",
        action="store_true",
        help="Skip PBR wood/metal Roughness/Metallic separation and normal map generation.",
    )
    parser.add_argument(
        "--normal-strength",
        type=float,
        default=2.2,
        help="Tangent-space normal map strength (default: 2.2; 0 to skip normal map).",
    )
    parser.add_argument(
        "--wood-roughness",
        type=float,
        default=0.85,
        help="Target roughness for matte wood surfaces (default: 0.85).",
    )
    parser.add_argument(
        "--metal-roughness",
        type=float,
        default=0.50,
        help="Target roughness for aged forged metal bands (default: 0.50).",
    )
    parser.add_argument(
        "--metal-metallic",
        type=float,
        default=0.75,
        help="Target metallic value for aged forged metal bands (default: 0.75).",
    )
    parser.add_argument(
        "--all-metal",
        action="store_true",
        help="Treat the entire surface as forged metal using --metal-roughness and --metal-metallic.",
    )
    parser.add_argument(
        "--basecolor-desaturate",
        type=float,
        default=0.0,
        help="Blend BaseColor toward cool neutral iron luminance (0.0..1.0; default: 0.0).",
    )
    parser.add_argument(
        "--basecolor-darken",
        type=float,
        default=1.0,
        help="Multiply BaseColor RGB after desaturation (default: 1.0).",
    )
    parser.add_argument(
        "--preview-only",
        action="store_true",
        help="Render PBR preview of input GLB without modifying or exporting it.",
    )
    parser.add_argument("--render-preview", default=None, help="Optional PNG path for EEVEE PBR preview render.")
    return parser.parse_args(argv)


def import_and_join_meshes(input_path: Path) -> bpy.types.Object:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(input_path))

    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No mesh objects found in {input_path}")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")

    if len(meshes) > 1:
        bpy.ops.object.join()

    active = bpy.context.view_layer.objects.active
    for obj in list(bpy.context.scene.objects):
        if obj != active:
            bpy.data.objects.remove(obj, do_unlink=True)

    bpy.ops.object.select_all(action="DESELECT")
    active.select_set(True)
    bpy.context.view_layer.objects.active = active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return active


def count_triangles(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def apply_voxel_remesh_cpp(
    obj: bpy.types.Object,
    target_faces: int,
    voxel_size: float,
    smooth_iterations: int,
    min_island_ratio: float,
) -> tuple[int, int, int]:
    input_faces = count_triangles(obj)
    max_extent = max(measure_dims(obj))
    vs = voxel_size if voxel_size > 0.0 else max(0.004, max_extent * 0.014)
    print(f"[blender-opt] Input triangles: {input_faces:,} | max_extent={max_extent:.4f}", flush=True)
    print(f"[blender-opt] Applying VOXEL REMESH (voxel_size={vs:.5f}) + SMOOTH (iters={smooth_iterations}) ...", flush=True)

    remesh = obj.modifiers.new(name="VoxelRemesh", type="REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = vs
    remesh.adaptivity = 0.0
    remesh.use_smooth_shade = True

    if smooth_iterations > 0:
        sm = obj.modifiers.new(name="LightSmooth", type="SMOOTH")
        sm.factor = 0.35
        sm.iterations = int(smooth_iterations)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")

    remeshed_tris = count_triangles(obj)
    print(f"[blender-opt] Triangles after voxel remesh: {remeshed_tris:,}", flush=True)

    kept_islands, removed_islands = remove_loose_parts_and_fix_normals(obj, min_island_ratio)

    current_tris = count_triangles(obj)
    if target_faces > 0 and current_tris > target_faces:
        ratio = max(0.05, min(1.0, float(target_faces) / float(current_tris)))
        print(f"[blender-opt] Gentle DECIMATE on clean manifold ({current_tris:,} -> ~{target_faces:,}, ratio={ratio:.4f}) ...", flush=True)
        dec = obj.modifiers.new(name="GentleDecimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = ratio
        dec.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.convert(target="MESH")

        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()

    print(f"[blender-opt] Triangles after voxel pipeline: {count_triangles(obj):,}", flush=True)
    return input_faces, kept_islands, removed_islands


def apply_polish_cpp(
    obj: bpy.types.Object,
    target_faces: int,
    weld_dist: float,
    min_island_ratio: float,
) -> tuple[int, int, int]:
    input_faces = count_triangles(obj)
    print(f"[blender-opt] Polish input triangles: {input_faces:,}", flush=True)

    # Always WELD first so UV-seam split vertices are rejoined before loose-island detection
    # (Blender's WELD modifier preserves per-loop UVs!)
    if weld_dist > 0.0:
        weld = obj.modifiers.new(name="WeldUVSafe", type="WELD")
        weld.merge_threshold = weld_dist
        if hasattr(weld, "mode"):
            weld.mode = "ALL"

    if target_faces > 0 and input_faces > int(target_faces * 1.15):
        ratio = max(0.05, min(1.0, float(target_faces) / float(input_faces)))
        print(f"[blender-opt] Applying WELD + gentle DECIMATE (ratio={ratio:.4f}) ...", flush=True)
        dec = obj.modifiers.new(name="GentleDecimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = ratio
        dec.use_collapse_triangulate = True
    else:
        print("[blender-opt] Applying WELD only (triangle count already within target).", flush=True)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")

    kept_islands, removed_islands = remove_loose_parts_and_fix_normals(obj, min_island_ratio)
    print(f"[blender-opt] Triangles after polish: {count_triangles(obj):,}", flush=True)
    return input_faces, kept_islands, removed_islands


def apply_modifiers_cpp(obj: bpy.types.Object, target_faces: int, weld_dist: float) -> tuple[int, int]:
    input_faces = len(obj.data.polygons)
    print(f"[blender-opt] Input polygons: {input_faces:,}", flush=True)

    if weld_dist > 0.0:
        weld = obj.modifiers.new(name="WeldUVSafe", type="WELD")
        weld.merge_threshold = weld_dist
        if hasattr(weld, "mode"):
            weld.mode = "ALL"

    if target_faces > 0 and input_faces > target_faces:
        dec = obj.modifiers.new(name="GentleDecimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = max(0.0005, min(1.0, float(target_faces) / float(input_faces)))
        dec.use_collapse_triangulate = True
        print(f"[blender-opt] Applying WELD + DECIMATE (ratio={dec.ratio:.6f}) ...", flush=True)
    else:
        print("[blender-opt] Applying WELD only (no decimation needed) ...", flush=True)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")

    after_faces = len(obj.data.polygons)
    print(f"[blender-opt] Polygons after C++ modifier stack: {after_faces:,}", flush=True)
    return input_faces, after_faces


def remove_loose_parts_and_fix_normals(
    obj: bpy.types.Object,
    min_island_ratio: float,
) -> tuple[int, int]:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Delete vertices that belong to no face
    orphan_verts = [v for v in bm.verts if not v.link_faces]
    if orphan_verts:
        bmesh.ops.delete(bm, geom=orphan_verts, context="VERTS")
        bm.verts.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

    # BFS over edges to group connected vertices into islands
    vert_comp: dict[int, int] = {}
    comp_id = 0
    for v in bm.verts:
        if v.index in vert_comp:
            continue
        queue = deque([v])
        vert_comp[v.index] = comp_id
        while queue:
            cur = queue.popleft()
            for edge in cur.link_edges:
                other = edge.other_vert(cur)
                if other.index not in vert_comp:
                    vert_comp[other.index] = comp_id
                    queue.append(other)
        comp_id += 1

    comp_faces: dict[int, list[bmesh.types.BMFace]] = {}
    comp_area: dict[int, float] = {}
    for f in bm.faces:
        cid = vert_comp[f.verts[0].index]
        comp_faces.setdefault(cid, []).append(f)
        comp_area[cid] = comp_area.get(cid, 0.0) + float(f.calc_area())

    removed_islands = 0
    kept_islands = len(comp_faces)
    if len(comp_faces) > 1 and min_island_ratio > 0.0:
        max_cid = max(comp_area, key=comp_area.get)
        max_area = comp_area[max_cid]
        threshold = max_area * min_island_ratio
        faces_to_delete: list[bmesh.types.BMFace] = []
        for cid, faces in comp_faces.items():
            if cid != max_cid and comp_area.get(cid, 0.0) < threshold:
                faces_to_delete.extend(faces)
                removed_islands += 1
        kept_islands = len(comp_faces) - removed_islands
        if faces_to_delete:
            print(
                f"[blender-opt] Removing {removed_islands} loose island(s) "
                f"({len(faces_to_delete):,} faces), keeping {kept_islands} island(s).",
                flush=True,
            )
            bmesh.ops.delete(bm, geom=faces_to_delete, context="FACES")

    # Remove any remaining orphan vertices
    orphan_verts = [v for v in bm.verts if not v.link_faces]
    if orphan_verts:
        bmesh.ops.delete(bm, geom=orphan_verts, context="VERTS")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return kept_islands, removed_islands


def apply_smooth_shading(obj: bpy.types.Object) -> None:
    poly_count = len(obj.data.polygons)
    if poly_count > 0:
        obj.data.polygons.foreach_set("use_smooth", [True] * poly_count)
        obj.data.update()


def center_and_ground(obj: bpy.types.Object) -> list[float]:
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    xs = [c.x for c in corners]
    ys = [c.y for c in corners]
    zs = [c.z for c in corners]
    cx = (min(xs) + max(xs)) / 2.0
    cy = (min(ys) + max(ys)) / 2.0
    min_z = min(zs)
    obj.location = Vector((-cx, -cy, -min_z))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    return [round(max(xs) - min(xs), 4), round(max(ys) - min(ys), 4), round(max(zs) - min(zs), 4)]


def measure_dims(obj: bpy.types.Object) -> list[float]:
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    xs = [c.x for c in corners]
    ys = [c.y for c in corners]
    zs = [c.z for c in corners]
    return [round(max(xs) - min(xs), 4), round(max(ys) - min(ys), 4), round(max(zs) - min(zs), 4)]


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    denom = edge1 - edge0
    if abs(denom) < 1e-8:
        return (x >= edge1).astype(np.float32)
    t = np.clip((x - edge0) / denom, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _blur2d(arr: np.ndarray, passes: int = 1) -> np.ndarray:
    out = arr.astype(np.float32, copy=True)
    for _ in range(passes):
        p = np.pad(out, ((0, 0), (1, 1)), mode="edge")
        out = 0.25 * p[:, :-2] + 0.5 * p[:, 1:-1] + 0.25 * p[:, 2:]
        p = np.pad(out, ((1, 1), (0, 0)), mode="edge")
        out = 0.25 * p[:-2, :] + 0.5 * p[1:-1, :] + 0.25 * p[2:, :]
    return out


def _read_image_rgba(img: bpy.types.Image) -> np.ndarray:
    w, h = img.size[0], img.size[1]
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((h, w, 4))


def _create_packed_noncolor_image(name: str, rgba: np.ndarray) -> bpy.types.Image:
    h, w, _ = rgba.shape
    existing = bpy.data.images.get(name)
    if existing is not None:
        bpy.data.images.remove(existing)
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.clip(rgba, 0.0, 1.0).astype(np.float32).ravel())
    img.pack()
    return img


def _find_upstream_tex_image(socket: bpy.types.NodeSocket) -> tuple[bpy.types.Node | None, bpy.types.Node | None]:
    """Return (tex_image_node, intermediate_separate_node_or_None) feeding socket."""
    if not socket.is_linked:
        return None, None
    from_node = socket.links[0].from_node
    if from_node.type == "TEX_IMAGE":
        return from_node, None
    if from_node.type in ("SEPARATE_COLOR", "SEPRGB"):
        for inp in from_node.inputs:
            if inp.is_linked and inp.links[0].from_node.type == "TEX_IMAGE":
                return inp.links[0].from_node, from_node
    return None, None


def _sobel_gradients(height: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    # Blender pixel rows run bottom-to-top, so row+1 is +Y (upward).
    p = np.pad(height.astype(np.float32), ((1, 1), (1, 1)), mode="edge")
    dx = (
        (p[:-2, 2:] + 2.0 * p[1:-1, 2:] + p[2:, 2:])
        - (p[:-2, :-2] + 2.0 * p[1:-1, :-2] + p[2:, :-2])
    ) / 2.0
    dy = (
        (p[2:, :-2] + 2.0 * p[2:, 1:-1] + p[2:, 2:])
        - (p[:-2, :-2] + 2.0 * p[:-2, 1:-1] + p[:-2, 2:])
    ) / 2.0
    return dx, dy


def enhance_pbr_materials(
    obj: bpy.types.Object,
    normal_strength: float = 2.2,
    wood_roughness: float = 0.85,
    metal_roughness: float = 0.50,
    metal_metallic: float = 0.75,
    all_metal: bool = False,
    basecolor_desaturate: float = 0.0,
    basecolor_darken: float = 1.0,
) -> dict:
    """Separate matte wood from forged iron/rivets and bake a tangent-space normal map."""
    seen: set[str] = set()
    all_stats: list[dict] = []

    for mat in obj.data.materials:
        if mat is None or mat.name in seen or not mat.use_nodes or mat.node_tree is None:
            continue
        seen.add(mat.name)

        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue

        base_node, _ = _find_upstream_tex_image(bsdf.inputs["Base Color"])
        if base_node is None or base_node.image is None:
            print(f"[blender-pbr] Skipping '{mat.name}' (no linked Base Color image).", flush=True)
            continue

        base_img = base_node.image
        w, h = base_img.size[0], base_img.size[1]
        if w <= 0 or h <= 0:
            continue

        rgba = _read_image_rgba(base_img)
        r, g, b = rgba[:, :, 0], rgba[:, :, 1], rgba[:, :, 2]
        cmax = np.maximum(np.maximum(r, g), b)
        cmin = np.minimum(np.minimum(r, g), b)
        chroma = cmax - cmin
        sat = chroma / np.maximum(cmax, 1e-5)
        lum = 0.2126 * r + 0.7152 * g + 0.0722 * b

        # Optional metallic cue from existing Trellis.2 MR texture B channel
        old_mr_nodes: set[bpy.types.Node] = set()
        old_sep_nodes: set[bpy.types.Node] = set()
        b_norm: np.ndarray | None = None
        for sock_name in ("Metallic", "Roughness"):
            if sock_name in bsdf.inputs:
                t_node, sep_node = _find_upstream_tex_image(bsdf.inputs[sock_name])
                if t_node is not None and t_node != base_node:
                    old_mr_nodes.add(t_node)
                if sep_node is not None:
                    old_sep_nodes.add(sep_node)
                if b_norm is None and t_node is not None and t_node.image is not None:
                    if t_node.image.size[0] == w and t_node.image.size[1] == h:
                        mr_rgba = _read_image_rgba(t_node.image)
                        raw_b = mr_rgba[:, :, 2]
                        p30 = float(np.percentile(raw_b, 30))
                        p90 = float(np.percentile(raw_b, 90))
                        if (p90 - p30) > 0.04:
                            b_norm = np.clip((raw_b - p30) / max(p90 - p30, 0.08), 0.0, 1.0)

        if all_metal:
            metal_mask = np.ones((h, w), dtype=np.float32)
        else:
            # Clean metal mask: neutral gray/black/silver iron & rivets vs warm saturated wood
            sat_neutral = _smoothstep(0.26, 0.12, sat)
            chroma_neutral = _smoothstep(0.095, 0.035, chroma)
            cool_or_neutral = _smoothstep(0.075, 0.015, r - b)
            color_metal = sat_neutral * chroma_neutral * cool_or_neutral

            if b_norm is not None:
                raw_metal = np.clip(
                    0.70 * color_metal
                    + 0.30 * (color_metal * 0.5 + b_norm * sat_neutral * cool_or_neutral * 0.5),
                    0.0,
                    1.0,
                )
            else:
                raw_metal = color_metal

            metal_mask = _blur2d(raw_metal, passes=1)
        rivet_mask = metal_mask * _smoothstep(0.24, 0.55, lum)

        # Matte medieval wood (no plastic sheen!) vs aged forged wrought iron + subtle rivets
        roughness_wood = np.clip(
            wood_roughness + 0.05 - 0.08 * np.clip((lum - 0.08) / 0.38, 0.0, 1.0),
            0.78,
            0.94,
        )
        metallic_iron = np.clip(metal_metallic + 0.05 * rivet_mask, 0.0, 0.85)
        roughness_iron = np.clip(
            metal_roughness + 0.04 * (0.5 - np.clip(lum, 0.0, 1.0)) - 0.08 * rivet_mask,
            0.36,
            0.58,
        )

        metallic_map = np.clip(metal_mask * metallic_iron, 0.0, 1.0)
        roughness_map = np.clip((1.0 - metal_mask) * roughness_wood + metal_mask * roughness_iron, 0.05, 1.0)
        ao_map = np.clip(0.55 + 0.45 * _smoothstep(0.03, 0.28, lum), 0.0, 1.0)

        desat = float(np.clip(basecolor_desaturate, 0.0, 1.0))
        darken = max(0.0, float(basecolor_darken))
        if desat > 0.0 or abs(darken - 1.0) > 1e-4:
            # Shift toward cool dark wrought-iron gray and apply darkening with gentle floor
            adj_rgba = rgba.copy()
            if desat > 0.0:
                nr = lum * 0.94
                ng = lum * 0.98
                nb = lum * 1.05
                rr = (1.0 - desat) * r + desat * nr
                gg = (1.0 - desat) * g + desat * ng
                bb = (1.0 - desat) * b + desat * nb
            else:
                rr, gg, bb = r, g, b
            if abs(darken - 1.0) > 1e-4:
                rr = np.maximum(rr * darken, 0.065)
                gg = np.maximum(gg * darken, 0.065)
                bb = np.maximum(bb * darken, 0.065)
            adj_rgba[:, :, 0] = np.clip(rr, 0.0, 1.0)
            adj_rgba[:, :, 1] = np.clip(gg, 0.0, 1.0)
            adj_rgba[:, :, 2] = np.clip(bb, 0.0, 1.0)
            rgba = adj_rgba
            r, g, b = rgba[:, :, 0], rgba[:, :, 1], rgba[:, :, 2]
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            base_img.pixels.foreach_set(rgba.astype(np.float32).ravel())
            base_img.pack()
            ao_map = np.clip(0.55 + 0.45 * _smoothstep(0.03, 0.28, lum), 0.0, 1.0)

        # Idempotent gunmetal BaseColor lift on crushed dark iron bands so metallic F0 reflects clearly
        # Skip when explicitly darkening so the lift does not undo --basecolor-darken.
        if darken >= 1.0 - 1e-4:
            lift = metal_mask * np.maximum(0.0, 0.28 - lum) * 0.95
            if float(lift.max()) > 1e-4:
                lifted_rgba = rgba.copy()
                lifted_rgba[:, :, 0] = np.clip(r + lift * 0.94, 0.0, 1.0)
                lifted_rgba[:, :, 1] = np.clip(g + lift * 0.98, 0.0, 1.0)
                lifted_rgba[:, :, 2] = np.clip(b + lift * 1.06, 0.0, 1.0)
                base_img.pixels.foreach_set(lifted_rgba.astype(np.float32).ravel())
                base_img.pack()

        orm_rgba = np.ones((h, w, 4), dtype=np.float32)
        orm_rgba[:, :, 0] = ao_map
        orm_rgba[:, :, 1] = roughness_map
        orm_rgba[:, :, 2] = metallic_map
        orm_img = _create_packed_noncolor_image(f"{mat.name}_ORM", orm_rgba)

        # Remove old Metallic / Roughness / Normal links and dead MR nodes
        old_normal_nodes: set[bpy.types.Node] = set()
        if "Normal" in bsdf.inputs and bsdf.inputs["Normal"].is_linked:
            n_node = bsdf.inputs["Normal"].links[0].from_node
            old_normal_nodes.add(n_node)
            if n_node.type == "NORMAL_MAP" and n_node.inputs["Color"].is_linked:
                old_normal_nodes.add(n_node.inputs["Color"].links[0].from_node)

        for sock_name in ("Metallic", "Roughness", "Normal"):
            if sock_name in bsdf.inputs:
                for link in list(bsdf.inputs[sock_name].links):
                    nt.links.remove(link)

        for node in old_mr_nodes | old_sep_nodes | old_normal_nodes:
            if node != base_node and node in nt.nodes.values():
                nt.nodes.remove(node)

        # Connect new ORM texture (G = Roughness, B = Metallic) with factors = 1.0
        orm_node = nt.nodes.new(type="ShaderNodeTexImage")
        orm_node.image = orm_img
        orm_node.label = "ORM (G=Rough, B=Metal)"
        orm_node.location = (bsdf.location.x - 520, bsdf.location.y - 260)

        sep_node = nt.nodes.new(type="ShaderNodeSeparateColor")
        sep_node.mode = "RGB"
        sep_node.location = (bsdf.location.x - 240, bsdf.location.y - 260)

        nt.links.new(orm_node.outputs["Color"], sep_node.inputs["Color"])
        nt.links.new(sep_node.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep_node.outputs["Blue"], bsdf.inputs["Metallic"])
        bsdf.inputs["Roughness"].default_value = 1.0
        bsdf.inputs["Metallic"].default_value = 1.0

        # Generate calm Tangent-Space Normal Map (gentle plank seams + smooth iron band bevel + rivets)
        has_normal_map = False
        if normal_strength > 0.0:
            if all_metal:
                iron_broad = np.clip((lum - _blur2d(lum, passes=8)) * 0.90, -0.22, 0.22)
                iron_fine = np.clip((lum - _blur2d(lum, passes=2)) * 0.35, -0.08, 0.08)
                rivet_height = _blur2d(rivet_mask, passes=2) * 0.40
                height = iron_broad + iron_fine + rivet_height
            else:
                wood_planks = np.clip((lum - _blur2d(lum, passes=10)) * 1.15, -0.30, 0.30)
                wood_grain = np.clip((lum - _blur2d(lum, passes=3)) * 0.45, -0.10, 0.10)
                band_height = _blur2d(metal_mask, passes=2) * 0.75
                rivet_height = _blur2d(rivet_mask, passes=2) * 0.55
                height = (1.0 - metal_mask * 0.85) * (wood_planks + wood_grain) + band_height + rivet_height

            dx, dy = _sobel_gradients(height)
            nx = -dx * float(normal_strength)
            ny = -dy * float(normal_strength)
            nz = np.ones_like(height, dtype=np.float32)
            inv_len = 1.0 / np.maximum(np.sqrt(nx * nx + ny * ny + nz * nz), 1e-6)

            nrm_rgba = np.ones((h, w, 4), dtype=np.float32)
            nrm_rgba[:, :, 0] = 0.5 * (nx * inv_len) + 0.5
            nrm_rgba[:, :, 1] = 0.5 * (ny * inv_len) + 0.5
            nrm_rgba[:, :, 2] = 0.5 * (nz * inv_len) + 0.5
            nrm_img = _create_packed_noncolor_image(f"{mat.name}_Normal", nrm_rgba)

            nrm_tex_node = nt.nodes.new(type="ShaderNodeTexImage")
            nrm_tex_node.image = nrm_img
            nrm_tex_node.label = "Normal Map"
            nrm_tex_node.location = (bsdf.location.x - 520, bsdf.location.y - 540)

            nrm_map_node = nt.nodes.new(type="ShaderNodeNormalMap")
            nrm_map_node.space = "TANGENT"
            nrm_map_node.inputs["Strength"].default_value = 1.0
            nrm_map_node.location = (bsdf.location.x - 240, bsdf.location.y - 540)

            nt.links.new(nrm_tex_node.outputs["Color"], nrm_map_node.inputs["Color"])
            nt.links.new(nrm_map_node.outputs["Normal"], bsdf.inputs["Normal"])
            has_normal_map = True

        # Purge unreferenced images so dead Trellis MR textures are not exported
        for img in list(bpy.data.images):
            if img.users == 0:
                bpy.data.images.remove(img)

        metal_bool = metal_mask >= 0.5
        wood_bool = metal_mask < 0.2
        stats = {
            "material": mat.name,
            "size": [w, h],
            "used_mr_cue": b_norm is not None,
            "metal_pixel_pct": round(float(metal_bool.mean() * 100.0), 1),
            "wood_roughness_median": round(float(np.median(roughness_map[wood_bool])), 3) if wood_bool.any() else None,
            "metal_roughness_median": round(float(np.median(roughness_map[metal_bool])), 3) if metal_bool.any() else None,
            "metal_metallic_median": round(float(np.median(metallic_map[metal_bool])), 3) if metal_bool.any() else None,
            "has_normal_map": has_normal_map,
            "normal_strength": round(float(normal_strength), 2) if has_normal_map else 0.0,
        }
        print(f"[blender-pbr] Enhanced '{mat.name}': {json.dumps(stats)}", flush=True)
        all_stats.append(stats)

    return all_stats[0] if len(all_stats) == 1 else {"materials": all_stats}


def _add_area_light(
    scene: bpy.types.Scene,
    name: str,
    location: Vector,
    target: Vector,
    energy: float,
    size: float,
    color: tuple[float, float, float],
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name=name, type="AREA")
    ldata.energy = float(energy)
    ldata.size = float(size)
    ldata.color = color
    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    scene.collection.objects.link(lobj)
    lobj.location = location
    lobj.rotation_euler = (target - location).to_track_quat("-Z", "Y").to_euler()
    return lobj


def render_pbr_preview(obj: bpy.types.Object, preview_path: Path) -> None:
    scene = bpy.context.scene

    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    bb_min = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    bb_max = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    center = (bb_min + bb_max) / 2.0
    radius = max((bb_max - bb_min).length * 0.5, 0.1)

    # Clear any old cameras/lights
    for o in list(scene.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 50.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    dist = radius * 2.55
    direction = Vector((1.15, -1.65, 0.65)).normalized()
    cam_obj.location = center + direction * dist
    cam_obj.rotation_euler = (center - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False

    preview_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(preview_path)

    try:
        scene.render.engine = "BLENDER_EEVEE"
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 32
        try:
            scene.view_settings.view_transform = "AgX"
        except Exception:
            scene.view_settings.view_transform = "Filmic"
        scene.view_settings.exposure = 0.0

        world = bpy.data.worlds.new("PBRPreviewWorld")
        world.use_nodes = True
        wnt = world.node_tree
        wnt.nodes.clear()

        # High-contrast procedural studio HDRI for metallic reflections
        tex_coord = wnt.nodes.new(type="ShaderNodeTexCoord")
        sep_xyz = wnt.nodes.new(type="ShaderNodeSeparateXYZ")
        ramp = wnt.nodes.new(type="ShaderNodeValToRGB")
        elems = ramp.color_ramp.elements
        # Dark floor -> bright horizon softbox strip -> cool upper sky
        elems[0].position = 0.42
        elems[0].color = (0.05, 0.05, 0.06, 1.0)
        elems[1].position = 0.56
        elems[1].color = (0.95, 0.96, 1.00, 1.0)
        e_mid = ramp.color_ramp.elements.new(0.64)
        e_mid.color = (0.85, 0.87, 0.92, 1.0)
        e_top = ramp.color_ramp.elements.new(0.78)
        e_top.color = (0.28, 0.32, 0.40, 1.0)

        bg_refl = wnt.nodes.new(type="ShaderNodeBackground")
        bg_refl.inputs["Strength"].default_value = 1.15
        bg_cam = wnt.nodes.new(type="ShaderNodeBackground")
        bg_cam.inputs["Color"].default_value = (0.36, 0.38, 0.42, 1.0)
        bg_cam.inputs["Strength"].default_value = 1.0

        light_path = wnt.nodes.new(type="ShaderNodeLightPath")
        mix_shader = wnt.nodes.new(type="ShaderNodeMixShader")
        w_out = wnt.nodes.new(type="ShaderNodeOutputWorld")

        wnt.links.new(tex_coord.outputs["Generated"], sep_xyz.inputs["Vector"])
        wnt.links.new(sep_xyz.outputs["Z"], ramp.inputs["Fac"])
        wnt.links.new(ramp.outputs["Color"], bg_refl.inputs["Color"])
        wnt.links.new(light_path.outputs["Is Camera Ray"], mix_shader.inputs["Fac"])
        wnt.links.new(bg_refl.outputs["Background"], mix_shader.inputs[1])
        wnt.links.new(bg_cam.outputs["Background"], mix_shader.inputs[2])
        wnt.links.new(mix_shader.outputs["Shader"], w_out.inputs["Surface"])
        scene.world = world

        # Sharp raking side-light rig so normal-map bevels & metallic highlights pop clearly
        _add_area_light(
            scene,
            "KeyLight",
            center + Vector((-2.8, -1.0, 1.15)).normalized() * (radius * 3.4),
            center,
            energy=95.0 * (radius * radius),
            size=radius * 0.75,
            color=(1.0, 0.91, 0.78),
        )
        _add_area_light(
            scene,
            "RimLight",
            center + Vector((2.6, 0.9, 1.4)).normalized() * (radius * 3.2),
            center,
            energy=75.0 * (radius * radius),
            size=radius * 0.65,
            color=(0.80, 0.90, 1.0),
        )
        _add_area_light(
            scene,
            "FillLight",
            center + Vector((1.8, -2.3, -0.2)).normalized() * (radius * 3.8),
            center,
            energy=10.0 * (radius * radius),
            size=radius * 2.2,
            color=(0.90, 0.92, 0.96),
        )

        bpy.ops.render.render(write_still=True)
        print(f"[blender-opt] Saved EEVEE PBR preview render: {preview_path}", flush=True)
    except Exception as exc:
        print(f"[blender-opt] WARNING: EEVEE render failed ({exc}); falling back to Workbench.", flush=True)
        scene.render.engine = "BLENDER_WORKBENCH"
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "TEXTURE"
        scene.display.shading.show_backface_culling = False
        if scene.world is None:
            scene.world = bpy.data.worlds.new("PreviewWorld")
        scene.world.color = (0.94, 0.94, 0.94)
        bpy.ops.render.render(write_still=True)
        print(f"[blender-opt] Saved Workbench fallback preview render: {preview_path}", flush=True)


def main() -> int:
    args = parse_args()
    input_path = Path(args.input_glb).resolve()
    output_path = Path(args.output_glb).resolve()
    if not input_path.is_file():
        raise FileNotFoundError(f"Input GLB not found: {input_path}")

    obj = import_and_join_meshes(input_path)
    if args.preview_only:
        if args.render_preview:
            render_pbr_preview(obj, Path(args.render_preview).resolve())
        summary = {
            "mode": "preview_only",
            "input_faces": count_triangles(obj),
            "dimensions_blender_xyz": measure_dims(obj),
        }
        print(f"[blender-opt] SUMMARY: {json.dumps(summary)}", flush=True)
        return 0

    kept_islands = 1
    removed_islands = 0
    if args.mode == "material":
        # Leave geometry, UVs, shading, and transforms 100% untouched!
        input_faces = count_triangles(obj)
        dims = measure_dims(obj)
        print(f"[blender-opt] Material-only mode: geometry untouched ({input_faces:,} triangles).", flush=True)
    elif args.mode == "voxel":
        input_faces, kept_islands, removed_islands = apply_voxel_remesh_cpp(
            obj,
            target_faces=args.target_faces,
            voxel_size=args.voxel_size,
            smooth_iterations=args.smooth_iterations,
            min_island_ratio=args.min_island_ratio,
        )
        apply_smooth_shading(obj)
        dims = measure_dims(obj) if args.no_ground else center_and_ground(obj)
    elif args.mode == "polish":
        input_faces, kept_islands, removed_islands = apply_polish_cpp(
            obj,
            target_faces=args.target_faces,
            weld_dist=args.weld_dist,
            min_island_ratio=args.min_island_ratio,
        )
        apply_smooth_shading(obj)
        dims = measure_dims(obj) if args.no_ground else center_and_ground(obj)
    else:
        input_faces, _after_mod_faces = apply_modifiers_cpp(obj, args.target_faces, args.weld_dist)
        kept_islands, removed_islands = remove_loose_parts_and_fix_normals(obj, args.min_island_ratio)
        apply_smooth_shading(obj)
        dims = measure_dims(obj) if args.no_ground else center_and_ground(obj)

    pbr_stats: dict | None = None
    if args.mode in ("material", "polish") and not args.no_enhance_pbr:
        pbr_stats = enhance_pbr_materials(
            obj,
            normal_strength=args.normal_strength,
            wood_roughness=args.wood_roughness,
            metal_roughness=args.metal_roughness,
            metal_metallic=args.metal_metallic,
            all_metal=args.all_metal,
            basecolor_desaturate=args.basecolor_desaturate,
            basecolor_darken=args.basecolor_darken,
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    # Export atomically via temp file when overwriting input_path in place
    if input_path == output_path:
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_glb_", suffix=".glb", dir=str(output_path.parent))
        os.close(fd)
        export_target = Path(tmp_name)
    else:
        export_target = output_path

    try:
        bpy.ops.export_scene.gltf(
            filepath=str(export_target),
            export_format="GLB",
            use_selection=True,
            export_texcoords=True,
            export_normals=True,
            export_materials="EXPORT",
            export_image_format="AUTO",
        )
        if export_target != output_path:
            os.replace(export_target, output_path)
    finally:
        if export_target != output_path and export_target.exists():
            export_target.unlink(missing_ok=True)

    if args.render_preview:
        try:
            render_pbr_preview(obj, Path(args.render_preview).resolve())
        except Exception as exc:
            print(f"[blender-opt] WARNING: preview render failed ({exc})", flush=True)

    output_faces = count_triangles(obj)
    summary = {
        "mode": args.mode,
        "input_faces": input_faces,
        "output_faces": output_faces,
        "kept_islands": kept_islands,
        "removed_islands": removed_islands,
        "file_size_mb": round(output_path.stat().st_size / (1024 * 1024), 2),
        "dimensions_blender_xyz": dims,
    }
    if pbr_stats is not None:
        summary["pbr"] = pbr_stats
    print(f"[blender-opt] SUMMARY: {json.dumps(summary)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
