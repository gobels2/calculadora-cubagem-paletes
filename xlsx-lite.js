// Lê a primeira aba de um .xlsx como linhas de texto. Um .xlsx é um zip com arquivos XML.
// No navegador fica em globalThis.XlsxLite. No Node, em module.exports.
'use strict';
{
  const NOT_A_WORKBOOK = 'O arquivo não é um .xlsx válido, ou está incompleto. Baixe a planilha de novo.';

  // ---------------------------------------------------------------- zip

  async function inflate(bytes) {
    if (typeof module !== 'undefined') return require('node:zlib').inflateRawSync(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** Lê o índice do zip. Devolve nome -> { method, start, size }. */
  function readIndex(view) {
    const END_RECORD = 22;
    let end = view.byteLength - END_RECORD;
    const lowest = Math.max(0, end - 0xFFFF);
    while (end >= lowest && view.getUint32(end, true) !== 0x06054B50) end -= 1;
    if (end < lowest) throw new Error(NOT_A_WORKBOOK);

    const entries = new Map();
    let at = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
      if (view.getUint32(at, true) !== 0x02014B50) throw new Error(NOT_A_WORKBOOK);
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(new Uint8Array(view.buffer, at + 46, nameLength));
      const local = view.getUint32(at + 42, true);
      entries.set(name.replace(/^\//, ''), {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        start: local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true),
      });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return entries;
  }

  async function readPart(buffer, entries, name) {
    const entry = entries.get(name);
    if (!entry) return null;
    const packed = new Uint8Array(buffer, entry.start, entry.size);
    if (entry.method !== 0 && entry.method !== 8) throw new Error(NOT_A_WORKBOOK);
    return new TextDecoder().decode(entry.method === 8 ? await inflate(packed) : packed);
  }

  // ---------------------------------------------------------------- xml

  const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unescapeXml = (text) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) => {
    if (name) return NAMED[name] ?? all;
    return String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal));
  });

  function attribute(attributes, name) {
    const match = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
    return match ? unescapeXml(match[1] ?? match[2]) : null;
  }

  /** Percorre o XML e avisa cada abertura, texto e fechamento, sem o prefixo do nome. */
  function walk(xml, { open = () => {}, text = () => {}, close = () => {} }) {
    const token = /<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g;
    for (const [, slash, name, attributes, content] of xml.matchAll(token)) {
      if (content !== undefined) text(unescapeXml(content));
      else if (name && slash) close(name);
      else if (name) {
        open(name, attributes);
        if (attributes.endsWith('/')) close(name);
      }
    }
  }

  function readSharedStrings(xml) {
    const strings = [];
    let inText = false;
    let inPhonetic = false; // guia de leitura japonesa: não faz parte do valor
    walk(xml, {
      open(name) {
        if (name === 'si') strings.push('');
        else if (name === 'rPh') inPhonetic = true;
        else if (name === 't') inText = !inPhonetic;
      },
      text(value) { if (inText) strings[strings.length - 1] += value; },
      close(name) {
        if (name === 't') inText = false;
        else if (name === 'rPh') inPhonetic = false;
      },
    });
    return strings;
  }

  // ---------------------------------------------------------------- aba

  function columnOf(reference) {
    let column = 0;
    for (const letter of /^[A-Z]+/.exec(reference)[0]) column = column * 26 + letter.charCodeAt(0) - 64;
    return column - 1;
  }

  /** O .xlsx guarda 12.5 com ponto. A saída usa vírgula, como um CSV em português. */
  function numberText(raw) {
    if (/^-?\d*$/.test(raw)) return raw;
    const number = Number(raw);
    return Number.isFinite(number) ? String(number).replace('.', ',') : raw;
  }

  function readSheet(xml, strings) {
    const rows = [];
    let row = null;
    let cell = null;
    let inValue = false;
    walk(xml, {
      open(name, attributes) {
        if (name === 'row') {
          const number = Number(attribute(attributes, 'r')) || rows.length + 1;
          while (rows.length < number - 1) rows.push([]); // o .xlsx pula linha vazia
          row = [];
          rows.push(row);
        } else if (name === 'c' && row) {
          const reference = attribute(attributes, 'r');
          cell = { column: reference ? columnOf(reference) : row.length, type: attribute(attributes, 't'), value: '' };
        } else if (cell && (name === 'v' || name === 't')) {
          inValue = true;
        }
      },
      text(value) { if (inValue) cell.value += value; },
      close(name) {
        if (name === 'v' || name === 't') inValue = false;
        else if (name === 'c' && cell) {
          let { value } = cell;
          if (cell.type === 's') value = strings[Number(value)] ?? '';
          else if (cell.type === null || cell.type === 'n') value = numberText(value.trim());
          while (row.length < cell.column) row.push('');
          row[cell.column] = value;
          cell = null;
        }
      },
    });
    const width = rows.reduce((most, cells) => Math.max(most, cells.length), 0);
    return rows.map((cells) => [...cells, ...Array(width - cells.length).fill('')]);
  }

  /** Caminho da primeira aba, na ordem em que o Excel mostra. */
  function firstSheetPath(workbook, relations) {
    let id = null;
    let target = null;
    walk(workbook, { open(name, attributes) { if (name === 'sheet') id ??= attribute(attributes, 'id'); } });
    walk(relations, {
      open(name, attributes) {
        if (name === 'Relationship' && attribute(attributes, 'Id') === id) target = attribute(attributes, 'Target');
      },
    });
    if (!target) throw new Error(NOT_A_WORKBOOK);
    return target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }

  async function read(buffer) {
    if (typeof module === 'undefined' && typeof DecompressionStream === 'undefined') {
      throw new Error('Este navegador é antigo e não abre .xlsx. Atualize o navegador ou use um arquivo .csv.');
    }
    try {
      const entries = readIndex(new DataView(buffer));
      const part = (name) => readPart(buffer, entries, name);
      const sheetPath = firstSheetPath(await part('xl/workbook.xml'), await part('xl/_rels/workbook.xml.rels'));
      const strings = readSharedStrings((await part('xl/sharedStrings.xml')) ?? '');
      return readSheet(await part(sheetPath), strings);
    } catch (cause) {
      throw new Error(NOT_A_WORKBOOK, { cause });
    }
  }

  if (typeof module !== 'undefined') module.exports = { read };
  else globalThis.XlsxLite = { read };
}
