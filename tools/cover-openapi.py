"""Draws the wall of lines of the OpenAPI article: one stroke per line of openapi.yaml.
Usage: python3 tools/cover-openapi.py <openapi.yaml> <lines.png> [--struct]   (needs Pillow)
--struct draws the lines of plansPostInput in white (cover.png, the first version of the picture)."""
import sys
from PIL import Image, ImageDraw

lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
COLS, CW, PITCH, H = 130, 20, 3, 2
rows = -(-len(lines) // COLS)
start = next(i for i, l in enumerate(lines) if l.strip() == "plansPostInput:")
depth = len(lines[start]) - len(lines[start].lstrip())
end = next(i for i in range(start + 1, len(lines)) if len(lines[i]) - len(lines[i].lstrip()) <= depth)

im = Image.new("P", (COLS * CW, rows * PITCH), 0)
im.putpalette([0x5B, 0xC5, 0xF4, 0x08, 0x72, 0xB9, 0xFF, 0xFF, 0xFF])
d = ImageDraw.Draw(im)
for i, l in enumerate(lines):
    text = l.lstrip()
    if not text:
        continue
    x, y = i // rows * CW, i % rows * PITCH
    x0 = x + min(9, (len(l) - len(text)) // 4)
    x1 = min(x + CW - 3, x0 + max(1, len(text) // 4))
    d.rectangle([x0, y, x1, y + H - 1], fill=2 if "--struct" in sys.argv and start <= i < end else 1)
im.save(sys.argv[2], transparency=0)
print(len(lines), "lines,", end - start, "in white, column", start // rows)
