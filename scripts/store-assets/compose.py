#!/usr/bin/env python3
"""把 raw/ 里的原始截图合成为商店素材（1280x800 截图、图标、宣传图块）。

用法：python scripts/store-assets/compose.py
依赖：Pillow、numpy
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "store-assets" / "raw"
OUT = ROOT / "store-assets"

FONT_REGULAR = r"C:\Windows\Fonts\msyh.ttc"
FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"

INK = (15, 23, 42)
MUTED = (100, 116, 139)
ACCENT = (37, 99, 235)

SCREENSHOTS = [
    ("screenshot-1-autofill.png", "06-autofill.png", "登录页自动填充", "多账号面板 · 一键切换"),
    ("screenshot-2-systems.png", "01-systems.png", "系统资产台账", "分组 · 环境 · 账号数"),
    ("screenshot-3-servers.png", "02-servers.png", "服务器清单", "生产 / 测试分组 · 一键连接"),
    ("screenshot-4-middlewares.png", "03-middlewares.png", "中间件连接信息", "14 种类型 · 一键复制"),
    ("screenshot-5-configs.png", "04-configs.png", "多环境配置", "项目 → 配置 → 字段"),
    ("screenshot-6-notes.png", "05-notes.png", "内置笔记", "Markdown 编辑 · 大纲 · 云端同步"),
]


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size)


def gradient(size: tuple[int, int], top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    t = ((xx / max(w - 1, 1)) * 0.55 + (yy / max(h - 1, 1)) * 0.45)[..., None]
    arr = np.array(top, dtype=np.float32) * (1 - t) + np.array(bottom, dtype=np.float32) * t
    return Image.fromarray(arr.astype(np.uint8), "RGB")


def add_glow(img: Image.Image, center: tuple[float, float], radius: float, color, strength: float) -> Image.Image:
    arr = np.asarray(img).astype(np.float32)
    h, w = arr.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.sqrt((xx - center[0]) ** 2 + (yy - center[1]) ** 2) / radius
    a = np.clip(1 - d, 0, 1) ** 2 * strength
    for i in range(3):
        arr[..., i] += (color[i] - arr[..., i]) * a
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def rounded_mask(size: tuple[int, int], radius: int, ss: int = 4) -> Image.Image:
    w, h = size
    mask = Image.new("L", (w * ss, h * ss), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w * ss - 1, h * ss - 1], radius=radius * ss, fill=255)
    return mask.resize((w, h), Image.LANCZOS)


def paste_rounded(canvas: Image.Image, img: Image.Image, pos: tuple[int, int], radius: int,
                  shadow: tuple[int, int] = (0, 14), blur: int = 26, opacity: int = 70) -> None:
    w, h = img.size
    if opacity > 0:
        layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ImageDraw.Draw(layer).rounded_rectangle(
            [pos[0] + shadow[0], pos[1] + shadow[1], pos[0] + shadow[0] + w, pos[1] + shadow[1] + h],
            radius=radius, fill=(15, 23, 42, opacity),
        )
        canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))
    canvas.paste(img, pos, rounded_mask((w, h), radius))


def text_center_y(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, f: ImageFont.FreeTypeFont, fill):
    draw.text(xy, text, font=f, fill=fill, anchor="lm")


def compose_screenshot(source: Path, target: Path, title: str, subtitle: str, mark: Image.Image) -> None:
    raw = Image.open(source).convert("RGB")
    canvas = Image.new("RGBA", (1280, 800), (255, 255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    # 顶部说明条：只用左侧标题，避免和界面自带的品牌头部重复
    draw.rectangle([0, 0, 1280, 79], fill=(247, 250, 252, 255))
    draw.line([(0, 79), (1280, 79)], fill=(226, 234, 244, 255), width=1)
    draw.rounded_rectangle([44, 30, 48, 50], radius=2, fill=(37, 99, 235, 255))

    title_font = font(19, bold=True)
    sub_font = font(14)
    draw.text((62, 40), title, font=title_font, fill=INK, anchor="lm")
    title_w = draw.textlength(title, font=title_font)
    draw.text((62 + title_w + 10, 41), "·", font=sub_font, fill=(148, 163, 184, 255), anchor="lm")
    draw.text((62 + title_w + 24, 41), subtitle, font=sub_font, fill=MUTED, anchor="lm")

    canvas.paste(raw, (0, 80))
    canvas.convert("RGB").save(target, "PNG", optimize=True)
    print("saved", target.relative_to(ROOT))


def build_icon(mark: Image.Image) -> None:
    icon = mark.resize((128, 128), Image.LANCZOS)
    icon.save(OUT / "icon-128.png", "PNG", optimize=True)
    print("saved", (OUT / "icon-128.png").relative_to(ROOT))


def build_promo_small(mark: Image.Image) -> None:
    size = (440, 280)
    canvas = gradient(size, (23, 37, 84), (14, 165, 233)).convert("RGBA")
    canvas = add_glow(canvas, (40, 20), 320, (96, 165, 250), 0.55).convert("RGBA")
    draw = ImageDraw.Draw(canvas)

    logo = mark.resize((56, 56), Image.LANCZOS)
    paste_rounded(canvas, logo, (32, 30), 14, shadow=(0, 8), blur=14, opacity=60)

    draw.text((32, 96), "Dock", font=font(42, bold=True), fill=(255, 255, 255, 255))
    draw.text((34, 152), "内部系统 · 账号 · 服务器 · 中间件", font=font(14), fill=(219, 234, 254, 255))

    chips = ["登录自动填充", "分组管理", "云端同步"]
    chip_font = font(12)
    boxes: list[tuple[int, int, int, str]] = []
    x = 34
    for text in chips:
        w = int(draw.textlength(text, font=chip_font)) + 22
        boxes.append((x, x + w, 211, text))
        x += w + 8

    # 半透明胶囊需要先画在独立图层上，再整体合成，否则 RGBA 填充会直接覆盖底色
    overlay = Image.new("RGBA", size, (0, 0, 0, 0))
    overlay_draw = ImageDraw.Draw(overlay)
    for left, right, center_y, _text in boxes:
        overlay_draw.rounded_rectangle(
            [left, center_y - 14, right, center_y + 14], radius=14,
            fill=(255, 255, 255, 38), outline=(255, 255, 255, 80), width=1,
        )
    canvas.alpha_composite(overlay)

    for left, right, center_y, text in boxes:
        draw.text(((left + right) / 2, center_y), text, font=chip_font, fill=(255, 255, 255, 240), anchor="mm")

    draw.text((408, 246), "Chrome / Edge 扩展", font=font(11), fill=(219, 234, 254, 190), anchor="rs")

    canvas.convert("RGB").save(OUT / "promo-small-440x280.png", "PNG", optimize=True)
    print("saved", (OUT / "promo-small-440x280.png").relative_to(ROOT))


def build_promo_large(mark: Image.Image) -> None:
    size = (1400, 560)
    canvas = gradient(size, (15, 23, 42), (29, 78, 216)).convert("RGBA")
    canvas = add_glow(canvas, (180, 80), 620, (56, 189, 248), 0.5).convert("RGBA")
    draw = ImageDraw.Draw(canvas)

    logo = mark.resize((72, 72), Image.LANCZOS)
    paste_rounded(canvas, logo, (96, 84), 18, shadow=(0, 10), blur=18, opacity=70)

    draw.text((96, 182), "Dock", font=font(62, bold=True), fill=(255, 255, 255, 255))
    draw.text((98, 266), "内部系统资产与凭据，一个扩展管到底", font=font(24), fill=(219, 234, 254, 255))

    features = [
        "登录页自动填充，多账号一键切换",
        "系统 / 服务器 / 中间件 / 配置统一台账",
        "AES-256 加密存储，支持云端同步与笔记",
    ]
    y = 336
    for line in features:
        draw.ellipse([100, y - 4, 108, y + 4], fill=(125, 211, 252, 255))
        draw.text((122, y - 12), line, font=font(18), fill=(226, 238, 254, 235))
        y += 44

    dashboard = Image.open(RAW / "01-systems.png").convert("RGB")
    shot = dashboard.resize((794, 446), Image.LANCZOS)
    paste_rounded(canvas, shot, (552, 62), 14, shadow=(0, 20), blur=34, opacity=110)

    canvas.convert("RGB").save(OUT / "promo-large-1400x560.png", "PNG", optimize=True)
    print("saved", (OUT / "promo-large-1400x560.png").relative_to(ROOT))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    mark = Image.open(RAW / "icon-512.png").convert("RGBA")

    build_icon(mark)
    for target_name, source_name, title, subtitle in SCREENSHOTS:
        compose_screenshot(RAW / source_name, OUT / target_name, title, subtitle, mark)
    build_promo_small(mark)
    build_promo_large(mark)

    rect_path = RAW / "panel-rect.json"
    if rect_path.exists():
        print("panel rect:", json.loads(rect_path.read_text(encoding="utf-8")))


if __name__ == "__main__":
    main()
