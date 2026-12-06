"""把 docs/prototype/src/P*.html 渲染成 2 倍像素的 PNG。

用法（仓库根目录）：
    python scripts/build_prototype_screens.py            # 只跑有改动的
    python scripts/build_prototype_screens.py --force    # 全部重截

依赖：Edge 或 Chrome、Pillow。设计稿统一 1440x900，2 倍导出为 2880x1800，
放进 Word 后放大到 A4 版心仍清晰。
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "docs" / "prototype" / "src"
OUT_DIR = ROOT / "docs" / "prototype" / "screens"

WIDTH, HEIGHT, SCALE = 1440, 900, 2

BROWSERS = [
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
]


def find_browser() -> Path:
    for candidate in BROWSERS:
        if candidate.exists():
            return candidate
    sys.exit("找不到 Edge 或 Chrome，无法截图。")


def shoot(browser: Path, html: Path, png: Path) -> None:
    with tempfile.TemporaryDirectory(prefix="lf-shot-") as profile:
        cmd = [
            str(browser),
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--force-device-scale-factor=%d" % SCALE,
            "--window-size=%d,%d" % (WIDTH, HEIGHT),
            "--user-data-dir=%s" % profile,
            "--screenshot=%s" % png,
            html.resolve().as_uri(),
        ]
        subprocess.run(cmd, check=True, capture_output=True, timeout=120)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="忽略时间戳，全部重截")
    args = parser.parse_args()

    browser = find_browser()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    pages = sorted(SRC_DIR.glob("P*.html"))
    if not pages:
        sys.exit("docs/prototype/src 下没有 P*.html。")

    built = skipped = 0
    for html in pages:
        png = OUT_DIR / (html.stem + ".png")
        fresh = png.exists() and png.stat().st_mtime >= html.stat().st_mtime
        if fresh and not args.force:
            skipped += 1
            continue

        shoot(browser, html, png)

        with Image.open(png) as im:
            size = im.size
        want = (WIDTH * SCALE, HEIGHT * SCALE)
        flag = "ok" if size == want else "尺寸异常，期望 %s" % (want,)
        print("%-34s %sx%s  %s" % (png.name, size[0], size[1], flag))
        built += 1

    print("\n生成 %d 张，跳过 %d 张（未改动）。输出目录：%s" % (built, skipped, OUT_DIR))


if __name__ == "__main__":
    main()