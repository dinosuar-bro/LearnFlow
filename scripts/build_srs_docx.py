#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Build the LearnFlow SRS DOCX from the canonical Markdown source.

The Markdown file remains the source of truth; this script renders a print-ready
Chinese document with a cover, revision record, static contents, styled tables,
figures and page-number fields.
"""

from __future__ import annotations

import re
from pathlib import Path

from docx import Document
from docx.enum.table import WD_ALIGN_VERTICAL, WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "docs" / "requirements" / "03-软件需求规格说明书.md"
OUT = ROOT / "docs" / "requirements" / "LearnFlow-软件需求规格说明书.docx"

BODY_FONT = "宋体"
HEAD_FONT = "微软雅黑"
INK = RGBColor(0x1F, 0x29, 0x37)
MUTED = RGBColor(0x5B, 0x67, 0x77)
BLUE = RGBColor(0x1F, 0x4E, 0x79)
MID_BLUE = RGBColor(0x2E, 0x74, 0xB5)
GRID = "B7C4D4"

CONTENT_WIDTH_CM = 16.0


def set_run_font(run, name=BODY_FONT, size=None, bold=None, color=None, eastasia=None):
    run.font.name = name
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:ascii"), name)
    rfonts.set(qn("w:hAnsi"), name)
    rfonts.set(qn("w:eastAsia"), eastasia or name)
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color


def shade(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    tc_pr.append(shd)


def set_cell_margins(table, top=60, bottom=60, left=90, right=90):
    tbl_pr = table._tbl.tblPr
    mar = OxmlElement("w:tblCellMar")
    for name, value in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        node = OxmlElement(f"w:{name}")
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")
        mar.append(node)
    tbl_pr.append(mar)


def set_table_borders(table, color=GRID, size=4):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = OxmlElement(f"w:{edge}")
        node.set(qn("w:val"), "single")
        node.set(qn("w:sz"), str(size))
        node.set(qn("w:space"), "0")
        node.set(qn("w:color"), color)
        borders.append(node)
    tbl_pr.append(borders)


def remove_table_borders(table):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        node = OxmlElement(f"w:{edge}")
        node.set(qn("w:val"), "nil")
        borders.append(node)
    tbl_pr.append(borders)


def set_repeat_table_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    tr_pr.append(header)


def set_row_cant_split(row):
    tr_pr = row._tr.get_or_add_trPr()
    cant = OxmlElement("w:cantSplit")
    cant.set(qn("w:val"), "true")
    tr_pr.append(cant)


def set_cell_width(cell, cm):
    cell.width = Cm(cm)
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.find(qn("w:tcW"))
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(int(cm * 567)))
    tc_w.set(qn("w:type"), "dxa")


def add_bottom_border(paragraph, color="B7C4D4", size=6, space=4):
    p_pr = paragraph._p.get_or_add_pPr()
    p_bdr = p_pr.find(qn("w:pBdr"))
    if p_bdr is None:
        p_bdr = OxmlElement("w:pBdr")
        p_pr.append(p_bdr)
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), str(size))
    bottom.set(qn("w:space"), str(space))
    bottom.set(qn("w:color"), color)
    p_bdr.append(bottom)


def add_field(paragraph, instruction: str, placeholder: str = "1"):
    """Insert a simple field that Word and LibreOffice can evaluate."""
    run = paragraph.add_run(placeholder)
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    paragraph._p.remove(run._r)
    fld = OxmlElement("w:fldSimple")
    fld.set(qn("w:instr"), f" {instruction} ")
    fld.set(qn("w:dirty"), "true")
    fld.append(run._r)
    paragraph._p.append(fld)


def add_inline(paragraph, text, size=10.5, color=INK):
    """Parse **bold**, *italic* and `code` into runs."""
    pattern = re.compile(r"(\*\*.+?\*\*|`[^`]+`|\*[^*]+\*)")
    cursor = 0
    for match in pattern.finditer(text):
        if match.start() > cursor:
            run = paragraph.add_run(text[cursor:match.start()])
            set_run_font(run, BODY_FONT, size, False, color)
        token = match.group(0)
        if token.startswith("**") and token.endswith("**"):
            run = paragraph.add_run(token[2:-2])
            set_run_font(run, BODY_FONT, size, True, color)
        elif token.startswith("`") and token.endswith("`"):
            run = paragraph.add_run(token[1:-1])
            set_run_font(run, "Consolas", max(8.0, size - 1.0), False, RGBColor(0xB3, 0x1B, 0x3A))
            r_pr = run._element.get_or_add_rPr()
            shd = OxmlElement("w:shd")
            shd.set(qn("w:val"), "clear")
            shd.set(qn("w:color"), "auto")
            shd.set(qn("w:fill"), "F1F3F5")
            r_pr.append(shd)
        else:
            run = paragraph.add_run(token[1:-1])
            set_run_font(run, BODY_FONT, size, False, color)
            run.italic = True
        cursor = match.end()
    if cursor < len(text):
        run = paragraph.add_run(text[cursor:])
        set_run_font(run, BODY_FONT, size, False, color)


def set_normal_style(doc):
    style = doc.styles["Normal"]
    style.font.name = BODY_FONT
    style.font.size = Pt(10.5)
    style.font.color.rgb = INK
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:ascii"), BODY_FONT)
    rfonts.set(qn("w:hAnsi"), BODY_FONT)
    rfonts.set(qn("w:eastAsia"), BODY_FONT)
    pf = style.paragraph_format
    pf.line_spacing = 1.5
    pf.space_after = Pt(3)
    pf.space_before = Pt(0)
    pf.first_line_indent = Pt(21)


def style_heading(style, size, color, before, after):
    style.font.name = HEAD_FONT
    style.font.size = Pt(size)
    style.font.bold = True
    style.font.color.rgb = color
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    rfonts.set(qn("w:ascii"), HEAD_FONT)
    rfonts.set(qn("w:hAnsi"), HEAD_FONT)
    rfonts.set(qn("w:eastAsia"), HEAD_FONT)
    pf = style.paragraph_format
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    pf.keep_with_next = True
    pf.first_line_indent = Pt(0)


def setup_styles(doc):
    set_normal_style(doc)
    style_heading(doc.styles["Heading 1"], 16, BLUE, 18, 10)
    style_heading(doc.styles["Heading 2"], 13.5, MID_BLUE, 12, 6)
    style_heading(doc.styles["Heading 3"], 11.5, BLUE, 8, 4)
    caption = doc.styles["Caption"]
    caption.font.name = BODY_FONT
    caption.font.size = Pt(9)
    caption.font.color.rgb = MUTED
    caption.font.italic = False
    caption.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    caption.paragraph_format.space_before = Pt(3)
    caption.paragraph_format.space_after = Pt(8)
    caption.paragraph_format.first_line_indent = Pt(0)


def setup_page(doc):
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.4)
    section.bottom_margin = Cm(2.3)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.5)
    section.header_distance = Cm(1.3)
    section.footer_distance = Cm(1.2)
    section.different_first_page_header_footer = True

    header = section.header
    p = header.paragraphs[0]
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.tab_stops.add_tab_stop(Cm(CONTENT_WIDTH_CM), WD_ALIGN_PARAGRAPH.RIGHT)
    run = p.add_run("LearnFlow 学习流  |  软件需求规格说明书")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    run = p.add_run("\tV1.0")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    add_bottom_border(p, "D9E2EF", 4, 2)

    footer = section.footer
    fp = footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    fp.paragraph_format.first_line_indent = Pt(0)
    run = fp.add_run("第 ")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    add_field(fp, "PAGE", "1")
    run = fp.add_run(" 页 / 共 ")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    add_field(fp, "NUMPAGES", "1")
    run = fp.add_run(" 页")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)


def add_cover(doc):
    band = doc.add_table(rows=1, cols=1)
    band.alignment = WD_TABLE_ALIGNMENT.CENTER
    band.autofit = False
    cell = band.cell(0, 0)
    set_cell_width(cell, CONTENT_WIDTH_CM)
    shade(cell, "17365D")
    set_cell_margins(band, 420, 420, 360, 360)
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    row = band.rows[0]
    row.height = Cm(6.2)
    row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
    remove_table_borders(band)

    p = cell.paragraphs[0]
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_after = Pt(10)
    run = p.add_run("LEARNFLOW  ·  学习流")
    set_run_font(run, HEAD_FONT, 11, True, RGBColor(0xBF, 0xD7, 0xEE))

    p = cell.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_after = Pt(4)
    run = p.add_run("软件需求规格说明书")
    set_run_font(run, HEAD_FONT, 26, True, RGBColor(0xFF, 0xFF, 0xFF))

    p = cell.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    run = p.add_run("Software Requirements Specification")
    set_run_font(run, "Segoe UI", 10.5, False, RGBColor(0xDC, 0xE6, 0xF1))

    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(0)
    spacer.paragraph_format.first_line_indent = Pt(0)
    spacer.paragraph_format.line_spacing = 1.0
    spacer.add_run("").font.size = Pt(10)
    spacer.paragraph_format.space_before = Pt(30)

    info = [
        ("文档编号", "LF-SRS-001"),
        ("版本", "V1.0（基线草案）"),
        ("日期", "2026 年 12 月 4 日"),
        ("文档状态", "内部评审稿"),
        ("编制依据", "AGENTS.md / MVP 业务边界 / 结构化分析模型"),
    ]
    table = doc.add_table(rows=len(info), cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    remove_table_borders(table)
    for i, (key, value) in enumerate(info):
        row = table.rows[i]
        row.height = Cm(0.8)
        row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        for j, text in enumerate((key, value)):
            cell = row.cells[j]
            set_cell_width(cell, 3.6 if j == 0 else 12.4)
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            p = cell.paragraphs[0]
            p.paragraph_format.first_line_indent = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            run = p.add_run(text)
            set_run_font(run, BODY_FONT, 10, j == 0, MUTED if j == 0 else INK)

    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_before = Pt(60)
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("2026 年 12 月")
    set_run_font(run, BODY_FONT, 10.5, False, MUTED)
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run("内部评审稿  ·  请勿外传")
    set_run_font(run, BODY_FONT, 9, False, MUTED)
    doc.add_page_break()


def add_revision(doc):
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(10)
    run = p.add_run("文档修订记录")
    set_run_font(run, HEAD_FONT, 18, True, BLUE)
    add_bottom_border(p, "1F4E79", 10, 6)

    rows = [
        ("版本", "日期", "修订内容", "作者"),
        ("V1.0", "2026-12-04", "建立 MVP 需求基线：结构化分析、数据模型、功能/非功能需求、验收标准", "LearnFlow 项目组"),
    ]
    table = doc.add_table(rows=len(rows), cols=4)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    widths = [2.0, 3.0, 8.6, 2.4]
    for i, values in enumerate(rows):
        for j, value in enumerate(values):
            cell = table.cell(i, j)
            set_cell_width(cell, widths[j])
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            if i == 0:
                shade(cell, "1F4E79")
            p = cell.paragraphs[0]
            p.paragraph_format.first_line_indent = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.1
            run = p.add_run(value)
            set_run_font(run, BODY_FONT, 9, i == 0, RGBColor(0xFF, 0xFF, 0xFF) if i == 0 else INK)
    set_table_borders(table)
    set_cell_margins(table)
    set_repeat_table_header(table.rows[0])
    for row in table.rows:
        set_row_cant_split(row)
    doc.add_page_break()


def parse_table(lines: list[str], start: int):
    rows = []
    i = start
    while i < len(lines) and lines[i].strip().startswith("|"):
        raw = lines[i].strip().strip("|")
        cells = [c.strip() for c in raw.split("|")]
        if not all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
            rows.append(cells)
        i += 1
    if rows:
        width = max(len(r) for r in rows)
        rows = [r + [""] * (width - len(r)) for r in rows]
    return rows, i


def parse_markdown(text: str):
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith("## 1."))
    lines = lines[start:]
    blocks = []
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue
        if stripped.startswith("```"):
            i += 1
            code = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            i += 1
            blocks.append(("code", "\n".join(code)))
            continue
        if stripped.startswith("|"):
            rows, i = parse_table(lines, i)
            if rows:
                blocks.append(("table", rows))
            continue
        image = re.fullmatch(r"!\[(.*?)\]\((.*?)\)", stripped)
        if image:
            blocks.append(("image", image.group(1), image.group(2)))
            i += 1
            continue
        if stripped.startswith("#"):
            level = len(stripped) - len(stripped.lstrip("#"))
            title = stripped[level:].strip()
            blocks.append(("heading", level, title))
            i += 1
            continue
        if stripped == "---":
            blocks.append(("hr",))
            i += 1
            continue
        if stripped.startswith("- "):
            items = []
            while i < len(lines) and lines[i].strip().startswith("- "):
                items.append(lines[i].strip()[2:].strip())
                i += 1
            blocks.append(("bullets", items))
            continue
        if re.match(r"^\d+\.\s+", stripped):
            items = []
            while i < len(lines) and re.match(r"^\d+\.\s+", lines[i].strip()):
                items.append(lines[i].strip())
                i += 1
            blocks.append(("numbered", items))
            continue
        if stripped.startswith(">"):
            quotes = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quotes.append(lines[i].strip()[1:].strip())
                i += 1
            blocks.append(("quote", " ".join(quotes)))
            continue
        para = [stripped]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt.startswith("#")
                or nxt.startswith("|")
                or nxt.startswith("```")
                or nxt.startswith("- ")
                or nxt.startswith(">")
                or nxt == "---"
                or re.match(r"^\d+\.\s+", nxt)
                or re.fullmatch(r"!\[(.*?)\]\((.*?)\)", nxt)
            ):
                break
            para.append(nxt)
            i += 1
        blocks.append(("paragraph", " ".join(para)))
    return blocks


def add_toc(doc, blocks):
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(10)
    run = p.add_run("目录")
    set_run_font(run, HEAD_FONT, 18, True, BLUE)
    add_bottom_border(p, "1F4E79", 10, 6)

    for block in blocks:
        if block[0] != "heading":
            continue
        level, title = block[1], block[2]
        if level not in (2, 3):
            continue
        p = doc.add_paragraph()
        p.paragraph_format.first_line_indent = Pt(0)
        p.paragraph_format.line_spacing = 1.15
        p.paragraph_format.space_after = Pt(2 if level == 2 else 0)
        p.paragraph_format.space_before = Pt(6 if level == 2 else 0)
        if level == 2:
            p.paragraph_format.left_indent = Cm(0)
            run = p.add_run(title)
            set_run_font(run, HEAD_FONT, 10.5, True, INK)
        else:
            p.paragraph_format.left_indent = Cm(0.75)
            run = p.add_run(title)
            set_run_font(run, BODY_FONT, 9.5, False, MUTED)
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_before = Pt(12)
    run = p.add_run("（章节顺序即阅读顺序；页码见页脚）")
    set_run_font(run, BODY_FONT, 8.5, False, MUTED)
    doc.add_page_break()


def add_table(doc, rows):
    cols = len(rows[0])
    table = doc.add_table(rows=len(rows), cols=cols)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    table.allow_autofit = False

    header = [cell.strip() for cell in rows[0]]
    if cols == 4 and header[0] in ("编号", "数据项"):
        widths = [2.7, 7.9, 1.9, 3.5] if header[0] == "编号" else [3.4, 2.7, 4.2, 5.7]
    elif cols == 5:
        widths = [1.8, 5.4, 4.2, 1.6, 3.0]
    elif cols == 3:
        widths = [3.2, 8.8, 4.0]
    elif cols == 2:
        widths = [5.0, 11.0]
    else:
        widths = [CONTENT_WIDTH_CM / cols] * cols

    font_size = 8.5 if cols >= 5 else 8.8
    for i, values in enumerate(rows):
        row = table.rows[i]
        row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        for j, value in enumerate(values):
            cell = row.cells[j]
            set_cell_width(cell, widths[j])
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            if i == 0:
                shade(cell, "1F4E79")
            elif i % 2 == 0:
                shade(cell, "F3F6FA")
            p = cell.paragraphs[0]
            p.paragraph_format.first_line_indent = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.line_spacing = 1.12
            if i == 0:
                add_inline(p, value, font_size, RGBColor(0xFF, 0xFF, 0xFF))
                for run in p.runs:
                    run.bold = True
            else:
                add_inline(p, value, font_size, INK)
                if j == 0 and header[0] in ("编号", "ID", "数据项"):
                    for run in p.runs:
                        run.bold = True
                        run.font.color.rgb = BLUE
        set_row_cant_split(row)
    set_repeat_table_header(table.rows[0])
    set_table_borders(table)
    set_cell_margins(table, 50, 50, 75, 75)
    spacer = doc.add_paragraph()
    spacer.paragraph_format.first_line_indent = Pt(0)
    spacer.paragraph_format.space_after = Pt(0)
    spacer.paragraph_format.line_spacing = 0.6
    spacer.add_run("").font.size = Pt(2)


def add_code(doc, code):
    table = doc.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    cell = table.cell(0, 0)
    set_cell_width(cell, CONTENT_WIDTH_CM)
    shade(cell, "F7F9FC")
    set_cell_margins(table, 90, 90, 120, 120)
    set_table_borders(table, "D9E2EF", 4)
    cell.paragraphs[0]._p.getparent().remove(cell.paragraphs[0]._p)
    for line in code.splitlines():
        p = cell.add_paragraph()
        p.paragraph_format.first_line_indent = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.line_spacing = 1.0
        run = p.add_run(line if line else " ")
        set_run_font(run, "Consolas", 8.2, False, INK, "Consolas")
    set_row_cant_split(table.rows[0])
    spacer = doc.add_paragraph()
    spacer.paragraph_format.first_line_indent = Pt(0)
    spacer.paragraph_format.space_after = Pt(0)
    spacer.paragraph_format.line_spacing = 0.7
    spacer.add_run("").font.size = Pt(2)


def add_picture(doc, alt, rel_path):
    path = (SRC.parent / rel_path).resolve()
    with Image.open(path) as im:
        ratio = im.height / im.width
    width_cm = CONTENT_WIDTH_CM
    height_cm = width_cm * ratio
    if height_cm > 20.0:
        height_cm = 20.0
        width_cm = height_cm / ratio
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.keep_with_next = True
    run = p.add_run()
    shape = run.add_picture(str(path), width=Cm(width_cm), height=Cm(height_cm))
    shape._inline.docPr.set("descr", alt)
    caption = doc.add_paragraph(style="Caption")
    run = caption.add_run(alt)
    set_run_font(run, BODY_FONT, 9, False, MUTED)


def add_paragraph(doc, text, indent=True):
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(21) if indent else Pt(0)
    add_inline(p, text, 10.5, INK)
    return p


def add_bullets(doc, items):
    for item in items:
        p = doc.add_paragraph(style="List Bullet")
        p.paragraph_format.first_line_indent = Pt(0)
        p.paragraph_format.left_indent = Cm(0.7)
        p.paragraph_format.first_line_indent = Cm(-0.35)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.35
        add_inline(p, item, 10.5, INK)


def add_numbered(doc, items):
    for item in items:
        p = doc.add_paragraph()
        p.paragraph_format.first_line_indent = Cm(-0.55)
        p.paragraph_format.left_indent = Cm(0.8)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.35
        add_inline(p, item, 10.5, INK)


def add_hr(doc):
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(0)
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(4)
    add_bottom_border(p, "D9E2EF", 4, 1)


def build():
    text = SRC.read_text(encoding="utf-8")
    blocks = parse_markdown(text)
    doc = Document()
    setup_page(doc)
    setup_styles(doc)

    core = doc.core_properties
    core.title = "LearnFlow 软件需求规格说明书"
    core.subject = "LearnFlow MVP 软件需求规格说明书"
    core.author = "LearnFlow 项目组"
    core.keywords = "LearnFlow, 需求规格说明书, SRS, DFD, ER"
    core.comments = "V1.0 基线草案"

    add_cover(doc)
    add_revision(doc)
    add_toc(doc, blocks)

    first_h1 = True
    for block in blocks:
        kind = block[0]
        if kind == "heading":
            level, title = block[1], block[2]
            if level == 2:
                p = doc.add_heading(title, level=1)
                if not first_h1:
                    p.paragraph_format.page_break_before = True
                first_h1 = False
            elif level == 3:
                doc.add_heading(title, level=2)
            elif level == 4:
                doc.add_heading(title, level=3)
        elif kind == "paragraph":
            add_paragraph(doc, block[1])
        elif kind == "table":
            add_table(doc, block[1])
        elif kind == "code":
            add_code(doc, block[1])
        elif kind == "image":
            add_picture(doc, block[1], block[2])
        elif kind == "bullets":
            add_bullets(doc, block[1])
        elif kind == "numbered":
            add_numbered(doc, block[1])
        elif kind == "quote":
            p = doc.add_paragraph()
            p.paragraph_format.first_line_indent = Pt(0)
            p.paragraph_format.left_indent = Cm(0.5)
            run = p.add_run(block[1])
            set_run_font(run, BODY_FONT, 9.5, False, MUTED)
            run.italic = True
        elif kind == "hr":
            # Chapter headings already start on a new page; an extra empty
            # paragraph here can overflow and create a blank page.
            continue

    # Ask Word/LibreOffice to refresh page fields on open.
    settings = doc.settings.element
    update = OxmlElement("w:updateFields")
    update.set(qn("w:val"), "true")
    settings.append(update)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    build()
