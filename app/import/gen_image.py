#!/usr/bin/env python3
"""生成产品图（文生图）：优先 Draw Things sdapi(127.0.0.1:7860)，不可用则 PIL mock。
设计工具测试闭环的落点：mock 引擎不依赖任何出图服务，保证「触发→生成→返回路径」可测。
输出 JSON: {"ok": true, "path": "...", "engine": "drawthings|mock", "width":.., "height":..}"""
import sys, json, base64, random
from pathlib import Path

prompt = sys.argv[1] if len(sys.argv) > 1 else ''
out_path = sys.argv[2] if len(sys.argv) > 2 else ''
width = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
height = int(sys.argv[4]) if len(sys.argv) > 4 else 1024

def try_drawthings():
    try:
        import requests
        body = {
            "prompt": (prompt or 'pet product') + ", no text, no letters, no watermark",
            "negative_prompt": "text, watermark, logo, letters",
            "width": width, "height": height, "steps": 20,
            "seed": random.randint(1, 2**31 - 1),
        }
        r = requests.post("http://127.0.0.1:7860/sdapi/v1/txt2img", json=body, timeout=300)
        if r.status_code != 200:
            return None
        img = r.json().get("images", [None])[0]
        if not img:
            return None
        Path(out_path).parent.mkdir(parents=True, exist_ok=True)
        Path(out_path).write_bytes(base64.b64decode(img))
        return "drawthings"
    except Exception:
        return None

def mock():
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (width, height), (245, 238, 227))  # 奶油底（PetInOS 品牌色）
    d = ImageDraw.Draw(im)
    d.ellipse([width//5, height//5, width*4//5, height*4//5], fill=(36, 92, 63))  # 深绿
    d.text((40, height - 70), f"[mock] {prompt[:60]}", fill=(26, 33, 24))
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    im.save(out_path)
    return "mock"

engine = try_drawthings() or mock()
print(json.dumps({"ok": True, "path": out_path, "engine": engine, "width": width, "height": height, "prompt": prompt[:120]}))
