#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Build the LearnFlow software structure diagram as a Visio-like SVG/PNG.

The layout is a layered module view of the planned workspace:
browser frontend, shared contracts, Express backend, providers,
repositories, SQLite/file storage and the two external services.
"""

from __future__ import annotations

import html
import math
import subprocess
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "requirements" / "diagrams"
SVG_PATH = OUT / "software-structure.svg"
PNG_PATH = OUT / "software-structure.png"
CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]
CHROME = next((path for path in CHROME_CANDIDATES if path.exists()), CHROME_CANDIDATES[0])

W, H = 2400, 1500
FONT = '"Microsoft YaHei", "Segoe UI", sans-serif'
MONO = '"Cascadia Mono", Consolas, "Courier New", monospace'

NAVY = "#17365D"
INK = "#243447"
MUTED = "#5B6B80"
FAINT = "#8493A8"
LINE = "#55657A"
GRID = "#DCE4EF"

FRONT = "#2E75B6"
FRONT_DARK = "#1F4E79"
FRONT_LIGHT = "#EAF2FB"
BACK = "#1F4E79"
BACK_LIGHT = "#E8F0F8"
SHARED = "#7030A0"
SHARED_LIGHT = "#F4ECF9"
EXTERNAL = "#548235"
EXTERNAL_LIGHT = "#E7F2E0"
DATA = "#C55A11"
DATA_LIGHT = "#FBEDE3"
GRAY = "#64748B"
GRAY_LIGHT = "#F2F5F9"

_counter = [0]


def uid(prefix="id"):
    _counter[0] += 1
    return f"{prefix}-{_counter[0]}"


def esc(value):
    return html.escape(str(value), quote=True)


def text_width(value, size):
    width = 0.0
    for ch in value:
        if ord(ch) > 0x2E80:
            width += size
        elif ch in "ilI.,:;'|! ":
            width += size * 0.33
        elif ch in "mwMW@#%&":
            width += size * 0.86
        else:
            width += size * 0.57
    return width


def txt(x, y, value, size=12, color=INK, weight=400, anchor="start",
        family=FONT, opacity=1.0, spacing=None, style="normal"):
    extra = ""
    if spacing is not None:
        extra += f' letter-spacing="{spacing}"'
    if opacity != 1.0:
        extra += f' opacity="{opacity}"'
    if style != "normal":
        extra += f' font-style="{style}"'
    return (
        f'<text x="{x:.1f}" y="{y:.1f}" font-family="{esc(family)}" font-size="{size}" '
        f'font-weight="{weight}" fill="{color}" text-anchor="{anchor}"{extra}>'
        f"{esc(value)}</text>"
    )


def rect(x, y, w, h, fill, stroke="none", rx=0, sw=1, extra="", shadow=False):
    filt = ' filter="url(#shadow)"' if shadow else ""
    stroke_attr = f' stroke="{stroke}" stroke-width="{sw}"' if stroke != "none" else ""
    return (
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'rx="{rx}" fill="{fill}"{stroke_attr}{filt}{(" " + extra) if extra else ""}/>'
    )


def line(x1, y1, x2, y2, color=GRID, sw=1, dashed=False, extra=""):
    dash = ' stroke-dasharray="5 5"' if dashed else ""
    return (
        f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
        f'stroke="{color}" stroke-width="{sw}" stroke-linecap="round"{dash}{(" " + extra) if extra else ""}/>'
    )


def orth_path(points, radius=9):
    if len(points) < 2:
        return ""
    d = [f"M {points[0][0]:.1f} {points[0][1]:.1f}"]
    for i in range(1, len(points) - 1):
        x0, y0 = points[i - 1]
        x1, y1 = points[i]
        x2, y2 = points[i + 1]
        v1x, v1y = x1 - x0, y1 - y0
        v2x, v2y = x2 - x1, y2 - y1
        n1, n2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
        if n1 == 0 or n2 == 0 or v1x * v2y - v1y * v2x == 0:
            d.append(f"L {x1:.1f} {y1:.1f}")
            continue
        r1, r2 = min(radius, n1 / 2), min(radius, n2 / 2)
        ax, ay = x1 - v1x / n1 * r1, y1 - v1y / n1 * r1
        bx, by = x1 + v2x / n2 * r2, y1 + v2y / n2 * r2
        d.append(f"L {ax:.1f} {ay:.1f} Q {x1:.1f} {y1:.1f} {bx:.1f} {by:.1f}")
    d.append(f"L {points[-1][0]:.1f} {points[-1][1]:.1f}")
    return " ".join(d)


def connector(points, color=LINE, marker="arrow", dashed=False, width=1.9):
    dash = ' stroke-dasharray="7 6"' if dashed else ""
    return (
        f'<path d="{orth_path(points)}" fill="none" stroke="{color}" stroke-width="{width}" '
        f'stroke-linecap="round" stroke-linejoin="round"{dash} marker-end="url(#{marker})"/>'
    )


def label_pill(cx, cy, value, size=11.5, color=MUTED, fill="#FFFFFF", border=GRID, pad=7):
    w = text_width(value, size) + pad * 2
    h = size + 11
    x, y = cx - w / 2, cy - h / 2
    out = rect(x, y, w, h, fill, border, 4, 0.8)
    out += txt(cx, cy + size * 0.34, value, size, color, 500, "middle")
    return out


def icon(kind, cx, cy, color, scale=1.0):
    s = 20 * scale
    x, y = cx - s / 2, cy - s / 2
    common = (
        f'fill="none" stroke="{color}" stroke-width="1.7" '
        'stroke-linecap="round" stroke-linejoin="round"'
    )
    if kind == "upload":
        d = (f'<path d="M10 16 V4 M5.5 8.5 L10 4 L14.5 8.5 M3 15.5 V18 H17 V15.5" {common}/>')
    elif kind == "transcript":
        d = (
            f'<path d="M2.5 10 H4.5 M6.5 6.5 V13.5 M10 3.5 V16.5 '
            f'M13.5 6.5 V13.5 M15.5 10 H17.5" {common}/>'
        )
    elif kind == "knowledge":
        d = (
            f'<path d="M10 3.2 A5.1 5.1 0 0 0 6.8 12.6 V14 H13.2 V12.6 '
            f'A5.1 5.1 0 0 0 10 3.2 Z M8 16.4 H12 M8.7 18.2 H11.3" {common}/>'
        )
    elif kind == "todo":
        d = (
            f'<rect x="3.2" y="3.5" width="13.6" height="13" rx="1.6" {common}/>'
            f'<path d="M6.4 10.1 L8.7 12.4 L13.8 7.1" {common}/>'
        )
    elif kind == "review":
        d = (
            f'<rect x="5.8" y="3.4" width="10.8" height="12.5" rx="1.5" {common}/>'
            f'<path d="M3.4 6.2 V15.4 A1.6 1.6 0 0 0 5 17 H13.2" {common}/>'
        )
    elif kind == "api":
        d = (
            f'<path d="M6.6 5.2 L2.4 10 L6.6 14.8 M13.4 5.2 L17.6 10 L13.4 14.8 '
            f'M11.3 3.8 L8.7 16.2" {common}/>'
        )
    elif kind == "components":
        d = (
            f'<rect x="2.8" y="2.8" width="6" height="6" rx="1" {common}/>'
            f'<rect x="11.2" y="2.8" width="6" height="6" rx="1" {common}/>'
            f'<rect x="2.8" y="11.2" width="6" height="6" rx="1" {common}/>'
            f'<rect x="11.2" y="11.2" width="6" height="6" rx="1" {common}/>'
        )
    elif kind == "hooks":
        d = (
            f'<path d="M7.8 4.4 H5.4 A2.3 2.3 0 0 0 3.1 6.7 V13.3 '
            f'A2.3 2.3 0 0 0 5.4 15.6 H7.8 M12.2 4.4 H14.6 '
            f'A2.3 2.3 0 0 1 16.9 6.7 V13.3 A2.3 2.3 0 0 1 14.6 15.6 H12.2" {common}/>'
        )
    elif kind == "lib":
        d = (
            f'<path d="M7.2 3.5 H5.8 A1.7 1.7 0 0 0 4.1 5.2 V8 '
            f'A2 2 0 0 1 2.1 10 A2 2 0 0 1 4.1 12 V14.8 '
            f'A1.7 1.7 0 0 0 5.8 16.5 H7.2 M12.8 3.5 H14.2 '
            f'A1.7 1.7 0 0 1 15.9 5.2 V8 A2 2 0 0 0 17.9 10 '
            f'A2 2 0 0 0 15.9 12 V14.8 A1.7 1.7 0 0 1 14.2 16.5 H12.8" {common}/>'
        )
    elif kind == "database":
        d = (
            f'<ellipse cx="10" cy="4.2" rx="6.6" ry="2.3" {common}/>'
            f'<path d="M3.4 4.2 V15.6 C3.4 16.9 6.4 17.9 10 17.9 '
            f'S16.6 16.9 16.6 15.6 V4.2 M3.4 9.9 C3.4 11.2 6.4 12.2 10 12.2 '
            f'S16.6 11.2 16.6 9.9" {common}/>'
        )
    elif kind == "storage":
        d = (
            f'<path d="M3.2 5.4 H16.8 V16 H3.2 Z M3.2 9 H16.8 '
            f'M6.2 12.3 H9.2 M6.2 14.1 H8" {common}/>'
        )
    elif kind == "cloud":
        d = (
            f'<path d="M5.4 15.2 A3.5 3.5 0 0 1 5.1 8.2 A4.9 4.9 0 0 1 14.4 7.7 '
            f'A3.6 3.6 0 0 1 14.9 15.2 Z" {common}/>'
        )
    else:
        d = f'<circle cx="10" cy="10" r="6.5" {common}/>'
    return f'<g transform="translate({x:.1f} {y:.1f})">{d}</g>'


def card(x, y, w, h, title, path, items, accent, grad, icon_kind=None,
         title_size=16, item_size=11.6, item_gap=23, footer=None,
         footer_color=None):
    cid = uid("clip")
    out = [
        f'<clipPath id="{cid}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="7"/></clipPath>',
        rect(x, y, w, h, grad, "none", 7, 0, shadow=True),
        f'<g clip-path="url(#{cid})">{rect(x, y, w, 4, accent, "none", 0)}</g>',
        rect(x, y, w, h, "none", accent, 7, 1.05, extra='opacity="0.55"'),
    ]
    if icon_kind:
        out.append(
            f'<circle cx="{x + w - 23:.1f}" cy="{y + 28:.1f}" r="14" '
            f'fill="{accent}" opacity="0.09"/>'
        )
        out.append(icon(icon_kind, x + w - 23, y + 28, accent, 0.78))
    out.append(txt(x + 14, y + 30, title, title_size, NAVY, 700))
    out.append(txt(x + 14, y + 47, path, 9.5, FAINT, 400, family=MONO))
    out.append(line(x + 14, y + 57, x + w - 14, y + 57, GRID, 0.9))
    for i, item in enumerate(items):
        iy = y + 79 + i * item_gap
        out.append(f'<circle cx="{x + 18:.1f}" cy="{iy - 4:.1f}" r="2.2" fill="{accent}" opacity="0.8"/>')
        out.append(txt(x + 27, iy, item, item_size, INK, 400))
    if footer:
        fy = y + h - 15
        out.append(line(x + 14, fy - 19, x + w - 14, fy - 19, GRID, 0.8))
        out.append(txt(x + 14, fy, footer, 10.5, footer_color or accent, 600))
    return "".join(out)


def container(x, y, w, h, title, subtitle, color, layer_tag):
    cid = uid("clip")
    out = [
        f'<clipPath id="{cid}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="11"/></clipPath>',
        rect(x, y, w, h, "#FCFDFF", "none", 11, 0, shadow=True),
        f'<g clip-path="url(#{cid})">{rect(x, y, w, 70, color, "none", 0)}</g>',
        rect(x, y, w, h, "none", color, 11, 1.15, extra='opacity="0.55"'),
        line(x, y + 70, x + w, y + 70, color, 1.0, extra='opacity="0.35"'),
        txt(x + 26, y + 31, title, 22, "#FFFFFF", 700),
        txt(x + 26, y + 53, subtitle, 11.5, "#D8E6F3", 400),
    ]
    tag_w = text_width(layer_tag, 11.5) + 24
    out.append(rect(x + w - tag_w - 22, y + 20, tag_w, 27, "#FFFFFF", "none", 4, extra='opacity="0.14"'))
    out.append(txt(x + w - 22 - tag_w / 2, y + 38.5, layer_tag, 11.5, "#FFFFFF", 600, "middle"))
    return "".join(out)


def build():
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
        "<defs>",
        '<filter id="shadow" x="-20%" y="-20%" width="150%" height="150%">'
        '<feDropShadow dx="2" dy="3" stdDeviation="3.2" flood-color="#1F2937" flood-opacity="0.15"/>'
        "</filter>",
        '<linearGradient id="grad-front" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E9F1FB"/>'
        "</linearGradient>",
        '<linearGradient id="grad-back" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E7EFF8"/>'
        "</linearGradient>",
        '<linearGradient id="grad-shared" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#F2E9F8"/>'
        "</linearGradient>",
        '<linearGradient id="grad-external" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E9F4E3"/>'
        "</linearGradient>",
        '<linearGradient id="grad-data" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#FBEDE3"/>'
        "</linearGradient>",
        '<linearGradient id="grad-gray" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#F1F4F8"/>'
        "</linearGradient>",
    ]
    for name, color in [
        ("arrow", LINE),
        ("arrow-blue", FRONT),
        ("arrow-navy", BACK),
        ("arrow-purple", SHARED),
        ("arrow-green", EXTERNAL),
        ("arrow-orange", DATA),
        ("arrow-gray", GRAY),
    ]:
        out.append(
            f'<marker id="{name}" viewBox="0 0 10 10" refX="9" refY="5" '
            f'markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">'
            f'<path d="M 0 0 L 10 5 L 0 10 z" fill="{color}"/></marker>'
        )
    out.append("</defs>")

    # Canvas and header -----------------------------------------------------
    out.append(rect(0, 0, W, H, "#FFFFFF"))
    out.append(rect(0, 0, W, 6, NAVY))
    out.append(txt(80, 62, "LEARNFLOW  ·  SYSTEM  STRUCTURE", 11.5, FRONT, 700, spacing=2.4))
    out.append(txt(80, 111, "LearnFlow 软件结构图", 43, NAVY, 700))
    out.append(txt(80, 144, "面向单用户 MVP 的分层模块结构 · 依据项目目录与 SRS v1.0 绘制", 16, MUTED))
    out.append(txt(2320, 77, "分层模块视图", 15, FRONT, 600, "end"))
    out.append(txt(2320, 103, "V1.0   |   2026-12-04", 12.5, FAINT, 400, "end"))
    out.append(rect(2140, 118, 180, 25, FRONT_LIGHT, "#C7D9EE", 12, 0.8))
    out.append(txt(2230, 135, "MVP · 单用户 · 单实例", 10.8, FRONT_DARK, 600, "middle"))
    out.append(line(80, 167, 2320, 167, GRID, 1))

    # Shared contracts band -------------------------------------------------
    out.append(rect(80, 180, 2000, 66, "url(#grad-shared)", SHARED, 9, 1.0, extra='opacity="0.9"', shadow=True))
    out.append(rect(80, 180, 5, 66, SHARED, "none", 0))
    out.append(txt(104, 207, "共享契约", 17.5, SHARED, 700))
    out.append(txt(104, 228, "packages/shared", 10, "#80629A", 400, family=MONO))
    out.append(line(300, 192, 300, 234, "#D6C2E4", 0.9))
    pills = [
        (320, 168, "DTO / 请求响应类型"),
        (500, 112, "错误码枚举"),
        (624, 96, "跨端枚举"),
        (732, 96, "API 契约"),
    ]
    for px, pw, value in pills:
        out.append(rect(px, 198, pw, 30, "#FFFFFF", "#D8C4E6", 5, 0.9))
        out.append(txt(px + pw / 2, 217.5, value, 11, SHARED, 500, "middle"))
    out.append(txt(2056, 207, "前后端唯一事实来源", 11.5, "#6F4B86", 600, "end"))
    out.append(txt(2056, 226, "禁止各写一份同名接口", 10, "#8B6A9F", 400, "end"))
    # Dashed dependency arrows from the shared band into both applications.
    out.append(connector([(530, 246), (530, 271)], SHARED, "arrow-purple", dashed=True, width=1.5))
    out.append(connector([(1630, 246), (1630, 271)], SHARED, "arrow-purple", dashed=True, width=1.5))

    # Application containers ------------------------------------------------
    out.append(container(80, 272, 900, 808, "前端应用", "apps/web  ·  React + Vite + TypeScript + Ant Design + Tailwind", FRONT_DARK, "表现层"))
    out.append(container(1180, 272, 900, 808, "后端应用", "apps/server  ·  Node.js + Express + TypeScript  ·  REST /api/v1", BACK, "应用 / 数据层"))

    # Frontend: pages -------------------------------------------------------
    out.append(txt(110, 367, "页面与视图  ·  pages", 12, FRONT_DARK, 700, spacing=0.4))
    out.append(line(290, 363, 950, 363, "#D9E4F2", 0.9))
    pages = [
        ("录音列表", "pages/index", "上传区 · 状态筛选 · 空状态", "01"),
        ("录音详情", "pages/recordings/:id", "播放器 · Tab 工作区", "02"),
        ("处理状态区", "components/", "阶段 · 进度 · 失败重试", "03"),
        ("全局反馈", "api/ · AntD message", "错误码映射 · 消息提示", "04"),
    ]
    for i, (title, path, subtitle, no) in enumerate(pages):
        x = 110 + i * 213
        out.append(rect(x, 376, 201, 82, "url(#grad-front)", "#AFC6E4", 6, 1.0, shadow=True))
        out.append(rect(x, 376, 4, 82, FRONT, "none", 0))
        out.append(txt(x + 14, 399, title, 15, NAVY, 700))
        out.append(txt(x + 14, 416, path, 8.7, FAINT, 400, family=MONO))
        out.append(txt(x + 14, 440, subtitle, 9.8, MUTED, 400))
        out.append(txt(x + 187, 396, no, 9, FRONT, 700, "end", opacity=0.55))
    out.append(connector([(530, 458), (530, 497)], FRONT, "arrow-blue", width=1.6))
    out.append(label_pill(530, 478, "呈现 / 编排", 10, FRONT_DARK, "#FFFFFF", "#D9E4F2"))

    # Frontend: features ----------------------------------------------------
    out.append(txt(110, 493, "业务功能  ·  features", 12, FRONT_DARK, 700, spacing=0.4))
    out.append(line(290, 489, 950, 489, "#D9E4F2", 0.9))
    features = [
        ("上传建档", "features/upload", "upload", "音频选择", "格式 / 大小校验", "上传进度", "建档状态", "拖拽上传"),
        ("转写阅读", "features/transcript", "transcript", "全文分段", "定位播放", "关键词搜索", "失败重试", "阅读体验"),
        ("知识点", "features/knowledge", "knowledge", "列表查看", "新增 / 编辑", "删除确认", "来源定位", "可编辑"),
        ("待办", "features/todo", "todo", "列表筛选", "勾选完成", "手动新增", "编辑删除", "可勾选"),
        ("复习卡片", "features/review", "review", "卡片翻面", "自评记录", "筛选复习", "编辑卡片", "可自评"),
    ]
    for i, (title, path, kind, *rest) in enumerate(features):
        items = rest[:4]
        footer = rest[4]
        x = 110 + i * 170
        out.append(
            card(x, 502, 160, 240, title, path, items, FRONT, "url(#grad-front)",
                 icon_kind=kind, title_size=16.5, item_size=11.2, item_gap=22,
                 footer="核心：" + footer)
        )
    out.append(connector([(530, 742), (530, 779)], FRONT, "arrow-blue", width=1.6))
    out.append(label_pill(530, 761, "依赖", 10, FRONT_DARK, "#FFFFFF", "#D9E4F2"))

    # Frontend: support modules ---------------------------------------------
    out.append(txt(110, 794, "支撑模块  ·  cross-cutting", 12, FRONT_DARK, 700, spacing=0.4))
    out.append(line(330, 790, 950, 790, "#D9E4F2", 0.9))
    support = [
        ("通用组件", "components/", "components", "AntD 组合 · 空状态 · 反馈", "跨页面复用"),
        ("复用逻辑", "hooks/", "hooks", "轮询 · 播放 · 表单状态", "无 UI 状态"),
        ("工具与类型", "lib/ · types/", "lib", "常量 · 错误处理 · 类型", "全前端共享"),
        ("API 访问层", "api/", "api", "REST 封装 · 错误码映射", "统一出口"),
    ]
    for i, (title, path, kind, subtitle, scope) in enumerate(support):
        x = 110 + i * 213
        out.append(rect(x, 800, 201, 92, "url(#grad-front)", "#AFC6E4", 6, 1.0, shadow=True))
        out.append(rect(x, 800, 4, 92, FRONT, "none", 0))
        out.append(icon(kind, x + 180, 821, FRONT, 0.72))
        out.append(txt(x + 14, 823, title, 14, NAVY, 700))
        out.append(txt(x + 14, 840, path, 9, FAINT, 400, family=MONO))
        out.append(txt(x + 14, 863, subtitle, 9.7, MUTED, 400))
        out.append(txt(x + 14, 881, scope, 9.2, FRONT, 500, opacity=0.8))

    # Frontend note ---------------------------------------------------------
    out.append(rect(110, 914, 840, 118, "#F7FAFE", "#CFDEF0", 7, 1.0))
    out.append(rect(110, 914, 4, 118, FRONT, "none", 0))
    out.append(txt(130, 940, "前端边界", 13, FRONT_DARK, 700))
    out.append(txt(130, 962, "仅通过 /api/v1 访问后端；不持有 ASR / LLM 密钥；服务端状态为唯一事实来源。", 11.2, MUTED))
    out.append(txt(130, 984, "长任务轮询默认 2 s，连续失败退避至 30 s；页面隐藏时暂停。", 11.2, MUTED))
    out.append(rect(130, 997, 150, 24, "#FFFFFF", "#C7D9EE", 4, 0.8))
    out.append(txt(205, 1013, "统一错误码映射", 10, FRONT_DARK, 500, "middle"))
    out.append(rect(290, 997, 138, 24, "#FFFFFF", "#C7D9EE", 4, 0.8))
    out.append(txt(359, 1013, "键盘可完成操作", 10, FRONT_DARK, 500, "middle"))
    out.append(rect(438, 997, 118, 24, "#FFFFFF", "#C7D9EE", 4, 0.8))
    out.append(txt(497, 1013, "1280×720 适配", 10, FRONT_DARK, 500, "middle"))

    # Backend: routes -------------------------------------------------------
    out.append(txt(1210, 367, "接口层  ·  routes", 12, BACK, 700, spacing=0.4))
    out.append(line(1330, 363, 2050, 363, "#D5E1EE", 0.9))
    routes = [
        ("录音", "/recordings", "上传 · 列表 · 详情"),
        ("转写", "/…/transcript", "全文 · 分段 · 音频流"),
        ("知识点", "/knowledge-points", "查询 · 新增 · 编辑"),
        ("待办 / 卡片", "/todos · /flashcards", "勾选 · 复习 · 删除"),
        ("中间件", "middleware/", "校验 · 日志 · 错误兜底"),
    ]
    for i, (title, path, subtitle) in enumerate(routes):
        x = 1210 + i * 170.8
        out.append(rect(x, 376, 158.4, 88, "url(#grad-back)", "#A9BFD5", 6, 1.0, shadow=True))
        out.append(rect(x, 376, 158.4, 4, BACK, "none", 0))
        out.append(txt(x + 13, 401, title, 14.5, NAVY, 700))
        out.append(txt(x + 13, 419, path, 8.7, FAINT, 400, family=MONO))
        out.append(txt(x + 13, 442, subtitle, 9.2, MUTED, 400))
        out.append(txt(x + 145, 394, f"R{i + 1}", 8.5, BACK, 700, "end", opacity=0.5))
    out.append(connector([(1736, 464), (1736, 509)], BACK, "arrow-navy", width=1.7))
    out.append(label_pill(1736, 486, "校验后调用", 9.8, BACK, "#FFFFFF", "#D5E1EE"))

    # Backend: services -----------------------------------------------------
    out.append(txt(1210, 501, "业务层  ·  services", 12, BACK, 700, spacing=0.4))
    out.append(line(1340, 497, 2050, 497, "#D5E1EE", 0.9))
    services = [
        ("上传与建档", "services/upload", "upload", ["格式 / 大小校验", "音频落盘", "Recording 建档"], "P1 · 主链路入口"),
        ("转写编排", "services/transcription", "transcript", ["ASR 调用与超时", "分段事务入库", "状态机推进"], "P2 · 状态编排"),
        ("结构化抽取", "services/structuring", "knowledge", ["提示词版本化", "JSON 校验 / 去重", "知识点·待办·卡片"], "P3 · 不直接落库"),
        ("学习内容管理", "services/content", "todo", ["查询与定位播放", "编辑 / 勾选 / 自评", "删除与级联"], "P4 · 内容闭环"),
    ]
    for i, (title, path, kind, items, footer) in enumerate(services):
        x = 1210 + i * 213
        out.append(
            card(x, 510, 201, 202, title, path, items, BACK, "url(#grad-back)",
                 icon_kind=kind, title_size=16.5, item_size=10.8, item_gap=23,
                 footer=footer)
        )
    # services -> repositories / providers
    out.append(connector([(1300, 712), (1300, 759)], BACK, "arrow-navy", width=1.6))
    out.append(connector([(1850, 712), (1850, 759)], BACK, "arrow-navy", width=1.6))

    # Backend: repositories -------------------------------------------------
    out.append(txt(1210, 748, "数据访问层  ·  repositories", 11.5, BACK, 700, spacing=0.3))
    out.append(line(1400, 744, 1580, 744, "#D5E1EE", 0.9))
    repos = [
        ("RecordingRepository", "录音与任务状态"),
        ("TranscriptRepository", "全文与分段"),
        ("KnowledgeRepository", "知识点读写"),
        ("Todo · CardRepository", "待办与卡片"),
    ]
    for i, (title, subtitle) in enumerate(repos):
        col, row = i % 2, i // 2
        x = 1210 + col * 190
        y = 760 + row * 100
        out.append(rect(x, y, 180, 92, "url(#grad-back)", "#A9BFD5", 6, 1.0, shadow=True))
        out.append(rect(x, y, 4, 92, BACK, "none", 0))
        out.append(txt(x + 13, y + 25, title, 12.3, NAVY, 700))
        out.append(txt(x + 13, y + 43, "repositories/", 8.5, FAINT, 400, family=MONO))
        out.append(line(x + 13, y + 52, x + 167, y + 52, GRID, 0.8))
        out.append(txt(x + 13, y + 71, subtitle, 10, MUTED, 400))
    # Backend: providers ----------------------------------------------------
    out.append(txt(1650, 748, "能力适配  ·  providers", 11.5, BACK, 700, spacing=0.3))
    out.append(line(1810, 744, 2050, 744, "#D5E1EE", 0.9))
    providers = [
        ("ASR 适配器", "providers/asr", "统一契约 · 超时 / 重试", "cloud", 760),
        ("LLM 适配器", "providers/llm", "JSON 模式 · 容错解析", "knowledge", 860),
    ]
    for title, path, subtitle, kind, y in providers:
        out.append(rect(1650, y, 400, 92, "url(#grad-back)", "#A9BFD5", 6, 1.0, shadow=True))
        out.append(rect(1650, y, 4, 92, BACK, "none", 0))
        out.append(icon(kind, 2027, y + 27, BACK, 0.85))
        out.append(txt(1668, y + 26, title, 15.5, NAVY, 700))
        out.append(txt(1668, y + 44, path, 9.2, FAINT, 400, family=MONO))
        out.append(line(1668, y + 53, 2032, y + 53, GRID, 0.8))
        out.append(txt(1668, y + 73, subtitle, 10.3, MUTED, 400))
        out.append(txt(2032, y + 22, "ADAPTER", 7.5, BACK, 700, "end", opacity=0.45))

    # Backend note ----------------------------------------------------------
    out.append(rect(1640, 978, 410, 68, "#F7FAFE", "#CFDEF0", 7, 1.0))
    out.append(rect(1640, 978, 4, 68, BACK, "none", 0))
    out.append(txt(1658, 1000, "全局约束", 11, BACK, 700))
    out.append(txt(1658, 1019, "事务一致性 · 幂等重试", 10, MUTED, 400))
    out.append(txt(1658, 1036, "错误码统一 · 不泄露异常栈", 10, MUTED, 400))

    # Data stores -----------------------------------------------------------
    out.append(txt(1210, 1102, "数据与文件  ·  data / storage", 12, DATA, 700, spacing=0.3))
    out.append(rect(1210, 1122, 370, 110, "url(#grad-data)", "#E2B99E", 8, 1.1, shadow=True))
    out.append(rect(1210, 1122, 5, 110, DATA, "none", 0))
    out.append(icon("database", 1543, 1152, DATA, 0.95))
    out.append(txt(1230, 1152, "SQLite 数据库", 16, NAVY, 700))
    out.append(txt(1230, 1172, "data/learnflow.db", 9.5, FAINT, 400, family=MONO))
    out.append(line(1230, 1182, 1558, 1182, "#E8CDBC", 0.9))
    out.append(txt(1230, 1200, "Recording · Transcript · KnowledgePoint", 9.3, MUTED, 400))
    out.append(txt(1230, 1216, "Todo · Flashcard  ·  db/ schema / migration", 9.3, MUTED, 400))
    out.append(rect(1620, 1122, 370, 110, "url(#grad-data)", "#E2B99E", 8, 1.1, shadow=True))
    out.append(rect(1620, 1122, 5, 110, DATA, "none", 0))
    out.append(icon("storage", 1953, 1152, DATA, 0.95))
    out.append(txt(1640, 1152, "本地文件存储", 16, NAVY, 700))
    out.append(txt(1640, 1172, "storage/", 9.5, FAINT, 400, family=MONO))
    out.append(line(1640, 1182, 1968, 1182, "#E8CDBC", 0.9))
    out.append(txt(1640, 1201, "上传音频 · Range 播放", 9.6, MUTED, 400))
    out.append(txt(1640, 1218, "按 recordingId 归档 · 可备份", 9.6, MUTED, 400))

    # repositories -> SQLite
    out.append(connector([(1400, 952), (1400, 1121)], DATA, "arrow-orange", width=1.8))
    out.append(label_pill(1400, 1038, "ORM / 事务", 10.5, DATA, "#FFFFFF", "#F0D7C7"))
    # services -> file storage (routed through the gap between repos and providers)
    out.append(connector([(1615, 712), (1615, 1100), (1800, 1100), (1800, 1121)], DATA, "arrow-orange", width=1.6))
    out.append(label_pill(1705, 1100, "音频读写", 10.3, DATA, "#FFFFFF", "#F0D7C7"))

    # External services -----------------------------------------------------
    out.append(txt(2140, 748, "外部服务  ·  external", 11.5, EXTERNAL, 700, spacing=0.3))
    out.append(line(2292, 744, 2340, 744, "#CFE3C5", 0.9))
    externals = [
        ("ASR 服务", "speech-to-text", "供应商无关适配", 760, "cloud"),
        ("LLM 服务", "structured-output", "供应商无关适配", 860, "knowledge"),
    ]
    for title, sub, note, y, kind in externals:
        out.append(rect(2140, y, 200, 92, "url(#grad-external)", "#A9C99A", 7, 1.1, shadow=True))
        out.append(rect(2140, y, 4, 92, EXTERNAL, "none", 0))
        out.append(icon(kind, 2311, y + 28, EXTERNAL, 0.8))
        out.append(txt(2158, y + 25, title, 15.5, NAVY, 700))
        out.append(txt(2158, y + 43, sub, 8.8, FAINT, 400, family=MONO))
        out.append(line(2158, y + 53, 2322, y + 53, "#D6E7CE", 0.8))
        out.append(txt(2158, y + 73, note, 10, MUTED, 400))
    # providers -> external
    out.append(connector([(2050, 806), (2139, 806)], EXTERNAL, "arrow-green", width=1.7))
    out.append(connector([(2050, 906), (2139, 906)], EXTERNAL, "arrow-green", width=1.7))
    out.append(txt(2095, 797, "HTTPS", 8.8, EXTERNAL, 600, "middle"))
    out.append(txt(2095, 897, "HTTPS", 8.8, EXTERNAL, 600, "middle"))
    out.append(txt(2140, 985, "密钥仅存在于服务端环境变量", 9.8, EXTERNAL, 500))
    out.append(txt(2140, 1001, "ASR / LLM 失败不破坏已有数据", 9.8, EXTERNAL, 500))

    # REST connection -------------------------------------------------------
    out.append(connector([(950, 846), (1090, 846), (1090, 420), (1210, 420)], FRONT, "arrow-blue", width=2.0))
    out.append(label_pill(1090, 648, "REST /api/v1 · JSON", 11, FRONT_DARK, "#FFFFFF", "#C7D9EE"))

    # Legend ----------------------------------------------------------------
    out.append(rect(80, 1278, 1060, 132, "#FFFFFF", "#D8E1EC", 8, 1.0, shadow=True))
    out.append(txt(102, 1305, "图例", 12.5, NAVY, 700))
    legend = [
        (102, FRONT, FRONT_LIGHT, "前端模块"),
        (244, BACK, BACK_LIGHT, "后端模块"),
        (386, SHARED, SHARED_LIGHT, "共享契约"),
        (528, EXTERNAL, EXTERNAL_LIGHT, "外部系统"),
        (670, DATA, DATA_LIGHT, "数据 / 文件"),
    ]
    for x, color, fill, label in legend:
        out.append(rect(x, 1322, 27, 14, fill, color, 2, 1.0))
        out.append(txt(x + 36, 1334, label, 10.5, MUTED, 500))
    out.append(line(102, 1367, 128, 1367, LINE, 1.8))
    out.append('<path d="M 128 1363 L 136 1367 L 128 1371 z" fill="#55657A"/>')
    out.append(txt(146, 1371, "调用 / 数据流", 10.5, MUTED, 500))
    out.append(line(280, 1367, 306, 1367, SHARED, 1.5, dashed=True))
    out.append('<path d="M 306 1363 L 314 1367 L 306 1371 z" fill="#7030A0"/>')
    out.append(txt(324, 1371, "依赖 / 契约", 10.5, MUTED, 500))
    out.append(txt(470, 1371, "连接线为正交路由；箭头表示调用或数据流向。", 10.2, FAINT, 400))
    out.append(line(102, 1388, 1118, 1388, GRID, 0.8))
    out.append(txt(102, 1400, "结构依据：apps/web · apps/server · packages/shared · storage/ · data/", 9.5, FAINT, 400))

    # Workspace directory reference ----------------------------------------
    out.append(rect(1180, 1278, 920, 132, "#F9FBFE", "#D8E1EC", 8, 1.0, shadow=True))
    out.append(txt(1202, 1304, "工程目录  ·  LearnFlow/", 12.2, NAVY, 700, spacing=0.3))
    out.append(txt(2078, 1304, "pnpm workspace", 9.5, FAINT, 400, "end", family=MONO))
    out.append(line(1202, 1314, 2078, 1314, GRID, 0.8))
    dirs = [
        ("apps/web", "前端应用", FRONT),
        ("apps/server", "后端应用", BACK),
        ("packages/shared", "共享契约", SHARED),
        ("storage/", "音频文件", DATA),
        ("data/", "SQLite 数据库", DATA),
        ("docs/", "需求与图表", GRAY),
    ]
    for i, (path, label, color) in enumerate(dirs):
        col, row = i % 3, i // 3
        x = 1202 + col * 292
        y = 1338 + row * 40
        out.append(f'<circle cx="{x + 4:.1f}" cy="{y - 4:.1f}" r="3" fill="{color}"/>')
        out.append(txt(x + 14, y, path, 10.3, color, 600, family=MONO))
        out.append(txt(x + 14, y + 16, label, 9.2, MUTED, 400))

    # Footer ----------------------------------------------------------------
    out.append(txt(2320, 1303, "LearnFlow · 软件结构图", 12, MUTED, 600, "end"))
    out.append(txt(2320, 1325, "绘制依据：AGENTS.md 目录结构 · SRS v1.0", 10, FAINT, 400, "end"))
    out.append(txt(2320, 1347, "分层模块视图，不表示部署拓扑", 10, FAINT, 400, "end"))
    out.append(line(80, 1440, 2320, 1440, GRID, 0.9))
    out.append(txt(80, 1470, "本图描述 LearnFlow MVP 的软件分层、模块职责与依赖关系；外部供应商、鉴权与部署环境仍为待确认项。", 10.5, FAINT, 400))
    out.append(txt(2320, 1470, "Page 1 / 1", 9.5, FAINT, 400, "end"))

    out.append("</svg>")
    return "".join(out)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    svg = build()
    SVG_PATH.write_text(svg, encoding="utf-8")

    if not CHROME.exists():
        raise SystemExit(f"Chrome/Edge not found: {CHROME}")

    cmd = [
        str(CHROME),
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--default-background-color=FFFFFFFF",
        f"--window-size={W},{H}",
        "--force-device-scale-factor=2",
        f"--screenshot={PNG_PATH}",
        SVG_PATH.as_uri(),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    with Image.open(PNG_PATH) as image:
        print(f"PNG {image.width}x{image.height} -> {PNG_PATH}")
    print(f"SVG -> {SVG_PATH}")


if __name__ == "__main__":
    main()