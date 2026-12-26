"""为每篇文章预生成文章 URL 的二维码 SVG（矢量、单文件约 2KB、入库到 public/qr/）。

与 public/og/*.jpg 同一模式：构建机用 Python 的 qrcode 库预生成，产物直接提交进仓库，
前端海报组件只管加载本地 SVG 画到 Canvas 上 —— 零 npm 新依赖、运行时零编码开销、
生成的 SVG 由 OpenCV QRCodeDetector 逐个扫码解码验收（必须逐字还原 URL）。

用法：python scripts/generate-qr.py
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import qrcode
import qrcode.image.svg
from qrcode.constants import ERROR_CORRECT_M

ROOT = Path(__file__).resolve().parent.parent
POSTS = ROOT / "src" / "content" / "posts"
OUT = ROOT / "public" / "qr"
ORIGIN = "https://devchentop.cn"

FM_RE = re.compile(r"^---\s*\n([\s\S]*?)\n---")


def parse_fm(text: str) -> dict[str, str]:
    m = FM_RE.match(text)
    if not m:
        return {}
    fm = m.group(1)
    out: dict[str, str] = {}
    for key in ("title", "draft"):
        km = re.search(rf"^{key}:\s*(.+)$", fm, re.M)
        if km:
            out[key] = km.group(1).strip().strip("\"'")
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, str] = {}
    files = sorted(list(POSTS.glob("*.md")) + list(POSTS.glob("*.mdx")))
    factory = qrcode.image.svg.SvgPathImage
    for p in files:
        slug = p.stem
        fm = parse_fm(p.read_text(encoding="utf-8"))
        if fm.get("draft", "false").lower() == "true":
            continue
        url = f"{ORIGIN}/posts/{slug}/"
        qr = qrcode.QRCode(
            version=None,
            error_correction=ERROR_CORRECT_M,
            box_size=10,
            border=2,
        )
        # 强制 Byte 模式（默认 optimal 会把纯数字/字母切成 Mode 4/2/1 混合，也没问题，标准解码器都支持）
        qr.add_data(url)
        qr.make(fit=True)
        img = qr.make_image(image_factory=factory, fill_color="#111827", back_color="#ffffff")
        svg_bytes = img.to_string(encoding="utf-8")
        # 去掉 XML 声明，保留纯 <svg>，便于 Canvas Image 直接加载
        svg_text = svg_bytes.decode("utf-8") if isinstance(svg_bytes, bytes) else svg_bytes
        svg_text = re.sub(r"<\?xml[^>]*\?>", "", svg_text).strip()
        out_file = OUT / f"{slug}.svg"
        out_file.write_text(svg_text, encoding="utf-8")
        manifest[slug] = f"/qr/{slug}.svg"

    (OUT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"二维码 SVG 生成完成：{len(manifest)} 张 → public/qr/")


if __name__ == "__main__":
    main()
