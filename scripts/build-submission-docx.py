import re
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "SUBMISSION.md"
OUT = ROOT / "docs" / "Milo-Atoms-Demo-Submission-Sam.docx"

BLUE = RGBColor(0x1D, 0x4E, 0xD8)
INK = RGBColor(0x0F, 0x17, 0x2A)
BODY = RGBColor(0x33, 0x41, 0x55)
MUTED = RGBColor(0x64, 0x74, 0x8B)
GREEN = RGBColor(0x05, 0x96, 0x69)
RED = RGBColor(0xB9, 0x1C, 0x1C)

doc = Document()
section = doc.sections[0]
section.page_width = Cm(21.0)
section.page_height = Cm(29.7)
section.top_margin = Cm(2.1)
section.bottom_margin = Cm(2.0)
section.left_margin = Cm(2.2)
section.right_margin = Cm(2.2)

styles = doc.styles
normal = styles["Normal"]
normal.font.name = "Calibri"
normal.font.size = Pt(10.5)
normal.font.color.rgb = BODY
normal.element.rPr.rFonts.set(qn("w:eastAsia"), "PingFang SC")
normal.paragraph_format.line_spacing = 1.35
normal.paragraph_format.space_after = Pt(5)

def set_run_font(run, size=None, bold=None, color=None, mono=False):
    run.font.name = "Consolas" if mono else "Calibri"
    run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "PingFang SC")
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.bold = bold
    if color is not None:
        run.font.color.rgb = color

def shade(paragraph, fill):
    pPr = paragraph._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    pPr.append(shd)

def border_bottom(paragraph, color="D9E2F3"):
    pPr = paragraph._p.get_or_add_pPr()
    pBdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), "8")
    bottom.set(qn("w:space"), "6")
    bottom.set(qn("w:color"), color)
    pBdr.append(bottom)
    pPr.append(pBdr)

def add_rich(paragraph, text, size=10.5, color=BODY, base_bold=False):
    text = text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
    parts = re.split(r"(\*\*[^*]+\*\*|`[^`]+`)", text)
    for part in parts:
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            run = paragraph.add_run(part[2:-2])
            set_run_font(run, size=size, bold=True, color=INK)
        elif part.startswith("`") and part.endswith("`") and len(part) > 2:
            run = paragraph.add_run(part[1:-1])
            set_run_font(run, size=max(8.5, size - 1), bold=base_bold, color=RGBColor(0x47, 0x55, 0x69), mono=True)
        else:
            run = paragraph.add_run(part)
            set_run_font(run, size=size, bold=base_bold, color=color)

def add_heading(text, level):
    p = doc.add_paragraph()
    p.paragraph_format.keep_with_next = True
    if level == 1:
        p.paragraph_format.space_before = Pt(14)
        p.paragraph_format.space_after = Pt(6)
        run = p.add_run(text)
        set_run_font(run, size=14.5, bold=True, color=BLUE)
        border_bottom(p, "DBEAFE")
    else:
        p.paragraph_format.space_before = Pt(9)
        p.paragraph_format.space_after = Pt(3)
        run = p.add_run(text)
        set_run_font(run, size=11.5, bold=True, color=INK)

def add_bullet(text, level=0):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.left_indent = Cm(0.55 + 0.45 * level)
    p.paragraph_format.first_line_indent = Cm(-0.35)
    p.paragraph_format.space_after = Pt(3)
    if text.startswith("✅ "):
        r = p.add_run("✓  ")
        set_run_font(r, size=10.5, bold=True, color=GREEN)
        add_rich(p, text[2:])
    elif text.startswith("❌ "):
        r = p.add_run("✕  ")
        set_run_font(r, size=10.5, bold=True, color=RED)
        add_rich(p, text[2:])
    else:
        add_rich(p, text)

def add_number(text, num):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Cm(0.65)
    p.paragraph_format.first_line_indent = Cm(-0.5)
    p.paragraph_format.space_after = Pt(3)
    r = p.add_run(f"{num}.  ")
    set_run_font(r, size=10.5, bold=True, color=INK)
    add_rich(p, text)

def add_code(lines):
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Cm(0.35)
    p.paragraph_format.space_before = Pt(3)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.line_spacing = 1.15
    shade(p, "F1F5F9")
    run = p.add_run("\n".join(lines))
    set_run_font(run, size=8.5, color=RGBColor(0x33, 0x41, 0x55), mono=True)

def add_table(rows):
    header = [c.strip() for c in rows[0].strip().strip("|").split("|")]
    body = []
    for line in rows[1:]:
        if re.match(r"^\s*\|?[\s:|-]+\|?\s*$", line):
            continue
        body.append([c.strip() for c in line.strip().strip("|").split("|")])
    table = doc.add_table(rows=1, cols=len(header))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    for i, value in enumerate(header):
        hdr[i].text = ""
        p = hdr[i].paragraphs[0]
        p.paragraph_format.space_after = Pt(0)
        run = p.add_run(value)
        set_run_font(run, size=9, bold=True, color=INK)
        shade(p, "EEF2FF")
    for row in body:
        cells = table.add_row().cells
        for i, value in enumerate(row[: len(header)]):
            cells[i].text = ""
            p = cells[i].paragraphs[0]
            p.paragraph_format.space_after = Pt(1)
            add_rich(p, value, size=8.8)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)

lines = SRC.read_text(encoding="utf-8").splitlines()
i = 0
first_h1 = True
while i < len(lines):
    line = lines[i].rstrip()
    if not line.strip() or line.strip() == "---":
        i += 1
        continue
    if line.startswith("```"):
        code = []
        i += 1
        while i < len(lines) and not lines[i].startswith("```"):
            code.append(lines[i])
            i += 1
        add_code(code)
        i += 1
        continue
    if line.startswith("# "):
        if first_h1:
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(4)
            run = p.add_run(line[2:].strip())
            set_run_font(run, size=21, bold=True, color=INK)
            first_h1 = False
        else:
            add_heading(line[2:].strip(), 1)
        i += 1
        continue
    if line.startswith("## "):
        add_heading(line[3:].strip(), 1)
        i += 1
        continue
    if line.startswith("### "):
        add_heading(line[4:].strip(), 2)
        i += 1
        continue
    if line.startswith("|"):
        rows = []
        while i < len(lines) and lines[i].strip().startswith("|"):
            rows.append(lines[i].strip())
            i += 1
        add_table(rows)
        continue
    if line.startswith("> "):
        p = doc.add_paragraph()
        p.paragraph_format.left_indent = Cm(0.3)
        p.paragraph_format.space_after = Pt(2)
        add_rich(p, line[2:].strip(), size=9.5, color=MUTED)
        i += 1
        continue
    if re.match(r"^\s*[-*]\s+", line):
        text = re.sub(r"^\s*[-*]\s+", "", line)
        add_bullet(text)
        i += 1
        continue
    if re.match(r"^\s*\d+\.\s+", line):
        m = re.match(r"^\s*(\d+)\.\s+(.*)$", line)
        add_number(m.group(2), m.group(1))
        i += 1
        continue
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(5)
    add_rich(p, line.strip())
    i += 1

# Footer
footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
fr = footer.add_run("Milo — Atoms Demo 笔试提交文档  ·  Sam  ·  2026-12-27")
set_run_font(fr, size=8, color=RGBColor(0x94, 0xA3, 0xB8))

doc.core_properties.title = "Milo — Atoms Demo 笔试提交文档 — Sam"
doc.core_properties.author = "Sam"
doc.save(OUT)
print(f"saved {OUT}")
