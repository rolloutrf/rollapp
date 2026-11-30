from datetime import date
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

output = Path(sys.argv[1])
office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
package = "http://schemas.openxmlformats.org/package/2006/relationships"
spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

def relations(*links):
    parts = "".join(
        f'<Relationship Id="{key}" Type="{office}{kind}" Target="{target}"{mode}/>'
        for key, kind, target, mode in links
    )
    return f'<Relationships xmlns="{package}">{parts}</Relationships>'

def worksheet(rows):
    return f'<worksheet xmlns="{spreadsheet}"><sheetData>{rows}</sheetData></worksheet>'

def inline(reference, value):
    return f'<c r="{reference}" t="inlineStr"><is><t>{value}</t></is></c>'

def row(index, *cells):
    return f'<row r="{index}">{"".join(cells)}</row>'

def archive(name, parts, compression=ZIP_STORED):
    with ZipFile(output / name, "w", compression) as document:
        for path, text in parts.items():
            document.writestr(path, text)

meta = {
    "_rels/.rels": relations(("document", "officeDocument", "book/workbook.xml", "")),
    "book/workbook.xml": f'''<workbook xmlns="{spreadsheet}" xmlns:r="{office}">
      <workbookPr date1904="1"/>
      <sheets>
        <sheet name="Сводка" sheetId="1" r:id="r1" />
        <sheet name="Операции" sheetId="2" r:id="r2" />
      </sheets>
    </workbook>''',
    "book/_rels/workbook.xml.rels": relations(
        ("r1", "worksheet", "/sheets/info.xml", ""),
        ("r2", "worksheet", "../sheets/ops%20bank.xml", ""),
        ("strings", "sharedStrings", "strings.xml", ""),
        ("style", "styles", "styles.xml", ""),
    ),
    "sheets/info.xml": worksheet(row(1, inline("A1", "Сводка операций"))),
    "book/strings.xml": f'''<sst xmlns="{spreadsheet}">
      <si><t>Дата операции</t></si>
      <si><r><t xml:space="preserve">Книжный </t></r><r><t>склад &amp; магазин</t></r></si>
      <si><t>Ежедневник</t></si>
    </sst>''',
    "book/styles.xml": f'''<styleSheet xmlns="{spreadsheet}">
      <numFmts count="1"><numFmt numFmtId="180" formatCode="[$-419]dd.mm.yyyy hh:mm"/></numFmts>
      <cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="180"/></cellXfs>
    </styleSheet>''',
}

header = row(4, '<c r="A4" t="s"><v>0</v></c>', inline("D4", "Описание"),
             inline("F4", "Сумма операции"), inline("G4", "Валюта операции"),
             inline("H4", "Товар"), inline("L4", "Цена за единицу"))
serial = (date(2026, 11, 9) - date(1904, 1, 1)).days
first = row(5, f'<c r="A5" s="1"><v>{serial}.75</v></c>', '<c r="D5" t="s"><v>1</v></c>',
            '<c r="F5"><f>-1399.5</f><v>-1399.50</v></c>', inline("G5", "USD"),
            '<c r="H5" t="s"><v>2</v></c>', '<c r="L5"><v>1.275E1</v></c>')
missing_date_style = row(6, f'<c r="A6"><v>{serial}</v></c>', inline("D6", "Магазин"),
                         '<c r="F6"><v>-200</v></c>')
transfer = row(7, inline("A7", "09.11.2026"), inline("D7", "Перевод между счетами"),
               '<c r="F7"><v>-10</v></c>')
typed_date = row(8, '<c r="A8" t="d"><v>2026-11-09T00:05:02.003+03:00</v></c>',
                 inline("D8", "Магазин у дома"), '<c r="F8"><v>-200</v></c>')
archive("formats.xlsx", {
    **meta, "sheets/ops bank.xml": worksheet(header + first + missing_date_style + transfer + typed_date)
})
archive("external.xlsx", {
    **meta,
    "_rels/.rels": relations(("document", "officeDocument", "https://example.invalid/workbook.xml", ' TargetMode="External"')),
})
external_entity = '<!DOCTYPE worksheet [<!ENTITY external SYSTEM "https://example.invalid/entity">]>'
archive("doctype.xlsx", {**meta, "sheets/ops bank.xml": external_entity + worksheet(header + first)})
many = "".join(
    row(index, inline(f"A{index}", "09.11.2026"), inline(f"D{index}", "Книжный магазин"),
        f'<c r="F{index}"><v>-200</v></c>')
    for index in range(5, 1006)
)
archive("oversized-history.xlsx", {**meta, "sheets/ops bank.xml": worksheet(header + many)}, ZIP_DEFLATED)
