#!/usr/bin/env python3
"""Generate a 2D concept PNG via local ComfyUI using tools/workflow_api.json."""

from __future__ import annotations

import argparse
import copy
import io
import json
import random
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WORKFLOW = REPO_ROOT / "tools" / "workflow_api.json"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "public" / "assets" / "concepts"
DEFAULT_COMFY_URL = "http://127.0.0.1:8188"
MARGIN_PROMPT_SUFFIX = (
    "wide shot, generous white margin around object, full object visible, not cropped"
)


def apply_margin_prompt(prompt: str) -> str:
    low = prompt.lower()
    if "white margin" in low and "not cropped" in low:
        return prompt
    return f"{prompt.rstrip(', ')}, {MARGIN_PROMPT_SUFFIX}"


def pad_png_white(png_bytes: bytes, pad_fraction: float) -> bytes:
    if pad_fraction <= 0.0:
        return png_bytes
    try:
        from PIL import Image
    except ImportError:
        print(
            "[warn] Pillow (PIL) is not installed; saving PNG without extra white padding.",
            file=sys.stderr,
        )
        return png_bytes

    im = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    w, h = im.size
    inner_w = max(1, int(round(w * (1.0 - 2.0 * pad_fraction))))
    inner_h = max(1, int(round(h * (1.0 - 2.0 * pad_fraction))))
    resized = im.resize((inner_w, inner_h), Image.LANCZOS)
    canvas = Image.new("RGB", (w, h), (255, 255, 255))
    canvas.paste(resized, ((w - inner_w) // 2, (h - inner_h) // 2))
    buf = io.BytesIO()
    canvas.save(buf, format="PNG")
    return buf.getvalue()


def slugify(text: str, max_words: int = 5, max_len: int = 48) -> str:
    words = re.findall(r"[a-zA-Z0-9]+", text.lower())
    slug = "_".join(words[:max_words]) or "concept"
    return slug[:max_len].strip("_") or "concept"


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
        raise RuntimeError(f"HTTP {exc.code} from {url}: {body[:1000]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Failed to reach {url}: {exc.reason}") from exc


def _http_bytes(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {body[:500]}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Failed to download {url}: {exc.reason}") from exc


def find_ksampler_id(workflow: dict) -> str:
    if "12" in workflow and workflow["12"].get("class_type") == "KSampler":
        return "12"
    for node_id, node in workflow.items():
        if isinstance(node, dict) and node.get("class_type") == "KSampler":
            return str(node_id)
    raise ValueError("No KSampler node found in workflow JSON.")


def prepare_workflow(
    workflow: dict,
    prompt: str,
    seed: int,
    negative: str | None = None,
) -> dict:
    wf = copy.deepcopy(workflow)
    ks_id = find_ksampler_id(wf)
    ks_inputs = wf[ks_id].setdefault("inputs", {})
    ks_inputs["seed"] = int(seed)

    pos_ref = ks_inputs.get("positive")
    if not isinstance(pos_ref, list) or not pos_ref:
        raise ValueError(f"KSampler node '{ks_id}' has no valid 'positive' link.")
    pos_id = str(pos_ref[0])
    if pos_id not in wf or "inputs" not in wf[pos_id]:
        raise ValueError(f"Positive prompt node '{pos_id}' not found in workflow.")
    wf[pos_id]["inputs"]["text"] = prompt

    if negative is not None:
        neg_ref = ks_inputs.get("negative")
        if not isinstance(neg_ref, list) or not neg_ref:
            raise ValueError(f"KSampler node '{ks_id}' has no valid 'negative' link.")
        neg_id = str(neg_ref[0])
        if neg_id not in wf or "inputs" not in wf[neg_id]:
            raise ValueError(f"Negative prompt node '{neg_id}' not found in workflow.")
        wf[neg_id]["inputs"]["text"] = negative

    return wf


def _pick_output_image(outputs: dict) -> dict:
    # Prefer SaveImage node "7" if present
    if "7" in outputs and isinstance(outputs["7"], dict) and outputs["7"].get("images"):
        return outputs["7"]["images"][0]
    for node_out in outputs.values():
        if isinstance(node_out, dict) and node_out.get("images"):
            return node_out["images"][0]
    raise RuntimeError("ComfyUI job finished, but no output images were found in history.")


def run_comfy_prompt(
    comfy_url: str,
    workflow: dict,
    timeout: int = 300,
) -> tuple[str, bytes]:
    base_url = comfy_url.rstrip("/")
    client_id = str(uuid.uuid4())
    resp = _http_json(
        f"{base_url}/prompt",
        method="POST",
        payload={"prompt": workflow, "client_id": client_id},
        timeout=30,
    )
    node_errors = resp.get("node_errors")
    if node_errors:
        raise RuntimeError(
            f"ComfyUI rejected workflow with node errors: {json.dumps(node_errors, ensure_ascii=False)}"
        )
    prompt_id = resp.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"ComfyUI /prompt response missing prompt_id: {resp}")

    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        history = _http_json(f"{base_url}/history/{prompt_id}", method="GET", timeout=30)
        entry = history.get(prompt_id)
        if entry:
            status = entry.get("status") or {}
            if status.get("status_str") == "error":
                messages = status.get("messages") or []
                raise RuntimeError(f"ComfyUI execution error for {prompt_id}: {messages}")
            outputs = entry.get("outputs") or {}
            if outputs:
                img_meta = _pick_output_image(outputs)
                query = urllib.parse.urlencode(
                    {
                        "filename": img_meta.get("filename", ""),
                        "subfolder": img_meta.get("subfolder", ""),
                        "type": img_meta.get("type", "output"),
                    }
                )
                png_bytes = _http_bytes(f"{base_url}/view?{query}", timeout=60)
                return prompt_id, png_bytes
        time.sleep(1.0)

    raise TimeoutError(f"Timed out after {timeout}s waiting for ComfyUI job {prompt_id}.")


def free_comfy_vram(comfy_url: str = DEFAULT_COMFY_URL) -> bool:
    base_url = comfy_url.rstrip("/")
    try:
        _http_json(
            f"{base_url}/free",
            method="POST",
            payload={"unload_models": True, "free_memory": True},
            timeout=20,
        )
        return True
    except Exception as exc:
        print(f"[warn] Could not free ComfyUI VRAM: {exc}", file=sys.stderr)
        return False


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate a 2D concept PNG with local ComfyUI using workflow_api.json."
    )
    parser.add_argument("prompt_pos", nargs="?", help="Positive prompt text.")
    parser.add_argument("-p", "--prompt", dest="prompt_opt", help="Positive prompt text.")
    parser.add_argument("--negative", default=None, help="Optional negative prompt override.")
    parser.add_argument(
        "--seed",
        type=int,
        default=None,
        help="KSampler seed (default or <0: random).",
    )
    parser.add_argument(
        "--name",
        default=None,
        help="Output base filename inside public/assets/concepts/ (without .png).",
    )
    parser.add_argument(
        "-o",
        "--output",
        default=None,
        help="Explicit output .png file path override.",
    )
    parser.add_argument(
        "--comfy-url",
        default=DEFAULT_COMFY_URL,
        help=f"ComfyUI base URL (default: {DEFAULT_COMFY_URL}).",
    )
    parser.add_argument(
        "--workflow",
        default=str(DEFAULT_WORKFLOW),
        help=f"Path to API workflow JSON (default: {DEFAULT_WORKFLOW}).",
    )
    parser.add_argument(
        "--free-vram",
        action="store_true",
        help="Unload ComfyUI models and free GPU VRAM after saving the PNG.",
    )
    parser.add_argument(
        "--no-margin-prompt",
        action="store_true",
        help="Do not automatically append white-margin framing instructions to the prompt.",
    )
    parser.add_argument(
        "--white-pad",
        type=float,
        default=0.10,
        help="Add a guaranteed pure-white border fraction on each side (default: 0.10; 0 to disable).",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=300,
        help="Maximum seconds to wait for ComfyUI generation (default: 300).",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    prompt = args.prompt_opt if args.prompt_opt is not None else args.prompt_pos
    if not prompt or not prompt.strip():
        parser.error("A positive prompt is required (positional argument or --prompt).")
    prompt = prompt.strip()
    if not args.no_margin_prompt:
        prompt = apply_margin_prompt(prompt)

    if not (0.0 <= args.white_pad < 0.45):
        parser.error("--white-pad must be >= 0.0 and < 0.45.")

    seed = args.seed
    if seed is None or seed < 0:
        seed = random.randint(1, (1 << 50) - 1)

    workflow_path = Path(args.workflow)
    if not workflow_path.is_file():
        raise FileNotFoundError(f"Workflow file not found: {workflow_path}")
    workflow = json.loads(workflow_path.read_text(encoding="utf-8"))
    prepared = prepare_workflow(workflow, prompt=prompt, seed=seed, negative=args.negative)

    if args.output:
        output_path = Path(args.output)
    elif args.name:
        clean_name = args.name[:-4] if args.name.lower().endswith(".png") else args.name
        output_path = DEFAULT_OUTPUT_DIR / f"{clean_name}.png"
    else:
        output_path = DEFAULT_OUTPUT_DIR / f"{slugify(prompt)}_{seed}.png"

    print(f"[comfy] Submitting job to {args.comfy_url} ...")
    print(f"[comfy] Seed: {seed}")
    t0 = time.monotonic()
    prompt_id, png_bytes = run_comfy_prompt(args.comfy_url, prepared, timeout=args.timeout)
    elapsed = time.monotonic() - t0

    if args.white_pad > 0.0:
        png_bytes = pad_png_white(png_bytes, args.white_pad)
        print(f"[comfy] Applied pure-white border padding: {args.white_pad:.0%} per side")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(png_bytes)

    print(f"[comfy] Prompt ID: {prompt_id}")
    print(f"[comfy] Saved PNG: {output_path.resolve()}")
    print(f"[comfy] Size: {len(png_bytes):,} bytes ({len(png_bytes) / 1024:.1f} KB) in {elapsed:.1f}s")

    if args.free_vram:
        freed = free_comfy_vram(args.comfy_url)
        print(f"[comfy] VRAM freed: {freed}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
