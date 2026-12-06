"""把 docs/prototype/screens/*.png 拼成一张总览图，便于整体审阅。

用法（仓库根目录）：
    python scripts/build_prototype_overview.py

输出：docs/prototype/overview.png
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SCREENS = ROOT / "docs" / "prototype" / "screens"
OUT = ROOT / "docs" / "prototype" / "overview.png"

COLS, CELL_W, GAP, LABEL_H, PAD = 2, 600, 14, 26, 24
FONT_CANDIDATES = [
    Path(r"C:\Windows\Fonts\msyh.ttc"),
    Path(r"C:\Windows\Fonts\simhei.ttf"),
    Path(r"C:\Windows\Fonts\segoeui.ttf"),
]


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def main() -> None:
    shots = sorted(SCREENS.glob("P*.png"))
    if not shots:
        sys.exit("screens 目录下没有 P*.png，请先运行 build_prototype_screens.py。")

    cell_h = round(CELL_W * 900 / 1440)
    rows = (len(shots) + COLS - 1) // COLS
    width = COLS * CELL_W + (COLS + 1) * GAP
    height = rows * (cell_h + LABEL_H) + (rows + 1) * GAP

    sheet = Image.new("RGB", (width, height), "#e9eaee")
    draw = ImageDraw.Draw(sheet)
    font = load_font(15)

    for index, path in enumerate(shots):
        row, col = divmod(index, COLS)
        x = GAP + col * (CELL_W + GAP)
        y = GAP + row * (cell_h + LABEL_H + GAP)

        with Image.open(path) as im:
            thumb = im.convert("RGB").resize((CELL_W, cell_h), Image.LANCZOS)
        sheet.paste(thumb, (x, y))
        draw.rectangle([x, y, x + CELL_W - 1, y + cell_h - 1], outline="#c9ccd6")
        draw.text((x + 2, y + cell_h + 5), path.stem, fill="#3a3f4b", font=font)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(OUT, "PNG")
    print("总览图：%s  (%dx%d，%d 屏)" % (OUT, sheet.width, sheet.height, len(shots)))


if __name__ == "__main__":
    main()