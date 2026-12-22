'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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

// ---------------------------------------------------------------- size table

test('parseSizeTable: cm with a decimal comma, units per pallet can be absent', () => {
  const sizes = Cubagem.parseSizeTable([
    ['Produto', 'sku', 'Comprimento (cm)', 'Largura (cm)', 'Altura (cm)', 'Un. por pallet'],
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

test('no network: page and scripts hold no http URL, fetch, XMLHttpRequest or import()', () => {
  for (const name of ['index.html', 'core.js', 'xlsx-lite.js']) {
    const text = fs.readFileSync(path.join(root, name), 'utf8');
    for (const banned of [/https?:/i, /(src|href)\s*=\s*["']?\/\//i, /\bfetch\b/, /XMLHttpRequest/, /\bimport\s*\(/, /@import/,
      /WebSocket/, /EventSource/, /sendBeacon/]) {
      assert.doesNotMatch(text, banned, name);
    }
  }
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /connect-src 'none'/);
});
