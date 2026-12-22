# Volume and pallet calculator

A page that says how many m³ and how many pallets your orders take, for people who sell on marketplaces in Brazil.

Português: [README.md](README.md)

![The order export goes in, the total in m³ and in pallets comes out](assets/cover.png)

Drop the marketplace order export and your own size table on it, and it will:

1. **Read.** It finds the SKU, quantity and status columns by itself.
2. **Add up.** It leaves out the cancelled orders and adds the units of each SKU.
3. **Calculate.** It shows the total volume in m³ and the number of pallets.
4. **Warn.** It lists in red each SKU that has no size, and keeps that SKU out of the total.

Runs in your browser. No account. No installation. The file does not leave your computer. The page itself is in Portuguese.

## Why this exists

Before you call the carrier, you need to know how much space the orders take. The marketplace export has the units and does not have the volume. I built this because that sum goes wrong easily by hand: a cancelled order gets in, a product without a size disappears.

It is for people who pack and ship their own orders and do not program.

## What you need

- An up-to-date browser. I tested it in Chrome, on Windows. Other current browsers should work, but they were not tested.
- The order export, as `.xlsx` or `.csv`.
- Your own size table, as `.xlsx` or `.csv`. The model is in `exemplos/tabela-medidas.csv`.

## Install

1. At the top of this page, click **Code** and then **Download ZIP**.
2. Extract the whole ZIP to a folder. On Windows: right-click the file, **Extract All**.
3. Open the folder that appears. Inside it there is another folder, `calculadora-cubagem-paletes-main`. Open that one too.
4. Double-click `index.html`. Windows can hide the `.html` ending: then the file shows only as `index`, with the browser icon.

The page opens in the browser with two boxes for files. If a message says that files are missing, the ZIP was not fully extracted.

## Use

**First, see the example.** Click **Veja com dados de exemplo**. The products and the orders are invented. The result is 19.453 m³ and 12.42 pallets.

![The Cubagem tab with the sample data](assets/tela-cubagem.png)

**Then make your size table.** Open `exemplos/tabela-medidas.csv` in Excel, replace the rows with your products and save. These are the columns:

| Column | What goes in it |
|---|---|
| SKU | The same code that the listing has |
| Comprimento, Largura, Altura | Length, width and height of the box of one unit, in centimetres |
| Unidades por palete | How many units fit on one pallet. It can stay empty |

Keep the column names. If you save with a comma between the columns, a number such as 34,5 needs quotes. In `.xlsx` or in a CSV with semicolons, it does not. A row with a value beyond the last header column stops the page. In a CSV with commas, a comma left at the end of a row stops the page too. In a CSV with semicolons, empty extra cells do no harm. Blank rows are skipped. A size under 1 cm gives a warning, because the table may be in metres.

**Last, use your own orders.**

1. Drop the order export on box 1.
2. Drop the size table on box 2.
3. Check the line **Status lidos** (statuses read) in box 1. If it shows something else, such as Brazilian states, the file has the wrong column.
4. Check the red list, if it shows.
5. Change between the tabs **Cubagem** (volume) and **Paletes** (pallets).
6. Click **Baixar resultado em CSV**. The file is `cubagem.csv` or `paletes.csv`, in your downloads folder.

![The Paletes tab with the sample data](assets/tela-paletes.png)

### Order exports that the page accepts

| Export | SKU | Quantity | Status |
|---|---|---|---|
| Mercado Livre, sales spreadsheet | `SKU` | `Unidades` | `Estado` |
| Shopee, order export | `Número de referência SKU` | `Quantidade` | `Status do pedido` |
| Any other | `SKU` | `Quantidade` | `Status` |

The names must be these. Only case, accents and outer spaces do not count. In the Mercado Livre file, `Estado` and `Unidades` count only before the `SKU` column, because after it `Estado` is the buyer's state.

For Shopee, when the variation SKU is empty, the page uses `Nº de referência do SKU principal`.

The header can be below title lines, down to line 30. If one of the three columns is missing or has a new name, the page stops, names it and shows the headers that it read. A similar column, such as `Status da Devolução / Reembolso`, never takes its place.

## What it does not do

- It does not work out how to stack the boxes. The units per pallet are your own number.
- It does not guess a size. A SKU without a size stays out of the total and shows in the red list.
- It filters no status except cancelled. An unpaid, returned or already shipped order is counted. Filter the period and the status before you export.
- It does not read an old `.xls`, a spreadsheet with a password, or any sheet but the first.
- It does not join files. It takes one order export at a time.
- It does not keep your table. You drop the file again each time.

## How it works

Volume of a SKU: length × width × height in cm ÷ 1,000,000 × units.

Pallets of a SKU: units ÷ units per pallet. With 100 units and 40 per pallet, that is 2.5 pallets. The total adds the fractions of all SKUs. It assumes that different products share a pallet. If each product goes on its own pallet, round each line up.

An order is cancelled when its status contains `cancel`, as in "Cancelado" or "Venda cancelada pelo comprador".

The page loads only the files in this folder. It has no code that sends data, and a rule in `index.html` tells the browser to block outside scripts, images and sending. You can turn off the internet and use it the same way.

For programmers: `node --test` runs the tests. I tested it with Node 24. `python exemplos/gerar_exemplo.py` makes the sample files again.

## Credits and licence

MIT. See [LICENSE](LICENSE).

The code uses no third-party library. This project is independent. It has no connection with Mercado Livre or Shopee.

The Ohna name, mark and cover art are not part of the MIT licence.

Built by [Leo Göbel](https://github.com/gobels2) with Claude Code · [ohna.net](https://ohna.net)
