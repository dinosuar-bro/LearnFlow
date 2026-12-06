#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Generate LearnFlow requirements diagrams (SVG) and render them to PNG.

The DFDs are laid out explicitly so that data stores, external entities and
flows remain readable at print size. The ER overview is rendered with Mermaid
from a checked-in .mmd source, then trimmed to content.
"""

from __future__ import annotations

import html
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "requirements" / "diagrams"
ASSETS = ROOT / "docs" / "requirements" / "assets"
CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]
CHROME = next((path for path in CHROME_CANDIDATES if path.exists()), CHROME_CANDIDATES[0])
MERMAID_CDN = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"
MERMAID = ASSETS / "mermaid.min.js"

INK = "#1f2937"
MUTED = "#475569"
LINE = "#64748b"
PROCESS_FILL = "#fff7e6"
PROCESS_STROKE = "#d97706"
ENTITY_FILL = "#eef4ff"
ENTITY_STROKE = "#2f6fed"
EXTERNAL_FILL = "#ecfdf5"
EXTERNAL_STROKE = "#059669"
STORE_FILL = "#f8fafc"
STORE_STROKE = "#475569"
FONT = "Microsoft YaHei, Segoe UI, sans-serif"


def esc(value: str) -> str:
    return html.escape(value, quote=True)


def text_width(value: str, size: float) -> float:
    """Approximate rendered width; CJK glyphs are full-width."""
    width = 0.0
    for ch in value:
        if ord(ch) > 0x2E80:
            width += size
        elif ch in "ilI.,:;'| ":
            width += size * 0.34
        else:
            width += size * 0.57
    return width


def svg_text(x, y, value, size=13, weight=400, color=INK, anchor="middle"):
    return (
        f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" '
        f'fill="{color}" text-anchor="{anchor}" font-family="{FONT}">{esc(value)}</text>'
    )


def multiline_text(cx, cy, lines, size=13, weight=400, color=INK, line_gap=1.25):
    if isinstance(lines, str):
        lines = [lines]
    total = (len(lines) - 1) * size * line_gap
    first = cy - total / 2 + size * 0.35
    out = []
    for i, line in enumerate(lines):
        out.append(svg_text(cx, first + i * size * line_gap, line, size, weight, color))
    return "".join(out)


def label(cx, cy, lines, size=12.5, color=MUTED, pad_x=5, pad_y=3):
    if isinstance(lines, str):
        lines = [lines]
    widths = [text_width(line, size) for line in lines]
    width = max(widths) + pad_x * 2
    height = len(lines) * size * 1.22 + pad_y * 2
    x = cx - width / 2
    y = cy - height / 2
    out = [
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{width:.1f}" height="{height:.1f}" '
        f'rx="4" fill="#ffffff" fill-opacity="0.94"/>'
    ]
    first = cy - (len(lines) - 1) * size * 0.61 + size * 0.35
    for i, line in enumerate(lines):
        out.append(svg_text(cx, first + i * size * 1.22, line, size, 400, color))
    return "".join(out)


def rounded_polyline(points, radius=10):
    """Orthogonal polyline with rounded elbows, preserving the first/last points."""
    if len(points) < 2:
        return ""
    d = [f"M {points[0][0]} {points[0][1]}"]
    for i in range(1, len(points) - 1):
        x0, y0 = points[i - 1]
        x1, y1 = points[i]
        x2, y2 = points[i + 1]
        d.append(f"L {x1} {y1}")
        # Small rounding is achieved via a quadratic at the corner.
        if (x0 == x1 and y1 == y2) or (y0 == y1 and x1 == x2):
            continue
        d.append(f"Q {x1} {y1} {x2} {y2}")
    d.append(f"L {points[-1][0]} {points[-1][1]}")
    return " ".join(d)


def flow(points, label_text=None, label_at=None, color=LINE, dashed=False, both=False):
    points = [tuple(p) for p in points]
    d = rounded_polyline(points)
    dash = ' stroke-dasharray="7 6"' if dashed else ""
    start = ' marker-start="url(#arrow-start)"' if both else ""
    out = [
        f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.7" '
        f'stroke-linejoin="round" stroke-linecap="round" marker-end="url(#arrow)"{start}{dash}/>'
    ]
    if label_text and label_at:
        out.append(label(label_at[0], label_at[1], label_text, color="#334155"))
    return "".join(out)


def process(x, y, w, h, number, title, note=None):
    accent = "#b45309"
    out = [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{PROCESS_FILL}" '
        f'stroke="{PROCESS_STROKE}" stroke-width="1.8"/>',
        f'<rect x="{x}" y="{y}" width="7" height="{h}" rx="3" fill="{PROCESS_STROKE}"/>',
    ]
    title_y = y + h / 2 - (6 if note else 0)
    out.append(svg_text(x + w / 2 + 4, title_y + 4, f"{number}  {title}", 15.5, 600, "#7c2d12"))
    if note:
        out.append(svg_text(x + w / 2 + 4, y + h / 2 + 24, note, 11.5, 400, accent))
    return "".join(out)


def external(x, y, w, h, title, subtitle="外部实体"):
    out = [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="7" fill="{EXTERNAL_FILL}" '
        f'stroke="{EXTERNAL_STROKE}" stroke-width="1.8"/>',
        f'<line x1="{x}" y1="{y + 27}" x2="{x + w}" y2="{y + 27}" stroke="{EXTERNAL_STROKE}" stroke-opacity="0.45"/>',
        svg_text(x + w / 2, y + 19, subtitle, 10.5, 500, "#047857"),
    ]
    out.append(multiline_text(x + w / 2, y + h / 2 + 12, title, 15, 600, "#064e3b", 1.15))
    return "".join(out)


def store(x, y, w, h, sid, title, note=None):
    out = [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="3" fill="{STORE_FILL}" '
        f'stroke="none"/>',
        f'<path d="M {x} {y} H {x + w} M {x} {y + h} H {x + w} M {x} {y} V {y + h} '
        f'M {x + 54} {y} V {y + h}" fill="none" stroke="{STORE_STROKE}" stroke-width="1.8"/>',
        svg_text(x + 27, y + h / 2 + 6, sid, 14, 700, "#0f172a"),
    ]
    title_y = y + h / 2 - (6 if note else 0)
    out.append(svg_text(x + 54 + (w - 54) / 2, title_y + 6, title, 14.5, 600, "#0f172a"))
    if note:
        out.append(svg_text(x + 54 + (w - 54) / 2, y + h / 2 + 25, note, 10.5, 400, MUTED))
    return "".join(out)


def note_box(x, y, w, h, lines, fill="#fffbeb", stroke="#d97706", title=None):
    out = [
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{fill}" '
        f'stroke="{stroke}" stroke-width="1.2" stroke-dasharray="5 4"/>'
    ]
    if title:
        out.append(svg_text(x + 14, y + 24, title, 12.5, 700, "#92400e", "start"))
        out.append(multiline_text(x + w / 2, y + 24 + (h - 24) / 2, lines, 11.5, 400, "#78350f", 1.3))
    else:
        out.append(multiline_text(x + w / 2, y + h / 2, lines, 11.5, 400, "#78350f", 1.3))
    return "".join(out)


def legend(x, y, items):
    out = [
        f'<rect x="{x - 14}" y="{y - 22}" width="720" height="78" rx="8" fill="#ffffff" '
        f'stroke="#e2e8f0"/>',
        svg_text(x, y, "图例", 12, 700, MUTED, "start"),
    ]
    cx = x + 48
    # process
    out.append(f'<rect x="{cx}" y="{y - 14}" width="46" height="24" rx="5" fill="{PROCESS_FILL}" stroke="{PROCESS_STROKE}"/>')
    out.append(svg_text(cx + 23, y + 3, "处理", 11, 400, "#7c2d12"))
    cx += 92
    out.append(f'<rect x="{cx}" y="{y - 14}" width="46" height="24" rx="3" fill="{EXTERNAL_FILL}" stroke="{EXTERNAL_STROKE}"/>')
    out.append(svg_text(cx + 23, y + 3, "外部", 11, 400, "#064e3b"))
    cx += 92
    out.append(f'<path d="M {cx} {y - 14} H {cx + 46} M {cx} {y + 10} H {cx + 46} M {cx} {y - 14} V {y + 10} M {cx + 18} {y - 14} V {y + 10}" fill="none" stroke="{STORE_STROKE}" stroke-width="1.5"/>')
    out.append(svg_text(cx + 58, y + 4, "存储", 11, 400, "#0f172a", "start"))
    cx += 112
    out.append(f'<path d="M {cx} {y} H {cx + 42}" stroke="{LINE}" stroke-width="1.6" marker-end="url(#arrow)"/>')
    out.append(svg_text(cx + 50, y + 4, "数据流", 11, 400, MUTED, "start"))
    return "".join(out)


def svg_document(width, height, body, title):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-label="{esc(title)}">
<title>{esc(title)}</title>
<defs>
  <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">
    <path d="M 0 0 L 10 5 L 0 10 z" fill="{LINE}"/>
  </marker>
  <marker id="arrow-start" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto">
    <path d="M 10 0 L 0 5 L 10 10 z" fill="{LINE}"/>
  </marker>
</defs>
<rect width="100%" height="100%" fill="#ffffff"/>
{body}
</svg>'''


def build_context():
    w, h = 1320, 800
    body = []
    body.append(svg_text(60, 54, "LearnFlow 上下文数据流图（Level 0）", 18, 700, INK, "start"))
    body.append(svg_text(60, 78, "系统边界：一个学生用户 + ASR/LLM 两类外部能力；不包含支付、协作与实时流式转写。", 12.5, 400, MUTED, "start"))
    body.append(external(90, 320, 210, 100, "学生", "外部实体"))
    # central process
    body.append(f'<circle cx="660" cy="420" r="132" fill="{PROCESS_FILL}" stroke="{PROCESS_STROKE}" stroke-width="2.2"/>')
    body.append(svg_text(660, 390, "0", 18, 700, "#b45309"))
    body.append(svg_text(660, 422, "LearnFlow", 23, 700, "#7c2d12"))
    body.append(svg_text(660, 452, "学习流系统", 15, 500, "#7c2d12"))
    body.append(external(1060, 150, 210, 95, "ASR 服务", "外部系统"))
    body.append(external(1060, 590, 210, 95, "LLM 服务", "外部系统"))
    body.append(flow([(300, 360), (470, 360), (470, 390)], ["音频、标题、", "编辑/勾选/复习指令"], (385, 330)))
    body.append(flow([(470, 465), (300, 465)], ["处理状态、转写、", "知识点/待办/卡片"], (385, 510)))
    body.append(flow([(770, 335), (930, 335), (930, 198), (1060, 198)], ["音频、转写参数"], (985, 180)))
    body.append(flow([(1060, 245), (985, 245), (985, 300), (790, 300)], ["转写文本、时间分段"], (1000, 290)))
    body.append(flow([(775, 500), (940, 500), (940, 638), (1060, 638)], ["转写文本、抽取指令"], (990, 485)))
    body.append(flow([(1060, 680), (940, 680), (940, 575), (790, 575)], ["结构化结果 JSON"], (1005, 705)))
    body.append(legend(90, 730, []))
    return svg_document(w, h, "".join(body), "LearnFlow 上下文数据流图")


def build_level1():
    w, h = 1800, 1080
    body = []
    body.append(svg_text(50, 44, "LearnFlow 0 层数据流图（Level 1）", 18, 700, INK, "start"))
    body.append(svg_text(50, 68, "四个处理过程覆盖上传建档、转写编排、结构化抽取、学习内容管理；D2 同时承载转写全文与时间分段。", 12.5, 400, MUTED, "start"))
    pts = [
        (250, 150, 240, 110, "1", "上传与建档"),
        (610, 150, 240, 110, "2", "转写编排"),
        (970, 150, 240, 110, "3", "结构化抽取"),
        (560, 790, 860, 110, "4", "学习内容管理"),
    ]
    for p in pts:
        if p[4] == "4":
            body.append(process(*p, note="查询 · 定位播放 · 编辑 · 勾选 · 复习"))
        else:
            body.append(process(*p))
    body.append(external(60, 800, 210, 100, "学生", "外部实体"))
    body.append(external(1470, 60, 240, 90, "ASR 服务", "外部系统"))
    body.append(external(1470, 260, 240, 90, "LLM 服务", "外部系统"))
    stores = [
        (150, 540, 200, 80, "D1", "录音记录"),
        (390, 540, 200, 80, "D2", "音频文件"),
        (630, 540, 200, 80, "D3", "转写与分段"),
        (880, 540, 200, 80, "D4", "知识点"),
        (1120, 540, 200, 80, "D5", "待办"),
        (1360, 540, 200, 80, "D6", "复习卡片"),
    ]
    for s in stores:
        body.append(store(*s))
    # P1 -> stores / P2
    body.append(flow([(330, 260), (330, 540)], "新建记录", (338, 400)))
    body.append(flow([(450, 260), (450, 540)], "音频落盘", (458, 445)))
    body.append(flow([(490, 205), (610, 205)], "转写任务", (550, 188)))
    body.append(flow([(850, 205), (970, 205)], "转写完成", (910, 188)))
    # student / P1
    body.append(flow([(100, 800), (100, 205), (250, 205)], ["音频、标题"], (150, 330)))
    # P2 D3, ASR
    body.append(flow([(780, 260), (780, 540)], ["全文、分段"], (793, 390)))
    body.append(flow([(800, 150), (800, 105), (1470, 105)], ["音频、参数"], (1150, 88)))
    body.append(flow([(1710, 120), (1755, 120), (1755, 440), (730, 440), (730, 260)], ["转写文本、分段"], (1000, 426)))
    # P2 -> D1 status
    body.append(flow([(610, 230), (580, 230), (580, 410), (380, 410), (350, 410), (350, 540)], ["更新状态"], (480, 397)))
    # P2 reads audio D2
    body.append(flow([(550, 540), (550, 470), (660, 470), (660, 260)], ["读取音频"], (606, 456)))
    # P3 -> LLM
    body.append(flow([(1210, 195), (1420, 195), (1420, 305), (1470, 305)], ["文本、提示"], (1305, 180)))
    body.append(flow([(1470, 330), (1380, 330), (1380, 430), (1090, 430), (1090, 260)], ["结构化 JSON"], (1235, 416)))
    # P3 -> D4/D5/D6
    body.append(flow([(1000, 260), (1000, 540)], ["知识点"], (1012, 390)))
    body.append(flow([(1060, 260), (1060, 460), (1220, 460), (1220, 540)], ["待办"], (1145, 447)))
    body.append(flow([(1120, 260), (1120, 480), (1460, 480), (1460, 540)], ["复习卡片"], (1290, 497)))
    # P3 reads D3
    body.append(flow([(830, 580), (880, 580), (880, 500), (940, 500), (940, 260)], ["读取转写"], (860, 520)))
    # P3 -> P4
    body.append(flow([(1210, 235), (1330, 235), (1330, 790)], ["结构化完成"], (1345, 380)))
    # P4 <-> stores
    body.append(flow([(250, 620), (250, 660), (570, 660), (570, 790)], ["读取录音"], (395, 647)))
    body.append(flow([(540, 620), (540, 790)], ["音频流"], (554, 700)))
    body.append(flow([(700, 620), (700, 790)], ["读取转写"], (712, 710)))
    body.append(flow([(950, 790), (950, 620)], ["读取 / 编辑"], (962, 710), both=True))
    body.append(flow([(1150, 790), (1150, 620)], ["读取 / 勾选"], (1162, 710), both=True))
    body.append(flow([(1350, 790), (1350, 620)], ["读取 / 复习"], (1362, 710), both=True))
    # P4 <-> student
    body.append(flow([(270, 825), (560, 825)], ["查询、编辑、勾选、复习"], (410, 808)))
    body.append(flow([(560, 875), (270, 875)], ["内容、状态"], (410, 894)))
    body.append(legend(60, 1000, []))
    return svg_document(w, h, "".join(body), "LearnFlow 0 层数据流图")


def build_level2_transcribe():
    w, h = 1540, 1060
    body = []
    body.append(external(70, 42, 250, 58, "1 上传与建档", "父过程"))
    body.append(external(1150, 600, 250, 58, "3 结构化抽取", "后续过程"))
    procs = [
        (190, 150, 230, 95, "2.1", "载入任务与校验"),
        (520, 150, 230, 95, "2.2", "调用 ASR"),
        (850, 150, 230, 95, "2.3", "结果校验与分段"),
        (850, 430, 230, 95, "2.4", "持久化与状态推进"),
        (520, 430, 230, 95, "2.5", "失败处理与重试"),
    ]
    for p in procs:
        body.append(process(*p))
    body.append(external(1120, 150, 230, 90, "ASR 服务", "外部系统"))
    for s in [
        (120, 760, 190, 80, "D1", "录音记录"),
        (340, 760, 190, 80, "D2", "音频文件"),
        (560, 760, 190, 80, "D3", "转写与分段"),
    ]:
        body.append(store(*s))
    body.append(flow([(190, 100), (190, 150)], ["转写任务"], (202, 118)))
    body.append(flow([(300, 760), (300, 245)], ["读取任务/状态"], (314, 575)))
    body.append(flow([(390, 760), (390, 710), (370, 710), (370, 245)], ["读取音频"], (410, 696)))
    body.append(flow([(420, 197), (520, 197)], ["音频流、语言、超时"], (470, 180)))
    body.append(flow([(635, 150), (635, 115), (1235, 115), (1235, 150)], ["音频、参数"], (940, 103)))
    body.append(flow([(1235, 240), (1235, 285), (700, 285), (700, 245)], ["转写文本/错误"], (975, 272)))
    body.append(flow([(750, 197), (850, 197)], ["原始响应"], (800, 180)))
    body.append(flow([(965, 245), (965, 430)], ["标准化结果"], (977, 350)))
    body.append(flow([(920, 245), (920, 360), (700, 360), (700, 430)], ["解析/校验失败"], (808, 347)))
    body.append(flow([(620, 245), (620, 430)], ["超时/异常"], (632, 340)))
    body.append(flow([(900, 525), (900, 600), (650, 600), (650, 760)], ["全文、分段"], (770, 587)))
    body.append(flow([(800, 525), (800, 650), (215, 650), (215, 760)], ["状态、错误码"], (500, 637)))
    body.append(flow([(1020, 525), (1020, 630), (1150, 630)], ["转写完成"], (1090, 617)))
    body.append(flow([(760, 477), (850, 477)], ["失败/重试结果"], (805, 460)))
    body.append(flow([(520, 465), (480, 465), (480, 220), (520, 220)], ["重试（≤3 次）"], (455, 340)))
    body.append(note_box(1110, 470, 260, 100, ["2.4 在同一事务内", "写 D3 并推进状态；", "失败时保留旧结果。"], title="事务边界"))
    body.append(legend(70, 900, []))
    title = svg_text(50, 44, "过程 2「转写编排」分解图（Level 2）", 18, 700, INK, "start")
    subtitle = svg_text(50, 68, "任务状态、ASR 调用、分段标准化、持久化与失败重试在同一编排过程中闭环。", 12.5, 400, MUTED, "start")
    return svg_document(w, h, title + subtitle + '<g transform="translate(0,55)">' + "".join(body) + "</g>", "LearnFlow 过程 2 分解数据流图")


def build_level2_structure():
    w, h = 1600, 1030
    body = []
    body.append(external(70, 42, 230, 58, "2 转写编排", "前序过程"))
    body.append(external(1340, 42, 210, 58, "4 学习内容管理", "后续过程"))
    procs = [
        (180, 150, 240, 95, "3.1", "组装抽取上下文"),
        (520, 150, 230, 95, "3.2", "调用 LLM"),
        (850, 150, 230, 95, "3.3", "解析与 Schema 校验"),
        (850, 440, 230, 95, "3.4", "去重与归一化"),
        (1180, 440, 250, 95, "3.5", "事务入库与状态推进"),
    ]
    for p in procs:
        body.append(process(*p))
    body.append(external(1120, 150, 230, 90, "LLM 服务", "外部系统"))
    for s in [
        (110, 760, 210, 80, "D3", "转写与分段"),
        (370, 760, 190, 80, "D4", "知识点"),
        (600, 760, 190, 80, "D5", "待办"),
        (830, 760, 190, 80, "D6", "复习卡片"),
        (1060, 760, 200, 80, "D1", "录音记录"),
    ]:
        body.append(store(*s))
    body.append(flow([(180, 100), (180, 150)], ["转写完成"], (194, 118)))
    body.append(flow([(215, 760), (215, 710), (240, 710), (240, 245)], ["读取转写/分段"], (275, 640)))
    body.append(flow([(420, 197), (520, 197)], ["上下文、提示模板"], (470, 180)))
    body.append(flow([(635, 150), (635, 115), (1235, 115), (1235, 150)], ["上下文、抽取指令"], (930, 103)))
    body.append(flow([(1235, 240), (1235, 275), (700, 275), (700, 245)], ["JSON/错误"], (975, 262)))
    body.append(flow([(750, 197), (850, 197)], ["原始 JSON"], (800, 180)))
    body.append(flow([(950, 245), (950, 440)], ["实体草稿"], (962, 340)))
    body.append(flow([(1010, 245), (1010, 390), (1315, 390), (1315, 440)], ["Schema 错误"], (1150, 377)))
    body.append(flow([(1080, 487), (1180, 487)], ["去重后实体集合"], (1130, 470)))
    body.append(flow([(1380, 535), (1380, 750), (1160, 750), (1160, 760)], ["状态、失败原因"], (1265, 737)))
    body.append(flow([(1200, 535), (1200, 700), (470, 700), (470, 760)], ["知识点"], (820, 687)))
    body.append(flow([(1260, 535), (1260, 720), (700, 720), (700, 760)], ["待办"], (980, 707)))
    body.append(flow([(1320, 535), (1320, 740), (930, 740), (930, 760)], ["复习卡片"], (1110, 727)))
    body.append(flow([(1430, 460), (1490, 460), (1490, 100)], ["结构化完成"], (1502, 300)))
    body.append(legend(70, 900, []))
    title = svg_text(50, 44, "过程 3「结构化抽取」分解图（Level 2）", 18, 700, INK, "start")
    subtitle = svg_text(50, 68, "上下文组装、LLM 调用、Schema 校验、去重归一化与事务入库分离，保证失败不产生半成品。", 12.5, 400, MUTED, "start")
    return svg_document(w, h, title + subtitle + '<g transform="translate(0,55)">' + "".join(body) + "</g>", "LearnFlow 过程 3 分解数据流图")


ER_SOURCE = r'''erDiagram
    录音记录 ||--o| 转写 : "1:0..1 拥有"
    转写 ||--o{ 转写分段 : "1:N 切分"
    录音记录 ||--o{ 知识点 : "1:N 产出"
    录音记录 ||--o{ 待办 : "1:N 产出"
    录音记录 ||--o{ 复习卡片 : "1:N 产出"
    转写分段 o|--o{ 知识点 : "0..1:N 来源"
    知识点 o|--o{ 待办 : "0..1:N 衍生"
    知识点 o|--o{ 复习卡片 : "0..1:N 衍生"

    录音记录 {
        string id PK "主键"
        string title "标题"
        string status "处理状态"
        datetime created_at "创建时间"
    }
    转写 {
        string id PK "主键"
        string recording_id FK "所属录音"
        text full_text "转写全文"
        string language "识别语言"
    }
    转写分段 {
        string id PK "主键"
        string transcript_id FK "所属转写"
        int seq_no "段序号"
        int start_ms "开始毫秒"
        int end_ms "结束毫秒"
        text text "分段文本"
    }
    知识点 {
        string id PK "主键"
        string recording_id FK "所属录音"
        string source_segment_id FK "来源分段"
        string title "标题"
        text content "内容"
    }
    待办 {
        string id PK "主键"
        string recording_id FK "所属录音"
        string source_knowledge_point_id FK "来源知识点"
        string title "标题"
        string status "状态"
    }
    复习卡片 {
        string id PK "主键"
        string recording_id FK "所属录音"
        string source_knowledge_point_id FK "来源知识点"
        text front "正面问题"
        string review_state "掌握状态"
    }
'''


def ensure_mermaid():
    if MERMAID.exists() and MERMAID.stat().st_size > 1_000_000:
        return
    ASSETS.mkdir(parents=True, exist_ok=True)
    print("downloading mermaid runtime ...")
    urllib.request.urlretrieve(MERMAID_CDN, MERMAID)


def render_state():
    ensure_mermaid()
    source = r'''stateDiagram-v2
    state "已上传" as uploaded
    state "转写中" as transcribing
    state "转写完成" as transcribed
    state "结构化中" as structuring
    state "可学习" as ready
    state "失败" as failed
    [*] --> uploaded : 创建记录、音频落盘
    uploaded --> transcribing : 投递转写任务
    transcribing --> transcribed : ASR 成功
    transcribed --> structuring : 投递结构化任务
    transcribed --> failed : 投递结构化任务失败
    structuring --> ready : 实体入库成功
    transcribing --> failed : ASR 失败/超时
    structuring --> failed : LLM 失败/Schema 校验失败
    failed --> transcribing : 重试（无有效转写）
    failed --> structuring : 重试（已有有效转写）
    ready --> [*] : 删除录音
'''
    (OUT / "state-recording.mmd").write_text(source, encoding="utf-8")
    html = f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<style>
html,body{{margin:0;padding:30px;background:#fff;font-family:"Microsoft YaHei","Segoe UI",sans-serif}}
#diagram{{width:1500px}}
</style></head><body>
<div id="diagram"><pre class="mermaid">{source}</pre></div>
<script src="../assets/mermaid.min.js"></script>
<script>
mermaid.initialize({{
  startOnLoad:false,
  theme:'base',
  securityLevel:'loose',
  fontFamily:'"Microsoft YaHei","Segoe UI",sans-serif',
  state:{{useMaxWidth:false}},
  themeVariables:{{fontSize:'15px', primaryColor:'#fff7e6', primaryBorderColor:'#d97706', primaryTextColor:'#1f2937', lineColor:'#64748b', tertiaryColor:'#f8fafc', labelBackgroundColor:'#ffffff'}}
}});
mermaid.run();
</script></body></html>'''
    (OUT / "state-recording.html").write_text(html, encoding="utf-8")
    render_png(OUT / "state-recording.html", OUT / "state-recording.png", 1700, 1100)


def render_er():
    ensure_mermaid()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "er-overview.mmd").write_text(ER_SOURCE, encoding="utf-8")
    html = f'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<style>
html,body{{margin:0;padding:30px;background:#fff;font-family:"Microsoft YaHei","Segoe UI",sans-serif}}
#diagram{{width:2100px}}
.mermaid{{font-family:"Microsoft YaHei","Segoe UI",sans-serif}}
</style></head><body>
<div id="diagram"><pre class="mermaid">{ER_SOURCE}</pre></div>
<script src="../assets/mermaid.min.js"></script>
<script>
mermaid.initialize({{
  startOnLoad:false,
  theme:'base',
  securityLevel:'loose',
  fontFamily:'"Microsoft YaHei","Segoe UI",sans-serif',
  er:{{useMaxWidth:false, layoutDirection:'TB', minEntityWidth:235, minEntityHeight:60, entityPadding:10}},
  themeVariables:{{fontSize:'14px', primaryColor:'#fff7e6', primaryBorderColor:'#d97706', primaryTextColor:'#1f2937', lineColor:'#64748b', tertiaryColor:'#f8fafc'}}
}});
mermaid.run();
</script></body></html>'''
    (OUT / "er-overview.html").write_text(html, encoding="utf-8")
    render_png(OUT / "er-overview.html", OUT / "er-overview.png", 2300, 2400)


def render_png(source: Path, target: Path, width: int, height: int):
    if target.exists():
        target.unlink()
    with tempfile.TemporaryDirectory(prefix="lf-chrome-") as profile:
        args = [
            str(CHROME),
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--disable-extensions",
            f"--user-data-dir={profile}",
            "--force-device-scale-factor=2",
            f"--window-size={width},{height}",
            "--virtual-time-budget=12000",
            f"--screenshot={target}",
            source.resolve().as_uri(),
        ]
        subprocess.run(args, check=False, timeout=90)
    deadline = time.time() + 30
    while time.time() < deadline:
        if target.exists() and target.stat().st_size > 1000:
            break
        time.sleep(0.4)
    if not target.exists():
        raise RuntimeError(f"screenshot failed for {source}")
    trim_whitespace(target)


def trim_whitespace(path: Path, margin: int = 22):
    image = Image.open(path).convert("RGB")
    pixels = image.load()
    width, height = image.size
    min_x, min_y, max_x, max_y = width, height, 0, 0
    # Scan every 4th pixel for speed; the content is large and high contrast.
    for y in range(0, height, 4):
        for x in range(0, width, 4):
            r, g, b = pixels[x, y]
            if r < 248 or g < 248 or b < 248:
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
                if x > max_x:
                    max_x = x
                if y > max_y:
                    max_y = y
    if max_x <= min_x or max_y <= min_y:
        return
    box = (
        max(0, min_x - margin),
        max(0, min_y - margin),
        min(width, max_x + margin),
        min(height, max_y + margin),
    )
    image.crop(box).save(path, "PNG", optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    diagrams = {
        "dfd-context": (build_context(), 1320, 760),
        "dfd-level1": (build_level1(), 1800, 1040),
        "dfd-level2-transcribe": (build_level2_transcribe(), 1540, 930),
        "dfd-level2-structure": (build_level2_structure(), 1600, 940),
    }
    for name, (svg, width, height) in diagrams.items():
        svg_path = OUT / f"{name}.svg"
        svg_path.write_text(svg, encoding="utf-8")
        render_png(svg_path, OUT / f"{name}.png", width, height)
        print(f"rendered {name}")
    render_er()
    print("rendered er-overview")
    render_state()
    print("rendered state-recording")


if __name__ == "__main__":
    main()
