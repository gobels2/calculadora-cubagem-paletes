'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const Cubagem = require('../core.js');
const XlsxLite = require('../xlsx-lite.js');

const root = path.join(__dirname, '..');
const bytesOf = (name) => new Uint8Array(fs.readFileSync(path.join(root, name)));
const bufferOf = (name) => {
  const b = bytesOf(name);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const csvRows = (name) => Cubagem.parseCsv(Cubagem.decodeText(bytesOf(name)));

const HEADER = ['SKU', 'Quantidade', 'Status'];
const SIZES = Cubagem.parseSizeTable([
  ['SKU', 'Comprimento', 'Largura', 'Altura', 'Unidades por palete'],
  ['A', '10', '20', '30', '40'],
  ['B', '50', '40', '30', ''],
]);
const cubageOf = (rows, sizes = SIZES) => Cubagem.cubage(rows, Cubagem.findColumns(rows), sizes);

// ---------------------------------------------------------------- reading

test('parseCsv: semicolon, quoted separator, BOM', () => {
  assert.deepEqual(Cubagem.parseCsv('\uFEFFSKU;Quantidade\n"A;1";2\n'), [['SKU', 'Quantidade'], ['A;1', '2']]);
});

test('parseCsv: comma, CRLF, doubled quote, line break in a cell, inch mark', () => {
  assert.deepEqual(Cubagem.parseCsv('SKU,Nome\r\nA,"Mesa ""X""\nazul"\r\nB,Tubo 5" preto'),
    [['SKU', 'Nome'], ['A', 'Mesa "X"\nazul'], ['B', 'Tubo 5" preto']]);
});

test('parseCsv: a title with the other separator does not decide', () => {
  const header = ['SKU', 'Quantidade', 'Status'];
  assert.deepEqual(Cubagem.parseCsv('Vendas de 1 a 31, todas as lojas\nSKU;Quantidade;Status\nA;1;Enviado\n')[1], header);
  assert.deepEqual(Cubagem.parseCsv('Vendas; todas; as; lojas\n"SKU","Quantidade","Status"\nA,1,Enviado\n')[1], header);
});

test('parseCsv: a quote that never closes is an error, not a short file', () => {
  assert.throws(() => Cubagem.parseCsv('SKU;Quantidade\n"A;1\nB;2\n'), /aspas/);
});

test('parseNumber: decimal comma', () => {
  assert.equal(Cubagem.parseNumber('12,5'), 12.5);
  assert.equal(Cubagem.parseNumber('1.234,5'), 1234.5);
});

test('parseNumber: other forms, and text is NaN', () => {
  assert.equal(Cubagem.parseNumber(' 3 '), 3);
  assert.equal(Cubagem.parseNumber('1.000'), 1000);
  assert.equal(Cubagem.parseNumber('12.5'), 12.5);
  assert.equal(Cubagem.parseNumber('0.125'), 0.125);
  for (const bad of ['', 'abc', '12 cm', '1,2,3', undefined]) assert.ok(Number.isNaN(Cubagem.parseNumber(bad)), String(bad));
});

test('decodeText: Windows-1252 file', () => {
  assert.equal(Cubagem.decodeText(Uint8Array.from([0x44, 0x65, 0x73, 0x63, 0x72, 0x69, 0xE7, 0xE3, 0x6F])), 'Descrição');
});

test('decodeText: UTF-8 with BOM', () => {
  assert.equal(Cubagem.decodeText(new TextEncoder().encode('\uFEFFDescrição')), 'Descrição');
});

test('fileKind: names the files that it cannot read', () => {
  const ascii = (s) => new TextEncoder().encode(s);
  assert.equal(Cubagem.fileKind(Uint8Array.from([0x50, 0x4B, 3, 4])), 'xlsx');
  assert.equal(Cubagem.fileKind(ascii('SKU;Quantidade')), 'csv');
  assert.throws(() => Cubagem.fileKind(Uint8Array.from([0xD0, 0xCF, 0x11, 0xE0])), /\.xls antigo.*senha/);
  assert.throws(() => Cubagem.fileKind(ascii('%PDF-1.7')), /não é uma planilha/);
  assert.throws(() => Cubagem.fileKind(ascii('  <html>')), /não é uma planilha/);
  assert.throws(() => Cubagem.fileKind(new Uint8Array(0)), /vazio/);
});

// ---------------------------------------------------------------- columns

test('findColumns: a missing column is named', () => {
  assert.throws(() => Cubagem.findColumns([['Pedido', 'Quantidade', 'Status']]), /SKU/);
});

test('findColumns: the message names only the missing columns, and lists the headers', () => {
  assert.throws(() => Cubagem.findColumns([['Pedido', 'Quantidade', 'Status']]), (e) => {
    assert.match(e.message, /Não encontrei a coluna SKU\./);
    assert.match(e.message, /Pedido, Quantidade, Status/);
    return true;
  });
  assert.throws(() => Cubagem.findColumns([['SKU', 'Preço']]), /Não encontrei as colunas Quantidade e Status\..*SKU, Preço/s);
  assert.throws(() => Cubagem.findColumns([['Olá'], ['Nome', 'Cidade']]), /colunas SKU, Quantidade e Status\..*Nome, Cidade/s);
  assert.throws(() => Cubagem.findColumns([]), /vazia/);
  // The size table on the wrong box: "Unidades por palete" is not the quantity of an order.
  assert.throws(() => Cubagem.findColumns(csvRows('exemplos/tabela-medidas.csv')), /colunas Quantidade e Status\./);
});

test('findColumns: Shopee headers', () => {
  const found = Cubagem.findColumns([['ID do pedido', 'Status do pedido', 'Status da Devolução / Reembolso',
    'Nº de referência do SKU principal', 'Nome do Produto', 'Número de referência SKU', 'Quantidade', 'Quantidade devolvida']]);
  assert.deepEqual(found, { headerRow: 0, sku: 5, qty: 6, status: 1, parentSku: 3 });
});

test('findColumns: Mercado Livre headers below a title, with "Unidades" and "Estado" twice', () => {
  const found = Cubagem.findColumns([
    ['Vendas'], ['Estado das suas vendas'], [],
    ['N.º de venda', 'Data da venda', 'Estado', 'Descrição do status', 'Unidades', 'SKU', 'Título do anúncio', 'Estado', 'Unidades'],
  ]);
  assert.deepEqual(found, { headerRow: 3, sku: 5, qty: 4, status: 2, parentSku: -1 });
});

// Look-alike columns stay in every row. Only the true column is renamed.
const EXPORTS = {
  'Mercado Livre': {
    header: ['N.º de venda', 'Estado', 'Descrição do status', 'Unidades', 'Total', 'SKU', 'Peso total SKU', 'Estado', 'Unidades'],
    row: ['1', 'Venda cancelada', 'O comprador cancelou', '5', '10', 'A', '0.5', 'São Paulo', '5'],
    columns: { SKU: 5, Quantidade: 3, Status: 1 },
  },
  Shopee: {
    header: ['ID do pedido', 'Status do pedido', 'Status da Devolução / Reembolso', 'Nº de referência do SKU principal',
      'Número de referência SKU', 'Quantidade', 'Quantidade devolvida', 'Peso total SKU', 'Estado', 'Unidades'],
    row: ['1', 'Cancelado', '', 'A', 'A', '5', '0', '0.5', 'São Paulo', '5'],
    columns: { SKU: 4, Quantidade: 5, Status: 1 },
  },
  'any other': {
    header: ['SKU', 'Quantidade', 'Status', 'Peso total SKU', 'Quantidade devolvida', 'Status da devolução', 'Estado', 'Unidades'],
    row: ['A', '5', 'Cancelado', '0.5', '0', '', 'São Paulo', '5'],
    columns: { SKU: 0, Quantidade: 1, Status: 2 },
  },
};
for (const [name, { header, row, columns }] of Object.entries(EXPORTS)) {
  test(`findColumns: ${name}, the true columns are found among look-alikes`, () => {
    const found = Cubagem.findColumns([['Um título'], header, row]);
    assert.deepEqual([found.sku, found.qty, found.status], Object.values(columns));
  });
  for (const [label, index] of Object.entries(columns)) {
    test(`findColumns: ${name}, a renamed ${label} column stops the page`, () => {
      const renamed = header.with(index, 'Nome novo');
      assert.throws(() => cubageOf([['Um título'], renamed, row]), (e) => {
        assert.match(e.message, new RegExp(`Não encontrei a coluna ${label}[ .]`));
        assert.match(e.message, /Nome novo/);
        return true;
      });
    });
  }
}

test('findColumns: a true column that appears twice is an error, not a guess', () => {
  assert.throws(() => Cubagem.findColumns([['SKU', 'Quantidade', 'Status', 'Status']]), /mais de uma vez.*: Status\./);
});

test('a row with more cells than the header is an error: an unquoted decimal comma', () => {
  const sizes = 'SKU,Comprimento,Largura,Altura,Unidades por palete\nB,10,20,30,4\nA,62,58,34,5,14\n';
  assert.throws(() => Cubagem.parseSizeTable(Cubagem.parseCsv(sizes)), /Linha 3.*mais células.*com vírgula.*34,5/s);
  assert.throws(() => Cubagem.findColumns([['Preço', ...HEADER], ['12', '50', 'A', '1', 'Enviado']]), /Linha 2.*mais células/s);
  assert.throws(() => Cubagem.findColumns(Cubagem.parseCsv('SKU;Quantidade;Status\nA;1;Enviado;x\n')), /Linha 2.*com ponto e vírgula/s);
});

test('semicolon file: empty extra cells are harmless, as Excel writes them', () => {
  const sizes = Cubagem.parseSizeTable(Cubagem.parseCsv('SKU;Comprimento;Largura;Altura\nA;62;58;34,5;\nB;1;2;3;;\n'));
  assert.deepEqual([...sizes.keys()], ['A', 'B']);
  assert.equal(sizes.get('A').a, 34.5);
  const orders = Cubagem.parseCsv('SKU;Quantidade;Status\nA;2;Enviado;\nB;1;Enviado;;\n');
  assert.deepEqual(cubageOf(orders).perSku.map((x) => [x.sku, x.units]), [['A', 2], ['B', 1]]);
});

test('comma file: an empty extra cell stops too, because it is probably an unquoted decimal comma', () => {
  const cause = /Linha 2.*34,5.*aspas.*\.xlsx.*ponto e vírgula/s;
  assert.throws(() => Cubagem.parseSizeTable(Cubagem.parseCsv('SKU,Comprimento,Largura,Altura,Unidades por palete\nA,62,58,34,5,\n')), cause);
  assert.throws(() => Cubagem.findColumns(Cubagem.parseCsv('SKU,Quantidade,Status\nA,1,Enviado,\n')), cause);
});

test('a blank row longer than the header is skipped, with both separators', () => {
  for (const separator of [';', ',']) {
    const read = (text) => Cubagem.parseCsv(text.replaceAll('|', separator));
    assert.deepEqual([...Cubagem.parseSizeTable(read('SKU|Comprimento|Largura|Altura\n||||||\nA|1|2|3\n')).keys()], ['A']);
    assert.equal(cubageOf(read('SKU|Quantidade|Status\nA|2|Enviado\n|||||\n')).perSku[0].units, 2);
  }
});// ---------------------------------------------------------------- size table

test('parseSizeTable: cm with a decimal comma, units per pallet can be absent', () => {
  const sizes = Cubagem.parseSizeTable([
    ['Produto', 'sku', 'Comprimento (cm)', 'Largura (cm)', 'Altura (cm)', 'Unidades por pallet'],
    ['Mesa', ' mesa-1 ', '120,5', '60', '8', '30'],
    ['Banco', 'BANCO-1', '40', '40', '45', ''],
    ['', '', '', '', '', ''],
  ]);
  assert.deepEqual([...sizes], [
    ['MESA-1', { c: 120.5, l: 60, a: 8, porPalete: 30 }],
    ['BANCO-1', { c: 40, l: 40, a: 45, porPalete: null }],
  ]);
  const plain = Cubagem.parseSizeTable([['SKU', 'Comprimento', 'Largura', 'Altura'], ['A', '1', '2', '3']]);
  assert.equal(plain.get('A').porPalete, null);
});

test('parseSizeTable: stops on what it does not understand', () => {
  const head = ['SKU', 'Comprimento', 'Largura', 'Altura', 'Unidades por palete'];
  const table = (...rows) => () => Cubagem.parseSizeTable([head, ...rows]);
  assert.throws(() => Cubagem.parseSizeTable([['SKU', 'Largura']]), /colunas Comprimento e Altura/);
  assert.throws(() => Cubagem.parseSizeTable([['SKU', 'Comprimento (mm)', 'Largura (mm)', 'Altura (mm)']]), /centímetros/);
  assert.throws(table(['A', '10 cm', '20', '30', '']), /Linha 2.*Comprimento.*10 cm/);
  assert.throws(table(['A', '10', '0', '30', '']), /Linha 2.*Largura/);
  assert.throws(table(['A', '10', '20', '1200', '']), /Linha 2.*Altura.*centímetros/);
  assert.throws(table(['A', '10', '20', '30', '-4']), /Linha 2.*Unidades por palete/);
  assert.throws(table(['', '10', '20', '30', '4']), /Linha 2.*SKU/);
  assert.throws(table(['A', '10', '20', '30', '4'], ['a', '10', '20', '31', '4']), /Linha 3.*A.*repetido/);
  assert.throws(table(), /nenhum produto/);
});

// ---------------------------------------------------------------- volume

test('cubage: skips cancelled rows, lists missing sizes, never guesses', () => {
  const r = cubageOf([HEADER,
    ['A', '2', 'Enviado'], ['B', '1', 'Concluído'], ['C', '5', 'Enviado'], ['A', '3', 'Cancelado']]);
  assert.equal(r.totalM3.toFixed(3), '0.072');
  assert.deepEqual(r.missing, ['C']);
  assert.equal(r.skippedCancelled, 1);
  assert.deepEqual(r.perSku.map((x) => [x.sku, x.units, x.m3 === null ? null : x.m3.toFixed(3)]),
    [['A', 2, '0.012'], ['B', 1, '0.060'], ['C', 5, null]]);
});

test('cubage: a table row without all three sizes counts as missing', () => {
  const sizes = Cubagem.parseSizeTable([['SKU', 'Comprimento', 'Largura', 'Altura', 'Unidades por palete'], ['A', '10', '', '30', '4']]);
  assert.deepEqual(cubageOf([HEADER, ['A', '1', 'Enviado']], sizes).missing, ['A']);
});

test('cubage: every row that does not enter the total is counted', () => {
  const r = cubageOf([HEADER,
    ['A', '1', 'Enviado'], ['A', '', 'Enviado'], ['A', 'dois', 'Enviado'], ['A', '1,5', 'Enviado'], ['A', '0', 'Enviado'],
    ['', '4', 'Enviado'], ['', '', 'Pacote de 2 produtos'], ['A', '1', ''], ['', '', '']]);
  assert.equal(r.perSku[0].units, 2);
  assert.deepEqual(r.badQuantityLines, [3, 4, 5, 6]);
  assert.deepEqual(r.noSkuLines, [7]);
  assert.deepEqual(r.blankStatusLines, [9]);
});

test('cubage: the Shopee main SKU is used when the variation SKU is empty', () => {
  const r = cubageOf([['Status do pedido', 'Nº de referência do SKU principal', 'Número de referência SKU', 'Quantidade'],
    ['Enviado', 'a', '', '1'], ['Enviado', 'X', 'b', '1']]);
  assert.deepEqual(r.perSku.map((x) => x.sku), ['A', 'B']);
});

test('cubage: a file with a header and no orders is an error', () => {
  assert.throws(() => cubageOf([HEADER, ['', '', '']]), /nenhum pedido/);
});

test('cubage: a size under 1 cm is flagged, because the table is probably in metres', () => {
  const sizes = Cubagem.parseSizeTable([['SKU', 'Comprimento', 'Largura', 'Altura'], ['A', '0,62', '0,58', '0,34'], ['B', '62', '58', '1']]);
  const r = cubageOf([HEADER, ['A', '1', 'Enviado'], ['B', '1', 'Enviado']], sizes);
  assert.deepEqual(r.tinySizes, ['A']);
  assert.deepEqual(r.missing, []);
});

test('cubage: counts the lines of each status, and marks the cancelled ones', () => {
  const r = cubageOf([HEADER, ['A', '1', 'Entregue'], ['A', '9', 'Cancelado'], ['A', '1', ' Entregue '], ['A', 'x', 'A caminho'],
    ['A', '1', ''], ['', '', ''], ['A', '1', 'Entregue']]);
  assert.deepEqual(r.statuses, [
    { status: 'Entregue', lines: 3, cancelled: false },
    { status: 'Cancelado', lines: 1, cancelled: true },
    { status: 'A caminho', lines: 1, cancelled: false },
    { status: '', lines: 1, cancelled: false },
  ]);
  assert.equal(Cubagem.describeStatuses(r.statuses), 'Entregue (3), Cancelado (1, fora da conta), A caminho (1), sem status (1)');
});

test('describeStatuses: 8 values at most, then the number of the others', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ status: `S${i + 1}`, lines: 1, cancelled: false }));
  assert.match(Cubagem.describeStatuses(many(8)), /S8 \(1\)$/);
  assert.match(Cubagem.describeStatuses(many(11)), /S8 \(1\) e mais 3$/);
});

// ---------------------------------------------------------------- pallets

test('pallets: 100 units at 40 per pallet is 2.5', () => {
  const p = Cubagem.pallets([{ sku: 'A', units: 100 }], SIZES);
  assert.equal(p.perSku[0].pallets, 2.5);
  assert.equal(p.total, 2.5);
  assert.deepEqual(p.missing, []);
});

test('pallets: fractions are added, and a product without units per pallet is listed', () => {
  const sizes = new Map([['A', { c: 1, l: 1, a: 1, porPalete: 40 }], ['B', { c: 1, l: 1, a: 1, porPalete: null }], ['D', { c: 1, l: 1, a: 1, porPalete: 8 }]]);
  const p = Cubagem.pallets([{ sku: 'A', units: 20 }, { sku: 'B', units: 9 }, { sku: 'C', units: 1 }, { sku: 'D', units: 2 }], sizes);
  assert.equal(p.total, 0.75);
  assert.deepEqual(p.missing, ['B', 'C']);
  assert.deepEqual(p.perSku.map((x) => x.pallets), [0.5, null, null, 0.25]);
});

// ---------------------------------------------------------------- output and samples

test('toCsv: opens in Excel in Portuguese and reads back', () => {
  const text = Cubagem.toCsv([['SKU', 'm³'], ['A;"1"', 1234.5], ['B', null]]);
  assert.equal(text, '\uFEFFSKU;m³\r\n"A;""1""";1234,5\r\nB;\r\n');
  assert.deepEqual(Cubagem.parseCsv(text), [['SKU', 'm³'], ['A;"1"', '1234,5'], ['B', '']]);
});

test('xlsx twin gives the same rows as the csv', async () => {
  const fromCsv = csvRows('exemplos/pedidos-exemplo.csv');
  assert.ok(fromCsv.length > 20);
  assert.deepEqual(await XlsxLite.read(bufferOf('exemplos/pedidos-exemplo.xlsx')), fromCsv);
});

test('xlsx: a file that is not a workbook is an error', async () => {
  await assert.rejects(XlsxLite.read(new TextEncoder().encode('SKU;Quantidade').buffer), /não é um \.xlsx válido/);
  const cut = bufferOf('exemplos/pedidos-exemplo.xlsx').slice(0, 900);
  await assert.rejects(XlsxLite.read(cut), /não é um \.xlsx válido/);
});

test('sample: 20 products, and the totals that the README states', () => {
  const sizes = Cubagem.parseSizeTable(csvRows('exemplos/tabela-medidas.csv'));
  const r = cubageOf(csvRows('exemplos/pedidos-exemplo.csv'), sizes);
  const p = Cubagem.pallets(r.perSku, sizes);
  assert.equal(sizes.size, 20);
  assert.equal(r.totalM3.toFixed(3), '19.453');
  assert.equal(p.total.toFixed(2), '12.42');
  assert.equal(r.skippedCancelled, 4);
  assert.deepEqual(r.missing, ['PUF-A01']);
  assert.deepEqual([...p.missing].sort(), ['ESP-A01', 'PUF-A01']);
});

test('the page holds an exact copy of the sample for #demo', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const [id, file] of [['demo-pedidos', 'exemplos/pedidos-exemplo.csv'], ['demo-medidas', 'exemplos/tabela-medidas.csv']]) {
    const block = new RegExp(`<script type="text/plain" id="${id}">\\n([\\s\\S]*?)</script>`).exec(page);
    assert.ok(block, id);
    assert.equal(block[1], Cubagem.decodeText(bytesOf(file)));
  }
});

test('policy: only local scripts and the inline script of this exact page can run', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page)[1];
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(inline.length, 1);
  const hash = createHash('sha256').update(inline[0][1]).digest('base64');
  assert.equal(policy, `default-src 'none'; script-src 'self' file: 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; `
    + "base-uri 'none'; form-action 'none'");
});

test('no network: page and scripts hold no http URL, fetch, XMLHttpRequest or import()', () => {
  for (const name of ['index.html', 'core.js', 'xlsx-lite.js']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const banned of [/https?:/i, /(src|href)\s*=\s*["']?\/\//i, /\bfetch\b/, /XMLHttpRequest/, /\bimport\s*\(/, /@import/,
      /WebSocket/, /EventSource/, /sendBeacon/]) {
      assert.doesNotMatch(text, banned, name);
    }
  }
});
