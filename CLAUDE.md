# Tabela de Preços Marfim — Guia para IAs

## Visão geral

Aplicação Google Apps Script (GAS) com dois arquivos:
- `Codigo.gs` — backend (funções GAS chamadas pelo frontend via `google.script.run`)
- `Index.html` — frontend SPA (HTML/CSS/JS inline)

Dados persistidos em Google Sheets. Cada cliente tem uma aba própria com sufixo ` CLIENTE`.

---

## Fluxo de calibração: tabelas de preço reais como fonte de verdade

O usuário mantém na raiz do repositório exports CSV das tabelas de preço reais de cada cliente (ex.: `tabela de preços - DASS CLIENTE.csv`, `tabela de preços - DILLY CLIENTE.csv`, `tabela de preços - RAMARIM CLIENTE.csv`). Esses arquivos são a fonte de verdade do cadastro real — use-os (em vez de supor o formato) sempre que for investigar um problema de conferência de PDF (aba "Conferir").

Fluxo esperado quando o usuário reporta uma divergência/erro de classificação:
1. O usuário sobe o(s) PDF(s) de pedido e/ou print do resultado, e o CSV da tabela do cliente envolvido (via upload no repositório GitHub, não necessariamente neste workspace — pode ser preciso `git fetch`/`git show origin/main:<arquivo>` para acessar).
2. Localizar o item real no CSV (`grep`) para entender exatamente como a referência/descrição/MedidaBase foi cadastrada — **não adivinhar o formato**, casos legados costumam ter inconsistências (ex.: espessura embutida no texto da Referencia em algumas linhas e só na coluna MedidaBase em outras).
3. Identificar a causa raiz no código de parsing/match (`Index.html`, funções `conf*`) reproduzindo o cenário (ideal: script Node isolando as funções puras, sem depender do Apps Script/DOM, para simular `confValidar` contra os dados reais).
4. Ajustar a lógica de interpretação/match para cobrir o caso — preferindo regras determinísticas mais abrangentes (mais sinônimos, mais robustez a variação de formato) a heurísticas vagas, já que a conferência exige bater preço exato em centavos (ver regra de comparação de preço abaixo).
5. Validar com o caso reportado e com casos vizinhos (mesma família de referência, outras combinações de atributo) para não regredir nada.

Esses CSVs **não substituem** a leitura ao vivo da planilha pelo `Codigo.gs` em produção — são apenas snapshots usados para depuração e calibração do parser.

---

## Regra crítica: mudanças no schema da planilha

**Toda vez que adicionar, renomear ou remover uma coluna nas abas de cliente, você DEVE:**

1. Atualizar o array `SCHEMA_CLIENTE` em `Codigo.gs` (próximo ao topo do arquivo):

```javascript
const SCHEMA_CLIENTE = [
  { nome: "Referencia",  largura: 160 },
  { nome: "Descricao",   largura: 220 },
  { nome: "Preco",       largura: 120 },
  { nome: "DataInicio",  largura: 120 },
  { nome: "DataFim",     largura: 120 },
  { nome: "Observacoes", largura: 200 },
  { nome: "Unidade",     largura: 100 },
  { nome: "MedidaBase",  largura: 100 },
  { nome: "PrecoRS",     largura: 100 },
  { nome: "PrecoBA",     largura: 100 },
  { nome: "PrecoCE",     largura: 100 },
  { nome: "PrecoMG",     largura: 100 },
  { nome: "Peso",        largura: 100 },
  { nome: "PrecoAtivo",  largura: 100 },
  // → adicione novas colunas SEMPRE ao final
];
```

2. **Nunca reordenar** entradas existentes — a ordem define a posição das colunas na planilha.

3. Novas colunas vão **sempre ao final** do array.

4. Atualizar o comentário no topo do arquivo que documenta o layout das colunas.

5. Informar ao usuário que ele precisa rodar `setup()` ou `migrarSchema()` no Apps Script para aplicar as colunas nas planilhas existentes.

**Atenção — a próxima coluna do schema cairia na O**, ocupada pelo legado `Custo/BA/CE` (e a P por `nov./22`), e a edição de linha grava da A até o fim do schema: declarar O/P sobrescreveria esses dados. Por isso a **coluna Q (código do cliente)** fica **fora** do `SCHEMA_CLIENTE`, em posição fixa (`COL_CODIGO_CONF = 17`) — ver "Coluna Q — código do cliente". Coluna nova que precise ficar fora do alcance da edição de linha segue o mesmo modelo (constante de posição fixa, sem `migrarSchema()`).

### Como aplicar o schema nas planilhas existentes

O usuário deve abrir o Apps Script e executar uma destas funções:

- **`setup()`** — faz tudo: cria abas necessárias + aplica migração de schema
- **`migrarSchema()`** — apenas aplica colunas faltantes em abas de cliente existentes (mais seguro, sem recriar nada)

Ambas são **idempotentes** — podem ser executadas múltiplas vezes sem risco de perda de dados.

Para as datas gravadas com o erro de fuso até a 1.1.1 (recuavam 1 dia a cada salvamento), há também **`revisarDatasDeslocadas()`** (só lista) e **`corrigirDatasDeslocadas()`** — ver "Regra crítica: datas".

### Configurar um cliente novo com o mesmo sistema de preço de outro

`copiarConfigCliente(nomeAbaOrigem, nomeAbaDestino)` (rodar pelo editor do Apps Script, sem token) copia de uma aba de cliente para outra os metadados que definem **como o preço é calculado** — e **nada de preços/itens**:

- **S1** — prazo de pagamento (`"90 dias"`, `"60/90 dias"`)
- **T1/U1/V1** — variação % de BA / CE / MG sobre o preço RS (nos clientes "preço duplo": RS/RS e CE/CE sobre o preço base RS/CE)
- aplica os cabeçalhos faltantes do `SCHEMA_CLIENTE` na aba de destino (via `_aplicarSchemaAba`, o mesmo helper usado por `migrarSchema()`) e o formato `dd/MM/yyyy` em DataInicio/DataFim — útil quando a aba foi criada à mão, e não pelo formulário "Novo Cliente"
- replica os rótulos das colunas de preço **I–L** (ex.: `PrecoRS/CE`, `PrecoRS/RS`, `PrecoCE/CE` nos clientes "preço duplo"), preservando rótulo já personalizado no destino. O texto do cabeçalho é apenas visual — o código lê por posição

Recusa copiar entre modelos de preço diferentes (cliente comum × cliente "preço duplo"), porque T1/U1/V1 têm papéis distintos nos dois. Idempotente; log `COPIAR_CONFIG_CLIENTE`.

Atalho pronto: **`configurarAnigerComoDakota()`** — configura `ANIGER CLIENTE` a partir de `DAKOTA CLIENTE` (preço duplo: base RS/CE na coluna I, RS/RS = +14% e CE/CE = +16% via T1/U1 — U1 era 14 até a 1.9.0). Exige `"ANIGER"` em `CLIENTES_PRECO_DUPLO` — já incluído.

Nada além disso é necessário no código para um cliente novo do modelo **por estado**: `getClientes` descobre automaticamente qualquer aba terminada em ` CLIENTE` e esse é o comportamento padrão. Para o modelo **preço duplo** é obrigatório também incluir o nome do cliente (sem o sufixo ` CLIENTE`) em `CLIENTES_PRECO_DUPLO` no `Codigo.gs` — é ele que troca o papel das colunas I/J/K, os rótulos da interface e a regra de "preço atual". Em ambos os casos, falta ainda dar acesso ao vendedor na coluna D da aba `VENDEDORES` (ou `*` para admins).

---

## Schema atual das abas de cliente

| Coluna | Nome         | Tipo    | Obrigatório |
|--------|--------------|---------|-------------|
| A      | Referencia   | String  | Sim         |
| B      | Descricao    | String  | Não         |
| C      | Preco        | Number  | Sim         |
| D      | DataInicio   | Date    | Sim         |
| E      | DataFim      | Date    | Não         |
| F      | Observacoes  | String  | Não         |
| G      | Unidade      | String  | Sim (`metros` / `pares` / `pecas` / `kg`) |
| H      | MedidaBase   | Number  | Sim para metros (mm) e pares/peças (cm); **não se aplica a `kg`** |
| I      | PrecoRS      | Number  | Não (usa Preco base se vazio/zero) |
| J      | PrecoBA      | Number  | Não (usa Preco base se vazio/zero) |
| K      | PrecoCE      | Number  | Não (usa Preco base se vazio/zero) |
| L      | PrecoMG      | Number  | Não (usa Preco base se vazio/zero) |
| M      | Peso         | Number  | Não (peso do material, ex: g/m) |
| N      | PrecoAtivo   | Number  | Não (`1` = preço ativado manualmente por admin; vazio = normal) |
| Q      | *(código do cliente)* | String | Não — **fora do `SCHEMA_CLIENTE`** (`COL_CODIGO_CONF`); código do item no pedido do cliente, preenchido só pela planilha. Ver "Coluna Q — código do cliente" |

Itens sem Unidade/MedidaBase (legados) são tratados como `metros` com cálculo direto `preco × entrada`.
Preços por estado são opcionais; quando zero/ausentes, o frontend usa o Preco base.

**Atenção (colunas legadas N/O/P):** as abas antigas importadas trazem cabeçalhos legados `Custo/RS` (N), `Custo/BA/CE` (O) e `nov./22` (P) — e, em DASS/RAMARIM, ainda há **dados** de custo nessas colunas. `migrarSchema()` não sobrescreve cabeçalho ocupado, mas o código lê/escreve **por posição**: N é tratada como `PrecoAtivo` independentemente do texto do cabeçalho (valores legados de custo em N fazem a linha parecer "preço ativado"). O e P estão fora do schema e não são tocadas pelo código; o ideal é mover os custos legados para colunas além do schema (ex.: AA em diante — **não** para a Q, que é o código do cliente, nem para S–V, cujas células da linha 1 são metadados) e renomear N1 para `PrecoAtivo`.

### Clientes "preço duplo" (origem/destino) — DAKOTA e ANIGER

Configurados na lista `CLIENTES_PRECO_DUPLO` em `Codigo.gs` (nome do cliente sem o sufixo ` CLIENTE`; helper `_ehPrecoDuplo(nomeAba)`; o frontend recebe o flag em `getReferencias().precoDuplo` e o guarda em `S.consPrecoDuplo`/`S.cadPrecoDuplo`). Nesses clientes:

- **As colunas de preço por estado mudam de papel** (mesma ordem dos cabeçalhos renomeados na planilha do cliente): **I (PrecoRS) = RS/CE**, **J (PrecoBA) = RS/RS**, **K (PrecoCE) = CE/CE**; **L (PrecoMG) não é usada** (campo oculto na interface). Os rótulos vêm de `rotulosPreco(duplo)` no `Index.html` (rótulo `null` = coluna oculta) e valem para consulta, calculadora, histórico, impressão e emails.
- **O preço base é o próprio RS/CE (coluna I)** — não existe campo nem coluna separados. As variações % de RS/RS e CE/CE sobre ele usam o **mecanismo padrão T1/U1** (V1/MG não é usada): apenas os rótulos mudam na interface ("Variação sobre o preço base RS/CE (%): RS/RS / CE/CE"). `autoFillEstados` funciona normalmente: digitar o RS/CE preenche RS/RS (T1) e CE/CE (U1).
- **Botão "🔄 Aplicar em todos"** (um acima de cada percentual, visível só no modo duplo): recalcula a coluna inteira na planilha via `aplicarVariacaoColuna(nomeAba, alvo, percentual, token)` (admin; alvo `"rsrs"` = coluna J, `"cece"` = coluna K): para cada linha com base RS/CE > 0 **e que já tem preço na coluna alvo**, grava `novo = RS/CE × (1 + pct/100)` arredondado em centavos (célula vazia = item sem preço nessa modalidade, permanece vazia); o percentual também é salvo em T1/U1. Serve para reajustes para cima ou para baixo (pct negativo). Log: `APLICAR_VARIACAO_COLUNA`. O frontend pede `confirm` antes (`aplicarVariacaoColunaCad`).
- **Regra de "preço atual" por descrição**: vale para todo cliente (não é exclusiva daqui) — ver seção "Regra de 'Preço atual' e ativação manual" abaixo.
- A conferência (aba "Conferir") suporta os dois: **DAKOTA** por arquivos-texto `.dkn`/`.dke`/`.htm` e **ANIGER** por arquivo-texto `.edi` — cada um com seu leitor próprio (os layouts são diferentes), mas ambos com detecção automática da modalidade RS/RS·RS/CE·CE/CE por CNPJ e o fluxo de "ensinar associação". Ver as seções **"Aba 'Conferir' — formato DAKOTA"** e **"Aba 'Conferir' — formato ANIGER"** abaixo. O que é comum aos dois é só o CNPJ da própria Marfim (`CONF_MARFIM_CNPJ`, `confOrigemMarfim`) e as funções de modalidade (`confModalidadeDuplo`/`confModalUf`); o CNPJ do comprador e o leitor de arquivo são de cada cliente.
- **ANIGER** (adicionada em 2026-08): mesmo modelo da DAKOTA. Configuração da aba feita por `configurarAnigerComoDakota()` (ver "Configurar um cliente novo com o mesmo sistema de preço de outro" acima).

### Regra de "Preço atual" e ativação manual (coluna PrecoAtivo)

O "Preço atual" de cada variante (`Referencia + MedidaBase + Descricao` — `refVarianteKey` no `Index.html`, válido para **todo cliente**, não só "preço duplo") é decidido automaticamente: linha **vigente** com a **DataInicio mais recente** (`calcAtualPorRef`). A mesma referência com **descrições diferentes** são itens distintos — **cada um com seu próprio preço atual, todos ficam ativos automaticamente** (ex.: DILLY `M16063` "ponto trabalhado" R$1,27 × "com ponteira personalizada" R$1,73, mesma MedidaBase e DataInicio). Além disso, linhas com `PrecoAtivo = 1` **e ainda vigentes** também são tratadas como ativas (`refEhAtual`): recebem o badge "📌 Preco ativado", a calculadora e aparecem como ativas na impressão.

A ativação manual continua existindo para o caso residual em que nem a descrição diferencia — duas linhas vigentes com `Referencia + MedidaBase + Descricao` **idênticos** (ex. real: `M13501`/`M4140` da DILLY, provável inconsistência de planilha) — aí a regra automática só pode marcar uma como atual (empate) e o admin decide se a outra deve permanecer ativa mesmo assim.

- Botão "📌 Ativar preco" / "Desativar preco" nos cards das listas (consulta e Cadastrar), visível **apenas para admins** (coluna D = `*`); backend `setPrecoAtivo(nomeAba, linha, ativo, token)` valida admin via `_ehAdmin` e grava `1`/vazio na coluna N.
- `salvarReferencia` preserva a marcação ao editar a linha; `renovarReferencia` **não** herda a marcação para a nova vigência (ela já vira o preço atual automático).
- Marcação em linha fora de vigência é ignorada pelo frontend (linha vencida nunca fica ativa).

### Conflito de vigência no cadastro (modal "Referencia ja cadastrada")

O bloqueio de cadastro repetido não é mais um erro seco. `salvarReferencia(nomeAba, dados, token, linhaEdicao, modoConflito)` detecta sobreposição de vigência **por variante** (mesma `Referencia` **e** mesma `MedidaBase`, comparadas via `pN` — mesmo critério de `refVarianteKey`/`confEscolherVigencia`; medidas diferentes são variantes de tamanho legítimas e coexistem sem aviso) **e** mesma `Descricao` (trim+uppercase) — descrição diferente é item distinto e salva direto, sem modal, coexistindo ativo (válido para todo cliente). Quando `Referencia + MedidaBase + Descricao` coincidem, responde conforme `modoConflito`:

- **vazio/null** — não grava nada; retorna `{ ok:false, conflito:true, conflitos:[{linha, ref, descricao, obs, dataInicio, dataFim}] }`. O frontend (`cadSalvarReferencia`) abre o modal `#modal-conflito` listando as linhas conflitantes com três saídas: Atualizar preço, Cadastrar item repetido, Cancelar.
- **`"atualizar"`** — atualização de preço pelo formulário: encerra a vigência das linhas conflitantes (`DataFim = nova DataInicio − 1 dia`, como `renovarReferencia`) e cadastra a linha nova, que vira o preço atual automático. Só para cadastro novo (erro na edição); também dá erro se alguma linha conflitante tiver `DataInicio` igual/posterior à nova (o encerramento geraria vigência invertida).
- **`"duplicar"`** — cadastro repetido deliberado (**admin apenas**, caso "mesmo item, mesma descrição, observações diferentes" — descrição diferente já coexiste sem passar por aqui, ver acima): grava a linha nova **já com `PrecoAtivo = 1`** e marca `PrecoAtivo = 1` também nas linhas conflitantes — os dois preços permanecem ativos (badge "📌 Preco ativado") mesmo com a data nova, via o mecanismo de ativação manual acima. Na **edição** de uma linha repetida existente (o conflito com a linha irmã dispararia o bloqueio e tornaria duplicados ineditáveis), `"duplicar"` apenas libera o salvamento, preservando as marcações de cada linha como estão.

Log de auditoria: `CADASTRAR_DUPLICADO` e `ATUALIZAR_PRECO`, além dos já existentes `CADASTRAR`/`EDITAR`.

### Reajuste em massa — nova vigência para todos os itens ativos (`revisarReajuste` / `aplicarReajuste`)

Versão 1.7.0 (abas e observação: 1.10.0). Faz, de uma vez, o "Atualizar preço" de **todo item ativo das abas de cliente**: cria a linha nova (mesmos dados, preços reajustados, `DataInicio` = `REAJUSTE_INICIO`) e encerra a atual na véspera (`DataFim`). Configuração por constantes no `Codigo.gs`: `REAJUSTE_PERCENTUAL` (% sobre o preço atual, negativo = redução), `REAJUSTE_INICIO` (`"aaaa-mm-dd"`), `REAJUSTE_OBS` (texto acrescentado ao fim das Observações da linha nova, separado por ` · `, sem repetir; vazio = copia como está) e `REAJUSTE_ABAS` (lista de abas; vazia = todas as abas de cliente; aba da lista inexistente = erro). **Configuração atual (1.10.0)**: desconto PIS/COFINS — `-3.65`, `"2026-12-15"`, `"c/ desconto PIS/COFINS de 3,65%"`, `["DAKOTA CLIENTE"]`; substituiu o reajuste de todos os clientes em 01/01/2027 que estava configurado na 1.7.0. A RAMARIM (1.11.0) e a DASS (1.12.0) têm blocos próprios — ver "Reajuste da RAMARIM" e "Reajuste da DASS"; a DASS usa esta mesma regra (`_reajusteAba`) com configuração própria. **Não trocar a data e rodar de novo**: a idempotência é por `REAJUSTE_INICIO` — com outra data, os itens levariam o desconto em dobro. Rodar **no editor do Apps Script** (sem token, sem interface), fora do expediente:

1. **`revisarReajuste()`** — não altera as abas de cliente; grava a aba **`PREVIA REAJUSTE`** (uma linha por item: cliente, rótulos das colunas I/J/K/L, linha, referência, descrição, medida, unidade, início atual, situação, preço atual → novo em cada coluna, aviso) e o resumo no log de execução. A prévia serve de tabela nova para enviar aos clientes.
2. **`aplicarReajuste()`** — grava. Log `REAJUSTE` por aba.

Regras (`_reajusteAba`):
- **Item ativo** = o "Preço atual" do app na **véspera** do início: por variante (`Referencia + MedidaBase + Descricao`, mesma chave de `refVarianteKey`), a linha vigente com a `DataInicio` mais recente (empate: a primeira da planilha), mais as linhas vigentes com `PrecoAtivo` = **1** (duplicata deliberada — a linha nova leva o `1`). Descrição diferente = item diferente: cada uma ganha a sua linha.
- **Custo legado na coluna N** (RAMARIM: 26 linhas em 12/2026, ex. `M6087` L7 com N = `1,18`): o app trata como "ativado", mas é versão antiga do mesmo item (a atual é a linha seguinte, mesma descrição). **Não é renovada** — duplicaria o preço antigo em 2027; fica como está e aparece na prévia como "não renovada". O valor da N não vai para a linha nova.
- **Preço**: cada coluna C e I–L com valor > 0 × (1 + %/100), arredondado ao centavo **mais próximo, metade para cima**, em conta inteira (`_precoReajustado`: 10,00 → 9,64; 170,00 → 163,80 — a conta em ponto flutuante erra esses meios). Vazio/zero fica como está. Texto `R$ 0,89` vira número. Cada coluna é reajustada sobre o próprio valor (mantém a diferença entre estados; não usa T1/U1/V1 nem o "Aplicar em todos").
- **Linha nova** copia Referencia, Descricao, Observacoes, Unidade e MedidaBase **como estão** (unidade legada `PAR` continua `PAR`), Peso e o código do cliente (coluna Q, via `copyTo`, como `renovarReferencia`). Vigência que terminava depois da véspera: a linha nova mantém esse fim.
- **Não renova**: linha sem preço em nenhuma coluna (DASS `M4139`), vencida antes da véspera, versão antiga superada (sem marca), linha sem referência.
- **Rodar de novo não duplica**: variante que já tem linha começando em `REAJUSTE_INICIO` não ganha outra (a atual só é encerrada, se ainda não estiver). A linha nova é gravada **antes** de encerrar a antiga — uma falha no meio nunca deixa item sem preço; basta rodar de novo.
- **Desempenho**: uma leitura por aba, uma escrita em bloco para as linhas novas (insere linhas se a aba estiver cheia) e uma lista de intervalos (`getRangeList`) para os fins. Trava `LockService` contra duas execuções; o salvamento do app não usa trava — por isso, fora do expediente.
- **Aviso** na prévia: cadarço/atacador com unidade `metros` e medida sem `cm` (provável bug de edição de linha antiga — 4 casos em 12/2026: DASS `M13741` L271 e `M22043` L358, DILLY `M21058` L48, DAKOTA `M2000/5` L80); a linha nova copia a unidade, então corrigir antes de aplicar.
- Até o dia do início **nada muda no app**: as linhas novas aparecem como "🕒 Programado p/ dd/mm/aaaa" e viram o preço atual sozinhas. DAKOTA, ANIGER e BIBI conferem pelo preço atual: pedido emitido antes e conferido depois do início sai `DIVERGENTE`.
- **Relação RS/RS e CE/CE × RS/CE depois do desconto** (DAKOTA): cada coluna é descontada sobre o próprio valor (decisão do usuário), então 94 de 221 RS/RS e 92 de 221 CE/CE ficam 1 centavo fora de +14%/+16% sobre o RS/CE novo. Rodar `aplicarAjusteRsRs()`/`aplicarAjusteCeCe()` depois "corrigiria" isso — e mexe em todas as linhas, inclusive as vencidas.
- **Snapshot DAKOTA atual (12/2026, desconto PIS/COFINS)**: 221 linhas novas, nenhum aviso.
- **Nos snapshots de 12/2026** (`-3.65%`, início 01/01/2027, todos os clientes — configuração da 1.7.0): 1.382 linhas novas — ANIGER 71, BEIRA-RIO 19, BIBI 118, DAKOTA 221, DASS 459, DILLY 361, RAMARIM 133; os 25 itens da simulação enviada à direção batem centavo a centavo.

**Validação:** seção 7 do `amostras/verifica_datas.js` (30 verificações, com início 01/01/2027 e todas as abas: arredondamento, prévia sem alterar a aba, linhas novas/fins, fim mantido, custo legado, duplicata com N = 1, código na Q, preço em texto, item já renovado, variantes por descrição, aba cheia, LOG, segunda execução sem mudança, configuração inválida, trava) e seção 10 (11 verificações da configuração atual: só a DAKOTA, início 15/12, fim 14/12, observação acrescentada/sem repetir, preços, vencida/superada intocadas, outro cliente intocado, segunda execução, aba inexistente).

### Ajuste RS/RS e CE/CE sobre o RS/CE (`revisarAjusteRsRs`/`aplicarAjusteRsRs`, `revisarAjusteCeCe`/`aplicarAjusteCeCe`)

Versões 1.8.0 (RS/RS) e 1.9.0 (CE/CE). Igualam uma coluna de preço de um cliente "preço duplo" a `RS/CE × (1 + %/100)` em **todas** as linhas — decisão do usuário (12/2026). Na DAKOTA: RS/RS = **+14%** (185 de 233 linhas estavam fora, 130 no critério antigo "RS/CE = RS/RS − 10%", ~+11,1%) e CE/CE = **+16%** (37 das 39 linhas com CE/CE já estavam em 16%, embora U1 dissesse 14; as outras 194 estavam vazias e passam a ter preço). Constantes no `Codigo.gs`: `AJUSTE_RSRS_ABA`/`AJUSTE_RSRS_PCT` (`"DAKOTA CLIENTE"`, `14`) e `AJUSTE_CECE_ABA`/`AJUSTE_CECE_PCT` (`"DAKOTA CLIENTE"`, `16`); colunas em `AJUSTE_COLUNAS_DUPLO` (`rsrs` = J/T1, `cece` = K/U1). Rodar **no editor do Apps Script** (sem token), fora do expediente:

1. **`revisarAjusteRsRs()`** / **`revisarAjusteCeCe()`** — não gravam; o log de execução lista `L<linha> <ref> <medida>: atual -> novo` e o resumo (inclusive a troca da T1/U1, se houver).
2. **`aplicarAjusteRsRs()`** / **`aplicarAjusteCeCe()`** — copiam a aba para `BACKUP <aba> <aaaa-MM-dd HHmm>` (nome não termina em ` CLIENTE`, então não vira cliente), gravam só as células que mudam (`getRangeList` por valor) e gravam o % na célula de variação (T1/U1) — é ela que o formulário usa (`autoFillEstados`) para preencher RS/RS e CE/CE de itens novos. Log `AJUSTE_RSRS` / `AJUSTE_CECE`.

Regras (`_ajusteColunaDuplo(aplicar, nomeAba, alvo, pct)`; `_ajusteRsRs` = alvo `rsrs`):
- Toda linha com referência e RS/CE (coluna I) > 0, **inclusive vencida/superada**. Novo valor = `_precoReajustado(I, pct)` (centavo mais próximo, metade para cima, conta inteira).
- Abaixo sobe, acima **baixa**, vazio/zero é **preenchido**, igual fica. Linha sem RS/CE ou sem referência não muda. Preço em texto (`R$ 0,63`) é lido por `_pN`. A coluna I e a outra coluna de preço não são tocadas.
- Recusa aba inexistente, coluna inválida e cliente fora de `CLIENTES_PRECO_DUPLO`. Rodar de novo não muda nada nem cria outra cópia (preços já certos e só T1/U1 diferente: regrava só a célula, sem cópia).
- **Ordem com o reajuste em massa**: rodar **antes** de `revisarReajuste()`/`aplicarReajuste()` — o reajuste aplica o % em cada coluna separadamente e não recalcula J/K a partir de I.
- **Snapshot DAKOTA 12/2026** — RS/RS: 181 sobem, 3 baixam (`J31186` 1,45→1,44, `M16261` 1,15→1,14, `M41495` 0,55→0,50), 1 preenchido (`M/EXP 60mm` → 12,48), 48 já conferiam. CE/CE: 194 preenchidos, 2 sobem (`M12026` L31 1,30→1,44; `MTM 380MM` L229 68,14→69,37), 37 já conferiam.
- **Efeito na conferência**: item que antes dava `SEM_PRECO` na modalidade CE/CE passa a ser conferido pelo preço preenchido.

**Validação:** seções 8 e 9 do `amostras/verifica_datas.js` (19 verificações: prévia sem alterar, contagem, valores, outras colunas intactas, cópia de segurança, T1/U1, LOG, segunda execução, recusas, snapshot real da DAKOTA).

### Reajuste da RAMARIM — BA completado e nova vigência (`revisarReajusteRamarim` / `aplicarReajusteRamarim`)

Versão 1.11.0 (12/2026). Bloco **próprio** da RAMARIM, separado do "Reajuste em massa" (que vale só para a DAKOTA): não usa as constantes `REAJUSTE_*` nem muda o que `revisarReajuste`/`aplicarReajuste` fazem — decisão do usuário: **cada coisa é de um cliente, sem mudar os projetos já implantados**. Configuração no objeto `REAJUSTE_RAMARIM` do `Codigo.gs`: `aba` (`"RAMARIM CLIENTE"`), `percentual` (`-3.65`), `inicio` (`"2026-12-18"`), `percentualBA` (`-3`), `previa` (`"PREVIA REAJUSTE RAMARIM"`). As linhas novas **não** levam observação (o texto PIS/COFINS é da DAKOTA). Rodar **no editor do Apps Script** (sem token), fora do expediente:

1. **`revisarReajusteRamarim()`** — prévia na aba `PREVIA REAJUSTE RAMARIM` (as colunas da prévia geral + "Novo preço a partir de"); não altera a aba do cliente.
2. **`aplicarReajusteRamarim()`** — grava. Log `REAJUSTE` (mesmo formato do geral, com o resumo do BA).

Regras (`_reajusteClienteBA` / `_reajusteAbaBA` — genéricas: outro cliente com a mesma necessidade = outro objeto de configuração e outro par de funções):
- **BA completado antes**: na linha atual de cada item ativo com BA (coluna J) vazio, `0` ou `"0,00"`, grava `RS × (1 + percentualBA/100)` (RS = coluna I, ou C se I vazia; arredondamento de `_precoReajustado`: 2,50 → 2,43) — ou o BA de uma versão mais antiga do item ainda vigente, se houver (`M60119` "Nordeste": 1,07, e **não** RS −3% = 1,53, que apagaria o desconto especial). Só as células que mudam, em blocos de linhas seguidas (nunca a coluna inteira). BA já preenchido não muda. Recusa cliente preço duplo ou com rótulos próprios (a coluna J não é BA).
- **Linha nova**: cada preço (C e I–L) × (1 + percentual/100) — o BA sobre o BA completado (em 27 itens difere 1 centavo de "RS novo −3%", decisão do usuário) —, `DataInicio` = `inicio`; copia Referencia, Descricao, Observacoes, Unidade, MedidaBase, Peso e a coluna Q; `PrecoAtivo` só se = 1. A linha atual é encerrada na véspera. Vigência que terminava depois da véspera: a linha nova mantém esse fim.
- **Item ativo** (o "Preço atual" do app na véspera, mais as vigentes com `PrecoAtivo` = 1) e **preço que falta na linha atual** (vem da versão mais antiga ainda vigente: `M60121`/`M60122` com o RS só na linha anterior, 1,42/2,12 → 1,37/2,04).
- **Custo legado na coluna N** (26 linhas em 12/2026, ex. `M6087` L7 com N = `1,18`): versão antiga que o app mostra como "ativado" — **não** é renovada e é **encerrada na véspera** (aberta, continuaria "ativada" com o preço antigo e a conferência aceitaria pedido no preço antigo). Na prévia: "não renovada". O reajuste geral (DAKOTA) não tem essa regra — lá a coluna N está vazia.
- **Fora de uso** (vencidas, versões antigas sem marca) e linha sem preço: intocadas.
- **Rodar de novo não duplica** (variante com linha começando no `inicio` não ganha outra). Ordem de gravação: linhas novas → BA → fins (falha no meio nunca deixa item sem preço; basta rodar de novo).
- **Trava contra desconto em dobro** (`_reajustesAnterioresNoLog`): se o LOG tem um `REAJUSTE` desta aba com o **mesmo %** e **outro início**, que criou linhas, e a aba **ainda tem** linhas começando nessa data, recusa sem alterar nada (a prévia também) e diz o que desfazer. Cobre o reajuste geral da 1.7.0 (todos os clientes em 01/01/2027), se tiver sido aplicado, e trocar o `inicio` e rodar de novo. Outro %, ou as linhas daquele reajuste já apagadas: não recusa. Preço cadastrado à mão em qualquer data (ex.: 15/12/2026, a data da DAKOTA): não recusa. Limite: com o LOG apagado sobra só a idempotência pelo início.
- **Snapshot RAMARIM 11/12/2026**: 133 linhas novas a partir de 18/12/2026 (todas com BA), 127 BA gravados nas linhas atuais (126 = RS −3%, 1 da versão antiga), 2 RS da versão antiga, 159 fins em 17/12/2026 (133 atuais + 26 com custo legado); os 5 itens da planilha enviada ao usuário batem (BA novo 0,89 · 0,98 · 0,69 · 1,09 · 3,36). O reajuste geral (DAKOTA, 221 linhas) dá resultado idêntico ao da 1.10.0 — prévia, linhas e LOG —, rodado antes ou depois do da RAMARIM.

**Validação:** seção 11 do `amostras/verifica_datas.js` (32 verificações: configuração, prévia sem alterar nenhuma aba, BA = RS −3% com meio centavo para cima, BA/RS de versão antiga, BA já preenchido intocado, blocos de gravação, observação copiada sem o texto PIS/COFINS, custo legado encerrado, duplicata com N = 1, LOG, segunda execução, isolamento RAMARIM × DAKOTA nos dois sentidos, trava pelo LOG — outro %, mesmo %, desfeito, preço à mão em 15/12 —, configuração inválida, execução concorrente).

### Reajuste da DASS — desconto PIS/COFINS em nova vigência (`revisarReajusteDass` / `aplicarReajusteDass`)

Versão 1.12.0 (12/2026). Bloco **próprio** da DASS, separado da DAKOTA (`REAJUSTE_*`) e da RAMARIM, pela mesma decisão do usuário (**cada coisa é de um cliente, sem mudar os projetos já implantados**). Pedido: duplicar cada item ativo com **−3,65% sobre o preço existente de cada coluna**, **sem completar preço faltando**, com a observação `desc. de 3,65% PIS/COFINS`. Configuração no objeto `REAJUSTE_DASS` do `Codigo.gs`: `aba` (`"DASS CLIENTE"`), `percentual` (`-3.65`), `inicio` (`"2026-12-18"`), `obs` (`"desc. de 3,65% PIS/COFINS"`), `previa` (`"PREVIA REAJUSTE DASS"`). Rodar **no editor do Apps Script** (sem token), fora do expediente:

1. **`revisarReajusteDass()`** — prévia na aba `PREVIA REAJUSTE DASS` (as colunas da prévia geral + "Novo preço a partir de"); não altera a aba do cliente nem o LOG.
2. **`aplicarReajusteDass()`** — grava. Log `REAJUSTE` (mesmo formato do geral).

Regras — as do "Reajuste em massa" (`_reajusteAba`, **reaproveitada sem alteração**), chamadas por `_reajusteCliente(aplicar, cfg)`:
- Item ativo, preço por coluna (C e I–L × (1 + %/100), centavo mais próximo com metade para cima — `_precoReajustado`), observação acrescentada no fim (` · `, sem repetir — `_obsReajuste`), Q copiada, marca `1` levada para a linha nova, fim mantido quando terminava depois da véspera, idempotência pelo início. Coluna vazia/zero **continua vazia** (é o "não completar preço": nem BA −3% como na RAMARIM, nem preço de versão antiga).
- Custo legado na coluna N não é renovado e **fica aberto** (regra do geral); a DASS não tem nenhum (12/2026: a coluna N só tem três `1`).
- **Trava contra desconto em dobro**: a mesma da RAMARIM (`_reajustesAnterioresNoLog` + `_reajusteEmDobro`) — LOG com `REAJUSTE` desta aba, mesmo % e outro início, com linhas dessa data ainda na aba → recusa sem alterar nada (a prévia também).
- `_reajusteCliente` é genérica: outro cliente com a mesma necessidade = outro objeto de configuração e outro par de funções. Recusa aba que não termina em ` CLIENTE` e nome de prévia que não começa com `PREVIA ` (a aba da prévia é apagada e regravada a cada revisão).
- **Conferência**: a DASS confere pela **data de emissão** do pedido — pedido emitido antes de 18/12/2026 confere com o preço antigo, a partir dessa data com o novo. As 59 versões antigas ainda abertas (sem fim) continuam como estão; `confEscolherVigencia` já fica com a mais recente de cada item. A observação não entra na conferência (só é exibida).
- **Snapshot DASS 12/2026**: 459 linhas novas a partir de 18/12/2026, 459 encerradas em 17/12/2026, `M4139` sem preço não renovado; 66 itens sem BA/CE e 2 sem RS (`MR100.008`, `MR130.003`) continuam sem; avisos em `M13741` L271 e `M22043` L358 (cadarço com unidade `metros` e medida 100 sem `cm` — corrigir a coluna G para `pares` antes de aplicar, a linha nova copia). Os 5 itens da simulação enviada à direção batem (ex.: `M60109` RS 1,28 → 1,23, BA/CE 1,24 → 1,19). DAKOTA (221) e RAMARIM (133/159) dão resultado idêntico ao da 1.11.0. Em 75 itens o BA novo fica 1 centavo fora de "RS novo −3%" (T1 da DASS): efeito de cada coluna sobre o próprio valor, decisão do usuário.

**Validação:** seção 12 do `amostras/verifica_datas.js` (30 verificações: configuração, prévia sem alterar nenhuma aba nem o LOG, preços por coluna com metade para cima e texto `R$`, coluna vazia continua vazia, observação acrescentada sem repetir, marca 1, código na Q, fins, só a coluna E das linhas antigas muda, T1/U1 intactos, LOG, segunda execução, isolamento DASS × DAKOTA × RAMARIM, trava pelo LOG — outro %, mesmo %, desfeito, preço à mão em 15/12 —, configuração inválida, execução concorrente).

### Correção automática de largura no cadastro (pares/peças)

Para evitar famílias de variantes indistinguíveis (caso real `M21020` da RAMARIM: 6mm e 8mm só na descrição), `salvarRef` no frontend corrige o cadastro de itens `pares`/`pecas` cuja referência **não** termina com sufixo de largura (`extrairVarianteMm`): se a Descrição ou Observações mencionam a largura, ela é anexada à referência (ex.: ref `M21020` + desc `...6mm...` → salva como `M21020 6MM`) e o usuário é avisado no toast. Regras do extrator (`cadExtrairMmTexto`, calibrado com as tabelas reais):

- Ignora menções de **fio refletivo** (`reflet.0,5mm`, `refl.0,5mm`, `refletivo 0,5mm`) — componente do cadarço, não a largura dele.
- Só aceita valor **inteiro** (todas as referências reais com sufixo usam inteiro, e a vírgula de um decimal quebraria o `confRefRegex` da conferência de PDF); decimais reais como `2,5mm` (elásticos) permanecem só na descrição.
- Exige exatamente **um** valor distinto no texto — dois valores diferentes = ambíguo, não corrige (cai no aviso já existente de variantes irmãs com mm).
- Se o usuário não informar a largura em lugar nenhum, nada é feito (permanece só o aviso antigo de variantes irmãs, quando aplicável).

### Alerta de texto depois da espessura na referência (todo tipo de item)

`salvarRef` pede confirmação (`confirm`, **não bloqueia**) quando a referência tem texto depois da espessura — ex.: `MEER 6MM NORMAL` (`confTextoAposMm` devolve `"NORMAL"`; goma — `C/GOMA`, `ENGOMADO`... — e o trecho entre parênteses não contam, `confBaseRef` já os remove). Motivo: a conferência de pedidos exige **todo** o texto da referência no pedido do cliente, e o cliente não escreve esse complemento — achado real BIBI (pedido 3842008, 2026-11), ver a seção BIBI. Para diferenciar itens da mesma referência, a Descrição basta (descrição diferente = item distinto, ver "Regra de 'Preço atual'").

### Células T1/U1/V1 — Variação de preço por estado (metadado, fora do SCHEMA_CLIENTE)

As células **T1** (BA), **U1** (CE) e **V1** (MG) de cada aba de cliente armazenam a variação percentual de preço em relação ao RS. Não fazem parte do `SCHEMA_CLIENTE` e não são afetadas por `migrarSchema()`.

- Armazenadas como número puro (ex: `-3` para −3%, `5` para +5%). Célula vazia = sem auto-preenchimento para aquele estado.
- Zero e célula vazia são equivalentes (sentinel value).
- Fórmula: `precoEstado = precoRS × (1 + variação/100)`. Negativo = desconto; positivo = acréscimo.
- Lidas em batch por `getReferencias` via `getRange("T1:V1").getValues()` + `pN()`; retornadas como `descontoBA`, `descontoCE`, `descontoMG`.
- Escritas em batch por `salvarDescontosEstado` via `getRange("T1:V1").setValues(...)`.
- Visíveis na aba "Cadastrar" (admin), linha "Variação por estado (% sobre RS): BA/CE/MG [Salvar variações]".
- `autoFillEstados(rsId, baId, ceId, mgId)` no frontend aplica os valores ao digitar no campo RS; limpa os campos dos estados quando RS é apagado.
- **Clientes "preço duplo"** (ex. DAKOTA) usam as **mesmas células com papel trocado**: T1 = variação de **RS/RS** e U1 = variação de **CE/CE**, % sobre o **preço base RS/CE** (coluna I); V1 não é usada. O botão "Aplicar em todos" (`aplicarVariacaoColuna`) recalcula a coluna correspondente inteira e regrava T1/U1 (ver seção "Clientes 'preço duplo'" acima).

### Célula S1 — Prazo de pagamento (metadado, fora do SCHEMA_CLIENTE)

A célula **S1** de cada aba de cliente armazena o prazo de pagamento no formato `"<N> dias"` (ex: `"90 dias"`) ou, para pagamento em parcelas, `"<N1>/<N2> dias"` (ex: `"60/90 dias"`, caso DILLY). Não faz parte do `SCHEMA_CLIENTE` (que cobre apenas A-N) e não é afetada por `migrarSchema()`.

- Definida ao criar um cliente novo (`criarCliente`, campo "Prazo de pagamento" no formulário "Novo Cliente"). O campo aceita um número único (`90`) ou parcelado (`60/90`).
- Editável para clientes existentes na aba "Cadastrar" (campo "Prazo de pagamento" acima do formulário de referência → `salvarPrazoPagamento`), mesmo formato livre (`90` ou `60/90`).
- `getReferencias` retorna `prazoPagamento` (string bruta da célula), `prazoPagamentoDias` (primeiro número, via regex `/\d+/g`, robusto a variações como `"90"`, `"90 dias"`, `"90DIAS"`) e `prazoPagamentoDiasTodos` (array com **todos** os números da célula, ex: `[60, 90]` — usado na comparação multi-parcela).
- Na aba "Conferir", `confParseCampos` extrai o prazo do PDF:
  - DASS/RAMARIM: `Condições de pagto: 90DIAS` → regex `/Condi\S*\s+de\s+pag\S*\s*:?\s*(\d+)\s*dias/i` → um único número.
  - DILLY: tabela "Previsão" com colunas "Dias Parcela" / "Valor Parcela" na última página de cada OC — pagamento sempre em 2 parcelas iguais (50%/50% do total), tipicamente 60 e 90 dias. `confParseCampos` localiza a linha `Dias Parcela`, lê cada linha seguinte que casa `^(\d{2,3})\s*R\$` até a linha `Total`, e monta `prazoPagamento` como `"60/90"` (com fallback para o caso em que cabeçalho e valores caem na mesma linha reconstruída).
  - Em ambos os casos `c.prazoPagamento` é uma string que pode conter um ou mais números separados por `/`.
- `confRenderResultados` compara a lista de dias extraída do PDF (`campos.prazoPagamento.split("/")`) com a lista cadastrada (`item.prazoCadastradoTodos`, vindo de `prazoPagamentoDiasTodos`): listas iguais (mesmo tamanho e mesma ordem) → badge "confere"; tamanhos/valores diferentes → "divergente" (mostra ambas as listas, ex: `pedido 60/90 dias × cadastro 90 dias` — sinaliza cadastro legado ainda não migrado para o formato parcelado); só um dos dois lados tem dado → aviso de "sem cadastro" ou "não encontrado no pedido".

### Células AC1 (apelidos de conferência) e AD1 (itens ignorados) — metadados, fora do SCHEMA_CLIENTE

O fluxo de "ensinar associação" da aba Conferir (ver seção DAKOTA abaixo) persiste em **duas células de metadados** por aba de cliente, escolhidas **bem longe** das colunas de custo legadas N/O/P (que ainda têm dados em DASS/RAMARIM/DAKOTA) e das células S1/T1/U1/V1 — evitando qualquer colisão/sobrescrita:

- **AC1 — apelidos aprendidos**: mapa `CODIGO=apelido` com entradas separadas por `|` (ex.: `M1294=LS11628|M13499=cad.bicolor`). `getReferencias` lê AC1, monta `aliasMap[codigo] → [apelidos]` e anexa `aliasesConf` (string `|`-separada) a **todas as vigências** daquele código. `confValidar` transforma cada apelido num candidato-alias (mesmo mecanismo do `ant.` legado). Escrita: `salvarAliasConf(nomeAba, linhaAlvo, alias, token)` (admin) lê o código da linha escolhida e faz append em AC1.
- **AD1 — itens fora da tabela**: tokens de descrição separados por `|`. `getReferencias` retorna `ignoradosConf`; `confValidar` marca como status **`IGNORADO`** (neutro, não sinaliza) qualquer bloco não-casado cujo texto normalizado contenha um token. Escrita: `salvarIgnoradoConf(nomeAba, chave, token)` (admin).

Ambas são criadas sob demanda (`setValue`) — **não** exigem `migrarSchema()`.

### Coluna Q — código do cliente (base de consulta da conferência, fora do SCHEMA_CLIENTE)

Versão 1.4.0. Para casos pontuais em que o pedido não segue padrão, o usuário digita **na planilha**, na coluna **Q** da linha do item, o **código que o próprio cliente usa para o item no pedido**. Decisão do usuário (12/2026): só pela planilha (sem campo no formulário, sem ligação com o painel "ensinar"), **sem aviso novo e sem nada novo no card** — é só uma base de consulta a mais, verificada primeiro.

- **Célula**: um ou mais códigos separados por espaço, `|`, `;`, `,` ou quebra de linha (`confCodigosCelula`). Comparação por `confCodigoNorm`: maiúsculas, só letras/dígitos (`05002.585/1` = `050025851`) e, em código só de dígitos, sem zeros à esquerda (o Sheets converte `006459141` digitado no número `6459141`). Célula do tipo Data é ignorada; Q1 (cabeçalho) também.
- **Fora do `SCHEMA_CLIENTE`** (`COL_CODIGO_CONF = 17`): o schema só cresce no fim, que cairia na O (legado). Não exige `migrarSchema()`. Nos 7 snapshots de tabela (12/2026) a Q está vazia em todas as abas.
- **Backend**: `getReferencias` devolve `codigoConf` (texto da célula; número vira texto) em cada linha. A edição de linha grava só A–N — a Q fica como está. `renovarReferencia` copia a Q da linha de origem para a nova vigência (`copyTo`, que leva junto o formato texto). `salvarReferencia` no modo `"atualizar"` copia para a linha nova a Q da linha encerrada mais recente que tiver código. Cadastro novo e `"duplicar"` não preenchem a Q.
- **Onde está o código em cada formato** (cada parser devolve `item.codigos`):

| Formato | Campo do pedido | Exemplo real |
|---|---|---|
| DASS | `<seq> <código> <descrição>` | `1229356` |
| DILLY | `<código> <seq> PR`, início de uma linha do bloco | `98465`, `203764` |
| BIBI | 1º número da linha-âncora (`<item> <seq> ...`) | `471949`, `8141` |
| BEIRA-RIO | `Código <n> -` (o mesmo para todas as cores) | `174711` |
| RAMARIM | `ATA<n>` | sem amostra no repositório |
| ANIGER PDF | material de 11 dígitos **e** os 6 do produto (todas as cores) | `29079122563` / `290791` |
| ANIGER `.edi` | `COD` (11 dígitos) **e** `PROD` (6) | `29443400004` / `294434` |
| DAKOTA `.dkn`/`.dke` | 9 dígitos depois do campo IPI, antes da quantidade | `006459141` (= `6459141`) |
| DAKOTA `.htm` | célula COD.CLI., guardada no bloco como `###C:<só letras/dígitos>` | `05002.585/1` |

  No `.htm` o marcador vai sem pontuação porque referências só numéricas da DAKOTA (`250`, `3000/6`) casariam num pedaço do código na leitura normal.
- **Conferência** (`confValidar`): o índice código → linhas (`confIndiceCodigos`) é montado uma vez por tabela; para cada bloco, `confHitsPorCodigo` procura `item.codigos` **antes** da leitura normal. Casou → as linhas viram candidata(s) e passam pela **mesma** conferência (`avaliar`: unidade, largura, vigência, coluna, proporcional e os avisos de sempre). Não casou → leitura normal, sem mudança.
  - Entram também as **outras vigências do mesmo item** (`refVarianteKey`): a linha nova de um reajuste feito direto na planilha pode estar sem o código.
  - Linhas com e sem goma vinculadas ao mesmo código → ficam as do atributo do pedido (mesma preferência da leitura normal).
  - Mesmo código em **2+ referências** (famílias diferentes) → regra de "item que cita mais de uma referência" (`confCombinarRefs`).
  - O código **manda** sobre o texto: outra referência citada no texto do item é ignorada, e a espessura no texto (`rxMm`) não é exigida. A largura do pedido continua filtrando as linhas de pares/peças dentro de `avaliar`.
  - Não gera aviso de apelido (`viaAlias` não é setado). Consequência: código errado na Q prende o item à linha errada sem aviso — aparece só como `DIVERGENTE` contra o preço dessa linha.
- **Achado real (BEIRA-RIO, pedido 14146396)**: com `174711` na Q da linha `M41565`, os 3 itens `GORGURAO REF.MFGP 7MM` são identificados, mas saem `VENCIDO` — a linha começa em 15/09/2026 e o pedido é de 08/09/2026 (BEIRA-RIO confere pela data do pedido). Com a data de hoje, OK.
- **Validação**: seção `[Codigo do cliente (coluna Q)]` do `amostras/verifica_index.js` (33 verificações: extração em cada formato, normalização, BEIRA-RIO e DASS reais, nova vigência sem código, código em 2 referências, goma, ANIGER produto, `.dkn` sem zeros, `.htm` com/sem Q, card sem texto novo) e seção 6 do `amostras/verifica_datas.js` (leitura, edição, renovar, atualizar preço).

---

## Lógica da calculadora

Fórmula proporcional: `(entrada / MedidaBase) × Preco`

- **metros**: entrada = nova largura em mm; base = largura cadastrada em mm
- **pares / peças**: entrada = novo tamanho em cm; base = tamanho cadastrado em cm

Na **conferência de pedidos (PDF)**, `metros` e `kg` usam **preço direto** (preço único, sem cálculo); apenas `pares`/`peças` aplicam a fórmula proporcional acima. `kg` tem a mesma função de `metros` — é preço único por quilo e **não usa MedidaBase**. A decisão de tipo (`unidadeDireta`/`unidadeKg` no frontend) prioriza o rótulo da MedidaBase (`CM` → proporcional; `MM` → direto) e cai na coluna Unidade quando o rótulo não indica.

---

## Schema da aba VENDEDORES

| Coluna | Nome     |
|--------|----------|
| A      | ID       |
| B      | Nome     |
| C      | Senha    |
| D      | Clientes (separados por `|`, ou `*` para acesso total) |
| E      | Email    |

---

## Fluxo de autenticação

Acesso admin = vendedor cuja coluna D contém `*`. Apenas admins veem as abas "Cadastrar" e "Admin" na interface.

---

## Padrão de comunicação frontend ↔ backend

```javascript
// frontend chama função GAS assim:
gas("nomeDaFuncao", arg1, arg2).then(resultado => { ... });

// todas as funções retornam { ok: true, ... } ou { ok: false, erro: "..." }
```

---

## Regra crítica: parsing de números

**Toda vez que ler ou salvar um valor numérico — vindo de planilha, de input do usuário ou de qualquer fonte externa — use o helper `pN` para converter:**

```javascript
// No backend (Codigo.gs): helper compartilhado _pN (topo do arquivo).
// Aceita número puro, vírgula decimal ("10,50"), prefixo de moeda
// ("R$ 0,89" — caso real da aba DAKOTA, colada como texto) e separador
// de milhar ("1.234,56"). As funções fazem `const pN = _pN;` localmente.
function _pN(v) {
  if (typeof v === "number") return isNaN(v) ? 0 : v;
  let s = String(v == null ? "" : v).replace(/R\$/gi, "").trim();
  if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");
  return parseFloat(s) || 0;
}

// No frontend (Index.html), para inputs do usuário:
parseFloat(String(valor).trim().replace(",", ".")) || 0
```

**Por quê isso importa:**
- Google Sheets pode armazenar a célula como **Texto** quando o usuário digita diretamente; nesse caso `getValues()` retorna a string `"10,50"` e `Number("10,50")` retorna `NaN`.
- Usuários brasileiros digitam vírgula como separador decimal (`"10,50"`), que `parseFloat` nativo também não entende.
- `Number(preco) || 0` sem o `.replace(",", ".")` **silenciosamente zera preços válidos**.

**Regras práticas:**
1. No backend, nunca use `Number(x)` diretamente sobre valores vindos de `getValues()` — sempre use `pN(x)`.
2. No frontend, `calcular()` já faz `.replace(",", ".")` antes do `parseFloat` — mantenha esse padrão em qualquer nova função de cálculo.
3. Inputs de preço no formulário devem ter `type="text" inputmode="decimal"` (não `type="number"`) para aceitar vírgula.
4. Ao injetar valores numéricos em strings HTML (ex: atributos `onclick`), garanta que vieram de `pN()` no backend — isso assegura que são JS Numbers puros, sem vírgula ou símbolo de moeda.

---

## Regra crítica: datas (DataInicio/DataFim)

**Nunca use `new Date(<texto vindo do formulário>)` no `Codigo.gs`.** O `<input type="date">` envia `"aaaa-mm-dd"`, e o JavaScript lê esse texto como **meia-noite UTC** = 21:00 do **dia anterior** em UTC−3 (fuso da planilha e do script). Até a 1.1.1 era assim: a planilha mostrava o dia anterior e cada nova edição regravava o dia já errado, recuando mais um (achado real BIBI, 11/2026: `MEER 6MM` 06/04→05/04; `M5163` 16/01→14/01 depois de duas edições; linha nova gravada como `24/11/2026 21:00:00`).

Helpers no topo do `Codigo.gs` (bloco "DATAS"):
- **Gravar:** `_dataDoForm(v)` → meio-dia local do dia informado (`"aaaa-mm-dd"`, `"dd/mm/aaaa"` ou Date); `null` se vazio/inválido (ex.: 31/02). O meio-dia tolera até ±11h de diferença entre o fuso do script e o da planilha. Véspera (DataFim de vigência encerrada): `_diaAnterior(v)`. Ao gravar, aplicar `setNumberFormat("dd/MM/yyyy")` em D:E.
- **Comparar:** `_diaNum(v)` → número `aaaammdd` do dia exibido (Date no fuso do script, o mesmo de `getReferencias`; aceita também texto `dd/mm/aaaa`). **Nunca comparar instantes (`getTime()`)**: datas digitadas na planilha ficam à meia-noite e as gravadas pelo app ao meio-dia — um início no mesmo dia de um fim digitado à mão passaria sem conflito. `_datasSeOverlapam` e o bloqueio "início igual ou posterior" do modo `"atualizar"` já comparam por dia.
- **Exibir:** `_fmtDia(v, vazio)` → `"dd/MM/yyyy"`.

**Reparo das datas já gravadas com o erro** (rodar no editor do Apps Script, logo depois de publicar a 1.1.2, fora do expediente):
- **`revisarDatasDeslocadas()`** — só lista (aba, linha, referência, data atual → corrigida, aviso). Não altera nada.
- **`corrigirDatasDeslocadas()`** — grava o dia certo (meio-dia, `dd/MM/yyyy`) e registra `CORRIGIR_DATAS` no LOG. Idempotente.
- A gravação antiga deixa uma **assinatura exata**: instante `00:00:00.000 UTC` cujo dia no fuso do script é anterior ao dia em UTC (`_corrigirDataDeslocada`). Datas digitadas à mão (meia-noite local) e as gravadas pela 1.1.2+ (meio-dia) não têm a assinatura e ficam intocadas.
- **Limitação:** a assinatura só prova a última gravação — a correção devolve **1 dia**. Linha salva N vezes recuou N dias: o relatório avisa quando a referência aparece gravada mais de uma vez no LOG (`gravada N vezes pelo app`), para conferir à mão. Linha cuja correção deixaria Fim antes do Início é pulada e listada. Com fusos de script e planilha diferentes, `corrigir` recusa.
- Editar uma linha deslocada **antes** do reparo regrava o dia errado já ao meio-dia (perde a assinatura) — por isso rodar logo após publicar.

**Validação:** `node amostras/verifica_datas.js` carrega o `Codigo.gs` real com uma planilha simulada em `America/Sao_Paulo` (186 verificações: cadastrar + editar 3× mantém a data, "Atualizar preço" deixa Fim na véspera, conflito no mesmo dia, reparo só nas células com a assinatura, idempotência, fusos diferentes; a coluna Q — ver "Coluna Q — código do cliente"; o reajuste em massa — ver "Reajuste em massa"; os ajustes RS/RS e CE/CE — ver "Ajuste RS/RS e CE/CE sobre o RS/CE"; o reajuste da RAMARIM — ver "Reajuste da RAMARIM"; e o da DASS — ver "Reajuste da DASS"). Rodado contra o `Codigo.gs` da 1.1.1, reproduz o recuo (06/04 → 05/04 → 04/04 → 03/04).

---

## Aba "Conferir" — conferência de pedidos em PDF

A aba Conferir do `Index.html` lê uma ou mais ordens de compra em PDF inteiramente no navegador (pdf.js via CDN — nenhuma função nova de backend):

### Suporte a múltiplos PDFs

O input `#conf-file` tem `multiple` e o drop-zone aceita varios arquivos de uma vez. Cada PDF e processado **sequencialmente** (um por vez, sem paralelismo) e gera um item independente em `S.confItens` (`{id, arquivo, linhas, campos, cliente, uf, resultados, prazoCadastrado, erro, clientesDisponiveis}`):

- `confArquivosSelecionados(files)` — ponto de entrada (chamado pelo `onchange`/`ondrop`). Para cada arquivo: extrai linhas (`confExtrairLinhas`), `confParseCampos`, detecta o cliente comparando com a lista de `getClientes` (chamada **uma única vez** para o lote inteiro) e empilha o item em `S.confItens`. Em seguida, para os itens com cliente detectado, roda a analise automaticamente via `confExecutarAnalise`, reaproveitando `getReferencias` entre PDFs do mesmo cliente atraves de um cache local ao lote (`refsCache`).
- `confExecutarAnalise(item,aba,uf,cache)` — busca a tabela do cliente (`getReferencias`) e roda `confExtrairBlocos`/`confValidar` para aquele item, gravando `item.resultados`/`item.prazoCadastrado`. Sem `cache`, sempre busca a tabela atual (usado pelo botao manual).
- `confAnalisarItem(id)` — chamado pelo botao "Conferir Precos" de um item especifico; le `#conf-cliente-<id>`/`#conf-uf-<id>`, chama `confExecutarAnalise` sem cache e re-renderiza.
- `confRenderTudo()`/`confRenderItem(item,idx)`/`confRenderResultados(item)` — renderizam `#conf-result` como uma lista de blocos `.conf-pdf-block`, um por PDF, cada um com cabecalho (nome do arquivo, OC/marca/emissao), seletor de cliente/UF proprio e o resumo+cards daquele item. `confRemoverItem(id)`/`confLimparTudo()` removem um item ou todos.

A logica de extracao/validacao por PDF abaixo (itens 1-5) e a mesma de antes, apenas executada uma vez por item da lista:

1. `confExtrairLinhas` reconstrói as linhas visuais por coordenada — usa `pdfjsLib.Util.transform` com o viewport da página, obrigatório para PDFs em paisagem/rotacionados (caso das OCs da DASS).
2. `confParseCampos` detecta nº da OC, marca, data de emissão e UF da tabela (`/CE`, `/BA` etc. próximo de "MARFIM" no bloco do fornecedor). O cliente é detectado comparando o texto com os nomes das abas de cliente.
3. `confExtrairBlocos` divide o texto em blocos de item delimitados pela linha `Quantidade:`. `confParseItemBloco` extrai o tamanho (`65CM/288` → cm), a quantidade e o preço unitário (preferência: `Vlr. total ÷ Qtde total`; fallback: valor logo após a data de Prev. Ent.).
4. `confValidar` casa cada bloco com as referências do cliente e escolhe a linha da tabela via `confEscolherVigencia`, que filtra pelas linhas cuja vigência cobre a data de emissão (se nenhuma cobrir, usa a mais recente e marca `VENCIDO`). **Múltiplas linhas vigentes para a mesma referência/goma** (variantes de tamanho com preços próprios, não proporcionais entre si): `confEscolherVigencia` recebe o tamanho do pedido (`item.cm`/`item.mm`) e, havendo mais de uma linha vigente, prioriza a que tem `MedidaBase` igual ao tamanho do pedido — só cai no critério de data (mais recente) se nenhuma casar exatamente. **Referência com 2+ medidas distintas vigentes e nenhuma igual à do pedido** (tamanhos específicos com preços próprios — ex. ANIGER `MR130.010`: 18cm/20cm com desconto, pedido de 85cm): **não há base única e o sistema não calcula** — decisão do usuário (2026-10: "o resultado está certo"; **não extrapolar a partir das variantes**, nem tentar adivinhar qual medida é a base). Status `SEM_MEDIDA` + `faltaCadastro`, com o texto fixo `Este item tem tamanhos cadastrados com precos diferentes (18cm, 20cm), sem base de calculo para conferir. Informar o preco do tamanho solicitado (85cm) na tabela de precos.` — o **mesmo** `motivo` aparece no card (usuário) e no e-mail da direção (campo "O QUE FALTA CADASTRAR" de `notificarItemSemPreco`, que usa o motivo cru; não há texto próprio no backend). Medida exata cadastrada confere pelo preço da variante; **uma única** medida cadastrada (qualquer base: 18cm, 100cm, 120cm...) calcula proporcional. **Variante de espessura herda os apelidos ensinados das irmãs** (célula AC1 é anexada só às linhas com Referencia *idêntica* ao código ensinado): `confValidar` agrupa os apelidos por código-base e cria, para cada variante `<codigo> <N>MM`, um candidato de apelido que exige também a espessura no bloco (`rxMm`). Achado real (2026-10): ANIGER `MR130.010=MR13010` ensinado nas linhas 18/20cm; a base de 100cm foi cadastrada depois como `MR130.010 6MM` e nunca virava candidata — o pedido `MR13010 ... 6MM 85CM` caía nas linhas 18/20cm e dava `SEM_MEDIDA`. Agora o pedido 6MM calcula pela base de 100cm (85/100 × 0,88 = 0,75); pedido sem 6MM, com 8MM ou com medida exata (18/20cm) segue nas linhas sem espessura. **Não** renomear as linhas de 18/20cm para `... 6MM`: ficariam no mesmo grupo da de 100cm (3 medidas, nenhuma 85cm) e o `SEM_MEDIDA` continuaria. Se a linha escolhida não tiver preço para a UF/base: **(1)** se outra **variante vigente** do grupo (mesma medida, **outra Descricao** = outro item) tem preço nessa coluna, confere por ela e avisa (`Atencao: a variante "<desc>" (<vigência>) nao tem preco <coluna> cadastrado — conferido pela variante "<desc>", que tem.`), sem `vigenciaAnterior` — achado real BIBI (pedido 3842008, 2026-11): `MEER 6MM` *lurex irize* (a mais recente, sem BA/BA) × *IGUAL MERR* (BA/BA 1,23); o card mostrava a descrição do lurex com o preço do IGUAL MERR e chamava de "vigência anterior"; **(2)** senão, busca a vigência anterior com preço do **mesmo item** (`Referencia + MedidaBase + Descricao` — `refVarianteKey`); se achar, usa esse preço e avisa o usuário das duas vigências (`vigenciaAnterior`). **Sem alternativa o item é `SEM_PRECO`** — nunca se compara com o preço de linha vencida de outra descrição (outro item) nem de outra largura/tamanho (achado real: ANIGER `M5124` 15mm, cadastrada só na coluna RS/RS, era conferida contra o preço RS/CE da linha 22mm e saía `DIVERGENTE`). O aviso diz o que o pedido pede: `A tabela nao tem preco <coluna> para <ref> <medida> (vigencia ...). O pedido pede R$ x,xx.` (`<coluna>` = rótulo real, ex. `RS/CE`; a medida só entra se ainda não faz parte da referência, ex. `M21020 8MM`) e o card habilita "Comunicar a direcao" (`faltaCadastro`). **Cálculo por tipo de produto**: pares/peças são vendidos por tamanho → `esperado = (tamanho_cm ÷ MedidaBase) × preço da UF` (ex.: base 100cm a R$ 1,95 → 65cm = R$ 1,27); metros (e **`kg`**, preço único por quilo) têm preço direto, **sem cálculo** — `unidadeDireta()` cobre ambos. O rótulo da MedidaBase (`"100 CM"`, `"10mm"`) tem prioridade sobre o campo Unidade para decidir o tipo (corrige cadastros legados). **Comparação de preço em centavos com igualdade exata** (`confPrecoConfere`/`confCentavos`): os dois lados são arredondados para 2 casas — inclusive um eventual 3º decimal vindo do PDF (`0,015 → 0,02`, via `+1e-9` no arredondamento) — e devem bater **100%**; qualquer diferença ≥ 1 centavo é `DIVERGENTE` (não há margem de tolerância — decisão do cliente). Regras de casamento (`confRefRegex`):
   - A referência é identificada pelo **início do código**: a descrição embutida entre parênteses no cadastro é ignorada (`M21048(elást.red.2,5mm tranç.16f.)` → casa por `M21048`), e `M2173` casa com `M2173.114` e `M2173 BRANCO`, mas **não** com `M21730` (dígito a mais = outro código).
   - Separadores espaço/ponto/barra/hífen são tolerados dentro do código (`MR110022` ↔ `MR 110022`, `MFGP/T2` ↔ `MFGPT2`).
   - **Rótulo "REF" colado sem separador** (ex.: pedido traz `REF15051/P`, cadastro tem `15051/P`): `confRefRegex` aceita `REF` (case-insensitive) como alternativa ao limite início-de-código, além do caractere não alfanumérico já tolerado. Exige `\b` antes de `REF` para não casar como prefixo de outra palavra (ex.: `PREF1234` não deve casar código `1234`).
   - **Referência 100% alfabética da tabela** (`MER`, `MFGP`, `MTM`, `MFA`...) só casa como **palavra inteira**: `confRefRegex(base,true)` exige que não venha letra/dígito logo após (`MER` não casa `MERLOT`, cor de outro item — achado real: a linha `M31129 20MM MERLOT 338` era identificada como o elástico `MER`). Vale só para referências da tabela (`rx`/`rxBase` em `confValidar`); **apelidos (célula AC1) ficam de fora** (`confRefRegex(alias)`, sem o 2º argumento) porque `confAliasSugerido` corta em 40 caracteres e pode terminar no meio de uma palavra.
   - **Atributo goma** (`confTemGoma`/`confBaseRef`): variantes com/sem goma do mesmo código são candidatas distintas. O PDF pode indicar goma como `C/GOMA`, `engomada`, `engomado`, `egomada`, `engo`, `gomada`; negações (`S/GOMA`, `sem goma`) contam como sem goma. O atributo pode estar na referência cadastrada (ex.: `MFGP/T2 C/Goma`) ou só na Descricao. Empate de código é decidido pela variante cujo atributo coincide com o pedido; se divergir, um aviso é exibido no resultado.
5. Status possíveis: `OK`, `DIVERGENTE`, `AMBIGUO`, `VENCIDO`, `SEM_PRECO`, `SEM_MEDIDA`, `NAO_CADASTRADO`.
   - **`NAO_CADASTRADO` — motivo detalhado no card** (vale para todos os clientes, atuais e futuros): quando nenhum candidato casa por completo, `confValidar` distingue dois casos no `res.motivo`/`refNome`: (a) **código-base existe, variante de medida não** — algum candidato com `rxBase` casa o bloco mas o `rxMm` não (ex.: PDF `M12021 8MM`, tabela só tem `M12021 6MM`); o card mostra o código-base, as medidas cadastradas e a medida que o pedido pede (`confMedidaPdf` pega o token `<n>MM` mais próximo do código, preterindo ponteiras distantes como `20MM`); (b) **referência inexistente** — nenhum `rxBase` casa; mensagem deixa claro que nenhum código compatível foi encontrado.

**Preço ambíguo entre variantes (status `AMBIGUO`)**: quando a mesma Referencia+MedidaBase tem mais de uma linha vigente com Descricao diferente (ex.: mesma referência/tamanho em duas cores, cada uma com seu preço — caso real `M13801` da DASS: "preto/Branco Umbro" a R$0,49 × "cores Umbro" a R$0,77, ambas 120cm) e o preço do pedido não bate com nenhuma delas, `confValidar` **não** escolhe uma das linhas por padrão (a ordem de desempate de `confEscolherVigencia` quando há empate de data é a ordem crua da planilha — arbitrária, não uma identificação real). Em vez de marcar `DIVERGENTE` contra um preço/descrição que pode nem ser do item do pedido, marca `AMBIGUO`: `res.esperado` e `res.descricao` ficam vazios (o card não mostra "Esperado" nem a descrição de uma variante específica) e `res.motivo` pede para o usuário comparar manualmente a lista de `opcoes` (preço + descrição + vigência de cada variante, já usada para o caso em que uma delas bate) com o trecho do pedido. Quando uma das opções **bate** com o preço do pedido, o comportamento não muda: essa opção vira o `esperado`/`descricao` normalmente (`OK`/`DIVERGENTE`).

**Item que cita mais de uma referência da tabela** (`confFamiliasCitadas` + `confCombinarRefs`, versão 1.3.0, vale para todo cliente): achado real DASS (12/2026) — o pedido trazia `ATACADOR M21020 MR 110.002 6MM EARTH STRATA ... C/ M21020 MR` (o cliente mistura a `M21020` com a `MR110.002`, versão reciclada dela). Antes, `confValidar` ficava só com a candidata de código mais longo (`M21020 6mm`, 9 caracteres, vencia `MR110.002`, 8) e o preço da MR110.002 nunca era consultado — um pedido com o preço exato da MR110.002 saía `DIVERGENTE`. Agora as candidatas que casam são agrupadas por **família** (código-base, campo `familia` de cada candidata: `M21020 6mm` e `M21020` são a mesma; `MR110.002` e `MR110.002 8MM` também; apelido conta como a referência dele). Código que só aparece **dentro** do trecho casado por outro código maior não conta como citação própria (`MFGP` dentro de `MFGP/T2`). Com **uma** família o fluxo é o de sempre (a avaliação de uma referência ficou isolada na função interna `avaliar` de `confValidar`, sem mudança de lógica). Com **duas ou mais**, cada uma é conferida à parte (vigência, largura, coluna, proporcional) e `confCombinarRefs` junta:
- alguma confere → `OK` por ela, com `motivo` citando as outras e o preço delas (`O pedido cita 2 referencias da tabela (M21020 6mm e MR110.002): o preco confere com MR110.002. Tambem citada: M21020 6mm R$ 0,92.`);
- nenhuma confere → `DIVERGENTE` sem `esperado` único: `esperadoLista` vai para o cabeçalho do card (`Esperado: R$ 0,92 ou R$ 1,36`) e o `motivo` lista a tabela de cada uma (`Tabela vigente: M21020 6mm R$ 0,92 · MR110.002 R$ 1,36`) — decisão do usuário: o preço está errado qualquer que seja a referência que o cliente quis;
- só o preço **vencido** de uma confere → o `VENCIDO` dela; nenhuma tem preço → o status da primeira (`SEM_PRECO`/`SEM_MEDIDA`, com "Comunicar a direção"), citando as outras; referência sem preço na coluna entra na lista como "sem preço <coluna>" e mantém `faltaCadastro`.
- O card (`multiRef`, `refsCitadas`) mostra o título `M21020 6mm / MR110.002`, o selo "⚖ 2 referencias no pedido" e a lista `opcoes` com a referência em cada linha. Referências na ordem em que aparecem no pedido.
- Não é ensinado nada por cliente: vale para qualquer par de códigos da tabela no mesmo item. Nos 246 itens reais das amostras (DAKOTA, ANIGER, BEIRA-RIO, BIBI, DASS, DILLY) nenhum cita duas famílias — só dispara em casos como esse. A linha `M21020 (cad.tear fio reflexx 6mm New Balance)` continua fora de pedidos `6MM` sempre que existe `M21020 6mm` (decisão do usuário: a referência com espessura vence a sem).

**Largura escrita só na Descrição** (`confLarguraLinha`, versão 1.3.0): a espessura só era reconhecida no sufixo da Referência (`M21020 6mm` → `rxMm`). Nas linhas da `MR110.002` (DASS/RAMARIM/ANIGER) e da `M21020` sem sufixo, a largura está só na Descrição (`(cad.tear tub.recicl.6mm M21020)` × `(cad.tear tub.rec.8mm M21020)`), e um pedido `6MM` recebia o preço de 8mm como opção (`AMBIGUO`). Agora, para linhas de **pares/peças** (em metros/kg a MedidaBase já é a largura), a largura da linha é o sufixo da Referência ou o **único** `<n>mm` inteiro da Descrição (`confLarguraTexto`: ignora componente refletivo — `refletivo 3mm`, `reflet.`, `refle.` — mas conta `Reflexx 6mm`, a marca do fio, que em todas as tabelas coincide com a espessura; ignora decimais como `0,5mm`; dois valores diferentes = indefinida). Antes de `confEscolherVigencia`, se o pedido traz `<n>MM` (`confLargurasPedido`) e alguma linha da referência tem essa largura, as linhas de pares/peças de outra largura (ou sem largura) saem; sem linha da largura do pedido, nada muda.

**Versão reciclada citada pelo código original** (`confMapaReciclados` + `confIndicadorReciclado` + `confReciclagens`, versão 1.5.0, vale para todo cliente): achado real DASS (pedido `16472400`, 12/2026) — `ATACADOR M10046 6MM C/FIO PET ... 100%PES REC.`. O cliente escreve o código original (`M10046`, CE 0,83) para o item reciclado, que na tabela é outra referência (`MR110.001` "(cad.tub.tear recicl.6mm M10046)", CE 1,12). Antes: 3 × `DIVERGENTE` contra a M10046 (0,91/0,95/1,00), e o pedido cobrava exatamente o da MR110.001 (1,23/1,29/1,34). Decisão do usuário: considerar as duas, para cobrir o erro do cliente — mesma combinação da 1.3.0, mas com a segunda referência vinda da tabela, não do texto do pedido.
- **A ligação vem da tabela** (`confMapaReciclados(refs)` → `{familiaOriginal: [familiasRecicladas]}`): família (código-base, a mesma de `confValidar`) **reciclada** — código começando em `MR` ou texto (Referencia + Descricao) com `recicl`/`recil`/`rec.`/`PET` — que cita outro código da tabela. Nas tabelas reais (12/2026): DASS 15 pares, DILLY 10, RAMARIM 13; ANIGER, BEIRA-RIO, BIBI e DAKOTA nenhum. Linha não reciclada que cita outro código não liga (DILLY `M15105 (... c/detalhe M15051)`).
- **Gatilho no pedido** (`confIndicadorReciclado`): `PET`, `RPET`, `REC`, `RECICL…`, `RECYCL…` como palavra inteira (`PETITE`, `RECEBIDA`, `PRECO` não contam). Decisão do usuário: só com PET/REC — sem indicador nada muda (pedido da M10046 sem PET/REC no preço da MR110.001 continua `DIVERGENTE`).
- **Quais recicladas entram** (`confReciclagens`): das famílias citadas, as recicladas que o pedido não cita, uma candidata por família, na largura do pedido (`rxMm` e largura da Descrição — pedido `6MM` não puxa a reciclada de 8mm; sem largura no pedido entram todas) e com a mesma preferência das citadas (medida, goma, código mais longo: num pedido 8MM, `MR110.002 8MM` vence `MR110.002`).
- **Resultado**: `confCombinarRefs(lista, rotuloUf, inf)` com `inf = {n, indicador, origem}` (as `n` últimas da lista são inferidas). Confere com uma → `OK` por ela (`O pedido cita M10046 com material reciclado (PET/REC); conferido tambem pela versao reciclada MR110.001: o preco confere com MR110.001. Tambem considerada: M10046 R$ 0,91.`); nenhuma → `DIVERGENTE` com `Esperado: R$ 0,91 ou R$ 1,23`; vencido/sem preço como na 1.3.0. No card, `refsInferidas` troca o selo para "⚖ 2 referencias consideradas" e o título da lista para "Referencias consideradas (o pedido indica material reciclado)"; o caso da 1.3.0 (o pedido cita as duas) continua "no pedido".
- **Original sem a variante do pedido** (ex.: `M12125 8MM ... PET`, tabela só com `M12125 6mm` — antes `NAO_CADASTRADO`): confere só pela reciclada da largura (`MR110.006`), com o motivo `O pedido cita M12125 8MM (sem essa variante na tabela) com material reciclado (PET); conferido pela versao reciclada MR110.006.` Sem PET/REC continua `NAO_CADASTRADO`.
- **Não muda**: pedido que já cita as duas (1.3.0); item identificado pela coluna Q (o código manda); sentido inverso (pedido cita a MR e cobra o preço da original → `DIVERGENTE`: código e descrição concordam que é reciclado).
- **Limites**: reciclada que não cita o código original no texto da tabela não é ligada (fica como antes); "PET"/"REC" com outro sentido no pedido traz a reciclada à toa (pior caso: card com duas opções); com duas referências, um preço errado pode coincidir com o da outra (OK indevido) — por isso o motivo mostra o preço da outra.
- **Validação**: seção `[Versao reciclada (PET/REC)]` do `amostras/verifica_index.js` (19 verificações) — pares por tabela, gatilho, o pedido real `16472400` (fixture em `amostras/dass_pdf_linhas.json`, PDF na raiz; 3 OK pela MR110.001, sem PET/REC igual a antes), preço da original, preço de nenhuma, largura (`M12125` → `MR.110.004` 6mm / `MR110.006` 8mm), `M21020 8MM` + PET, 1.3.0 sem inferência, coluna Q, DILLY `M15051` → `MR140.018` e o card. O teste "M21020 8MM" da seção da 1.3.0 passou a montar o item **sem** a linha `FIO PET` (com ela a `MR110.002 8MM` entra junto, coberto na seção nova).

**Código escrito errado pelo cliente** (`CONF_CODIGO_CORRIGIDO` + `confNotaCorrecao`, versão 1.6.0, vale para todo cliente): achado real BIBI (pedido `3842826`, 12/2026) — 7 itens `ATAC ELAST. REDONDO MEER-2MM`. `MEER` é o elástico chato de tear (6 a 40mm, só existe na tabela BIBI); o redondo é o `MER` (nas tabelas BIBI, ANIGER, DAKOTA e DILLY a descrição do MER é "elást. redondo"; na BIBI, `MER 2MM` par de 100cm, RS/RS 1,88). Antes: 7 × `NAO_CADASTRADO` ("a referência base MEER existe, mas só em 6/8/20/25/30/40MM"). Decisão do usuário: **item REDONDO que cita MEER é o MER**.
- **Regra** (uma linha por caso em `CONF_CODIGO_CORRIGIDO` — caso novo = linha nova): `{escrito:"MEER", tabela:"MER", indicio:/\bREDOND/i, rotulo:"REDONDO", produto:"elastico redondo"}`. O indício vale como início de palavra: `REDONDO`, `REDONDA`, `REDOND.`; `ARREDONDADO` não conta.
- **Como funciona** (`confValidar`): cada candidata da família do código da tabela (`MER`, `MER 2MM`...) ganha uma cópia (`correcao`) que casa pelo código escrito como palavra inteira (`MEER`), com a mesma espessura (`rxMm`). No item com o código escrito **e** o indício (`regrasDoItem`), a cópia entra e as candidatas da família escrita (`MEER`) saem (`ativa`); sem o indício, a cópia fica inativa e nada muda. O resto é a conferência de sempre (`avaliar`: pedido `PR` → linha PAR, proporcional, coluna, vigência).
- **Card**: nota `O pedido escreve MEER em item REDONDO: conferido como MER (elastico redondo).` em qualquer status (inclusive OK e `SEM_PRECO`/`SEM_MEDIDA` — vai junto no motivo do e-mail da direção). MER sem a espessura do pedido (ex.: `REDONDO MEER-6MM`) → `NAO_CADASTRADO` com `O pedido escreve MEER em item REDONDO: lido como MER (elastico redondo). A referencia base MER existe na tabela, mas cadastrada apenas na(s) medida(s) 1MM, 2MM, 3MM. O pedido pede 6MM, ...` — o `MEER 6MM` não é considerado (a regra manda).
- **Não muda**: código do cliente na coluna Q (continua primeiro); apelidos ensinados (AC1) casam pelo texto literal do pedido e **vencem** a regra quando contêm o código (mais específicos — ex.: `REDONDO MEER` ensinado no `MEER 6MM`); apelido que não contém o código e casa junto → regra da 1.3.0 (duas referências no card); `MEER-6MM` sem REDONDO (elástico chato) continua `MEER 6MM`; "Ver trecho do pedido" mostra o texto original.
- **Limites**: REDONDO escrito por engano num elástico chato → lido como MER (a nota deixa visível); código colado sem separador (`MEER2MM`) não aciona — como hoje, código 100% alfabético só casa como palavra inteira.
- **Validação**: seção `[Codigo escrito errado (MEER redondo = MER)]` do `amostras/verifica_index.js` (15 verificações) — o pedido real `3842826` (fixture em `amostras/bibi_pdf_linhas.json`, PDF na raiz; comprimento em MM convertido para cm pelo leitor BIBI, `390MM` = 39cm): 4 OK (39/40/42cm e 49cm denim) e 3 `DIVERGENTE` de preço do pedido (45cm 0,82 × 0,85; 49cm caramelo 1,00 × 0,92; 42cm grafite 1,00 × 0,79); o item 1 da `3827105` (47cm, 0,92 × 0,88; antes `NAO_CADASTRADO`); sem REDONDO igual a antes; `REDONDA`/`REDOND.`/`ARREDONDADO`; `MEER-6MM` chato; `REDONDO MEER-6MM`; tabela com `MER` sem espessura no código (DAKOTA/ANIGER/DILLY); coluna Q; apelidos; card.

O parsing foi calibrado com as OCs da DASS, da RAMARIM e da DILLY (PDFs de exemplo na raiz do repositório). **Validação da DASS/DILLY e das duas regras acima:** seção `[DASS/DILLY multi-referencia + largura]` do `amostras/verifica_index.js` (28 verificações), sobre `amostras/dass_pdf_linhas.json` (OC `16200530`, 4 OK; a OC `16472400` é da seção "Versão reciclada" acima) e `amostras/dilly_pdf_linhas.json` (OCs `392730`, `473864`, `477450`, `482415`, 11 OK) — linhas extraídas com o mesmo algoritmo de `confExtrairLinhas` (pdfjs-dist 3.11.174) — contra as tabelas reais (`tabela de preços - DASS CLIENTE.csv`, snapshot de 12/2026). Cobre o item do print (140cm, coluna BA: `M21020 6mm` R$ 0,92 × `MR110.002` 6mm R$ 1,36, pedido R$ 1,30 → `DIVERGENTE`; a R$ 1,36 → `OK` pela MR110.002; a R$ 0,92 → `OK` pela M21020), a versão 8MM (`M21020` R$ 1,04 × `MR110.002 8MM` R$ 1,39), o pedido sem largura (4 opções), cada referência sozinha na largura certa, a falta de preço na coluna, `MFGP` × `MFGP/T2` e o card.

### Suporte multi-formato: DASS vs RAMARIM vs DILLY

`confIsRamarim(linhas)` detecta o formato pelo cabeçalho ("CALCADOS RAMARIM" / "RAMARIM - NOVA HARTZ") e `confIsDilly(linhas)` detecta o formato DILLY pelo cabeçalho "Forma de Abertura" combinado com **um dos dois** rodapés observados: "Emitido por Safetech" **ou** a tabela "Previsão" (cabeçalhos "Dias Parcela" + "Valor Parcela") — ver variantes de rodapé na seção DILLY abaixo. `confExecutarAnalise` seleciona o extrator e o parser corretos para cada formato; `confValidar` aceita um `parseFn` opcional (5º argumento) para suportar ambos. A ordem de detecção em `confParseCampos` é RAMARIM → DILLY → DASS (default) para estes três; os formatos adicionados depois entram na mesma cadeia (BIBI **antes** da DILLY, pois usa o mesmo ERP — ver a seção BIBI abaixo).

**Formato RAMARIM** (tabela em paisagem, OCs série PED_XXXXXX):
- Cabeçalho: `NÚMERO OC: XXXXXX` / `DATA EMISSÃO: DD/MM/YYYY` / `COND. PGTO: N dias`
- UF: extraída do bloco do **fornecedor** (Marfim), mesmo padrão do DASS: `MARFIM[\s\S]{0,200}?\/\s*(RS|BA|CE|MG)`. Marfim tem filiais em RS, BA e CE — a UF capturada reflete qual filial está como fornecedor no PDF. O endereço do cliente (ex: `JEQUIE/BA`) é ignorado. Fallback: qualquer `/ESTADO` no trecho após `FORNECEDOR:` (evita capturar endereço do comprador).
- Cada linha de item: `SEQ ATAxxxxxxx DESCRICAO... DD/MM/YYYY QTY PR PRECO TAM TOTAL`
- Extrator: `confExtrairBlocosRamarim` — seleciona linhas que iniciam com `\d{1,3} ATA\d+`. **Linha dividida — dois casos**: (A) descrição na linha ATA sem data, dados na linha seguinte (PED_442281); (B) dados na linha anterior (Remessa), descrição na linha ATA sem data (PED_443125). O extrator testa ambos os sentidos e une as linhas antes de empilhar. Ruído `"Quantidade Total por Remessa: N"` embutido na linha ATA é removido antes da detecção. Blocos sem data ou sem `PR` são descartados.
- Parser: `confParseItemBlocoRamarim` — extrai preco (`Vl. Unit.`), qty (`Quant.`) e tamanho cm do **final da descrição** (`50CM`, `120CM`, etc.)
- Referências: o código Marfim fica embutido na descrição (ex: `LS 16410`, `M 1308`, `M 34003`); o `confRefRegex` casa normalmente contra a linha inteira do item. Código sem espaço na planilha (ex: `LS16410`) já casa com `LS 16410` no PDF via `[\s./\-]*` do regex — não é necessário cadastrar o espaço.
- **Aliases via `ant.`**: `confValidar` extrai automaticamente códigos antigos mencionados como `ant.CODIGO` na parte entre parênteses da referência cadastrada. Ex: `M12192(cad.tear... ant.M1308)` → cria alias `M1308` apontando para as mesmas rows, permitindo que PDFs com o código antigo sejam conferidos sem alterar o cadastro.
- Unidade: todos os itens são `PR` (pares); o cálculo proporcional usa `(tamanho_cm / MedidaBase) × preço`.

**Formato DASS** (blocos de texto, OCs digitalizadas/geradas pelo ERP da DASS):
- Delimitador de bloco: linha `Quantidade:`
- Extrator: `confExtrairBlocos` / Parser: `confParseItemBloco`.
- **Tamanho (cm) às vezes vem sem o sufixo "CM"** — achado real na OC `16200530` (2 de 4 itens): a linha normalmente é `Quantidade: | 120CM/93 |`, mas o ERP da DASS às vezes gera `Quantidade: | 130/863 |` (só `<tamanho>/<qtd>`, sem letra nenhuma). `confParseItemBloco` cobre os três casos (`CM`, só `C` — caso antigo de "M" sumir na extração — e ausência total) via `(?:CM?)?` opcional, ancorado em `Quantidade:` para não casar com outro `<n>/<n>` do bloco (ex.: a data `DD/MM/YYYY` da linha do item, que também tem esse formato). Sem a âncora, tornar o `C` opcional teria feito o regex casar com a data em vez do tamanho.

**Formato DILLY** (ERP Safetech, OCs série `OC_XXXXXX`, cliente DILLY):
- Detecção: `confIsDilly` (marcadores do layout/ERP, **não** o nome do cliente — assim suporta outros clientes que usem o mesmo ERP no futuro). Exige sempre o cabeçalho `Forma de Abertura`; aceita **dois** rodapés alternativos observados na prática — **(1)** `Usuário: F4515_MARFIMRS ... Emitido por Safetech Informática LTDA.` (modelo de impressão "completo", ex. `OC_473864`/`OC_477450`/`OC_482415`) **ou** **(2)** apenas `Usuário: <nome_comprador> ...` sem menção a "Safetech" (modelo "reduzido", ex. `OC_392730`) — neste caso a tabela "Previsão" (`Dias Parcela` + `Valor Parcela`) é o sinal usado para confirmar o formato, já que está presente em ambos os modelos e é exclusiva da DILLY. **Achado real**: a OC 392730 não era lida pelo sistema (nenhum item extraído, campos de cabeçalho vazios) porque seu rodapé não tem "Safetech" — `confIsDilly` exigia esse texto e a OC caía no parser DASS (que delimita itens por `Quantidade:`, ausente neste formato), zerando a extração. Corrigido tornando "Safetech" **um dos** sinais aceitos, não o único.
- **Cabeçalho** (implementado em `confParseCampos`, ramo DILLY):
  - Nº OC: `Ordem Compra <N>` → `/Ordem\s+Compra\s+(\d+)/i`
  - Data de emissão: `Data Emissão: DD/MM/YYYY` → `/Data\s+Emiss\S+\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i`
  - **Marca**: linha `OBS.: Marca: SKECHERS Ref.:... Mod.:...` → `/Marca\s*:\s*(.+?)\s+Ref\.?\s*:/i` (captura entre `Marca:` e `Ref`; suporta marca com mais de uma palavra). A marca varia por pedido (validado em `SKECHERS` e `MORMAII`) e fica disponível para a conferência dos itens (ver desambiguação por marca abaixo).
  - **UF** = filial Marfim fornecedora (define a coluna de preço, **não** a UF da DILLY): sinal primário é o código de usuário do rodapé `Usuário: F628_MARFIMCE` → `/MARFIM\s*(RS|BA|CE|MG)\b/i`; fallback `Cidade: <cidade> - <UF>` do bloco do fornecedor. Observação: o padrão `MARFIM…/UF` (com barra) usado por DASS/RAMARIM **não** ocorre neste formato.
  - Cliente: detectado pelo mecanismo padrão (nome da aba casado contra o texto; "DILLY" aparece no comprador e no rodapé).
- **Itens** (implementado): Extrator `confExtrairBlocosDilly` / Parser `confParseItemBlocoDilly`; `confExecutarAnalise` roteia DILLY para esse par e reusa `confValidar`. PDFs de exemplo: `OC_435918`, `OC_454831`, `OC_465813`, `OC_470796`, `OC_480965`, `OC_392730` (rodapé "reduzido", sem "Safetech" — ver detecção acima).
  - **Estrutura de um item após `confExtrairLinhas`**: cada item ocupa várias linhas. A **linha-âncora** traz `<qtd>,XX <preco>,XX <ipi> <DD/MM/YYYY>` + a descrição; as linhas seguintes trazem `<codigo> <seq> PR`, a cor, e o campo `Tamanho <N>`. `confExtrairBlocosDilly` delimita um bloco de uma âncora até a próxima (regex âncora: `/\d{1,3}(?:\.\d{3})*,\d{2}\s+\d+,\d{2}\s+[\d.,]+\s+\d{2}\/\d{2}\/\d{4}/`). Linhas `Lote:`/`Item` intermediárias caem como ruído inofensivo.
  - **Dois eixos de layout independentes** (ambos cobertos pelo mesmo par extrator/parser):
    - *Onde está o tamanho*: **(A) na descrição** (`...M21020 PES 95CM ...`, campo *Tamanho* = `1`) — ex. `OC_435918`, `OC_454831`; ou **(B) na grade** (descrição diz `C/ GRADE` sem cm; tamanho real no campo **Tamanho**: 105/120/125...) — ex. `OC_465813`, `OC_470796`, `OC_480965`. `confParseItemBlocoDilly` prioriza `NNcm` na descrição e cai para `Tamanho <N>` quando não há cm.
    - *Lotes*: itens repetidos em blocos `Lote: <N>` em várias páginas (`OC_454831`, `OC_465813`, `OC_470796`) **ou** lista única sem lotes (`OC_435918`, `OC_480965`).
  - **Espessura (MM) discrimina linhas da tabela** — resolvido pelo mecanismo existente `rxBase`+`rxMm` do `confValidar`: o código `M21020` tem variantes 6/7/8MM (preço próprio; ex. CE: 8MM = 0,57; 6MM = 0,56). Como a referência cadastrada é `M21020 8MM (...)`, o `confValidar` exige que o bloco contenha **tanto** `M21020` quanto `8MM` (presente em `CHATO 8MM`); um pedido 6MM não casa com a linha 8MM e vice-versa. A ponteira `20MM` não colide (regex exige o dígito exato antes de `MM`).
  - **Cálculo**: par (`PR`), base 100cm → `esperado = (tamanho_cm / 100) × preço da UF`; comparação em centavos com igualdade exata (`confPrecoConfere`): o esperado é arredondado para 2 casas e deve bater 100% com o preço do pedido.
  - **Validação nos exemplos** (UF=CE): `OC_480965` (8MM, base CE 0,57) → 6/6 **OK** (120cm 0,68 · 125cm 0,71 · 130cm 0,74 batem 100% após arredondar). Os 4 PDFs **6MM** dão **DIVERGENTE em todos os itens**: os pedidos embutem base ≈ 0,57, mas o CE 6MM cadastrado é 0,56 — diferença de ~1 centavo, agora sempre sinalizada (comparação exata em centavos). É **achado de dado real** (rever o preço CE da `M21020 6MM` para 0,57), não bug do parser.
  - **Marca** (`MORMAII`/`SKECHERS`, do cabeçalho) também aparece na Descricao das linhas da tabela (`...preto/cores Mormaii`) — disponível para desambiguar quando código + espessura empatarem (uso futuro).
  - **Prazo**: o pagamento DILLY é em 2 parcelas iguais (50%/50% do total), tabela "Previsão" → "Dias Parcela"/"Valor Parcela" na última página, tipicamente `60`/`90 dias` — modelo diferente do "N dias" único de DASS/RAMARIM. Extraído por `confParseCampos` como `prazoPagamento="60/90"` e comparado em `confRenderResultados` contra `prazoPagamentoDiasTodos` cadastrado na célula S1 (ver seção "Célula S1" acima). `Situação` pode ser `Aberta` ou `Recebida` (não afeta o parser).
  - Outras observações: cor codificada (`BRANCO 102` / `PRETO 100` — 100/102 são cor, não tamanho); `Situação` pode ser `Aberta` ou `Recebida`; pagamento em parcelas (60/90 dias) — modelo diferente do "N dias" de DASS/RAMARIM, tratar prazo depois.

### Aba "Conferir" — formato DAKOTA (arquivos-texto, **não** PDF)

A Dakota manda os pedidos como **arquivos-texto**, não PDF. A aba Conferir aceita esses arquivos direto no `<input>`/drop-zone (`accept` inclui `.dkn,.dke,.htm,.html,.txt`). `confArquivosSelecionados` ramifica por tipo: PDF segue o caminho pdf.js; os demais são lidos com `file.text()` e roteados para os leitores DAKOTA. `confExecutarAnalise` guarda `item.blocos`/`item.formato` e chama `confValidar` com `opts` (ver abaixo). PDFs de exemplo/uso na raiz: `.dkn`/`.dke` (JHONY 1-10, oc26xx/oc260x CEARA) e `.htm` (`oc86488ddkn.htm`, `oc87333ddkn.htm`).

**Dois subformatos** (`item.formato`):
- **`DAKOTA_FIXO`** (`.dkn`/`.dke`) — largura fixa, **uma linha = um item**. `confDakotaLerFixo` filtra as linhas de item (contêm `Arquivo XML` + `(PR|MT)\d{17}R$`); a própria linha crua é o "bloco" (a descrição `ATACADOR/FITA … <código> …` está nela, então `confRefRegex` casa direto). `confParseItemBlocoDakotaFixo` extrai: unidade `PR`/`MT`, preço (`\d{17}` após a unidade, **÷100** = centavos implícitos), qtd (`\d{9}` antes, ÷1000), tamanho `NNcm` e largura `mm` (ignorando a ponteira `PONT.20MM`).
- **`DAKOTA_HTM`** (`.htm`) — "Ordem de Compra" em HTML. `confDakotaLerHtm` extrai cabeçalho do texto sem tags e os itens percorrendo `<tr>` com 7 células (a **descrição** é a célula com `font size=1`; qtd/uni/prc são as 3 células seguintes). Números do htm usam **ponto decimal** (`0.67`) → `confPUS` (não `pBR`, que trata `.` como milhar). Cada item vira um bloco `"<descrição>  ###U:<uni> ###P:<preço> ###Q:<qtd>"` (+ ` ###C:<código do cliente>` quando há COD.CLI. — ver "Coluna Q"); `confParseItemBlocoDakotaHtm` lê os marcadores `###` e a descrição (onde `confRefRegex` casa). Ao exibir "Ver trecho do pedido"/descrição do card, os marcadores `###…` são removidos.

**Modalidade origem→destino (RS/RS · RS/CE · CE/CE) por CNPJ** — o ponto central deste cliente:
- **Fornecedor Marfim** (origem): `93825230000170` = **RS** · `19542918000190` = **CE** (`CONF_MARFIM_CNPJ` — compartilhado com a ANIGER, é o CNPJ da própria Marfim).
- **Comprador Dakota** (destino): CNPJ começa com `07414643` = **RS** · `00465813` (Dakota Nordeste, Russas/Maranguape) = **CE** (`confDakotaDestino`).
- `confModalidadeDuplo(origem,destino)`: CE→CE=`CE/CE` · RS→RS=`RS/RS` · RS→CE=`RS/CE`. **CE→RS não ocorre** (Marfim-CE só vende p/ CE).
- Como a DAKOTA é **preço duplo**, as colunas I/J/K já são RS/CE·RS/RS·CE/CE. `confModalUf` mapeia a modalidade para o **código de coluna** usado por `confValidar` (`precoRS`/`precoBA`/`precoCE`): **RS/CE→`RS`** · **RS/RS→`BA`** · **CE/CE→`CE`**. No fixo os CNPJs saem das posições da linha; no htm, do bloco fornecedor + município do comprador. O seletor do card mostra a **modalidade** (valores = códigos de coluna), permitindo corrigir manualmente.

**`confValidar` ganhou um 6º parâmetro `opts`** (retrocompatível — DASS/RAMARIM/DILLY chamam sem ele):
- **`opts.arred`** — arredondamento do proporcional em centavos. A Dakota usa a **regra padrão** (`confArredCentPadrao`, mesma de `confCentavos`): 3ª casa decimal 0-4 mantém, 5-9 sobe (`0,984→0,98`; `0,985→0,99`). Sem isso o `esperado` ficaria sem arredondar (valor bruto), embora a comparação com o pedido já aplicasse a mesma regra via `confCentavos` — `arred` existe para o valor **exibido** no card bater com o usado na comparação.
- **`opts.ignorados`** — lista de AD1 (itens fora da tabela → status `IGNORADO`).
- **Filtro por tipo de unidade**: quando o item traz `unit` (`PR`/`MT` — só formatos Dakota), `confValidar` prefere as linhas do **mesmo tipo** (PR→PAR/cm, MT→METRO/direto) antes de `confEscolherVigencia`. Corrige o caso `M22063` (linha PAR e linha METRO de mesma `DataInicio` — o desempate por data cairia na errada). DASS/RAMARIM/DILLY não setam `unit` → filtro inócuo.
- **Preço atual**: `confExecutarAnalise` chama a Dakota com `emissao=""` → `confEscolherVigencia` usa a data de hoje = **vigência mais recente** (decisão do usuário: conferir contra o preço atual, não o vigente na data do pedido).

**Fluxo "ensinar associação"** (item não identificado) — **à parte** da "Comunicar a direção" (que pede cadastro de item/preço e continua igual):
- **Admin (`*`)**: botão **"🎓 Identificar / ensinar"** abre painel inline (`confEnsinarPanel`) — escolhe a referência da tabela (lista de `item.refsCadastro`, guardada na análise), edita o **apelido sugerido** (`confAliasSugerido` limpa categoria/tamanho/cor) e salva (`confSalvarAlias` → `salvarAliasConf` grava `CODIGO=apelido` em **AC1**). Botão **"Não está na lista de preços"** → `confMarcarIgnorado` → `salvarIgnoradoConf` grava em **AD1** (status `IGNORADO`). Após salvar, re-roda `confExecutarAnalise` (sem cache) e o item já casa.
- **Vendedor (não-admin)**: botão **"📤 Enviar item para análise"** → `confEnviarAnalise` → backend `enviarItemAnalise` manda email aos admins **com o arquivo do pedido anexado** (`dados.mime` correto por extensão — `confMimeArquivo`) para o admin abrir, testar e ensinar.
- Novo status **`IGNORADO`** em `CONF_STATUS` (peso 6, neutro) e no resumo.

### Aba "Conferir" — formato ANIGER/MELBROS (PDF do ERP do cliente) — **formato preferido**

Desde 2026-08 o cliente passou a mandar as OCs em **PDF**, que é o formato a usar (o leitor `.edi` da seção seguinte continua funcionando, mas o PDF traz muito mais informação). Amostras na raiz: `OC_ANIGER_20109721.pdf`, `OC_ANIGER_20116455.pdf`, `OC_ANIGER_80144715.pdf`, `OC_MELBROS_60001709.pdf` (filial Campo Bom/RS), `OC_MELBROS_60002935.pdf` (filial Taua/CE).

**O grupo compra com duas razões sociais** na mesma ordem de compra: **ANIGER** (Quixeramobim/**CE**) e **MELBROS** (filiais em Campo Bom/**RS** e Taua/**CE**, mesma raiz de CNPJ). São o **mesmo cliente comercial** — as duas usam a tabela da aba `ANIGER CLIENTE`; o que muda é só o **destino**, que define a modalidade junto com a filial Marfim de origem. Como o texto de "condições gerais" cita as duas razões sociais nos pedidos das duas, o **cliente** é identificado pelo **CNPJ do topo do pedido** (`CONF_ANIGER_COMPRADOR`, chaveado pela **raiz** de 8 dígitos → `{cliente}`: `94316999` e `11366487` → ANIGER; **a raiz não define o estado de destino** — ver "Modalidade origem→destino") e **ganha da busca por nome no texto** (`campos.clienteHint` tem precedência em `confArquivosSelecionados`; sem CNPJ conhecido o card fica sem cliente para o usuário escolher, em vez de conferir contra a tabela errada).

- **Detecção do layout**: `confIsAnigerPdf(linhas)` — cabeçalho da tabela `Material Descrição Modelo Programa` + `Cond. pagto:` (marcadores do ERP, não o nome do cliente). Ordem em `confParseCampos`/`confExecutarAnalise`: RAMARIM → DILLY → **ANIGER/MELBROS** → DASS (default).
- **Cabeçalho**: nº da OC e CNPJ do comprador saem da **mesma linha** do topo (`94.316.999/0009-83 20109721`); emissão (`Emissão: DD/MM/YYYY`); prazo (`Cond. pagto: 45 DD` → **45 dias**); marca da linha `Fábrica: 1051 - Nike NE - Produção Aniger` → `Nike NE` (validado também com `ASICS` e `Petite Jolie Amostras`).
- **Modalidade origem→destino**: origem = CNPJ da filial Marfim no bloco do fornecedor (`CONF_MARFIM_CNPJ`); destino por `confAnigerDestino(cnpj,cep)`, nesta ordem: (1) **CNPJ completo (14 dígitos)** da filial compradora em `CONF_ANIGER_FILIAL` (`94316999000983`=CE · `11366487000228`=RS · `11366487000147`=CE); (2) **CEP do bloco do comprador** para filial ainda não mapeada (9xxxx = RS · 60000-63999 = CE); (3) vazio — o card avisa e o seletor deixa escolher a modalidade (**não** se chuta pelo estado de outra filial da mesma raiz). **Achado real (2026-10):** a MELBROS tem filial em Campo Bom/RS (`/0002-28`) **e** em Taua/CE (`/0001-47`) com a **mesma raiz** `11366487`; o destino vinha só da raiz (→ RS), então a OC `60002935` (Taua/CE, fornecedor Marfim RS) saía **RS/RS** (coluna J, vazia para quase tudo: "sem preço RS/RS") em vez de **RS/CE** (coluna I). Filial nova resolve sozinha pelo CEP; cadastrar o CNPJ completo em `CONF_ANIGER_FILIAL` é opcional no PDF e necessário só para o `.edi` (que não traz CEP). Nas amostras: `CE→CE` (2), `RS→CE` (2: ANIGER `20116455` e MELBROS Taua `60002935`) e `RS→RS` (1, MELBROS Campo Bom `60001709` — mesma tabela ANIGER, coluna RS/RS).
- **Atenção — CNPJ Marfim novo**: os pedidos ANIGER/MELBROS trazem `12.954.695/0001-20` ("Marfim Textil RS Ltda"), que **não existia** em `CONF_MARFIM_CNPJ` (só havia `93825230000170` para o RS, dos pedidos DAKOTA). Sem ele a origem não era identificada e a modalidade saía vazia. Ao aparecer uma filial/razão social nova da Marfim, incluir na constante.
- **Itens** — `confExtrairBlocosAnigerPdf` / `confParseItemBlocoAnigerPdf`. Cada item ocupa ~3 linhas e o bloco junta todas (`\n`):
  ```
  29079122563 ATACADOR POLIE REC 1.532,0000PR R$ 0,8900 0 0 1.363,48 25/11/2025
  MR140.019 CHATO 6MM 100CM
  PHANTOM 5820
  ```
  A linha-âncora tem código do material + qtd/unidade + preço (a qtd pode vir **colada** na unidade: `1.532,0000PR`). A tabela começa no cabeçalho `Material Descrição Modelo` e termina em `N Itens Totais` / `Programas:` / `CONDIÇÕES GERAIS`.
- **O PDF resolve o que o `.edi` não tinha**: traz o **tamanho** (`100CM`), a **espessura** (`6MM`) e, na coluna *Modelo*, a **própria referência Marfim** (`M2173`, `M41552`, `MR140.019`) — o casamento normal do `confRefRegex` funciona **sem precisar ensinar apelido**, e o `rxMm` discrimina 6MM × 8MM. Ponto verificado: `MR140.019` do PDF casa com `MR140019` cadastrado (o regex tolera `.` entre os caracteres).
- **Unidades**: `PR`/`PC` → par (proporcional por cm); `M`/`MT`/`KG` → preço direto. Achado real das amostras: o atacador é cobrado **exatamente proporcional** a uma base de 100cm — CE/CE 0,89 → 95cm = 0,85 e 105cm = 0,93, batendo em centavos pela regra de arredondamento padrão.
- **Vigência**: como nos demais formatos deste cliente, a conferência é contra o **preço atual** (emissão vazia em `confExecutarAnalise`), não contra a vigência da data do pedido.
- **Tabela real disponível** (`tabela de preços - ANIGER CLIENTE.csv`, subida em 2026-09) — o harness passou a validar contra ela em vez de uma tabela sintética. Achado real confirmado com os 4 PDFs de amostra: `M2173` e `M41552` **não têm preço cadastrado na coluna RS/RS** (só RS/CE e CE/CE preenchidas) — o pedido real da Melbros (`OC_MELBROS_60001709`, modalidade RS/RS) cobra R$2,18 por `M41552` e cai em `SEM_PRECO`, não porque o parser falhou em achar a referência, mas porque a coluna realmente está vazia/zero na planilha. **Não é bug** — é lacuna de cadastro; o valor do próprio pedido real (R$2,18) é um bom candidato a cadastrar na coluna RS/RS caso seja esse o preço praticado.
- **Rótulo de UF nas mensagens de preço ausente**: como os clientes preço duplo reaproveitam as colunas RS/BA/CE internamente com papel trocado, `confValidar` mostrava o código bruto da coluna ("sem preço BA") em vez do rótulo real ("sem preço RS/RS") — confuso, já que a ANIGER nem vende pra Bahia. Corrigido via `confRotuloUf(uf,duplo)` + `opts.duplo` (setado a partir de `item.precoDuplo`) nas chamadas de `confValidar` para DAKOTA/ANIGER.

### Aba "Conferir" — formato ANIGER (arquivo-texto `.edi`)

**Formato anterior, mantido em funcionamento** (o cliente migrou para o PDF da seção acima). A Aniger mandava os pedidos como arquivos-texto `.edi` de largura fixa — mesma **família** EDI do `.dkn` da Dakota, mas layout diferente o bastante para exigir leitor próprio (`confAnigerEhEdi` / `confAnigerLerEdi` / `confAnigerBlocoDaLinha` / `confParseItemBlocoAnigerEdi`; `item.formato = "ANIGER_EDI"`). Amostras na raiz: `20117805__CEARA.edi`, `20118265__CEARA.edi`, `20118349__CEARA.edi`, `20118480__CEARA.edi`, `80163303__CEARA.edi` (27 itens no total).

**Uma linha = um item** (~3075 posições). Diferenças em relação ao `.dkn` da Dakota:

| | DAKOTA `.dkn` | ANIGER `.edi` |
|---|---|---|
| marcador da linha de item | `Arquivo XML` + `(PR\|MT)\s\d{17}R$` | `OCgerada a partir da OC <n>` + `\d{9}[A-Z]{1,2}\s{1,2}\d{17}R$` |
| unidade | `PR` / `MT` | `P` solto (+ 2 espaços) |
| preço empacotado | 2 casas (`...075` = 0,75) | **4 casas** (`...9300` = 0,9300) |
| referência Marfim | vem na descrição (`ATACADOR 100 CM M16214 6MM ...`) | **não vem** — descrição genérica (`ATACADOR POLIE REC`) |
| tamanho (cm) | na descrição | **não vem** |

- **Cabeçalho** (todas as linhas do arquivo repetem; sai da primeira): nº da OC (`OCgerada a partir da OC <n>`, com fallback nas posições 15-22), emissão (`\s(\d{8})V\d`), prazo (3 dígitos de largura fixa logo após `R$` — `045` = **45 dias**, mesmo campo do `.dkn`), CNPJ do comprador (posições 1-14) e do fornecedor Marfim (14 dígitos antes do código do item, no fim da linha).
- **Modalidade origem→destino**: `CONF_MARFIM_CNPJ` (fornecedor, compartilhado com a Dakota) + `CONF_ANIGER_FILIAL` (`94316999000983` = **CE**; o `.edi` não traz CEP, então depende desse mapa) → `confModalidadeDuplo` → `confModalUf` decide a coluna de preço. Nas amostras: Marfim CE → Aniger CE = **CE/CE** (coluna K). Quando os CNPJs não resolvem a modalidade, o card exibe aviso e o seletor permite corrigir à mão.
- **Identificação do item — o ponto central deste cliente**: o pedido traz só o **código interno da Aniger**, 11 dígitos = **6 de produto + 5 de cor** (nas amostras o preço varia apenas com os 6 primeiros: `290791` = 0,89 · `294433` = 0,85 · `294434` = 0,93). O bloco montado por `confAnigerBlocoDaLinha` carrega `COD <11 dígitos>` e `PROD <6 dígitos>` além da descrição, para o `confRefRegex` casar os **apelidos aprendidos** (célula AC1). `confAliasSugerido` sugere o código de **produto** (vale para todas as cores); o admin troca pelo `COD` completo se aquela cor tiver preço próprio. **Sem ensinar a associação, todo item cai em `NAO_CADASTRADO`** — é o fluxo esperado, não um bug.
- **Preço**: o campo empacotado (÷10000) é conferido contra o valor impresso na própria descrição (`R$ 0,9300`), que prevalece quando presente — nas 27 amostras os dois batem 100%.
- **Sem tamanho no pedido → preço direto**: `confParseItemBlocoAnigerEdi` devolve `semTamanho: true` e `confValidar`/`confPrecoEsperado` comparam o preço do pedido **direto** com o preço cadastrado na linha casada, em vez de marcar `SEM_MEDIDA` (o tamanho fica implícito na associação código → referência). O card mostra `"<base>cm · pedido sem tamanho (preco direto do cadastro)"`.
- **Detecção do cliente**: o `.edi` não traz o nome "ANIGER" em lugar nenhum. Os leitores de arquivo-texto informam `campos.clienteHint` (`"ANIGER"` / `"DAKOTA"`) e `confArquivosSelecionados` seleciona a aba correspondente quando a detecção por texto não acha nada.

**Validação (harness):** `amostras/harness.js` reproduz as funções puras (ainda sem o status `AMBIGUO` abaixo — desatualizado nesse ponto) e `amostras/verifica_index.js` carrega o `<script>` real do `Index.html` num sandbox e roda ambos contra os 23 arquivos → **52 OK · 56 DIVERGENTE · 9 AMBIGUO · 6 NÃO_CADASTRADO · 1 SEM_PREÇO** (as divergências são reais/reajuste: M13499 1,27×1,26; M22063 reajustado em 08/07; MER cobrado na coluna RS/RS; M16214 120cm preto/cinza; M16214 110cm cobrado 1 centavo abaixo do proporcional exato — 110/100×0,75=0,825, arredonda para 0,83 pela regra padrão; LS16410 c/ desconto). Os 9 `AMBIGUO` são referências com >1 preço vigente para a mesma Referencia+MedidaBase (variantes de descrição, ex.: cor) cujo preço do pedido não bate com nenhuma delas — ver seção "Preço ambíguo entre variantes (status AMBIGUO)" abaixo. Ensinar `LS11628→M1294` + ignorar `FITA REFORCO FR` zera os 6 não-cadastrados (3→OK, 3→IGNORADO). Rodar: `node amostras/verifica_index.js` (precisa dos 23 arquivos e da CSV DAKOTA no lugar). O mesmo script valida ainda a **extração ANIGER** dos 5 `.edi` (27 itens, modalidade CE/CE, prazo 45, preço empacotado × preço impresso, apelido sugerido = código de produto) e uma **conferência ponta a ponta com tabela sintética** (a aba ANIGER ainda não tem itens): apelido → linha → preço direto, esperando 15 OK · 12 DIVERGENTE. Para o **PDF ANIGER/MELBROS** o harness roda sobre `amostras/aniger_pdf_linhas.json` — as linhas já extraídas pelo mesmo `confExtrairLinhas`, para não exigir pdf.js instalado — conferindo cabeçalho, modalidade, cliente, nº de itens e a conferência contra a tabela **real** (`tabela de preços - ANIGER CLIENTE.csv`) → **16 OK · 1 DIVERGENTE · 8 SEM_PREÇO · 10 NÃO_CADASTRADO** nos 5 PDFs (ver achados reais na seção "formato ANIGER/MELBROS" acima — `M2173` e `M41552` sem preço RS/RS cadastrado). O pedido `60002935` (MELBROS Taua/CE, RS/CE) fecha **12 OK** (`M2173`, `M41552`, `M51100`); `M5124` 15mm dá `SEM_PRECO` ×7 (a linha 15mm só tem preço na coluna RS/RS; a RS/CE está vazia — é lacuna de cadastro, não bug); `MR13010` (×2), `M31129 20MM` (×7, incluindo a cor MERLOT, que **não** é o elástico `MER`) e `J31180` (×1) não existem na tabela ANIGER (`NAO_CADASTRADO`). A seção **"[ANIGER destino + regras da conferência]"** do `verifica_index.js` (37 verificações) cobre destino por CNPJ/CEP, a regra da referência 100% alfabética, o fallback da mesma MedidaBase, o apelido cortado no meio da palavra, o caso multi-medida (`MR130.010`: texto fixo do aviso, medida exata e base única seguem calculando), a herança de apelido pela variante `MR130.010 6MM` e o preço ausente na coluna (outra variante vigente com preço × vigência anterior só do mesmo item, 2026-11); sem essas correções ela falha. Regenerar a fixture quando chegarem amostras novas.

### Aba "Conferir" — formato BEIRA-RIO (PDF do ERP próprio)

Cliente adicionado em 2026-09. Formato **modelo por estado** (padrão, não é preço duplo). PDFs de exemplo na raiz: `OrdemCompra6ee4564329e847029cbce391560cc9a7_8281.pdf` (1 pág., 5 itens), `OrdemComprad8d168b405ee41e699d336105716860d_8281.pdf` (6 pág., 51 itens). Único cliente até agora cujo layout é uma **grade de caixas** (não texto corrido) — a ordem do texto no stream do PDF sai embaralhada (label/valor fora de ordem), mas `confExtrairLinhas` (reconstrução por coordenada Y/X, já usada para DASS em paisagem) resolve isso: cada item vira um bloco **fixo de 7 linhas**, confirmado por extração real via pdf.js (`amostras/beira_rio_pdf_linhas.json`):
```
Código <cod> - <descricao...> Nomenclatura
Cor <cod> -<nome>
Quantidade Total Unidade Medida Preço % IPI Data Entrega Remessa Valor Total
<qtdTotal> <M|PAR> <preço>,dddd <ipi>,dd <data> [<valorTotal>,dddd]
Tamanho <0|1|2>
Quantidade <n>
Sequência <n>
```
- **Detecção**: `confIsBeiraRio` — cabeçalho `CALCADOS BEIRA RIO`. Ordem em `confParseCampos`/`confExecutarAnalise`: RAMARIM → DILLY → ANIGER/MELBROS → **BEIRA_RIO** → DASS (default).
- **Cabeçalho**: nº OC (`Número OC: <n>`), emissão (`DATA DE EMISSÃO: DD/MM/YYYY`), UF = filial Marfim fornecedora (mesmo padrão `MARFIM.../UF` do DASS/RAMARIM — nas amostras sempre `MARFIM TEXTIL RS LTDA` / `CAMPO BOM/RS` → RS). **Prazo de pagamento**: `COND. PAGTO: 007` é um código numérico de largura fixa do ERP da Beira Rio — **calibrado contra o cadastro real** (célula S1 = `"7 dias"`): o código É o próprio número de dias com zeros à esquerda (`007` → `7`), mesmo padrão já usado no campo de prazo do `.dkn`/`.edi` (3 dígitos fixos após `R$`). Extraído via `parseInt`, sem a exigência de sufixo `"dias"` (diferente da RAMARIM).
- **Referência Marfim**: embutida na descrição do `Código` como `REF.<código>` ou `REF <código>` (sem separador fixo) — o `confRefRegex` já casa isso sem ajuste (o `.`/espaço entre `REF` e o código já é tolerado pelo `[^A-Z0-9]` da âncora). **Atenção**: nem toda descrição usa o código Marfim cadastrado — `174711 - GORGURAO REF.MFGP 7MM` não casa com nada por padrão (a referência real é `M41565`, mesma espessura 7MM e mesmo preço 0,68 — confirmado no cadastro), e cai em `NAO_CADASTRADO` até o admin ensinar o apelido `MFGP→M41565` pelo fluxo padrão (célula AC1) ou digitar `174711` na coluna Q da linha `M41565` (ver "Coluna Q — código do cliente"). **Não é bug** — é o mesmo caso já coberto pelo mecanismo de "ensinar associação" usado em RAMARIM/ANIGER.
- **Tamanho**: o campo `Tamanho` do bloco (`0`/`1`/`2`) diz qual medida usar — `0` = item vendido por metro, mm direto da descrição (ex.: `M21189 10MM`), preço direto sem cálculo; `1`/`2` = par, cm embutido na mesma descrição em um de dois formatos vistos: `T1-NN A MM =CMcm` (elásticos, ex. `T1-33 A 36 =70CM / T2- 37 A 40=80CM`) ou `TAM.1(NNaMM)CMcm` (atacadores, ex. `TAM.1(37AO40)120CM / TAM.2 (41AO44)130CM BRS`) — `confParseItemBlocoBeiraRio` cobre os dois. Ao extrair mm (Tamanho 0), ignora a ponteira (`C/PONTEIRA 15MM`) — mesmo cuidado já usado na ANIGER.
- **Caso raro — duas remessas, preço único**: quando T1 e T2 do mesmo item saem com o **mesmo preço**, o pedido junta as duas remessas numa única linha de dados com `Tamanho 1 2` (ex.: Código 206250, 35cm+40cm a 0,53). Em vez de adivinhar qual medida usar, `confExtrairBlocosBeiraRio` gera **um bloco por tamanho**, cada um conferido contra o cadastro independentemente.
- **Cálculo**: par usa o proporcional padrão `(cm/MedidaBase)×PrecoUF` a partir de uma única linha cadastrada por referência (ex.: `M21192` cadastrado só a 100cm/R$1,18 cobre T1/T2 de vários "Código" diferentes por proporção — `M6034` a 100cm/R$1,08 idem); metro usa preço direto.
- **Validação (harness):** `amostras/verifica_index.js` roda sobre `amostras/beira_rio_pdf_linhas.json` (linhas já extraídas, mesmo truque do fixture ANIGER) contra a tabela **real** (`tabela de preços - BEIRA-RIO CLIENTE.csv`, não sintética — a aba já tem cadastro) → **47 OK · 6 DIVERGENTE · 3 NÃO_CADASTRADO**. Achados confirmados, não bugs de parser: os 3 NÃO_CADASTRADO são o caso `MFGP` acima; as 6 divergências são (a) 4× o Código `187807` (elástico M21192, T2=60cm) cobrando R$0,79 quando o proporcional a partir do cadastro dá R$0,71 — mesma medida (60cm) bate certinho em outros "Código" do pedido (`188654`, `206756`), então é um preço específico desse item que vale a pena confirmar com o cliente; (b) 2× o Código `206250` (caso de remessa dupla acima, 35cm/40cm a R$0,53 — não bate com nenhuma das duas medidas calculadas a partir do cadastro, R$0,41/R$0,47). A tabela da CSV é apenas um snapshot para calibração — a conferência em produção lê a aba `BEIRA-RIO CLIENTE` ao vivo.

### Aba "Conferir" — formato BIBI (PDF do ERP Safetech, layout próprio)

Cliente adicionado em 2026-10. PDFs de exemplo (linhas já extraídas em `amostras/bibi_pdf_linhas.json`): OC `3827105` (BIBI Matriz/Parobé-RS, fornecedor Marfim RS), `3813667` (BIBI filial BA/Cruz das Almas, fornecedor **Marfim Bahia**), `3826047` (filial BA, fornecedor Marfim RS), `3842008` (filial BA, fornecedor Marfim Bahia) e `3842826` (BIBI Matriz, fornecedor Marfim RS — PDF na raiz). É o **mesmo ERP da DILLY** ("Forma de abertura" + tabela "Previsão Pagamento / Dias Parcela"), mas com outra tabela de itens — por isso `confIsDilly` também os captura, e o extrator da DILLY não achava item nenhum. `confIsBibi` (`CALCADOS BIBI` nas **8 primeiras linhas** + `Forma de abertura`; o rodapé cita "CALÇADOS BIBI NORDESTE", então o nome só vale no topo) é testado **antes** da DILLY, em `confParseCampos`, `confExecutarAnalise` e `confArquivosSelecionados` (`item.formato = "BIBI_PDF"`). Ordem atual: RAMARIM → **BIBI** → DILLY → ANIGER/MELBROS → BEIRA_RIO → DASS.

- **Item** (`confExtrairBlocosBibi` / `confParseItemBlocoBibi`): linha-âncora `<item> <seq> <descrição> <NCM/Seq> <MT|PR> <agrup.> <qtd> <preço> [%desc] [%ipi] <data> <situação> <cancelada>` + linhas de continuação (cor, `C/GOMA`, comprimento, ponteira). O cabeçalho da tabela (`Dif. Unid.` / `Item Item NCM/Seq`) repete entre itens e fecha o bloco anterior, assim como `Qtd. Total`. **Números em formato US**: qtd `1,000.000`, preço `1.270000` (6 casas) — lidos com `parseFloat`, não com `pBR`. Espessura = primeiro `<n>MM` < 100 fora de ponteira; em pares (`PR`), comprimento = `<n>CM` ou o `<NNN>MM` de 3–4 dígitos convertido para cm (`470MM` = 47cm; pedido `3842826`: `390MM`…`490MM` = 39…49cm; a ponteira `C/PONTEIRA 12MM` fica de fora).
- **Modalidade origem→destino** (`confBibiModalidade`): origem = CNPJ do fornecedor em `CONF_MARFIM_CNPJ` (**incluído `05645301000196` = Marfim Bahia**, só aparece nos pedidos da BIBI); destino = CNPJ da filial BIBI em `CONF_BIBI_FILIAL` (`97748958000105` = RS · `97748958003031` = BA), com reserva pela UF impressa no bloco do comprador (`PAROBE - RS CEP`). Rotas: **RS→RS, RS→BA, BA→BA** (não existe RS/CE neste cliente). Filial/rota não mapeada → modalidade vazia, o card avisa e o seletor deixa escolher.
- **Colunas da aba BIBI**: I = **RS/BA** (RS→BA), J = **RS/RS**, K = **BA/BA** (o texto do cabeçalho `PrecoRS/CE` na planilha é herança da DAKOTA — só visual, o código lê por posição). `confValidar` recebe o código de coluna `RS/BA→RS`, `RS/RS→BA`, `BA/BA→CE` (`confBibiModalUf`) e `opts.rotulos = CONF_BIBI_ROTULOS`, para as mensagens dizerem "sem preço RS/BA" e não o código bruto (`confRotuloUf` aceita um array de rótulos próprio do cliente). BIBI **não** está em `CLIENTES_PRECO_DUPLO` (não há preço base na coluna I, nem "Aplicar em todos"), mas tem **rótulos próprios** em todas as telas — consulta, calculadora, histórico, impressão, Cadastrar (campos de preço, modal "Atualizar preço", variações T1/U1/V1) e e-mails — via `ROTULOS_PRECO_CLIENTE` no `Codigo.gs` (`{"BIBI": ["RS/BA","RS/RS","BA/BA","MG"]}`, helper `_rotulosPrecoCliente`), que `getReferencias` devolve em `rotulosPreco` (array ou `null`) e o frontend guarda em `S.consRotulos`/`S.cadRotulos` (`rotulosPreco(duplo,custom)`; a calculadora recebe os rótulos como 8º argumento do `calcular`). Para um cliente novo com colunas de preço diferentes de RS/BA/CE/MG **sem** o modelo preço duplo, basta incluir o nome na constante. Na aba Cadastrar, as variações T1/U1 continuam sendo % sobre o primeiro campo (coluna I) — o título mostra o rótulo dele (`% sobre RS/BA`).
- **Preço atual, sempre** (decisão do usuário): `confValidar` é chamado com emissão vazia, ignorando a data do pedido. `arred = confArredCentPadrao` e `ignorados` (AD1) como nos clientes por modalidade.
- **Prazo**: `Dias Parcela` / `Valor Parcela` sem `R$` (`60 396.00`; na OC `3827105` o texto da assinatura vem colado na mesma linha) → `"60"`, comparado com a S1 (`"60 dias"`).
- **Achados reais das amostras (lacunas de cadastro/código, não bugs de parser)**: o pedido usa códigos que não são os do cadastro — `REF4027` (cadastro `M4027`, sem o "M"; ensinando `M4027=REF4027` o item confere 0,75 na coluna BA/BA, linha c/goma de 14/07/2025), e `SU-15MM` (cadastro `MTM 15MM`, "SU" só na descrição) caem em `NAO_CADASTRADO` até o admin ensinar o apelido (fluxo AC1). `ATAC ELAST. REDONDO MEER-2MM` é o `MER 2MM` (elástico redondo) — resolvido pela regra de código escrito errado (1.6.0, ver "Código escrito errado pelo cliente"); o apelido `MER 2MM=539196 1 ATAC ELAST. REDONDO MEER-2MM` da AC1 foi gravado com a sugestão antiga (inclui o item `539196` daquele pedido e só casa nele) e pode ser apagado. `M9043` está **DIVERGENTE** (pedido 1,66 × tabela 0,54). `M5163 20MM` pelo RS→BA dá `SEM_PRECO` (coluna RS/BA vazia). `MER 2MM` tem duas linhas: `METRO` 2MM (RS/RS 0,89) e `PAR` 100CM ("Elast. Redondo 2mm c/ponteira", RS/RS 1,88) — pedido `PR` usa a de par (proporcional). A célula AC1 da aba BIBI traz apelidos copiados da ANIGER (`M1294`, `MFA`, `MR130.010`) que não existem nessa tabela — inofensivos.
- **Apelido (ensinar associação) tem que ser um trecho CONTÍNUO do pedido**: `confRefRegex` não pula palavras, então o apelido só casa se aparecer no bloco exatamente na ordem em que está escrito (separadores à parte). Achado real (2026-10): a sugestão genérica de `confAliasSugerido` devolvia `8141 3 MARINHO-063 SU-15MM 58062000/1 MT` para o item `ELASTICO MARINHO-063 SU-15MM` — com o seq do pedido (`8141 3`) e o NCM (`58062000/1`) e sem o `ELASTICO` do meio — que **nunca** casa de volta; o admin salvava duas vezes e o item continuava `NAO_CADASTRADO`, sem aviso. Agora (a) para o bloco BIBI a sugestão é só a descrição da linha-âncora, tirando só a categoria do **início** (`MARINHO-063 SU-15MM`); (b) `confSalvarAlias` e `confMarcarIgnorado` **recusam** (toast de erro, nada é gravado) um apelido que não casa no texto do próprio item (`confAliasCasaBloco`). Para valer em todas as cores, o admin deve reduzir o apelido ao código/medida do produto (ex.: `SU-15MM`).
- **Texto depois da espessura na referência quebra o casamento** — achado real (pedido `3842008`, 2026-11): a linha com o preço certo (`MEER 6MM`, BA/BA 0,89, "com desconto 06/04/2026") foi renomeada na planilha para `MEER 6MM NORMAL`. `extrairVarianteMm` só reconhece a espessura no **fim** da referência, então o código inteiro `MEER6MMNORMAL` passou a ser exigido no pedido — que traz `ELASTICO MEER-6MM EL.569 ...` — e a linha nunca virava candidata; os 3 itens saíam DIVERGENTE contra 1,23 (linha `IGUAL MERR`, preço antes do desconto). **Correção na planilha**, não no código (só 1 referência assim em 7 tabelas; ignorar o texto juntaria variantes legítimas, como cores): voltar para `MEER 6MM` (a Descrição já diferencia do *lurex*) e preencher a DataFim da `IGUAL MERR` → 3/3 OK. Para evitar a repetição, `salvarRef` mostra um `confirm` (não bloqueia) quando a referência tem texto depois da espessura (`confTextoAposMm`; goma e parênteses não contam).
- **Validação (harness):** `amostras/verifica_index.js` (seção `[BIBI]`) roda sobre `amostras/bibi_pdf_linhas.json` contra a tabela **real** (`tabela de preços - BIBI CLIENTE.csv`, snapshot de 11/2026): cabeçalho, modalidade/coluna, prazo, parser de qtd/preço/mm/cm, status de cada item (`3827105`: DIVERGENTE — `MER 2MM` pela regra REDONDO, antes NAO_CADASTRADO — · DIVERGENTE · NAO_CADASTRADO · OK; `3813667`: DIVERGENTE ×2 · NAO_CADASTRADO; `3826047`: DIVERGENTE — a linha `M5163` ganhou preço RS/BA 1,75 nesse snapshot; `3842008`: DIVERGENTE ×3 · NAO_CADASTRADO; `3842826`: OK ×3 · DIVERGENTE ×2 · OK · DIVERGENTE), o caso `MEER 6MM NORMAL` (variante sem BA/BA → confere pela `IGUAL MERR`, sem "vigência anterior"; com a planilha corrigida → OK ×3), o rótulo `RS/BA` na mensagem de preço ausente, os apelidos `REF4027`/`REF4027 15MM` virando OK, o alerta `confTextoAposMm` e a DILLY **não** sendo capturada como BIBI. Regenerar a fixture com `confExtrairLinhas` (pdfjs-dist 3.11.174) quando chegarem amostras novas.

---

## Regra crítica: segurança no frontend

**Nunca injete dados da planilha diretamente em `innerHTML` sem escapar:**

```javascript
// ERRADO — XSS se o campo contiver HTML:
el.innerHTML = "<div>" + ref.descricao + "</div>";

// CORRETO — sempre use escHtml():
el.innerHTML = "<div>" + escHtml(ref.descricao) + "</div>";
```

A função `escHtml` já existe no `Index.html` e escapa `&`, `<`, `>`, `"`. Use-a em **todos** os campos de texto de origem externa antes de inserir em HTML, inclusive em modais, tooltips e impressão.

---

## Regra obrigatória: versão a cada atualização

Toda alteração no programa muda a versão, no mesmo commit:

1. Subir `VERSAO` e `VERSAO_DATA` (dd/mm/aaaa), constantes no topo de `Codigo.gs` (fonte única).
   - correção/ajuste pequeno → 3º número (1.0.0 → 1.0.1)
   - funcionalidade nova ou regra alterada → 2º número (1.0.1 → 1.1.0)
   - mudança grande de estrutura → 1º número (1.1.0 → 2.0.0)
2. Acrescentar a linha no "Histórico de versões" de `NOTAS.md` (mais nova em cima): versão, data e o que mudou.
3. Dizer ao usuário, na resposta, qual é a nova versão.

A versão aparece numa faixa logo acima do programa — "Versão x.y.z · atualizado em dd/mm/aaaa" — em `Index.html`, com os valores vindos de `doGet` em `Codigo.gs`. É assim que o usuário confere que a versão certa está rodando depois de publicar (se a faixa não mudou, a nova versão da implantação não foi publicada ou a página está em cache: Ctrl+F5). Não remover nem esconder a faixa; ela some na impressão/PDF.

### Primeira alteração (se o projeto ainda não tem a faixa)

Na primeira alteração, criar junto: `VERSAO = '1.0.0'` e `VERSAO_DATA` em `Codigo.gs`, repassadas ao HTML por `doGet`, a faixa acima do programa em `Index.html` e o arquivo `NOTAS.md` com a tabela "Histórico de versões". Depois disso, seguir a regra normalmente. Vale só para o web app; scripts auxiliares (Python, firmware) ficam de fora, salvo pedido do usuário. Os CSV/PDF/EDI da raiz são dados de calibração, não programa.
