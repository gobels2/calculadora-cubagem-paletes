"""Gera os arquivos de exemplo. Todos os dados são inventados.

    python exemplos/gerar_exemplo.py

Escreve pedidos-exemplo.csv, pedidos-exemplo.xlsx e tabela-medidas.csv nesta pasta,
e atualiza a cópia dos dois CSV que o index.html usa em #demo.
Só usa a biblioteca padrão do Python. O resultado é sempre o mesmo.
"""
import random
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
PAGE = HERE.parent / "index.html"

# SKU, produto, comprimento, largura e altura da caixa em cm, unidades por palete ("" = não sei)
PRODUCTS = [
    ("CAD-A01", "Cadeira Modelo A", "62", "58", "34,5", "14"),
    ("CAD-B01", "Cadeira Modelo B", "66", "60", "38", "10"),
    ("MES-A01", "Mesa Dobrável Modelo A", "92", "62", "7,5", "24"),
    ("MES-B01", "Mesa Lateral Modelo B", "48", "48", "12", "40"),
    ("BAN-A01", "Banqueta Modelo A", "45", "45", "40", "18"),
    ("EST-A01", "Estante 5 Prateleiras", "94", "34", "14", "30"),
    ("CRI-A01", "Criado-mudo Modelo A", "52", "42", "16", "32"),
    ("LUM-A01", "Luminária de Mesa", "24", "24", "42", "72"),
    ("LUM-B01", "Luminária de Piso", "38", "32", "28", "48"),
    ("CXO-P01", "Caixa Organizadora Pequena", "36", "26", "20", "96"),
    ("CXO-G01", "Caixa Organizadora Grande", "60", "42", "36", "20"),
    ("TAP-A01", "Tapete Sala Enrolado", "152", "18", "18", "36"),
    ("COL-S01", "Colchonete Solteiro", "90", "36", "36", "12"),
    ("PAN-A01", "Jogo de Panelas", "56", "32", "30", "36"),
    ("VAR-A01", "Varal de Chão", "108", "58", "6", "40"),
    ("LIX-A01", "Lixeira 30 Litros", "34", "34", "52", "24"),
    ("CAB-A01", "Cabideiro de Parede", "82", "14", "8", "120"),
    ("ESP-A01", "Espelho Redondo", "66", "66", "8", ""),
    ("VEN-A01", "Ventilador de Mesa", "44", "42", "22", "45"),
    ("MAL-A01", "Mala de Bordo", "57", "38", "25", "28"),
]
NO_SIZE = ("PUF-A01", "Pufe Redondo")  # vendido, e fora da tabela de medidas de propósito
STATUS = ["Concluído", "Enviado", "A Enviar"]
ORDER_HEADER = ["ID do pedido", "Status do pedido", "Número de referência SKU", "Nome do Produto", "Quantidade"]
SIZE_HEADER = ["SKU", "Produto", "Comprimento", "Largura", "Altura", "Unidades por palete"]
ORDER_COUNT = 60
CANCELLED = {9, 23, 38, 51}


def make_orders():
    rng = random.Random(2026)
    names = [(p[0], p[1]) for p in PRODUCTS]
    # Cada produto aparece ao menos uma vez. O resto é sorteado.
    picks = names + [NO_SIZE, NO_SIZE] + [rng.choice(names) for _ in range(ORDER_COUNT - len(names) - 2)]
    rng.shuffle(picks)
    rows = []
    for n, (sku, name) in enumerate(picks, 1):
        status = "Cancelado" if n in CANCELLED else rng.choice(STATUS)
        rows.append([f"EX-{n:04d}", status, sku, name, rng.randint(1, 12)])
    return rows


def csv_text(rows):
    return "".join(";".join(str(c) for c in row) + "\n" for row in rows)


def write_xlsx(path, rows):
    strings = {}
    body = []
    for r, row in enumerate(rows, 1):
        cells = []
        for c, value in enumerate(row):
            ref = f"{chr(65 + c)}{r}"
            if isinstance(value, int):
                cells.append(f'<c r="{ref}"><v>{value}</v></c>')
            else:
                cells.append(f'<c r="{ref}" t="s"><v>{strings.setdefault(value, len(strings))}</v></c>')
        body.append(f'<row r="{r}">{"".join(cells)}</row>')

    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    ooxml = "http://schemas.openxmlformats.org"
    main = f'xmlns="{ooxml}/spreadsheetml/2006/main"'
    office = f"{ooxml}/officeDocument/2006/relationships"
    package = f"{ooxml}/package/2006"
    sheet_type = "application/vnd.openxmlformats-officedocument.spreadsheetml"
    items = "".join(f"<si><t>{escape(s)}</t></si>" for s in strings)
    parts = {
        "[Content_Types].xml":
            f'<Types xmlns="{package}/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/xl/workbook.xml" ContentType="{sheet_type}.sheet.main+xml"/>'
            f'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="{sheet_type}.worksheet+xml"/>'
            f'<Override PartName="/xl/sharedStrings.xml" ContentType="{sheet_type}.sharedStrings+xml"/></Types>',
        "_rels/.rels":
            f'<Relationships xmlns="{package}/relationships">'
            f'<Relationship Id="rId1" Type="{office}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml":
            f'<workbook {main} xmlns:r="{office}"><sheets><sheet name="Pedidos" sheetId="1" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels":
            f'<Relationships xmlns="{package}/relationships">'
            f'<Relationship Id="rId1" Type="{office}/worksheet" Target="worksheets/sheet1.xml"/>'
            f'<Relationship Id="rId2" Type="{office}/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
        "xl/sharedStrings.xml": f"<sst {main}>{items}</sst>",
        "xl/worksheets/sheet1.xml": f'<worksheet {main}><sheetData>{"".join(body)}</sheetData></worksheet>',
    }
    with zipfile.ZipFile(path, "w") as archive:
        for name, xml in parts.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, head + xml)


def update_page(blocks):
    page = PAGE.read_text(encoding="utf-8")
    for block_id, text in blocks.items():
        pattern = rf'(<script type="text/plain" id="{block_id}">\n).*?(</script>)'
        page, count = re.subn(pattern, lambda m: m[1] + text + m[2], page, flags=re.S)
        if count != 1:
            raise SystemExit(f"index.html: não achei o bloco {block_id}")
    PAGE.write_text(page, encoding="utf-8", newline="\n")


def main():
    orders = [ORDER_HEADER, *make_orders()]
    sizes = [SIZE_HEADER, *PRODUCTS]
    # O BOM faz o Excel abrir os acentos certos.
    for name, rows in (("pedidos-exemplo.csv", orders), ("tabela-medidas.csv", sizes)):
        (HERE / name).write_text(csv_text(rows), encoding="utf-8-sig", newline="\n")
    write_xlsx(HERE / "pedidos-exemplo.xlsx", orders)
    update_page({"demo-pedidos": csv_text(orders), "demo-medidas": csv_text(sizes)})
    print(f"{len(orders) - 1} pedidos e {len(PRODUCTS)} produtos")


if __name__ == "__main__":
    main()
