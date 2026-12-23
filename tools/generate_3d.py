#!/usr/bin/env python3
"""Convert a 2D concept PNG into a low-VRAM textured, decimated GLB via local Modly."""

from __future__ import annotations

import argparse
import glob
import json
import mimetypes
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT_DIR = REPO_ROOT / "public" / "assets" / "models"
DEFAULT_COMFY_URL = "http://127.0.0.1:8188"
BLENDER_OPT_SCRIPT = REPO_ROOT / "tools" / "optimize_glb_blender.py"

MODLY_APPDATA = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming")) / "Modly"
MODLY_INSTALL_DIR = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")) / "Programs" / "Modly"
MODLY_API_DIR = MODLY_INSTALL_DIR / "resources" / "api"
MODLY_EXE = MODLY_INSTALL_DIR / "Modly.exe"
MODLY_SETTINGS_FILE = MODLY_APPDATA / "settings.json"
MODLY_HEADLESS_LOG = Path(tempfile.gettempdir()) / "modly_headless_api.log"


def load_modly_settings() -> dict:
    if not MODLY_SETTINGS_FILE.is_file():
        raise FileNotFoundError(f"Modly settings.json not found: {MODLY_SETTINGS_FILE}")
    return json.loads(MODLY_SETTINGS_FILE.read_text(encoding="utf-8"))


def _http_json(
    url: str,
    method: str = "GET",
    payload: dict | None = None,
    timeout: int = 30,
) -> dict:
    data = None
    headers: dict[str, str] = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {body[:1500]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Failed to reach {url}: {exc.reason}") from exc


def _http_download(url: str, dest: Path, timeout: int = 120) -> None:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(resp.read())


def _is_healthy(api_url: str, timeout: int = 3) -> bool:
    try:
        req = urllib.request.Request(f"{api_url.rstrip('/')}/health", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _tail_text(path: Path, max_chars: int = 2000) -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        return text[-max_chars:]
    except OSError:
        return ""


def resolve_or_start_modly_api(
    settings: dict,
    port: int = 8765,
) -> tuple[str, subprocess.Popen | None, object | None]:
    candidates: list[str] = []
    env_url = os.environ.get("MODLY_API_URL")
    if env_url:
        candidates.append(env_url.rstrip("/"))
    api_port_file = MODLY_APPDATA / "api-port"
    if api_port_file.is_file():
        try:
            active_port = int(api_port_file.read_text(encoding="utf-8").strip())
            candidates.append(f"http://127.0.0.1:{active_port}")
        except ValueError:
            pass
    default_url = f"http://127.0.0.1:{port}"
    if default_url not in candidates:
        candidates.append(default_url)

    for url in candidates:
        if _is_healthy(url, timeout=3):
            print(f"[modly] Reusing running API at {url}", flush=True)
            return url, None, None

    deps_dir = Path(settings["dependenciesDir"])
    venv_python = deps_dir / "venv" / "Scripts" / "python.exe"
    if not venv_python.is_file():
        raise FileNotFoundError(f"Modly backend venv Python not found: {venv_python}")
    if not (MODLY_API_DIR / "main.py").is_file():
        raise FileNotFoundError(f"Modly API directory not found: {MODLY_API_DIR}")

    env = os.environ.copy()
    env["MODELS_DIR"] = settings["modelsDir"]
    env["WORKSPACE_DIR"] = settings["workspaceDir"]
    env["EXTENSIONS_DIR"] = settings["extensionsDir"]
    env["MODLY_NODE_EXECUTABLE"] = str(MODLY_EXE)
    env["PYTHONUTF8"] = "1"

    log_fh = open(MODLY_HEADLESS_LOG, "w", encoding="utf-8", errors="replace")
    cmd = [
        str(venv_python),
        "-m",
        "uvicorn",
        "main:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
    ]
    print(f"[modly] Starting headless FastAPI backend on {default_url} ...", flush=True)
    print(f"[modly] Backend log: {MODLY_HEADLESS_LOG}", flush=True)
    proc = subprocess.Popen(
        cmd,
        cwd=str(MODLY_API_DIR),
        env=env,
        stdout=log_fh,
        stderr=subprocess.STDOUT,
    )

    deadline = time.monotonic() + 45.0
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            log_fh.flush()
            tail = _tail_text(MODLY_HEADLESS_LOG)
            log_fh.close()
            raise RuntimeError(
                f"Headless Modly API exited early with code {proc.returncode}.\n{tail}"
            )
        if _is_healthy(default_url, timeout=2):
            print(f"[modly] Headless API ready at {default_url}", flush=True)
            return default_url, proc, log_fh
        time.sleep(0.5)

    proc.terminate()
    log_fh.flush()
    tail = _tail_text(MODLY_HEADLESS_LOG)
    log_fh.close()
    raise TimeoutError(f"Timed out waiting for headless Modly API on {default_url}.\n{tail}")


def free_comfy_vram(comfy_url: str = DEFAULT_COMFY_URL) -> None:
    try:
        _http_json(
            f"{comfy_url.rstrip('/')}/free",
            method="POST",
            payload={"unload_models": True, "free_memory": True},
            timeout=15,
        )
        print("[vram] Requested ComfyUI VRAM unload.", flush=True)
    except Exception:
        # ComfyUI may not be running; ignore silently.
        pass


def unload_modly_models(api_url: str) -> None:
    try:
        _http_json(f"{api_url.rstrip('/')}/model/unload-all", method="POST", timeout=30)
        print("[vram] Unloaded Modly models from VRAM.", flush=True)
    except Exception as exc:
        print(f"[warn] Could not unload Modly models: {exc}", file=sys.stderr, flush=True)


def encode_multipart_formdata(
    fields: dict[str, str],
    file_field: str,
    filename: str,
    file_bytes: bytes,
    mime_type: str = "image/png",
) -> tuple[bytes, str]:
    boundary = f"----ModlyBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []

    for name, value in fields.items():
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        chunks.append(str(value).encode("utf-8"))
        chunks.append(b"\r\n")

    chunks.append(f"--{boundary}\r\n".encode("utf-8"))
    chunks.append(
        f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'.encode(
            "utf-8"
        )
    )
    chunks.append(f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8"))
    chunks.append(file_bytes)
    chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))

    content_type = f"multipart/form-data; boundary={boundary}"
    return b"".join(chunks), content_type


def submit_and_wait_generation(
    api_url: str,
    image_path: Path,
    model_id: str,
    params: dict,
    collection: str = "Workflows",
    timeout: int = 1800,
) -> str:
    base_url = api_url.rstrip("/")
    mime = mimetypes.guess_type(image_path.name)[0] or "image/png"
    if not mime.startswith("image/"):
        mime = "image/png"
    fields = {
        "model_id": model_id,
        "collection": collection,
        "remesh": "none",
        "enable_texture": "false",
        "params": json.dumps(params),
    }
    body, content_type = encode_multipart_formdata(
        fields=fields,
        file_field="image",
        filename=image_path.name,
        file_bytes=image_path.read_bytes(),
        mime_type=mime,
    )
    req = urllib.request.Request(
        f"{base_url}/generate/from-image",
        data=body,
        headers={"Content-Type": content_type},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            start_data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Failed to start {model_id} (HTTP {exc.code}): {err_body}") from exc

    job_id = start_data.get("job_id")
    if not job_id:
        raise RuntimeError(f"Modly returned no job_id for {model_id}: {start_data}")

    print(f"[{model_id}] Job started: {job_id}", flush=True)
    deadline = time.monotonic() + timeout
    last_marker: tuple | None = None
    t0 = time.monotonic()

    while time.monotonic() < deadline:
        status_obj = _http_json(f"{base_url}/generate/status/{job_id}", method="GET", timeout=30)
        status = status_obj.get("status", "unknown")
        progress = int(status_obj.get("progress") or 0)
        step = status_obj.get("step") or ""
        marker = (status, step, progress // 10)
        if marker != last_marker:
            elapsed = time.monotonic() - t0
            step_txt = f" | {step}" if step else ""
            print(f"[{model_id}] {elapsed:5.1f}s | {status} {progress}%{step_txt}", flush=True)
            last_marker = marker

        if status == "done":
            output_url = status_obj.get("output_url") or ""
            if not output_url:
                raise RuntimeError(f"{model_id} finished without output_url: {status_obj}")
            return output_url.removeprefix("/workspace/").lstrip("/")
        if status in ("error", "cancelled"):
            err = status_obj.get("error") or f"Job {status}"
            raise RuntimeError(f"{model_id} failed ({status}): {err}")

        time.sleep(2.5)

    raise TimeoutError(f"{model_id} job {job_id} timed out after {timeout}s.")


def find_blender_executable(override: str | None = None) -> Path:
    if override:
        p = Path(override)
        if p.is_file():
            return p
        raise FileNotFoundError(f"Configured Blender executable not found: {p}")

    which = shutil.which("blender")
    if which:
        return Path(which)

    preferred = Path(r"C:\Program Files\Blender Foundation\Blender 5.2\blender.exe")
    if preferred.is_file():
        return preferred

    candidates = sorted(
        glob.glob(r"C:\Program Files\Blender Foundation\Blender*\blender.exe"),
        reverse=True,
    )
    if candidates:
        return Path(candidates[0])

    raise FileNotFoundError(
        "Could not locate blender.exe. Install Blender or pass --blender-exe."
    )


def optimize_glb_with_blender(
    blender_exe: Path,
    input_glb: Path,
    output_glb: Path,
    target_faces: int,
    min_island_ratio: float,
    weld_dist: float,
    mode: str = "polish",
    voxel_size: float = 0.0,
    no_ground: bool = False,
    render_preview: str | None = None,
    timeout: int = 600,
) -> dict:
    if not BLENDER_OPT_SCRIPT.is_file():
        raise FileNotFoundError(f"Blender optimizer script not found: {BLENDER_OPT_SCRIPT}")

    cmd = [
        str(blender_exe),
        "--background",
        "--python",
        str(BLENDER_OPT_SCRIPT),
        "--",
        str(input_glb),
        str(output_glb),
        "--mode",
        str(mode),
        "--target-faces",
        str(int(target_faces)),
        "--min-island-ratio",
        str(float(min_island_ratio)),
        "--weld-dist",
        str(float(weld_dist)),
    ]
    if voxel_size > 0.0:
        cmd.extend(["--voxel-size", str(float(voxel_size))])
    if no_ground:
        cmd.append("--no-ground")
    if render_preview:
        cmd.extend(["--render-preview", str(Path(render_preview).resolve())])

    print(
        f"[blender] Running mode='{mode}': {input_glb.name} -> {output_glb.name} "
        f"(target_faces={target_faces:,}, min_island_ratio={min_island_ratio})",
        flush=True,
    )
    t0 = time.monotonic()
    res = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
    summary: dict = {}
    for line in (res.stdout or "").splitlines():
        if "[blender-opt]" in line:
            print(line, flush=True)
            if "SUMMARY:" in line:
                try:
                    summary = json.loads(line.split("SUMMARY:", 1)[1].strip())
                except json.JSONDecodeError:
                    pass
    if res.returncode != 0:
        tail = ((res.stdout or "") + "\n" + (res.stderr or ""))[-2500:]
        raise RuntimeError(f"Blender optimization failed (exit {res.returncode}):\n{tail}")
    print(f"[blender] Completed in {time.monotonic() - t0:.1f}s", flush=True)
    return summary


def inspect_glb(glb_path: Path) -> dict:
    info: dict = {
        "file_size_bytes": glb_path.stat().st_size,
        "file_size_mb": round(glb_path.stat().st_size / (1024 * 1024), 2),
        "valid_glb": False,
        "gltf_version": None,
        "triangles": 0,
        "images": 0,
        "materials": [],
    }
    with open(glb_path, "rb") as f:
        header = f.read(12)
        if len(header) < 12:
            return info
        magic, version, _total_len = struct.unpack("<4sII", header)
        if magic != b"glTF":
            return info
        chunk_header = f.read(8)
        if len(chunk_header) < 8:
            return info
        chunk_len, chunk_type = struct.unpack("<II", chunk_header)
        if chunk_type != 0x4E4F534A:  # JSON
            return info
        doc = json.loads(f.read(chunk_len).decode("utf-8"))

    info["valid_glb"] = True
    info["gltf_version"] = version
    accessors = doc.get("accessors") or []
    triangles = 0
    for mesh in doc.get("meshes") or []:
        for prim in mesh.get("primitives") or []:
            idx = prim.get("indices")
            if idx is not None and idx < len(accessors):
                triangles += int(accessors[idx].get("count", 0)) // 3
            else:
                pos_idx = (prim.get("attributes") or {}).get("POSITION")
                if pos_idx is not None and pos_idx < len(accessors):
                    triangles += int(accessors[pos_idx].get("count", 0)) // 3
    info["triangles"] = triangles
    info["images"] = len(doc.get("images") or [])
    for mat in doc.get("materials") or []:
        pbr = mat.get("pbrMetallicRoughness") or {}
        info["materials"].append(
            {
                "name": mat.get("name"),
                "has_base_color_texture": "baseColorTexture" in pbr,
                "metallicFactor": pbr.get("metallicFactor"),
                "roughnessFactor": pbr.get("roughnessFactor"),
            }
        )
    return info


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Convert a concept PNG into a textured, decimated .glb using local Modly (Trellis.2 GGUF)."
    )
    parser.add_argument("image_pos", nargs="?", help="Input concept PNG path.")
    parser.add_argument("--image", dest="image_opt", help="Input concept PNG path.")
    parser.add_argument(
        "--name",
        default=None,
        help="Output base name in public/assets/models/ (default: input image stem).",
    )
    parser.add_argument(
        "-o",
        "--output",
        default=None,
        help="Explicit output .glb path override.",
    )
    parser.add_argument("--quant", default="Q4_K_M", help="GGUF quantization (default: Q4_K_M).")
    parser.add_argument(
        "--pipeline-type",
        default="512",
        choices=["512", "1024", "1024_cascade", "1536_cascade"],
        help="Trellis.2 geometry pipeline preset (default: 512 / Fast 512).",
    )
    parser.add_argument(
        "--remesh-resolution",
        type=int,
        default=512,
        choices=[512, 768, 1024],
        help="Dual-contouring remesh voxel resolution (default: 512).",
    )
    parser.add_argument("--ss-steps", type=int, default=25, help="Sparse structure steps (default: 25).")
    parser.add_argument("--slat-steps", type=int, default=25, help="Shape SLaT steps (default: 25).")
    parser.add_argument(
        "--pre-texture-faces",
        type=int,
        default=20000,
        help="Blender pre-texture Voxel Remesh target triangles before trellis2/refine (0 to skip; default: 20000).",
    )
    parser.add_argument(
        "--voxel-size",
        type=float,
        default=0.0,
        help="Voxel size for pre-texture Blender OpenVDB remesh (0 = auto 1.4%% of longest edge).",
    )
    parser.add_argument(
        "--target-faces",
        type=int,
        default=20000,
        help="Target triangle count for POST-texture Blender polish (0 to skip; default: 20000).",
    )
    parser.add_argument(
        "--no-optimize",
        action="store_true",
        help="Skip post-texture Blender optimization and save the raw textured GLB.",
    )
    parser.add_argument(
        "--no-compress-textures",
        action="store_true",
        help="Skip embedded GLB texture compression after Blender polish.",
    )
    parser.add_argument(
        "--min-island-ratio",
        type=float,
        default=0.02,
        help="Remove disconnected mesh islands smaller than this fraction of the main island (default: 0.02).",
    )
    parser.add_argument(
        "--weld-dist",
        type=float,
        default=1e-5,
        help="Blender Weld modifier threshold before decimation (default: 1e-5).",
    )
    parser.add_argument(
        "--no-ground",
        action="store_true",
        help="Keep original pivot instead of centering X/Y and grounding bottom at Y=0.",
    )
    parser.add_argument(
        "--blender-exe",
        default=None,
        help="Optional explicit path to blender.exe.",
    )
    parser.add_argument(
        "--render-preview",
        default=None,
        help="Optional PNG path for a Workbench textured preview render of the final GLB.",
    )
    parser.add_argument(
        "--skip-generate-mesh",
        default=None,
        help="Optional workspace-relative raw GLB to reuse (skips Stage 1 trellis2/generate).",
    )
    parser.add_argument(
        "--no-texture",
        action="store_true",
        help="Skip trellis2/refine texturing stage.",
    )
    parser.add_argument(
        "--texture-resolution",
        type=int,
        default=512,
        choices=[512, 1024],
        help="Texture SLaT resolution (default: 512).",
    )
    parser.add_argument(
        "--texture-size",
        type=int,
        default=1024,
        choices=[1024, 2048],
        help="Texture atlas resolution (default: 1024).",
    )
    parser.add_argument("--texture-steps", type=int, default=12, help="Texture diffusion steps (default: 12).")
    parser.add_argument(
        "--texture-guidance",
        type=float,
        default=1.0,
        help="Texture CFG guidance strength (default: 1.0).",
    )
    parser.add_argument("--seed", type=int, default=-1, help="Generation seed (-1 = random).")
    parser.add_argument(
        "--foreground-ratio",
        type=float,
        default=0.85,
        help="Foreground framing ratio (default: 0.85).",
    )
    parser.add_argument("--port", type=int, default=8765, help="Port for headless Modly API (default: 8765).")
    parser.add_argument(
        "--comfy-url",
        default=DEFAULT_COMFY_URL,
        help=f"ComfyUI URL for VRAM cleanup before 3D generation (default: {DEFAULT_COMFY_URL}).",
    )
    parser.add_argument(
        "--keep-server",
        action="store_true",
        help="Keep spawned headless Modly API running after exit.",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    raw_image = args.image_opt if args.image_opt is not None else args.image_pos
    if not raw_image:
        parser.error("An input image path is required (positional argument or --image).")
    image_path = Path(raw_image).resolve()
    if not image_path.is_file():
        raise FileNotFoundError(f"Input image not found: {image_path}")

    if args.output:
        output_path = Path(args.output).resolve()
    else:
        name = args.name or image_path.stem
        if name.lower().endswith(".glb"):
            name = name[:-4]
        output_path = (DEFAULT_OUTPUT_DIR / f"{name}.glb").resolve()

    settings = load_modly_settings()
    workspace_dir = Path(settings["workspaceDir"])

    api_url: str | None = None
    proc: subprocess.Popen | None = None
    log_fh = None
    t_start = time.monotonic()
    raw_textured_tmp: Path | None = None
    blender_summary: dict = {}

    try:
        # Ensure ComfyUI releases GPU VRAM on 8 GB RTX 4060 before loading Trellis.2.
        free_comfy_vram(args.comfy_url)

        api_url, proc, log_fh = resolve_or_start_modly_api(settings, port=args.port)

        # Stage 1: Raw geometry generation (Trellis.2 GGUF — NO pre-texture decimation!)
        if args.skip_generate_mesh:
            mesh_rel = args.skip_generate_mesh.removeprefix("/workspace/").lstrip("/")
            print(f"[pipeline] Stage 1/4: Reusing raw mesh {mesh_rel}", flush=True)
        else:
            gen_params = {
                "gguf_quant": args.quant,
                "pipeline_type": args.pipeline_type,
                "remesh_resolution": args.remesh_resolution,
                "ss_steps": args.ss_steps,
                "slat_steps": args.slat_steps,
                "foreground_ratio": args.foreground_ratio,
                "seed": args.seed,
            }
            print(
                f"[pipeline] Stage 1/4: trellis2/generate "
                f"({args.quant}, {args.pipeline_type}, remesh={args.remesh_resolution}, "
                f"ss={args.ss_steps}, slat={args.slat_steps})",
                flush=True,
            )
            mesh_rel = submit_and_wait_generation(
                api_url=api_url,
                image_path=image_path,
                model_id="trellis2/generate",
                params=gen_params,
                collection="Workflows",
            )

        # Stage 2 (optional): Clean Blender pre-texture prep (keeps native [-0.5, 0.5] box so xatlas finishes in seconds!)
        if (
            args.pre_texture_faces > 0
            and not args.no_texture
            and not args.no_optimize
        ):
            unload_modly_models(api_url)
            raw_src = workspace_dir / Path(*mesh_rel.split("/"))
            if not raw_src.is_file():
                raise FileNotFoundError(f"Stage 1 raw mesh not found in workspace: {raw_src}")
            clean_name = f"{raw_src.stem}_voxel{args.pre_texture_faces}.glb"
            clean_dst = raw_src.with_name(clean_name)
            print(
                f"[pipeline] Stage 2/4: Blender voxel remesh -> {args.pre_texture_faces:,} faces (--no-ground)",
                flush=True,
            )
            blender_exe = find_blender_executable(args.blender_exe)
            optimize_glb_with_blender(
                blender_exe=blender_exe,
                input_glb=raw_src,
                output_glb=clean_dst,
                target_faces=args.pre_texture_faces,
                min_island_ratio=args.min_island_ratio,
                weld_dist=args.weld_dist,
                mode="voxel",
                voxel_size=args.voxel_size,
                no_ground=True,
            )
            mesh_rel = clean_dst.relative_to(workspace_dir).as_posix()

        # Stage 3: Texture clean geometry (preserves round silhouette & clean UVs)
        if not args.no_texture:
            tex_params = {
                "mesh_path": mesh_rel,
                "texture_resolution": args.texture_resolution,
                "texture_size": args.texture_size,
                "texture_steps": args.texture_steps,
                "texture_guidance": args.texture_guidance,
                "foreground_ratio": args.foreground_ratio,
                "seed": args.seed,
            }
            print(
                f"[pipeline] Stage 3/4: trellis2/refine on {mesh_rel} "
                f"(res={args.texture_resolution}, atlas={args.texture_size})",
                flush=True,
            )
            final_rel = submit_and_wait_generation(
                api_url=api_url,
                image_path=image_path,
                model_id="trellis2/refine",
                params=tex_params,
                collection="Workflows",
            )
        else:
            print("[pipeline] Stage 3/4: Texturing skipped (--no-texture)", flush=True)
            final_rel = mesh_rel

        src_file = workspace_dir / Path(*final_rel.split("/"))
        if not src_file.is_file():
            raw_textured_tmp = Path(tempfile.gettempdir()) / f"modly_raw_{uuid.uuid4().hex[:8]}.glb"
            _http_download(f"{api_url.rstrip('/')}/workspace/{final_rel}", raw_textured_tmp)
            src_file = raw_textured_tmp
    finally:
        # Free all Modly VRAM and RAM BEFORE running Blender post-processing
        if api_url:
            unload_modly_models(api_url)
        if proc is not None and not args.keep_server:
            print("[modly] Stopping headless FastAPI backend ...", flush=True)
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
        if log_fh is not None:
            log_fh.close()

    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        # Stage 3: Post-texture Blender 5.2 cleanup (Weld + gentle Decimate + Remove Loose Parts)
        if args.no_optimize or args.target_faces <= 0:
            print("[pipeline] Stage 4/4: Blender optimization skipped; copying raw GLB", flush=True)
            shutil.copy2(src_file, output_path)
        else:
            print(
                f"[pipeline] Stage 4/4: Blender 5.2 post-texture cleanup "
                f"(target_faces={args.target_faces:,}, min_island_ratio={args.min_island_ratio})",
                flush=True,
            )
            blender_exe = find_blender_executable(args.blender_exe)
            blender_summary = optimize_glb_with_blender(
                blender_exe=blender_exe,
                input_glb=src_file,
                output_glb=output_path,
                target_faces=args.target_faces,
                min_island_ratio=args.min_island_ratio,
                weld_dist=args.weld_dist,
                mode="polish",
                no_ground=args.no_ground,
                render_preview=args.render_preview,
            )

        if not args.no_optimize and not args.no_compress_textures:
            try:
                sys.path.insert(0, str(Path(__file__).resolve().parent))
                import compress_glb_textures

                comp_rep = compress_glb_textures.compress_glb_file(output_path, output_path)
                print(
                    f"[compress] {output_path.name}: "
                    f"{comp_rep['before_mb']:.2f} MB -> {comp_rep['after_mb']:.2f} MB "
                    f"(-{comp_rep['saved_pct']:.1f}%)",
                    flush=True,
                )
            except Exception as exc:
                print(f"[compress] WARNING: texture compression skipped ({exc})", flush=True)

        info = inspect_glb(output_path)
        total_elapsed = time.monotonic() - t_start
        print("", flush=True)
        print(f"[done] Saved GLB: {output_path}", flush=True)
        print(f"[done] Workspace source: {final_rel}", flush=True)
        print(f"[done] Total time: {total_elapsed:.1f}s", flush=True)
        if blender_summary:
            print(f"[done] Blender summary: {json.dumps(blender_summary)}", flush=True)
        print(f"[done] GLB summary: {json.dumps(info)}", flush=True)
        return 0
    finally:
        if raw_textured_tmp is not None and raw_textured_tmp.exists():
            raw_textured_tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    raise SystemExit(main())
