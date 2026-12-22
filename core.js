// Cálculo de cubagem e paletes. Lógica pura: não toca na página, em arquivo nem em rede.
// No navegador fica em globalThis.Cubagem. No Node, em module.exports.
'use strict';
{
  const HEADER_SEARCH_ROWS = 30; // o Mercado Livre põe títulos acima do cabeçalho
  const MAX_CM = 1000; // acima de 10 metros, a medida deve estar em outra unidade
  const MIN_CM = 1; // abaixo de 1 cm, a tabela deve estar em metros
  const CANCELLED = /cancel/i;
  const MAX_STATUSES = 8;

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

  /** O separador é o que mostra mais cabeçalhos conhecidos em uma linha. Sem nenhum, vale a primeira linha com separador. */
  function findSeparator(text) {
    const lines = text.split(/\r\n|\n|\r/, HEADER_SEARCH_ROWS);
    const knownHeaders = (line, separator) => new Set(line.split(separator)
      .map((cell) => simplify(cell.trim().replace(/^"|"$/g, ''))).filter((name) => KNOWN_HEADERS.has(name))).size;
    const score = (separator) => Math.max(...lines.map((line) => knownHeaders(line, separator)));
    const lead = score(';') - score(',');
    if (lead !== 0) return lead > 0 ? ';' : ',';

    for (const line of lines) {
      const outsideQuotes = line.replace(/"[^"]*"/g, '');
      const semicolons = outsideQuotes.split(';').length;
      const commas = outsideQuotes.split(',').length;
      if (semicolons > 1 || commas > 1) return semicolons >= commas ? ';' : ',';
    }
    return ';';
  }

  const separators = new WeakMap(); // linhas de um CSV -> separador que ele usa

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
    separators.set(rows, separator);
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

  // Cada coluna vale só pelo nome exato. Maiúsculas, acentos e espaços em volta não contam.
  // Um nome parecido nunca substitui o certo: "Status da Devolução" não é o status do pedido.
  const field = (key, label, headers, optional = false) => ({ key, label, headers, optional });

  const ORDER_LAYOUTS = [
    {
      note: '',
      fields: [field('sku', 'SKU', ['SKU']), field('qty', 'Quantidade', ['Quantidade']), field('status', 'Status', ['Status'])],
    },
    {
      note: 'Esta parece a planilha do Mercado Livre. ',
      fields: [field('sku', 'SKU', ['SKU']), field('qty', 'Quantidade', ['Unidades']), field('status', 'Status', ['Estado'])],
      // Os dados da venda vêm antes do SKU. Depois dele, "Estado" é o do comprador e "Unidades" é a do envio.
      onlyBeforeSku: true,
    },
    {
      note: 'Esta parece a planilha da Shopee. ',
      fields: [
        field('sku', 'SKU', ['Número de referência SKU']),
        field('qty', 'Quantidade', ['Quantidade']),
        field('status', 'Status', ['Status do pedido']),
        field('parentSku', 'SKU principal', ['Nº de referência do SKU principal', 'N° de referência do SKU principal'], true),
      ],
    },
  ];

  const SIZE_LAYOUT = {
    note: 'As medidas devem estar em centímetros. ',
    fields: [
      field('sku', 'SKU', ['SKU']),
      field('c', 'Comprimento', ['Comprimento', 'Comprimento (cm)']),
      field('l', 'Largura', ['Largura', 'Largura (cm)']),
      field('a', 'Altura', ['Altura', 'Altura (cm)']),
      field('porPalete', 'Unidades por palete', ['Unidades por palete', 'Unidades por pallet'], true),
    ],
  };

  /** Posições de cada coluna em uma linha: { sku: [5], qty: [4], ... }. */
  function locate(headers, { fields, onlyBeforeSku }) {
    const places = {};
    for (const { key, headers: accepted } of fields) {
      const names = accepted.map(simplify);
      places[key] = headers.flatMap((header, i) => (names.includes(header) ? [i] : []));
    }
    if (onlyBeforeSku && places.sku.length) {
      for (const key of ['qty', 'status']) places[key] = places[key].filter((i) => i < places.sku[0]);
    }
    return places;
  }

  /** Acha a linha e o modelo com mais colunas conhecidas. Para se faltar ou se repetir uma coluna. */
  function findHeader(rows, layouts) {
    if (rows.every(isBlankRow)) throw new Error('A planilha está vazia.');
    let best = null;
    rows.slice(0, HEADER_SEARCH_ROWS).forEach((row, headerRow) => {
      const headers = Array.from(row, simplify);
      const filled = headers.filter(Boolean).length;
      for (const layout of layouts) {
        const places = locate(headers, layout);
        const found = Object.values(places).filter((list) => list.length).length;
        if (!best || found > best.found || (found === 0 && best.found === 0 && filled > best.filled)) {
          best = { headerRow, layout, places, found, filled };
        }
      }
    });

    const { headerRow, layout, places } = best;
    const nameOf = ({ label, headers }) => (label === headers[0] ? label : `${label} ("${headers[0]}")`);
    const seen = `Cabeçalhos que li na linha ${headerRow + 1}: ${rows[headerRow].map(clean).filter(Boolean).join(', ')}.`;
    const missing = layout.fields.filter(({ key, optional }) => !optional && !places[key].length).map(nameOf);
    if (missing.length) {
      throw new Error(`${layout.note}Não encontrei ${missing.length > 1 ? 'as colunas' : 'a coluna'} ${joinNames(missing)}. ${seen}`);
    }
    const repeated = layout.fields.filter(({ key }) => places[key].length > 1).map(nameOf);
    if (repeated.length) {
      throw new Error(`${layout.note}Esta coluna aparece mais de uma vez, e não sei qual usar: ${joinNames(repeated)}. ${seen}`);
    }
    rejectLongRows(rows, headerRow);
    return { headerRow, columns: Object.fromEntries(layout.fields.map(({ key }) => [key, places[key][0] ?? -1])) };
  }

  /** Célula a mais com valor empurra os outros para a coluna errada. Célula a mais vazia não muda nada: o Excel as escreve. */
  function rejectLongRows(rows, headerRow) {
    const width = rows[headerRow].length;
    const index = rows.findIndex((row, i) => i > headerRow && !isBlankRow(row.slice(width)));
    if (index < 0) return;
    const advice = {
      ',': 'O arquivo separa as colunas com vírgula, e um número como 34,5 precisa de aspas. Salve como .xlsx ou como CSV com ponto e vírgula.',
      ';': 'O arquivo separa as colunas com ponto e vírgula, e um texto que tem ponto e vírgula precisa de aspas. Salve como .xlsx.',
    }[separators.get(rows)] ?? '';
    throw new Error(`Linha ${index + 1}: tem mais células (${rows[index].length}) do que o cabeçalho (${width}). ${advice}`.trim());
  }

  /** Colunas do arquivo de pedidos. `parentSku` é o SKU principal da Shopee, ou -1. */
  function findColumns(rows) {
    const { headerRow, columns } = findHeader(rows, ORDER_LAYOUTS);
    return { headerRow, parentSku: -1, ...columns };
  }

  // Todos os nomes de coluna que a página conhece. O CSV usa isto para descobrir o separador.
  const KNOWN_HEADERS = new Set([...ORDER_LAYOUTS, SIZE_LAYOUT]
    .flatMap(({ fields }) => fields.flatMap(({ headers }) => headers.map(simplify))));

  // ---------------------------------------------------------------- tabela de medidas

  function parseSizeTable(rows) {
    const { headerRow, columns } = findHeader(rows, [SIZE_LAYOUT]);
    const labels = Object.fromEntries(SIZE_LAYOUT.fields.map(({ key, label }) => [key, label]));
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
        const problem = `${line} (${sku}): o valor de ${labels[key]} é "${text}".`;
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

  /**
   * Linhas da tabela que terminam com vírgula sobrando, em um CSV com vírgulas. A sobra pode ser só do Excel,
   * ou pode ser "34,5" sem aspas em um produto sem unidades por palete. O arquivo não diz qual, então a página avisa.
   */
  function suspectSizeLines(rows) {
    if (separators.get(rows) !== ',') return [];
    const { headerRow } = findHeader(rows, [SIZE_LAYOUT]);
    const width = rows[headerRow].length;
    return rows.flatMap((row, i) => (i > headerRow && row.length > width && !isBlankRow(row) ? [i + 1] : []));
  }

  // ---------------------------------------------------------------- contas

  /** Volume de uma unidade em m³, ou null quando falta alguma medida. */
  function unitVolume(size) {
    return size && size.c && size.l && size.a ? (size.c * size.l * size.a) / 1_000_000 : null;
  }

  const hasTinySize = (size) => Boolean(size) && [size.c, size.l, size.a].some((cm) => cm !== null && cm < MIN_CM);

  /**
   * Soma as unidades por SKU e o volume total.
   * `m3` é null no SKU sem medida. As listas `...Lines` têm o número da linha no arquivo:
   * `badQuantityLines` e `noSkuLines` ficam fora da conta, `blankStatusLines` entra nela.
   * `tinySizes` tem os SKUs com medida menor que 1 cm, que entram na conta.
   * `statuses` conta as linhas de cada status, do mais comum para o menos comum.
   */
  function cubage(rows, columns, sizes) {
    const units = new Map();
    const badQuantityLines = [];
    const noSkuLines = [];
    const blankStatusLines = [];
    const statuses = new Map();
    let skippedCancelled = 0;

    rows.slice(columns.headerRow + 1).forEach((row, i) => {
      const line = columns.headerRow + i + 2;
      const cell = (key) => (columns[key] >= 0 ? clean(row[columns[key]]) : '');
      const sku = normalizeSku(cell('sku') || cell('parentSku'));
      if (!sku && !cell('qty')) return; // linha vazia ou título de pacote
      const status = cell('status');
      const cancelled = CANCELLED.test(status);
      statuses.set(status, { status, lines: (statuses.get(status)?.lines ?? 0) + 1, cancelled });
      if (cancelled) {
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
      if (!status) blankStatusLines.push(line);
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
      tinySizes: perSku.filter(({ sku }) => hasTinySize(sizes.get(sku))).map((item) => item.sku),
      skippedCancelled,
      badQuantityLines,
      noSkuLines,
      blankStatusLines,
      statuses: [...statuses.values()].sort((a, b) => b.lines - a.lines),
    };
  }

  /** Texto curto para conferir se a coluna de status é a certa. */
  function describeStatuses(statuses) {
    const text = statuses.slice(0, MAX_STATUSES)
      .map(({ status, lines, cancelled }) => `${status || 'sem status'} (${lines.toLocaleString('pt-BR')}${cancelled ? ', fora da conta' : ''})`).join(', ');
    return statuses.length > MAX_STATUSES ? `${text} e mais ${statuses.length - MAX_STATUSES}` : text;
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

  const Cubagem = { fileKind, decodeText, parseCsv, parseNumber, findColumns, parseSizeTable, suspectSizeLines, unitVolume, cubage, describeStatuses, pallets, toCsv };
  if (typeof module !== 'undefined') module.exports = Cubagem;
  else globalThis.Cubagem = Cubagem;
}
