// Cálculo de cubagem e paletes. Lógica pura: não toca na página, em arquivo nem em rede.
// No navegador fica em globalThis.Cubagem. No Node, em module.exports.
'use strict';
{
  const HEADER_SEARCH_ROWS = 30; // o Mercado Livre põe títulos acima do cabeçalho
  const MAX_CM = 1000; // acima de 10 metros, a medida deve estar em outra unidade
  const CANCELLED = /cancel/i;

  // ---------------------------------------------------------------- texto

  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const simplify = (value) => clean(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const normalizeSku = (value) => clean(value).toUpperCase();
  const isBlankRow = (row) => row.every((cell) => clean(cell) === '');
  const joinNames = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`);

  /** Diz se os bytes são de um .xlsx ou de um texto. Para nos outros formatos. */
  function fileKind(bytes) {
    if (bytes.length === 0) throw new Error('O arquivo está vazio.');
    const startsWith = (...signature) => signature.every((byte, i) => bytes[i] === byte);
    if (startsWith(0x50, 0x4B)) return 'xlsx';
    if (startsWith(0xD0, 0xCF)) {
      throw new Error('Este arquivo é um .xls antigo ou tem senha. Abra no Excel e salve como "Pasta de Trabalho do Excel (.xlsx)", sem senha.');
    }
    const start = String.fromCharCode(...bytes.subarray(0, 200));
    if (/^(\xEF\xBB\xBF)?\s*(<|%PDF)/.test(start) || start.includes('\0')) {
      throw new Error('Este arquivo não é uma planilha .xlsx ou .csv.');
    }
    return 'csv';
  }

  function decodeText(bytes) {
    const text = new TextDecoder('utf-8').decode(bytes);
    return text.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(bytes) : text;
  }

  function findSeparator(text) {
    for (const line of text.split(/\r\n|\n|\r/, HEADER_SEARCH_ROWS)) {
      const outsideQuotes = line.replace(/"[^"]*"/g, '');
      const semicolons = outsideQuotes.split(';').length;
      const commas = outsideQuotes.split(',').length;
      if (semicolons > 1 || commas > 1) return semicolons >= commas ? ';' : ',';
    }
    return ';';
  }

  function parseCsv(input) {
    const text = input.replace(/^\uFEFF/, '');
    const separator = findSeparator(text);
    const rows = [];
    let row = [];
    let at = 0;
    while (at < text.length) {
      let cell;
      if (text[at] === '"') {
        cell = '';
        at += 1;
        for (;;) {
          const close = text.indexOf('"', at);
          if (close < 0) throw new Error('O CSV tem aspas que abrem e não fecham. Exporte o arquivo de novo.');
          cell += text.slice(at, close);
          at = close + 1;
          if (text[at] !== '"') break;
          cell += '"'; // aspas dobradas valem uma
          at += 1;
        }
      } else {
        cell = '';
      }
      const start = at;
      while (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') at += 1;
      row.push(cell + text.slice(start, at));

      if (text[at] === separator) {
        at += 1;
        if (at < text.length) continue;
        row.push('');
      } else if (text[at] === '\r' && text[at + 1] === '\n') {
        at += 2;
      } else {
        at += 1;
      }
      rows.push(row);
      row = [];
    }
    return rows;
  }

  /** Número escrito à brasileira. O que não é número vira NaN. */
  function parseNumber(value) {
    const s = clean(value);
    if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) return Number(s.replaceAll('.', '').replace(',', '.'));
    if (/^-?\d+([.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
    return NaN;
  }

  // ---------------------------------------------------------------- colunas

  // `names` vale na ordem escrita. `like` só entra quando nenhum nome exato aparece.
  const ORDER_FIELDS = {
    sku: {
      label: 'SKU',
      names: ['numero de referencia sku', 'sku', 'sku do vendedor', 'seller sku', 'sku da variacao', 'sku do produto', 'codigo sku', 'sku (vendedor)'],
      like: (h) => h.includes('sku') && !h.includes('principal'),
    },
    qty: {
      label: 'Quantidade',
      names: ['quantidade', 'unidades', 'qtd', 'qtd.', 'qtde', 'quantity', 'qty', 'quantidade vendida'],
      like: (h) => /^(quantidade|unidades|qtd)/.test(h) && !/devolv|pall?et/.test(h),
    },
    status: {
      label: 'Status',
      names: ['status do pedido', 'status', 'estado', 'order status'],
      like: (h) => h.includes('status'),
    },
  };
  const isParentSku = (h) => h.includes('sku') && h.includes('principal');

  const SIZE_FIELDS = {
    sku: ORDER_FIELDS.sku,
    c: { label: 'Comprimento', names: ['comprimento'], like: (h) => h.startsWith('comprimento') },
    l: { label: 'Largura', names: ['largura'], like: (h) => h.startsWith('largura') },
    a: { label: 'Altura', names: ['altura'], like: (h) => h.startsWith('altura') },
    porPalete: { label: 'Unidades por palete', names: ['unidades por palete'], like: (h) => /(por|\/) ?pall?ete?s?\b/.test(h), optional: true },
  };

  function locate(headers, field) {
    for (const name of field.names) {
      const i = headers.indexOf(name);
      if (i >= 0) return i;
    }
    return headers.findIndex(field.like);
  }

  /** Acha a linha que tem mais colunas conhecidas. Para se faltar uma obrigatória. */
  function findHeader(rows, fields) {
    if (rows.every(isBlankRow)) throw new Error('A planilha está vazia.');
    const keys = Object.keys(fields);
    let best = null;
    rows.slice(0, HEADER_SEARCH_ROWS).forEach((row, headerRow) => {
      const headers = Array.from(row, simplify);
      const columns = Object.fromEntries(keys.map((key) => [key, locate(headers, fields[key])]));
      const found = keys.filter((key) => columns[key] >= 0).length;
      const filled = headers.filter(Boolean).length;
      if (!best || found > best.found || (found === 0 && best.found === 0 && filled > best.filled)) {
        best = { headerRow, headers, columns, found, filled };
      }
    });
    const missing = keys.filter((key) => best.columns[key] < 0 && !fields[key].optional).map((key) => fields[key].label);
    if (missing.length) {
      const seen = rows[best.headerRow].map(clean).filter(Boolean).join(', ');
      throw new Error(`Não encontrei ${missing.length > 1 ? 'as colunas' : 'a coluna'} ${joinNames(missing)}. `
        + `Cabeçalhos que li na linha ${best.headerRow + 1}: ${seen}.`);
    }
    return best;
  }

  /** Colunas do arquivo de pedidos. `parentSku` é o SKU principal da Shopee, ou -1. */
  function findColumns(rows) {
    const withParent = { ...ORDER_FIELDS, sku: { ...ORDER_FIELDS.sku, like: (h) => ORDER_FIELDS.sku.like(h) || isParentSku(h) } };
    const { headerRow, headers, columns } = findHeader(rows, withParent);
    const variation = locate(headers, ORDER_FIELDS.sku);
    const parent = headers.findIndex(isParentSku);
    return { headerRow, ...columns, sku: variation >= 0 ? variation : parent, parentSku: variation >= 0 ? parent : -1 };
  }

  // ---------------------------------------------------------------- tabela de medidas

  function parseSizeTable(rows) {
    const { headerRow, headers, columns } = findHeader(rows, SIZE_FIELDS);
    for (const key of ['c', 'l', 'a']) {
      if (/\b(mm|milimetros?|m|metros?)\b/.test(headers[columns[key]])) {
        throw new Error(`A coluna "${clean(rows[headerRow][columns[key]])}" não está em centímetros. Converta as medidas para centímetros.`);
      }
    }

    const sizes = new Map();
    rows.slice(headerRow + 1).forEach((row, i) => {
      if (isBlankRow(row)) return;
      const line = `Linha ${headerRow + i + 2} da tabela de medidas`;
      const sku = normalizeSku(row[columns.sku]);
      if (!sku) throw new Error(`${line}: falta o SKU.`);

      const read = (key) => {
        const text = columns[key] < 0 ? '' : clean(row[columns[key]]);
        if (text === '') return null;
        const number = parseNumber(text);
        const problem = `${line} (${sku}): o valor de ${SIZE_FIELDS[key].label} é "${text}".`;
        if (!(number > 0)) throw new Error(`${problem} Use só um número maior que zero.`);
        if (key !== 'porPalete' && number > MAX_CM) throw new Error(`${problem} A medida deve estar em centímetros.`);
        return number;
      };
      const size = { c: read('c'), l: read('l'), a: read('a'), porPalete: read('porPalete') };

      const previous = sizes.get(sku);
      if (previous && Object.keys(size).some((key) => size[key] !== previous[key])) {
        throw new Error(`${line}: o SKU ${sku} está repetido com valores diferentes.`);
      }
      sizes.set(sku, size);
    });
    if (sizes.size === 0) throw new Error('A tabela de medidas tem cabeçalho e nenhum produto.');
    return sizes;
  }

  // ---------------------------------------------------------------- contas

  /** Volume de uma unidade em m³, ou null quando falta alguma medida. */
  function unitVolume(size) {
    return size && size.c && size.l && size.a ? (size.c * size.l * size.a) / 1_000_000 : null;
  }

  /**
   * Soma as unidades por SKU e o volume total.
   * `m3` é null no SKU sem medida. As listas `...Lines` têm o número da linha no arquivo:
   * `badQuantityLines` e `noSkuLines` ficam fora da conta, `blankStatusLines` entra nela.
   */
  function cubage(rows, columns, sizes) {
    const units = new Map();
    const badQuantityLines = [];
    const noSkuLines = [];
    const blankStatusLines = [];
    let skippedCancelled = 0;

    rows.slice(columns.headerRow + 1).forEach((row, i) => {
      const line = columns.headerRow + i + 2;
      const cell = (key) => (columns[key] >= 0 ? clean(row[columns[key]]) : '');
      const sku = normalizeSku(cell('sku') || cell('parentSku'));
      if (!sku && !cell('qty')) return; // linha vazia ou título de pacote
      if (CANCELLED.test(cell('status'))) {
        skippedCancelled += 1;
        return;
      }
      if (!sku) {
        noSkuLines.push(line);
        return;
      }
      const quantity = parseNumber(cell('qty'));
      if (!Number.isInteger(quantity) || quantity <= 0) {
        badQuantityLines.push(line);
        return;
      }
      if (!cell('status')) blankStatusLines.push(line);
      units.set(sku, (units.get(sku) ?? 0) + quantity);
    });

    if (!units.size && !skippedCancelled && !badQuantityLines.length && !noSkuLines.length) {
      throw new Error('A planilha tem o cabeçalho certo e nenhum pedido.');
    }

    const perSku = Array.from(units, ([sku, count]) => {
      const volume = unitVolume(sizes.get(sku));
      return { sku, units: count, m3: volume === null ? null : volume * count };
    });
    return {
      totalM3: perSku.reduce((sum, item) => sum + (item.m3 ?? 0), 0),
      perSku,
      missing: perSku.filter((item) => item.m3 === null).map((item) => item.sku),
      skippedCancelled,
      badQuantityLines,
      noSkuLines,
      blankStatusLines,
    };
  }

  /** Paletes de um SKU = unidades ÷ unidades por palete. O total soma as frações. */
  function pallets(items, sizes) {
    const perSku = items.map(({ sku, units }) => {
      const perPallet = sizes.get(sku)?.porPalete;
      return { sku, units, pallets: perPallet ? units / perPallet : null };
    });
    return {
      perSku,
      total: perSku.reduce((sum, item) => sum + (item.pallets ?? 0), 0),
      missing: perSku.filter((item) => item.pallets === null).map((item) => item.sku),
    };
  }

  // ---------------------------------------------------------------- saída

  /** CSV que o Excel em português abre direto: BOM, ponto e vírgula, vírgula decimal. */
  function toCsv(rows) {
    const cell = (value) => {
      const text = typeof value === 'number' ? String(value).replace('.', ',') : String(value ?? '');
      return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    return `\uFEFF${rows.map((row) => `${row.map(cell).join(';')}\r\n`).join('')}`;
  }

  const Cubagem = { fileKind, decodeText, parseCsv, parseNumber, findColumns, parseSizeTable, unitVolume, cubage, pallets, toCsv };
  if (typeof module !== 'undefined') module.exports = Cubagem;
  else globalThis.Cubagem = Cubagem;
}
