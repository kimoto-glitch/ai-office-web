"""AI 비서실 앱 아이콘 생성 (Pillow).

실행: python make_icons.py
결과: icon-192.png / icon-512.png / icon-maskable-512.png
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent
SUPERSAMPLE = 4  # 1024 → 192/512 다운스케일로 가장자리를 깔끔하게

TOP = (37, 99, 235)     # #2563EB
BOTTOM = (56, 189, 248)  # #38BDF8
BLUE = (37, 99, 235)


def vertical_gradient(size: int, top: tuple, bottom: tuple) -> Image.Image:
    base = Image.new("RGB", (1, size))
    pixels = base.load()
    for y in range(size):
        t = y / max(1, size - 1)
        pixels[0, y] = (
            round(top[0] + (bottom[0] - top[0]) * t),
            round(top[1] + (bottom[1] - top[1]) * t),
            round(top[2] + (bottom[2] - top[2]) * t),
        )
    return base.resize((size, size), Image.BILINEAR)


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def star(draw: ImageDraw.ImageDraw, center: tuple, radius: float, fill) -> None:
    cx, cy = center
    points = []
    for index in range(8):
        angle_radius = radius if index % 2 == 0 else radius * 0.34
        import math

        angle = math.pi / 2 * (index / 2) - math.pi / 2
        points.append((cx + angle_radius * math.cos(angle), cy + angle_radius * math.sin(angle)))
    draw.polygon(points, fill=fill)


def build(size: int, maskable: bool = False) -> Image.Image:
    s = size * SUPERSAMPLE
    canvas = vertical_gradient(s, TOP, BOTTOM).convert("RGBA")

    # 위쪽에 은은한 하이라이트
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse((-s * 0.25, -s * 0.55, s * 1.05, s * 0.45), fill=(255, 255, 255, 46))
    glow = glow.filter(ImageFilter.GaussianBlur(s * 0.03))
    canvas = Image.alpha_composite(canvas, glow)

    draw = ImageDraw.Draw(canvas)
    scale = 0.78 if maskable else 1.0  # maskable 은 안전 영역 안으로 줄인다

    # 말풍선 (둥근 사각형 + 꼬리)
    bw, bh = s * 0.52 * scale, s * 0.38 * scale
    bx, by = s * 0.5 - bw / 2, s * 0.47 - bh / 2
    radius = bh * 0.34
    draw.rounded_rectangle((bx, by, bx + bw, by + bh), radius=radius, fill=(255, 255, 255, 255))

    tail_w = bw * 0.16
    tail_h = bh * 0.26
    tail_x = bx + bw * 0.20
    tail_y = by + bh - bh * 0.06
    draw.polygon(
        [
            (tail_x, tail_y),
            (tail_x + tail_w, tail_y),
            (tail_x + tail_w * 0.45, tail_y + tail_h),
        ],
        fill=(255, 255, 255, 255),
    )

    # 점 3개
    dot_r = bh * 0.085
    gap = bw * 0.17
    cy = by + bh / 2
    for index in (-1, 0, 1):
        cx = bx + bw / 2 + index * gap
        draw.ellipse((cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r), fill=BLUE + (255,))

    # 반짝임
    star(draw, (s * (0.74 if not maskable else 0.70), s * (0.30 if not maskable else 0.34)), s * 0.055, (255, 255, 255, 235))
    star(draw, (s * (0.80 if not maskable else 0.75), s * (0.42 if not maskable else 0.43)), s * 0.028, (255, 255, 255, 190))

    if not maskable:
        canvas.putalpha(rounded_mask(s, int(s * 0.225)))

    return canvas.resize((size, size), Image.LANCZOS)


def main() -> None:
    build(192).save(OUT / "icon-192.png")
    build(512).save(OUT / "icon-512.png")
    build(512, maskable=True).save(OUT / "icon-maskable-512.png")
    for name in ("icon-192.png", "icon-512.png", "icon-maskable-512.png"):
        with Image.open(OUT / name) as image:
            print(name, image.size, image.mode)


if __name__ == "__main__":
    main()
