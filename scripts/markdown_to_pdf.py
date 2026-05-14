#!/usr/bin/env python3
import html
import re
import sys
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, Paragraph, Preformatted, SimpleDocTemplate, Spacer, Table, TableStyle


BODY_FONT = "ArialUnicodeMS"
BODY_FONT_PATH = "/System/Library/Fonts/Supplemental/Arial Unicode.ttf"
HEAD_FONT = "STHeitiMedium"
HEAD_FONT_PATH = "/System/Library/Fonts/STHeiti Medium.ttc"
SERIF_FONT = "Georgia"
SERIF_FONT_PATH = "/System/Library/Fonts/Supplemental/Georgia.ttf"
CODE_FONT = "Courier"
CONTENT_WIDTH = A4[0] - 2 * 14 * mm

pdfmetrics.registerFont(TTFont(BODY_FONT, BODY_FONT_PATH))
pdfmetrics.registerFont(TTFont(HEAD_FONT, HEAD_FONT_PATH, subfontIndex=0))
pdfmetrics.registerFont(TTFont(SERIF_FONT, SERIF_FONT_PATH))


def main():
    if len(sys.argv) < 3:
        raise SystemExit("usage: markdown_to_pdf.py input.md output.pdf [title]")

    source = Path(sys.argv[1])
    output = Path(sys.argv[2])
    title = sys.argv[3] if len(sys.argv) > 3 else source.stem
    markdown = source.read_text(encoding="utf-8")

    doc = SimpleDocTemplate(
        str(output),
        pagesize=A4,
        rightMargin=14 * mm,
        leftMargin=14 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        title=title,
        author="Markdown PDF",
    )
    story = MarkdownRenderer().render(markdown)
    doc.build(story)


class MarkdownRenderer:
    def __init__(self):
        base = getSampleStyleSheet()
        self.styles = {
            "p": ParagraphStyle(
                "Body",
                parent=base["BodyText"],
                fontName=BODY_FONT,
                fontSize=11,
                leading=16.8,
                textColor=colors.HexColor("#111827"),
                spaceAfter=7.5,
                alignment=TA_LEFT,
            ),
            "h1": ParagraphStyle(
                "Heading1",
                fontName=HEAD_FONT,
                fontSize=22,
                leading=29,
                textColor=colors.HexColor("#0f172a"),
                spaceBefore=0,
                spaceAfter=10,
            ),
            "h2": ParagraphStyle(
                "Heading2",
                fontName=HEAD_FONT,
                fontSize=16.5,
                leading=22.5,
                textColor=colors.HexColor("#0f172a"),
                spaceBefore=18,
                spaceAfter=8,
            ),
            "h3": ParagraphStyle(
                "Heading3",
                fontName=HEAD_FONT,
                fontSize=12.7,
                leading=18,
                textColor=colors.HexColor("#111827"),
                spaceBefore=11,
                spaceAfter=6,
            ),
            "quote": ParagraphStyle(
                "Quote",
                fontName=BODY_FONT,
                fontSize=10.8,
                leading=16.5,
                leftIndent=10,
                rightIndent=4,
                borderColor=colors.HexColor("#9aa4b2"),
                borderWidth=0,
                borderPadding=8,
                backColor=colors.HexColor("#f6f8fa"),
                textColor=colors.HexColor("#4b5563"),
                spaceBefore=8,
                spaceAfter=10,
            ),
            "code": ParagraphStyle(
                "Code",
                fontName=CODE_FONT,
                fontSize=9,
                leading=13,
                backColor=colors.HexColor("#f6f8fa"),
                borderColor=colors.HexColor("#d8dee4"),
                borderWidth=0.5,
                borderPadding=7,
                leftIndent=0,
                spaceBefore=6,
                spaceAfter=8,
            ),
            "li": ParagraphStyle(
                "ListItem",
                fontName=BODY_FONT,
                fontSize=11,
                leading=16.8,
                leftIndent=13,
                firstLineIndent=-10,
                spaceAfter=4.5,
                textColor=colors.HexColor("#111827"),
            ),
            "table": ParagraphStyle(
                "TableText",
                fontName=BODY_FONT,
                fontSize=9.8,
                leading=13.2,
                textColor=colors.HexColor("#111827"),
            ),
        }

    def render(self, markdown):
        lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        story = []
        paragraph = []
        i = 0

        while i < len(lines):
            line = lines[i]

            if line.strip().startswith("```"):
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                code_lines = []
                i += 1
                while i < len(lines) and not lines[i].strip().startswith("```"):
                    code_lines.append(lines[i])
                    i += 1
                story.append(Preformatted("\n".join(code_lines), self.styles["code"]))
                story.append(Spacer(1, 4))
                i += 1
                continue

            if is_table_start(lines, i):
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                table_lines = []
                while i < len(lines) and "|" in lines[i] and lines[i].strip():
                    table_lines.append(lines[i])
                    i += 1
                story.append(self.make_table(table_lines))
                story.append(Spacer(1, 8))
                continue

            stripped = line.strip()

            if not stripped:
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                i += 1
                continue

            if stripped in ("---", "***", "___"):
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                story.append(Spacer(1, 5))
                story.append(HRFlowable(width="100%", thickness=0.6, color=colors.HexColor("#d8dee4")))
                story.append(Spacer(1, 8))
                i += 1
                continue

            heading = re.match(r"^(#{1,6})\s+(.+)$", stripped)
            if heading:
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                level = min(len(heading.group(1)), 3)
                story.append(Paragraph(inline_markup(heading.group(2)), self.styles[f"h{level}"]))
                if level == 1:
                    story.append(HRFlowable(width="100%", thickness=0.55, color=colors.HexColor("#d8dee4")))
                    story.append(Spacer(1, 7))
                i += 1
                continue

            if stripped.startswith(">"):
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                quote_lines = []
                while i < len(lines) and lines[i].strip().startswith(">"):
                    quote_lines.append(lines[i].strip()[1:].strip())
                    i += 1
                story.append(Paragraph(inline_markup(" ".join(quote_lines)), self.styles["quote"]))
                continue

            list_match = re.match(r"^(\s*)([-*+]|\d+\.)\s+(.+)$", line)
            if list_match:
                self.flush_paragraph(story, paragraph)
                paragraph.clear()
                marker = list_match.group(2)
                text = normalize_task_item(list_match.group(3))
                bullet = marker if marker.endswith(".") else "•"
                story.append(Paragraph(f"{html.escape(bullet)}&nbsp; {inline_markup(text)}", self.styles["li"]))
                i += 1
                continue

            paragraph.append(stripped)
            i += 1

        self.flush_paragraph(story, paragraph)
        return story or [Paragraph(" ", self.styles["p"])]

    def flush_paragraph(self, story, paragraph):
        if paragraph:
            story.append(Paragraph(inline_markup(" ".join(paragraph)), self.styles["p"]))

    def make_table(self, table_lines):
        rows = [split_table_row(line) for line in table_lines]
        if len(rows) > 1 and all(re.fullmatch(r":?-{3,}:?", cell.strip()) for cell in rows[1]):
            rows.pop(1)

        max_cols = max(len(row) for row in rows)
        normalized = []
        for row in rows:
            cells = row + [""] * (max_cols - len(row))
            normalized.append([Paragraph(inline_markup(cell.strip()), self.styles["table"]) for cell in cells])

        table = Table(normalized, colWidths=table_widths(max_cols), repeatRows=1, hAlign="LEFT")
        table.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, -1), BODY_FONT),
            ("FONTNAME", (0, 0), (-1, 0), HEAD_FONT),
            ("GRID", (0, 0), (-1, -1), 0.55, colors.HexColor("#d8dee4")),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f6f8fa")),
            ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#111827")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 7),
            ("RIGHTPADDING", (0, 0), (-1, -1), 7),
            ("TOPPADDING", (0, 0), (-1, -1), 7),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ]))
        return table


def is_table_start(lines, i):
    if i + 1 >= len(lines):
        return False
    return "|" in lines[i] and re.search(r"\|\s*:?-{3,}:?\s*(\||$)", lines[i + 1])


def split_table_row(line):
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|"):
        stripped = stripped[:-1]
    return [cell.strip() for cell in stripped.split("|")]


def table_widths(column_count):
    if column_count <= 1:
        return [CONTENT_WIDTH]
    if column_count == 3:
        return [CONTENT_WIDTH * 0.19, CONTENT_WIDTH * 0.39, CONTENT_WIDTH * 0.42]
    return [CONTENT_WIDTH / column_count] * column_count


def normalize_task_item(text):
    text = re.sub(r"^\[[ xX]\]\s*", lambda m: "[x] " if "x" in m.group(0).lower() else "[ ] ", text)
    return text


def inline_markup(text):
    placeholders = []

    def stash(value):
        placeholders.append(value)
        return f"@@MDPDF{len(placeholders) - 1}@@"

    text = re.sub(r"`([^`]+)`", lambda m: stash(f'<font name="{CODE_FONT}">{html.escape(m.group(1))}</font>'), text)
    text = html.escape(text)
    text = re.sub(r"\*\*([^*]+)\*\*", rf'<font name="{HEAD_FONT}" color="#111827">\1</font>', text)
    text = re.sub(r"__([^_]+)__", rf'<font name="{HEAD_FONT}" color="#111827">\1</font>', text)
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<font color="#0969da">\1</font>', text)
    text = apply_latin_font(text)
    for idx, value in enumerate(placeholders):
        text = text.replace(f"@@MDPDF{idx}@@", value)
    return text


def apply_latin_font(text):
    def wrap(match):
        value = match.group(0)
        return f'<font name="{SERIF_FONT}">{value}</font>'

    parts = re.split(r"(<[^>]+>|@@MDPDF\d+@@)", text)
    for index, part in enumerate(parts):
        if part.startswith("<") or part.startswith("@@MDPDF"):
            continue
        parts[index] = re.sub(r"\b[A-Za-z0-9$%+.,:/()_-]{2,}\b", wrap, part)
    return "".join(parts)


if __name__ == "__main__":
    main()
