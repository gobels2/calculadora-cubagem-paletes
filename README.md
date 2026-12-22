# Calculadora de cubagem e paletes

Uma página que diz quantos m³ e quantos paletes os seus pedidos ocupam, para quem vende em marketplace no Brasil.

English: [README.en.md](README.en.md)

![A planilha de pedidos entra, o total em m³ e em paletes sai](assets/cover.png)

Solte a planilha de pedidos do marketplace e a sua tabela de medidas, e ela vai:

1. **Ler.** Acha sozinha as colunas de SKU, quantidade e status.
2. **Somar.** Tira os pedidos cancelados e soma as unidades de cada SKU.
3. **Calcular.** Mostra o volume total em m³ e o número de paletes.
4. **Avisar.** Lista em vermelho cada SKU sem medida e deixa esse SKU fora do total.

Roda no seu navegador. Sem conta. Sem instalação. O arquivo não sai do seu computador.

## Por que isso existe

Antes de chamar a coleta, você precisa saber quanto espaço os pedidos ocupam. A planilha do marketplace traz as unidades e não traz o volume. Eu fiz isso porque essa conta, feita na mão, erra fácil: um pedido cancelado entra, um produto sem medida some.

É para quem separa e despacha os próprios pedidos e não programa.

## O que você precisa

- Um navegador atualizado. Eu testei no Chrome, no Windows. Outros navegadores atuais devem funcionar, mas não foram testados.
- A planilha de pedidos, em `.xlsx` ou `.csv`.
- A sua tabela de medidas, em `.xlsx` ou `.csv`. O modelo está em `exemplos/tabela-medidas.csv`.

## Instalação

1. No alto desta página, clique em **Code** e depois em **Download ZIP**.
2. Extraia o ZIP inteiro para uma pasta. No Windows: botão direito no arquivo, **Extrair Tudo**.
3. Abra a pasta que apareceu. Dentro dela há outra pasta, `calculadora-cubagem-paletes-main`. Abra essa também.
4. Dê dois cliques em `index.html`. O Windows pode esconder o final `.html`: nesse caso o arquivo aparece só como `index`, com o ícone do navegador.

A página abre no navegador com dois quadros para soltar arquivos. Se aparecer um aviso de que faltam arquivos, o ZIP não foi extraído inteiro.

## Como usar

**Primeiro, veja o exemplo.** Clique em **Veja com dados de exemplo**. Os produtos e os pedidos são inventados. O resultado é 19,453 m³ e 12,42 paletes.

![Aba Cubagem com os dados de exemplo](assets/tela-cubagem.png)

**Depois, monte a sua tabela de medidas.** Abra `exemplos/tabela-medidas.csv` no Excel, troque as linhas pelos seus produtos e salve. As colunas são estas:

| Coluna | O que vai nela |
|---|---|
| SKU | O mesmo código que está no anúncio |
| Comprimento, Largura, Altura | A caixa de uma unidade, em centímetros |
| Unidades por palete | Quantas unidades cabem em um palete. Pode ficar vazia |

Mantenha os nomes das colunas. Se você salvar com vírgula entre as colunas, um número como 34,5 precisa de aspas. Em `.xlsx` ou em CSV com ponto e vírgula, não precisa. Uma linha com um valor além da última coluna do cabeçalho para a página. Em um CSV com vírgulas, a vírgula que sobra no fim da linha também para a página. Em um CSV com ponto e vírgula, células a mais vazias não atrapalham. Linhas em branco são puladas. Uma medida menor que 1 cm gera um aviso, porque a tabela pode estar em metros.

**Por fim, use os seus pedidos.**

1. Solte a planilha de pedidos no quadro 1.
2. Solte a tabela de medidas no quadro 2.
3. Confira a linha **Status lidos** no quadro 1. Se ela mostra outra coisa, como estados do Brasil, a planilha tem a coluna errada.
4. Confira a lista vermelha, se ela aparecer.
5. Troque entre as abas **Cubagem** e **Paletes**.
6. Clique em **Baixar resultado em CSV**. O arquivo se chama `cubagem.csv` ou `paletes.csv` e vai para a sua pasta de downloads.

![Aba Paletes com os dados de exemplo](assets/tela-paletes.png)

### Planilhas de pedidos que a página aceita

| Planilha | SKU | Quantidade | Status |
|---|---|---|---|
| Mercado Livre, planilha de vendas | `SKU` | `Unidades` | `Estado` |
| Shopee, exportação de pedidos | `Número de referência SKU` | `Quantidade` | `Status do pedido` |
| Qualquer outra | `SKU` | `Quantidade` | `Status` |

Os nomes precisam ser estes. Só maiúsculas, acentos e espaços em volta não contam. Na planilha do Mercado Livre, `Estado` e `Unidades` valem só antes da coluna `SKU`, porque depois dela `Estado` é o do comprador.

Na Shopee, quando o SKU da variação está vazio, a página usa o `Nº de referência do SKU principal`.

O cabeçalho pode estar abaixo de linhas de título, até a linha 30. Se uma das três colunas faltar ou mudar de nome, a página para, diz qual falta e mostra os cabeçalhos que leu. Uma coluna parecida, como `Status da Devolução / Reembolso`, nunca entra no lugar.

## O que ela não faz

- Não calcula como empilhar as caixas. As unidades por palete são um número seu.
- Não adivinha medida. SKU sem medida fica fora do total e aparece na lista vermelha.
- Não separa por status além do cancelado. Pedido não pago, devolvido ou já enviado entra na conta. Filtre o período e o status antes de exportar.
- Não lê `.xls` antigo, planilha com senha, nem outra aba além da primeira.
- Não junta vários arquivos. É uma planilha de pedidos por vez.
- Não guarda a sua tabela. Você solta o arquivo de novo a cada uso.

## Como funciona

Cubagem de um SKU: comprimento × largura × altura em cm ÷ 1.000.000 × unidades.

Paletes de um SKU: unidades ÷ unidades por palete. São 100 unidades, com 40 por palete: 2,5 paletes. O total soma as frações de todos os SKUs. Ele supõe que produtos diferentes dividem o mesmo palete. Se cada produto vai no seu palete, arredonde cada linha para cima.

Um pedido é cancelado quando o status contém `cancel`, como em "Cancelado" ou "Venda cancelada pelo comprador".

A página carrega só os arquivos desta pasta. Ela não tem código que envia dados, e uma regra no `index.html` manda o navegador bloquear script, imagem e envio para fora. Você pode desligar a internet e usar do mesmo jeito.

Para quem programa: `node --test` roda os testes. Eu testei com o Node 24. `python exemplos/gerar_exemplo.py` refaz os arquivos de exemplo.

## Créditos e licença

MIT. Veja [LICENSE](LICENSE).

O código não usa biblioteca de terceiros. Este projeto é independente. Ele não tem vínculo com o Mercado Livre nem com a Shopee.

O nome Ohna, a marca e a arte da capa não fazem parte da licença MIT.

Feito por [Leo Göbel](https://github.com/gobels2) com Claude Code · [ohna.net](https://ohna.net)
