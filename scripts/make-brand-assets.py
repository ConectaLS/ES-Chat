#!/usr/bin/env python3
"""Gera icon.png e splash.png do InstantBR (sem dependências externas)."""
from PIL import Image, ImageDraw

GREEN = (0, 168, 132, 255)   # #00a884
WHITE = (255, 255, 255, 255)
SS = 4  # supersampling


def bubble(draw, size, scale, cy_ratio=0.44, tail=True):
    """Desenha um balão de conversa centralizado em um canvas `size`."""
    c = size / 2
    w = size * 0.66 * scale
    h = size * 0.50 * scale
    cy = size * cy_ratio
    x0, x1 = c - w / 2, c + w / 2
    y0, y1 = cy - h / 2, cy + h / 2
    r = h * 0.30
    draw.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=WHITE)
    if tail:
        # Cauda curta e larga: cabe na zona segura do ícone adaptivo.
        draw.polygon(
            [
                (x0 + w * 0.10, y1 - r * 0.20),
                (x0 + w * 0.40, y1 - r * 0.20),
                (x0 + w * 0.13, y1 + h * 0.22),
            ],
            fill=WHITE,
        )
    # três pontos dentro do balão
    dot_r = h * 0.115
    dy = y0 + h / 2
    for i, dx in enumerate((-0.22, 0.0, 0.22)):
        cx = c + dx * w
        draw.ellipse(
            [cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=GREEN
        )


def make_icon(path, size=1024):
    big = size * SS
    img = Image.new("RGBA", (big, big), GREEN)
    d = ImageDraw.Draw(img)
    bubble(d, big, scale=0.92)
    img.resize((size, size), Image.LANCZOS).save(path)
    print("ok", path)


def make_splash(path, size=2048):
    big = size * SS
    img = Image.new("RGBA", (big, big), GREEN)
    d = ImageDraw.Draw(img)
    bubble(d, big, scale=0.64, cy_ratio=0.5, tail=True)
    img.resize((size, size), Image.LANCZOS).save(path)
    print("ok", path)


if __name__ == "__main__":
    make_icon("assets/icon.png")
    make_splash("assets/splash.png")
