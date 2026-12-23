#!/usr/bin/env python3
"""Geometry-preserving glTF 2.0 (.glb) texture compressor.

Re-encodes embedded textures inside .glb files using core glTF 2.0 formats
(image/jpeg and image/png — no external extensions required) while keeping
every geometry bufferView (positions, normals, UVs, indices) 100% byte-for-byte
untouched and preserving PBR values.

Defaults:
- BaseColor (opaque): up to 1024px, JPEG quality 88, 4:4:4 subsampling=0
- BaseColor (alpha):  up to 1024px, optimized lossless PNG
- ORM (R=AO, G=Rough, B=Metal): up to 512px, JPEG quality 92, 4:4:4 subsampling=0
- Normal Map: up to 512px, re-normalized unit tangent vectors, lossless optimized PNG
"""

from __future__ import annotations

import argparse
import io
import json
import os
import struct
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

GLB_MAGIC = b"glTF"
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942


def _pad4(data: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    if rem == 0:
        return data
    return data + fill * (4 - rem)


def _read_glb(path: Path) -> tuple[dict, bytes]:
    raw = path.read_bytes()
    if len(raw) < 20:
        raise ValueError(f"File too small to be a valid GLB: {path}")
    magic, version, total_len = struct.unpack_from("<4sII", raw, 0)
    if magic != GLB_MAGIC or version != 2:
        raise ValueError(f"Unsupported GLB header in {path} (magic={magic!r}, version={version})")
    if total_len > len(raw):
        raise ValueError(f"Truncated GLB file: {path} (declared {total_len}, actual {len(raw)})")

    jlen, jtype = struct.unpack_from("<II", raw, 12)
    if jtype != CHUNK_JSON:
        raise ValueError(f"First GLB chunk is not JSON in {path}")
    doc = json.loads(raw[20 : 20 + jlen].decode("utf-8"))

    boff = 20 + jlen
    if boff + 8 > len(raw):
        bin_data = b""
    else:
        blen, btype = struct.unpack_from("<II", raw, boff)
        if btype != CHUNK_BIN:
            raise ValueError(f"Second GLB chunk is not BIN in {path}")
        bin_data = raw[boff + 8 : boff + 8 + blen]
    return doc, bin_data


def _write_glb(path: Path, doc: dict, bin_data: bytes) -> None:
    json_bytes = _pad4(json.dumps(doc, separators=(",", ":")).encode("utf-8"), b" ")
    bin_padded = _pad4(bin_data, b"\x00")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_padded)

    payload = (
        struct.pack("<4sII", GLB_MAGIC, 2, total_len)
        + struct.pack("<II", len(json_bytes), CHUNK_JSON)
        + json_bytes
        + struct.pack("<II", len(bin_padded), CHUNK_BIN)
        + bin_padded
    )

    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_cglb_", suffix=".glb", dir=str(path.parent))
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        tmp_path.write_bytes(payload)
        os.replace(tmp_path, path)
    finally:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def _classify_images(doc: dict) -> tuple[dict[int, str], set[int]]:
    textures = doc.get("textures") or []
    roles: dict[int, str] = {}
    alpha_images: set[int] = set()

    def mark(tex_info: dict | None, role: str, mat_uses_alpha: bool = False) -> None:
        if not isinstance(tex_info, dict):
            return
        tidx = tex_info.get("index")
        if tidx is None or not (0 <= tidx < len(textures)):
            return
        src = textures[tidx].get("source")
        if src is not None:
            src_i = int(src)
            roles[src_i] = role
            if mat_uses_alpha:
                alpha_images.add(src_i)

    for mat in doc.get("materials") or []:
        pbr = mat.get("pbrMetallicRoughness") or {}
        mat_uses_alpha = (mat.get("alphaMode") or "OPAQUE").upper() != "OPAQUE"
        mark(pbr.get("baseColorTexture"), "basecolor", mat_uses_alpha=mat_uses_alpha)
        mark(pbr.get("metallicRoughnessTexture"), "orm")
        mark(mat.get("occlusionTexture"), "orm")
        mark(mat.get("normalTexture"), "normal")

    # Fallback by image name if material links didn't cover every image
    for idx, img in enumerate(doc.get("images") or []):
        if idx in roles:
            continue
        name = (img.get("name") or "").lower()
        if "normal" in name or "nrm" in name:
            roles[idx] = "normal"
        elif "orm" in name or "rough" in name or "metal" in name:
            roles[idx] = "orm"
        elif "base" in name or "albedo" in name or "color" in name:
            roles[idx] = "basecolor"
        else:
            roles[idx] = "other"

    return roles, alpha_images


def _resize_to_max(im: Image.Image, max_size: int) -> Image.Image:
    if max_size <= 0:
        return im
    w, h = im.size
    m = max(w, h)
    if m <= max_size:
        return im
    scale = float(max_size) / float(m)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    return im.resize((nw, nh), Image.LANCZOS)


def _has_real_alpha(im: Image.Image) -> bool:
    if im.mode not in ("RGBA", "LA", "PA"):
        return False
    alpha = np.asarray(im.convert("RGBA"))[:, :, 3]
    return bool(int(alpha.min()) < 254)


def _encode_png(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True, compress_level=9)
    return buf.getvalue()


def _encode_jpeg_444(im: Image.Image, quality: int) -> bytes:
    buf = io.BytesIO()
    im.convert("RGB").save(
        buf,
        format="JPEG",
        quality=int(np.clip(quality, 50, 98)),
        subsampling=0,
        optimize=True,
    )
    return buf.getvalue()


def _renormalize_normal_map(im: Image.Image) -> Image.Image:
    arr = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
    vec = arr * 2.0 - 1.0
    norm = np.linalg.norm(vec, axis=2, keepdims=True)
    norm = np.maximum(norm, 1e-6)
    vec = vec / norm
    out = np.clip((vec * 0.5 + 0.5) * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    return Image.fromarray(out, mode="RGB")


def _reencode_image(
    raw_bytes: bytes,
    orig_mime: str,
    role: str,
    uses_alpha: bool,
    basecolor_size: int,
    basecolor_quality: int,
    orm_size: int,
    orm_quality: int,
    normal_size: int,
    normal_format: str,
) -> tuple[bytes, str, tuple[int, int], tuple[int, int], bool]:
    im = Image.open(io.BytesIO(raw_bytes))
    orig_size = im.size

    if role == "basecolor":
        resized = _resize_to_max(im, basecolor_size)
        if uses_alpha and _has_real_alpha(resized):
            cand_bytes = _encode_png(resized)
            cand_mime = "image/png"
        else:
            cand_bytes = _encode_jpeg_444(resized, basecolor_quality)
            cand_mime = "image/jpeg"
        new_size = resized.size
    elif role == "orm":
        resized = _resize_to_max(im.convert("RGB"), orm_size)
        cand_bytes = _encode_jpeg_444(resized, orm_quality)
        cand_mime = "image/jpeg"
        new_size = resized.size
    elif role == "normal":
        resized = _resize_to_max(im.convert("RGB"), normal_size)
        if resized.size != orig_size:
            resized = _renormalize_normal_map(resized)
        if normal_format == "jpeg":
            cand_bytes = _encode_jpeg_444(resized, 92)
            cand_mime = "image/jpeg"
        else:
            cand_bytes = _encode_png(resized)
            cand_mime = "image/png"
        new_size = resized.size
    else:
        resized = _resize_to_max(im, basecolor_size)
        if uses_alpha and _has_real_alpha(resized):
            cand_bytes = _encode_png(resized)
            cand_mime = "image/png"
        else:
            cand_bytes = _encode_jpeg_444(resized, basecolor_quality)
            cand_mime = "image/jpeg"
        new_size = resized.size

    # Keep original bytes if re-encoding did not save space
    if len(cand_bytes) >= len(raw_bytes):
        return raw_bytes, orig_mime, orig_size, orig_size, False
    return cand_bytes, cand_mime, orig_size, new_size, True


def compress_glb_file(
    input_path: Path,
    output_path: Path | None = None,
    *,
    basecolor_size: int = 1024,
    basecolor_quality: int = 88,
    orm_size: int = 512,
    orm_quality: int = 92,
    normal_size: int = 512,
    normal_format: str = "png",
    dry_run: bool = False,
) -> dict:
    in_path = Path(input_path).resolve()
    out_path = Path(output_path).resolve() if output_path is not None else in_path
    before_bytes = in_path.stat().st_size

    doc, bin_data = _read_glb(in_path)
    buffer_views = doc.get("bufferViews") or []
    images = doc.get("images") or []
    roles, alpha_images = _classify_images(doc)

    # Identify image bufferView indices (only those are re-encoded; geometry stays verbatim!)
    image_bv_to_idx: dict[int, int] = {}
    for img_idx, img in enumerate(images):
        bv_idx = img.get("bufferView")
        if bv_idx is not None:
            image_bv_to_idx[int(bv_idx)] = img_idx

    new_bin_parts: list[bytes] = []
    cur_offset = 0
    image_reports: list[dict] = []

    def append_chunk(chunk: bytes) -> tuple[int, int]:
        nonlocal cur_offset
        pad_needed = (-cur_offset) % 4
        if pad_needed:
            new_bin_parts.append(b"\x00" * pad_needed)
            cur_offset += pad_needed
        start = cur_offset
        new_bin_parts.append(chunk)
        cur_offset += len(chunk)
        return start, len(chunk)

    # First pass: keep ALL non-image bufferViews completely untouched (byte-for-byte!)
    for bv_idx, bv in enumerate(buffer_views):
        if bv_idx in image_bv_to_idx:
            continue
        old_off = int(bv.get("byteOffset", 0))
        old_len = int(bv["byteLength"])
        raw_chunk = bin_data[old_off : old_off + old_len]
        new_off, new_len = append_chunk(raw_chunk)
        bv["byteOffset"] = new_off
        bv["byteLength"] = new_len

    # Second pass: re-encode embedded image bufferViews
    for bv_idx, img_idx in sorted(image_bv_to_idx.items()):
        bv = buffer_views[bv_idx]
        img = images[img_idx]
        old_off = int(bv.get("byteOffset", 0))
        old_len = int(bv["byteLength"])
        raw_img = bin_data[old_off : old_off + old_len]
        orig_mime = img.get("mimeType") or "image/png"
        role = roles.get(img_idx, "other")

        new_img, new_mime, orig_dim, new_dim, changed = _reencode_image(
            raw_img,
            orig_mime,
            role=role,
            uses_alpha=(img_idx in alpha_images),
            basecolor_size=basecolor_size,
            basecolor_quality=basecolor_quality,
            orm_size=orm_size,
            orm_quality=orm_quality,
            normal_size=normal_size,
            normal_format=normal_format,
        )
        new_off, new_len = append_chunk(new_img)
        bv["byteOffset"] = new_off
        bv["byteLength"] = new_len
        img["mimeType"] = new_mime

        image_reports.append(
            {
                "index": img_idx,
                "name": img.get("name"),
                "role": role,
                "changed": changed,
                "orig_mime": orig_mime,
                "new_mime": new_mime,
                "orig_size": list(orig_dim),
                "new_size": list(new_dim),
                "before_bytes": old_len,
                "after_bytes": new_len,
                "saved_pct": round((1.0 - new_len / max(1, old_len)) * 100.0, 1),
            }
        )

    new_bin = _pad4(b"".join(new_bin_parts), b"\x00")
    buffers = doc.get("buffers") or []
    if buffers:
        buffers[0]["byteLength"] = len(new_bin)

    json_bytes = _pad4(json.dumps(doc, separators=(",", ":")).encode("utf-8"), b" ")
    after_bytes = 12 + 8 + len(json_bytes) + 8 + len(new_bin)

    if not dry_run:
        _write_glb(out_path, doc, new_bin)
        after_bytes = out_path.stat().st_size

    return {
        "file": str(out_path),
        "dry_run": dry_run,
        "before_bytes": before_bytes,
        "after_bytes": after_bytes,
        "before_mb": round(before_bytes / (1024 * 1024), 2),
        "after_mb": round(after_bytes / (1024 * 1024), 2),
        "saved_pct": round((1.0 - after_bytes / max(1, before_bytes)) * 100.0, 1),
        "images": image_reports,
    }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Compress embedded textures inside glTF 2.0 (.glb) files without touching geometry or PBR values."
    )
    p.add_argument("inputs", nargs="+", help="One or more .glb files or directories containing .glb files.")
    p.add_argument("-o", "--output", default=None, help="Output file path (only valid for a single input file).")
    p.add_argument("--dry-run", action="store_true", help="Compute savings without writing files.")
    p.add_argument("--basecolor-size", type=int, default=1024, help="Max edge size for BaseColor (default: 1024).")
    p.add_argument("--basecolor-quality", type=int, default=88, help="JPEG quality for opaque BaseColor (default: 88).")
    p.add_argument("--orm-size", type=int, default=512, help="Max edge size for ORM map (default: 512).")
    p.add_argument("--orm-quality", type=int, default=92, help="JPEG quality for ORM map (default: 92).")
    p.add_argument("--normal-size", type=int, default=512, help="Max edge size for Normal map (default: 512).")
    p.add_argument(
        "--normal-format",
        choices=["png", "jpeg"],
        default="png",
        help="Format for Normal map (default: png lossless; jpeg uses 4:4:4 q=92).",
    )
    return p


def _expand_inputs(raw_inputs: list[str]) -> list[Path]:
    paths: list[Path] = []
    for raw in raw_inputs:
        p = Path(raw)
        if p.is_dir():
            paths.extend(sorted(p.glob("*.glb")))
        elif p.is_file():
            paths.append(p)
        else:
            raise FileNotFoundError(f"Input path not found: {p}")
    return paths


def main() -> int:
    args = build_parser().parse_args()
    targets = _expand_inputs(args.inputs)
    if args.output and len(targets) != 1:
        raise ValueError("--output can only be used with a single input file.")

    total_before = 0
    total_after = 0
    for target in targets:
        out = Path(args.output) if args.output else target
        rep = compress_glb_file(
            target,
            out,
            basecolor_size=args.basecolor_size,
            basecolor_quality=args.basecolor_quality,
            orm_size=args.orm_size,
            orm_quality=args.orm_quality,
            normal_size=args.normal_size,
            normal_format=args.normal_format,
            dry_run=args.dry_run,
        )
        total_before += rep["before_bytes"]
        total_after += rep["after_bytes"]
        tag = "[dry-run]" if args.dry_run else "[compressed]"
        print(
            f"{tag} {Path(rep['file']).name}: "
            f"{rep['before_mb']:.2f} MB -> {rep['after_mb']:.2f} MB (-{rep['saved_pct']:.1f}%)",
            flush=True,
        )
        for im in rep["images"]:
            print(
                f"   - img[{im['index']}] {im['role']:9s} {im['orig_size'][0]}x{im['orig_size'][1]}->{im['new_size'][0]}x{im['new_size'][1]} "
                f"{im['orig_mime']}->{im['new_mime']} | {im['before_bytes']/1024:6.1f} KB -> {im['after_bytes']/1024:6.1f} KB (-{im['saved_pct']:.1f}%)",
                flush=True,
            )

    if len(targets) > 1:
        pct = round((1.0 - total_after / max(1, total_before)) * 100.0, 1)
        print(
            f"TOTAL ({len(targets)} files): "
            f"{total_before/1024/1024:.2f} MB -> {total_after/1024/1024:.2f} MB (-{pct:.1f}%)",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
