// ============================================================
// TABELA DE PREÇOS MARFIM — Google Apps Script Backend
// ============================================================

const VERSAO = "1.12.0";
const VERSAO_DATA = "18/12/2026";
const SHEET_ID = SpreadsheetApp.getActiveSpreadsheet().getId();
const SUFIXO_CLIENTE = " CLIENTE";
const ABA_VENDEDORES = "VENDEDORES";
const ABA_LOG = "LOG";

// Colunas VENDEDORES: A=ID B=Nome C=Senha D=Clientes (separados por | ) E=Email

// ============================================================
// SCHEMA DAS ABAS DE CLIENTE
// Ao adicionar uma nova coluna: inclua aqui e rode setup() ou migrarSchema().
// A ordem define a posição das colunas. Nunca reordene entradas existentes.
// ============================================================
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
  { nome: "PrecoAtivo",  largura: 100 }, // 1 = preço ativado manualmente por admin (botão "Ativar preço"); vazio = normal
  // → próximas colunas aqui (ATENÇÃO: a próxima cairia na O, ocupada pelo legado
  //   "Custo/BA/CE"; P = "nov./22"; Q = código do cliente, ver COL_CODIGO_CONF)
];

// ============================================================
// CÓDIGO DO CLIENTE (coluna Q) — base de consulta da conferência de pedidos
// O código que o próprio cliente usa para o item no pedido (ex.: DASS "1229356",
// BEIRA-RIO "174711", DAKOTA "05002.585/1"), digitado na planilha ao lado da linha
// da tabela — um ou mais por célula, separados por espaço, "|", ";" ou ",". Na
// aba Conferir o item é procurado primeiro por esse código; sem código casado,
// segue a leitura normal do pedido. Uso pontual, só pela planilha (sem campo
// na interface).
// FORA do SCHEMA_CLIENTE: o schema só cresce no fim, e o fim é a O (legado
// "Custo/BA/CE"); declarar O e P faria a edição de linha (que grava da A ao fim
// do schema) sobrescrever as duas. Lida e gravada só por esta posição; a edição
// de linha (A–N) não toca a Q. Não exige migrarSchema(); Q1 é ignorada.
// ============================================================
const COL_CODIGO_CONF = 17; // Q

// ============================================================
// CLIENTES COM PREÇO POR ORIGEM/DESTINO ("preço duplo")
// Nesses clientes as colunas de preço por estado mudam de papel
// (mesma ordem dos cabeçalhos renomeados na planilha do cliente):
//   I (PrecoRS) = RS/CE · J (PrecoBA) = RS/RS · K (PrecoCE) = CE/CE · L (PrecoMG) = não usada
// O PREÇO BASE é o próprio RS/CE (coluna I): as variações % das outras duas
// colunas usam o mecanismo padrão das células T1 (→ RS/RS) e U1 (→ CE/CE),
// mudando apenas os rótulos na interface — V1 (MG) não é usada. O botão
// "Aplicar em todos" da aba Cadastrar (aplicarVariacaoColuna) recalcula a
// coluna inteira com o novo percentual sobre o RS/CE.
// (A regra de "preço atual" por Referencia+MedidaBase+Descricao vale para
// TODO cliente, não é exclusiva daqui — ver refVarianteKey no Index.html.)
// ============================================================
const CLIENTES_PRECO_DUPLO = ["DAKOTA", "ANIGER"];

function _ehPrecoDuplo(nomeAba) {
  const nome = String(nomeAba || "").toUpperCase().replace(/ CLIENTE$/, "").trim();
  return CLIENTES_PRECO_DUPLO.indexOf(nome) >= 0;
}

// Clientes com ROTULOS PROPRIOS nas colunas de preco I/J/K/L (RS/BA/CE/MG), sem o
// comportamento "preço duplo" (preço base, T1/U1 sobre a coluna I, "Aplicar em
// todos"). BIBI: I = RS/BA, J = RS/RS, K = BA/BA (o texto do cabeçalho da planilha
// é só visual — o código lê por posição). MG mantém o rótulo padrão.
// Retorna o array de 4 rótulos ou null (cliente comum).
const ROTULOS_PRECO_CLIENTE = {
  "BIBI": ["RS/BA", "RS/RS", "BA/BA", "MG"]
};

function _rotulosPrecoCliente(nomeAba) {
  const nome = String(nomeAba || "").toUpperCase().replace(/ CLIENTE$/, "").trim();
  return ROTULOS_PRECO_CLIENTE[nome] || null;
}

// ============================================================
// PARSER NUMÉRICO (pN) — usar em TODO valor numérico lido da planilha
// ou de input do usuário. Aceita número puro, texto com vírgula decimal
// ("10,50"), prefixo de moeda ("R$ 0,89" — caso real da aba DAKOTA, colada
// como texto: o parser antigo zerava esses preços silenciosamente) e
// separador de milhar quando há vírgula decimal ("1.234,56").
// ============================================================
function _pN(v) {
  if (typeof v === "number") return isNaN(v) ? 0 : v;
  let s = String(v == null ? "" : v).replace(/R\$/gi, "").trim();
  if (s.indexOf(",") >= 0) s = s.replace(/\./g, "").replace(",", ".");
  return parseFloat(s) || 0;
}

// ============================================================
// DATAS — regra única para GRAVAR e COMPARAR DataInicio/DataFim
// O <input type="date"> do formulário envia "aaaa-mm-dd", e new Date("aaaa-mm-dd")
// é meia-noite UTC (regra do JavaScript) = 21:00 do DIA ANTERIOR em UTC−3: a
// planilha mostrava o dia anterior e cada nova edição regravava esse dia,
// recuando mais um (achado real BIBI, 11/2026: MEER 6MM 06/04→05/04; M5163
// 16/01→14/01 depois de duas edições). Regras:
//   - gravar: _dataDoForm(texto) → meio-dia local do dia digitado (o meio-dia
//     tolera até ±11h de diferença entre o fuso do script e o da planilha);
//   - comparar: _diaNum(valor) → aaaammdd do dia exibido. Nunca comparar
//     instantes (getTime): datas digitadas na planilha ficam à meia-noite e as
//     gravadas pelo app, ao meio-dia.
// Nunca usar new Date(<texto vindo do formulário>).
// ============================================================
function _tzScript() {
  return Session.getScriptTimeZone();
}

// "aaaa-mm-dd" ou "dd/mm/aaaa" → {a, mes, d}; data inexistente (31/02) ou texto
// sem data → null.
function _partesDataTexto(v) {
  const s = String(v == null ? "" : v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/), a, mes, d;
  if (m) { a = +m[1]; mes = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/))) { d = +m[1]; mes = +m[2]; a = +m[3]; }
  else return null;
  const t = new Date(Date.UTC(a, mes - 1, d));
  if (t.getUTCFullYear() !== a || t.getUTCMonth() !== mes - 1 || t.getUTCDate() !== d) return null;
  return { a, mes, d };
}

// Dia exibido como número aaaammdd (Date: no fuso do script, o mesmo usado por
// getReferencias para mostrar as datas). Vazio/inválido → null.
function _diaNum(v) {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : Number(Utilities.formatDate(v, _tzScript(), "yyyyMMdd"));
  const p = _partesDataTexto(v);
  return p ? p.a * 10000 + p.mes * 100 + p.d : null;
}

// Data para gravar na planilha: meio-dia local do dia informado ("aaaa-mm-dd",
// "dd/mm/aaaa" ou Date). Vazio/inválido → null.
function _dataDoForm(v) {
  const n = _diaNum(v);
  return n ? new Date(Math.floor(n / 10000), Math.floor(n / 100) % 100 - 1, n % 100, 12) : null;
}

// Véspera (meio-dia) — DataFim da vigência encerrada por uma nova DataInicio.
function _diaAnterior(v) {
  const d = _dataDoForm(v);
  return d ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12) : null;
}

// "dd/MM/yyyy" do dia exibido (aceita Date ou texto com data); senão `vazio`.
function _fmtDia(v, vazio) {
  const n = _diaNum(v);
  if (!n) return vazio;
  const dois = x => String(x).padStart(2, "0");
  return `${dois(n % 100)}/${dois(Math.floor(n / 100) % 100)}/${Math.floor(n / 10000)}`;
}

// ============================================================
// PONTO DE ENTRADA WEB
// ============================================================
function doGet(e) {
  const html = HtmlService.createHtmlOutputFromFile("Index").getContent()
    .replace("{{VERSAO}}", VERSAO).replace("{{VERSAO_DATA}}", VERSAO_DATA);
  return HtmlService.createHtmlOutput(html)
    .setTitle("Tabela de Preços")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// ============================================================
// SESSÃO — token de sessão por login, validado em todas as
// funções de backend (em vez de confiar no vendedorId enviado
// pelo cliente). Permissões (admin/clientes) são sempre
// reconsultadas em tempo real na aba VENDEDORES a partir do
// vendedorId resolvido pelo token, nunca cacheadas no token —
// revogar acesso na planilha tem efeito imediato.
// ============================================================
const SESSAO_TTL_SEGUNDOS = 6 * 60 * 60; // 6h — máximo permitido pelo CacheService

function _criarSessao(vendedorId) {
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put("sessao_" + token, String(vendedorId), SESSAO_TTL_SEGUNDOS);
  return token;
}

function _validarSessao(token) {
  if (!token) return null;
  return CacheService.getScriptCache().get("sessao_" + token) || null;
}

// Resolve um token para o vendedorId real; lança erro padronizado se inválido/expirado.
function _exigirSessao(token) {
  const vendedorId = _validarSessao(token);
  if (!vendedorId) throw new Error("SESSAO_EXPIRADA");
  return vendedorId;
}

function _buscarVendedor(vendedorId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const aba = ss.getSheetByName(ABA_VENDEDORES);
  if (!aba) return null;
  const dados = aba.getDataRange().getValues();
  for (let i = 1; i < dados.length; i++) {
    if (String(dados[i][0]).trim() !== String(vendedorId).trim()) continue;
    return {
      id: String(dados[i][0]),
      nome: String(dados[i][1] || ""),
      clientes: String(dados[i][3] || "").split("|").map(c => c.trim()).filter(Boolean)
    };
  }
  return null;
}

// ============================================================
// AUTENTICAÇÃO
// ============================================================
// Trava contra tentativa e erro (brute force): após LOGIN_MAX_TENTATIVAS
// senhas erradas para o MESMO código de vendedor, aquele código fica
// bloqueado por LOGIN_BLOQUEIO_SEGUNDOS. O contador vive no CacheService
// (some sozinho após o período de bloqueio, sem inatividade) e é keyed
// pelo ID digitado — assim um ataque só bloqueia o próprio ID alvo, nunca
// derruba o login dos outros vendedores. Um login correto zera o contador.
const LOGIN_MAX_TENTATIVAS = 5;
const LOGIN_BLOQUEIO_SEGUNDOS = 15 * 60; // 15 min

function _chaveTentativas(id) {
  return "login_fail_" + String(id || "").trim().toUpperCase();
}

function login(id, senha) {
  try {
    const cache = CacheService.getScriptCache();
    const chave = _chaveTentativas(id);
    const raw = cache.get(chave);
    const estado = raw ? JSON.parse(raw) : { tentativas: 0, bloqueadoAte: 0 };
    const agora = Date.now();

    // Já bloqueado? Rejeita sem sequer checar a senha.
    if (estado.bloqueadoAte && agora < estado.bloqueadoAte) {
      const min = Math.max(1, Math.ceil((estado.bloqueadoAte - agora) / 60000));
      return { ok: false, erro: `Muitas tentativas. Tente novamente em ${min} min.`, bloqueado: true };
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(ABA_VENDEDORES);
    if (!aba) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const dados = aba.getDataRange().getValues();
    for (let i = 1; i < dados.length; i++) {
      const [vid, nome, vsenha, clientes] = dados[i];
      if (String(vid).trim() === String(id).trim() &&
          String(vsenha).trim() === String(senha).trim()) {
        cache.remove(chave); // login correto → zera a trava
        const clientesPermitidos = String(clientes).split("|").map(c => c.trim()).filter(Boolean);
        const token = _criarSessao(vid);
        _log(nome, "LOGIN", "");
        return { ok: true, token, vendedor: { id: vid, nome, clientes: clientesPermitidos } };
      }
    }

    // Credencial errada → conta a tentativa e, se estourar o limite, bloqueia.
    estado.tentativas = (estado.tentativas || 0) + 1;
    let msg;
    if (estado.tentativas >= LOGIN_MAX_TENTATIVAS) {
      estado.bloqueadoAte = agora + LOGIN_BLOQUEIO_SEGUNDOS * 1000;
      estado.tentativas = 0; // zera o contador; agora vale o bloqueio
      msg = `Muitas tentativas. Acesso bloqueado por ${Math.round(LOGIN_BLOQUEIO_SEGUNDOS / 60)} min.`;
      _log(String(id || "").trim(), "LOGIN_BLOQUEADO", `${LOGIN_MAX_TENTATIVAS} tentativas`);
    } else {
      const restantes = LOGIN_MAX_TENTATIVAS - estado.tentativas;
      msg = `Credenciais inválidas. ${restantes} tentativa(s) restante(s) antes do bloqueio.`;
    }
    cache.put(chave, JSON.stringify(estado), LOGIN_BLOQUEIO_SEGUNDOS);
    return { ok: false, erro: msg };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// LISTAR CLIENTES DISPONÍVEIS PARA O VENDEDOR
// ============================================================
function getClientes(token) {
  try {
    const vendedorId = _exigirSessao(token);
    const vendedor = _buscarVendedor(vendedorId);
    if (!vendedor) return { ok: false, erro: "Vendedor não encontrado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const todasAbas = ss.getSheets().map(s => s.getName());
    const abasCliente = todasAbas.filter(n => n.toUpperCase().endsWith(SUFIXO_CLIENTE));

    const clientesPermitidos = vendedor.clientes;
    if (!clientesPermitidos || clientesPermitidos.length === 0) return { ok: true, clientes: [] };

    // Se lista contém "*", libera todos
    const liberaTudo = clientesPermitidos.includes("*");

    const resultado = abasCliente.filter(nome => {
      if (liberaTudo) return true;
      return clientesPermitidos.some(p => p.toUpperCase() === nome.toUpperCase());
    });

    return { ok: true, clientes: resultado };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// BUSCAR REFERÊNCIAS POR CLIENTE (com filtro de busca e vigência)
// ============================================================
function getReferencias(nomeAba, busca, token) {
  try {
    const vendedorId = _exigirSessao(token);
    return _getReferencias(nomeAba, busca, vendedorId);
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// Versão interna, usada por getReferencias (já validada via token) e por
// chamadas internas do próprio backend (ex.: enviarEmailAtualizacao) que já
// têm um vendedorId resolvido e confiável.
function _getReferencias(nomeAba, busca, vendedorId) {
  try {
    if (!_validarAcesso(vendedorId, nomeAba)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Cliente não encontrado." };

    const dados = aba.getDataRange().getValues();
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const pN = _pN; // parser numérico robusto (aceita "R$ 0,89", "10,50", número puro — ver _pN no topo)

    // Apelidos de conferência aprendidos pelo admin (célula AC1, fora do
    // SCHEMA_CLIENTE — evita colidir com as colunas de custo legadas N/O/P).
    // Formato: entradas "CODIGO=apelido" separadas por "|"; anexados por código
    // da Referencia a cada linha (todas as vigências do mesmo código recebem).
    const aliasMap = {};
    String(aba.getRange("AC1").getValue() || "").split("|").forEach(par => {
      const ig = String(par).indexOf("=");
      if (ig < 1) return;
      const cod = par.slice(0, ig).trim().toUpperCase();
      const ali = par.slice(ig + 1).trim();
      if (cod && ali) (aliasMap[cod] = aliasMap[cod] || []).push(ali);
    });

    const resultado = [];
    for (let i = 1; i < dados.length; i++) {
      const [ref, descricao, preco, dataInicio, dataFim, obs, unidade, medidaBase, precoRS, precoBA, precoCE, precoMG, peso, precoAtivo] = dados[i];
      if (!ref) continue;
      // Código do cliente (coluna Q, fora do SCHEMA_CLIENTE — ver COL_CODIGO_CONF).
      // Número (Sheets converte "1229356") vira texto; data (célula mal digitada)
      // fica de fora — o texto dela geraria códigos sem sentido.
      const codigoCel = dados[i][COL_CODIGO_CONF - 1];
      const codigoConf = (codigoCel == null || codigoCel instanceof Date) ? "" : String(codigoCel).trim();

      const refStr = String(ref).toUpperCase();
      const buscaStr = String(busca || "").toUpperCase().trim();
      if (buscaStr && !refStr.includes(buscaStr)) continue;

      // Validar vigência
      const inicio = dataInicio ? new Date(dataInicio) : null;
      const fim = dataFim ? new Date(dataFim) : null;
      if (inicio) inicio.setHours(0, 0, 0, 0);
      if (fim) fim.setHours(0, 0, 0, 0);

      const vigenteInicio = !inicio || hoje >= inicio;
      const vigenteFim = !fim || hoje <= fim;
      const vigente = vigenteInicio && vigenteFim;

      resultado.push({
        linha: i + 1,
        ref: String(ref),
        descricao: String(descricao || ""),
        preco: pN(preco),
        dataInicio: dataInicio ? Utilities.formatDate(new Date(dataInicio), Session.getScriptTimeZone(), "dd/MM/yyyy") : "",
        dataFim: dataFim ? Utilities.formatDate(new Date(dataFim), Session.getScriptTimeZone(), "dd/MM/yyyy") : "Sem vencimento",
        obs: String(obs || ""),
        unidade: String(unidade || "metros"),
        medidaBase: pN(medidaBase),
        medidaBaseLabel: String(medidaBase || "").trim(),
        precoRS: pN(precoRS),
        precoBA: pN(precoBA),
        precoCE: pN(precoCE),
        precoMG: pN(precoMG),
        peso: String(peso == null ? "" : peso).trim(),
        precoAtivo: pN(precoAtivo) > 0,
        aliasesConf: (aliasMap[String(ref).trim().toUpperCase()] || []).join("|"), // apelidos aprendidos (aba Conferir), anexados por código
        codigoConf, // código do cliente (coluna Q) — a aba Conferir procura o item por ele primeiro
        vigente
      });
    }

    // Itens marcados como "não está na tabela de preço" na conferência (célula AD1,
    // fora do SCHEMA_CLIENTE): tokens de descrição separados por "|". A aba Conferir
    // deixa de sinalizar itens que o admin confirmou não pertencerem a esta tabela.
    const ignoradosConf = String(aba.getRange("AD1").getValue() || "")
      .split("|").map(s => s.trim()).filter(Boolean);

    // Prazo de pagamento do cliente (célula S1, fora do SCHEMA_CLIENTE).
    // Formato simples "90 dias" (DASS/RAMARIM) ou parcelado "60/90 dias"
    // (DILLY, pagamento em parcelas) — extrai todos os números da célula.
    const prazoRaw = String(aba.getRange("S1").getValue() || "").trim();
    const prazoPagamentoDiasTodos = (prazoRaw.match(/\d+/g) || []).map(Number);
    const prazoPagamentoDias = prazoPagamentoDiasTodos.length ? prazoPagamentoDiasTodos[0] : 0;

    // Descontos/acréscimos por estado em % (células T1/U1/V1, fora do SCHEMA_CLIENTE)
    // Positivo = acréscimo, negativo = desconto. Zero/vazio = sem auto-preenchimento.
    // Clientes "preço duplo" usam as MESMAS células com outro papel: o preço base é
    // o RS/CE (coluna I) e T1/U1 guardam a variação % de RS/RS (J) e CE/CE (K)
    // sobre ele; V1 (MG) não é usada.
    const [dBA, dCE, dMG] = aba.getRange("T1:V1").getValues()[0];
    const descontoBA = pN(dBA);
    const descontoCE = pN(dCE);
    const descontoMG = pN(dMG);

    return {
      ok: true, refs: resultado, prazoPagamento: prazoRaw, prazoPagamentoDias, prazoPagamentoDiasTodos,
      descontoBA, descontoCE, descontoMG, ignoradosConf,
      precoDuplo: _ehPrecoDuplo(nomeAba),
      rotulosPreco: _rotulosPrecoCliente(nomeAba)
    };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// SALVAR PRAZO DE PAGAMENTO (célula S1 da aba do cliente)
// ============================================================
function salvarPrazoPagamento(nomeAba, prazo, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, nomeAba)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Cliente não encontrado." };

    // Aceita um número único ("90") ou parcelado ("60/90", pagamento DILLY em
    // parcelas) — extrai todos os números informados, na ordem digitada.
    const diasTodos = String(prazo || "").match(/\d+/g) || [];
    const valor = diasTodos.length ? diasTodos.join("/") + " dias" : "";
    aba.getRange("S1").setValue(valor);

    _log(vendedorId, "SALVAR_PRAZO_PAGAMENTO", nomeAba + " -> " + (valor || "(vazio)"));
    return { ok: true, prazoPagamento: valor, prazoPagamentoDias: diasTodos.length ? parseInt(diasTodos[0], 10) : 0 };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// SALVAR DESCONTOS/ACRÉSCIMOS POR ESTADO (células T1/U1/V1 da aba do cliente)
// Positivo = acréscimo %, negativo = desconto %. Zero/vazio = desabilita auto-fill.
// ============================================================
function salvarDescontosEstado(nomeAba, descontos, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, nomeAba)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Cliente não encontrado." };

    const pct = v => {
      const n = parseFloat(String(v || "").replace(",", "."));
      return isNaN(n) ? 0 : n;
    };

    // Nos clientes "preço duplo" as mesmas células valem com rótulos trocados:
    // T1 = variação RS/RS e U1 = variação CE/CE, % sobre o preço base RS/CE (col I).
    const ba = pct(descontos.ba);
    const ce = pct(descontos.ce);
    const mg = pct(descontos.mg);

    aba.getRange("T1:V1").setValues([[ba !== 0 ? ba : "", ce !== 0 ? ce : "", mg !== 0 ? mg : ""]]);

    _log(vendedorId, "SALVAR_DESCONTOS_ESTADO", nomeAba + " -> BA:" + ba + "% CE:" + ce + "% MG:" + mg + "%");
    return { ok: true, descontoBA: ba, descontoCE: ce, descontoMG: mg };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// APLICAR VARIAÇÃO EM TODA A COLUNA (clientes "preço duplo" — admin)
// Botão "Aplicar em todos" da aba Cadastrar: recalcula o preço de UMA
// coluna (alvo "rsrs" = J/RS/RS ou "cece" = K/CE/CE) para TODOS os itens
// da tabela a partir do preço base RS/CE (coluna I):
//   novo = RS/CE × (1 + percentual/100), arredondado em centavos.
// Percentual positivo = aumento, negativo = redução. Só altera linhas que
// têm base RS/CE > 0 E que já têm preço na coluna alvo — célula vazia
// significa "item sem preço nessa modalidade" e permanece vazia. Também
// grava o percentual na célula de variação (T1 para RS/RS, U1 para CE/CE),
// para o auto-preenchimento dos próximos cadastros usar o mesmo valor.
// ============================================================
function aplicarVariacaoColuna(nomeAba, alvo, percentual, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Apenas administradores podem recalcular a tabela." };
    if (!_ehPrecoDuplo(nomeAba)) return { ok: false, erro: "Disponível apenas para clientes com preço origem/destino." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const config = { rsrs: { col: 10, cel: "T1", rotulo: "RS/RS" }, cece: { col: 11, cel: "U1", rotulo: "CE/CE" } }[alvo];
    if (!config) return { ok: false, erro: "Coluna de preço inválida." };

    const pct = _pN(percentual);
    if (!pct) return { ok: false, erro: "Informe um percentual diferente de zero." };

    const dados = aba.getDataRange().getValues();
    if (dados.length < 2) return { ok: false, erro: "A tabela deste cliente está vazia." };

    const novos = [];
    let alterados = 0;
    for (let i = 1; i < dados.length; i++) {
      const atual = dados[i][config.col - 1];
      const base = _pN(dados[i][8]); // coluna I = preço base RS/CE
      if (!dados[i][0] || base <= 0 || _pN(atual) <= 0) { novos.push([atual]); continue; } // preserva como está
      novos.push([Math.round(base * (1 + pct / 100) * 100) / 100]);
      alterados++;
    }

    aba.getRange(2, config.col, novos.length, 1).setValues(novos);
    aba.getRange(config.cel).setValue(pct);

    _log(vendedorId, "APLICAR_VARIACAO_COLUNA", `${nomeAba} | ${config.rotulo} ${pct}% | ${alterados} item(ns)`);
    return { ok: true, alterados, pct, msg: `${alterados} preço(s) ${config.rotulo} recalculado(s): RS/CE ${pct > 0 ? "+" : ""}${pct}%.` };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// CADASTRAR / EDITAR REFERÊNCIA
// modoConflito (opcional) decide o que fazer quando a MESMA variante
// (Referencia + MedidaBase) já tem linha com vigência sobreposta:
//   - vazio/null  → não grava nada; retorna { ok:false, conflito:true,
//                   conflitos:[...] } para o frontend abrir o modal de decisão;
//   - "atualizar" → encerra a vigência das linhas conflitantes (DataFim = nova
//                   DataInicio − 1 dia) e cadastra a linha nova, que vira o
//                   preço atual automático (mesmo efeito de renovarReferencia);
//                   só vale para cadastro novo, não para edição;
//   - "duplicar"  → cadastra mesmo assim como item repetido deliberado (mesmo
//                   item com observações/descrição diferentes — admin apenas):
//                   grava PrecoAtivo=1 na linha nova E nas conflitantes, para
//                   os dois preços permanecerem ativos (mesmo mecanismo da
//                   ativação manual, ver setPrecoAtivo). Na edição de uma linha
//                   repetida já existente, apenas libera o salvamento (as
//                   marcações de cada linha são preservadas como estão).
// Linhas da mesma referência com MedidaBase DIFERENTE não são conflito: são
// variantes de tamanho legítimas (mesmo critério de refVarianteKey /
// confEscolherVigencia no frontend) e coexistem vigentes normalmente.
// ============================================================
function salvarReferencia(nomeAba, dados, token, linhaEdicao, modoConflito) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, nomeAba)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const { ref, descricao, preco, dataInicio, dataFim, obs, unidade, medidaBase, precoRS, precoBA, precoCE, precoMG, peso } = dados;
    const pN = _pN; // parser numérico robusto (aceita "R$ 0,89", "10,50", número puro — ver _pN no topo)

    if (!ref || !dataInicio) return { ok: false, erro: "Referência e data de início são obrigatórios." };
    if (unidade !== "kg" && (!medidaBase || pN(medidaBase) <= 0)) return { ok: false, erro: "Informe a medida base (valor maior que zero)." };

    const dInicio = _dataDoForm(dataInicio);
    const dFim = dataFim ? _dataDoForm(dataFim) : null;
    if (!dInicio) return { ok: false, erro: "Data de início inválida." };
    if (dataFim && !dFim) return { ok: false, erro: "Data de fim inválida." };

    if (dFim && _diaNum(dFim) < _diaNum(dInicio)) return { ok: false, erro: "Data de fim não pode ser anterior à data de início." };

    // Verificar sobreposição de datas para a mesma variante (Referencia + MedidaBase
    // + Descricao — mesma referência com descrição diferente é item distinto e
    // coexiste ativo, ex: DILLY M16063 "ponto trabalhado" x "com ponteira
    // personalizada"; regra igual para todo cliente, não só "preço duplo")
    const fmtData = _fmtDia;
    const todasLinhas = aba.getDataRange().getValues();
    const conflitos = [];
    for (let i = 1; i < todasLinhas.length; i++) {
      if (linhaEdicao && (i + 1) === linhaEdicao) continue; // pula linha sendo editada
      const [rRef, rDesc, , rInicio, rFim, rObs, , rMedida] = todasLinhas[i];
      if (String(rRef).toUpperCase().trim() !== String(ref).toUpperCase().trim()) continue;
      if (pN(rMedida) !== pN(medidaBase)) continue; // outra variante de tamanho — coexiste, não conflita
      if (String(rDesc || "").trim().toUpperCase() !== String(descricao || "").trim().toUpperCase()) continue; // descrição diferente — item distinto, coexiste

      // Data ilegível na planilha (texto sem data): fica de fora, como antes.
      if ((rInicio && !_diaNum(rInicio)) || (rFim && !_diaNum(rFim))) continue;

      if (_datasSeOverlapam(dInicio, dFim, rInicio || null, rFim || null)) {
        conflitos.push({
          linha: i + 1,
          ref: String(rRef),
          descricao: String(rDesc || ""),
          obs: String(rObs || ""),
          dataInicio: fmtData(rInicio, ""),
          dataFim: fmtData(rFim, "Sem vencimento"),
          _inicioNum: _diaNum(rInicio),
          _codigo: todasLinhas[i][COL_CODIGO_CONF - 1] // código do cliente (coluna Q)
        });
      }
    }

    let duplicarNovo = false;
    if (conflitos.length) {
      if (modoConflito === "atualizar") {
        if (linhaEdicao) return { ok: false, erro: "Atualizar preço não se aplica à edição de linha — cadastre como nova referência." };
        if (conflitos.some(c => c._inicioNum && c._inicioNum >= _diaNum(dInicio)))
          return { ok: false, erro: "Já existe registro com data de início igual ou posterior à nova. Ajuste as datas ou cadastre como item repetido." };
        // Encerra a vigência das linhas antigas: DataFim = nova DataInicio − 1 dia
        const dataFimAntiga = _diaAnterior(dInicio);
        conflitos.forEach(c => {
          const cel = aba.getRange(c.linha, 5);
          cel.setValue(dataFimAntiga);
          cel.setNumberFormat("dd/MM/yyyy");
        });
      } else if (modoConflito === "duplicar") {
        if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Apenas administradores podem cadastrar item repetido." };
        duplicarNovo = !linhaEdicao;
      } else {
        return {
          ok: false,
          conflito: true,
          erro: `Conflito de vigência com registro existente na linha ${conflitos[0].linha}.`,
          conflitos: conflitos.map(c => ({ linha: c.linha, ref: c.ref, descricao: c.descricao, obs: c.obs, dataInicio: c.dataInicio, dataFim: c.dataFim }))
        };
      }
    }

    // Coluna PrecoAtivo: na edição preserva a marcação manual já existente na
    // linha; cadastro novo começa sem marcação — exceto item repetido deliberado
    // (duplicarNovo), que já nasce marcado para permanecer ativo junto com a
    // linha antiga mesmo quando a data da outra for mais recente.
    const colPrecoAtivo = SCHEMA_CLIENTE.findIndex(c => c.nome === "PrecoAtivo") + 1;
    const precoAtivoExistente = linhaEdicao ? aba.getRange(linhaEdicao, colPrecoAtivo).getValue() : (duplicarNovo ? 1 : "");

    const linha = [
      ref.toUpperCase().trim(),
      descricao || "",
      pN(preco),
      dInicio,
      dFim || "",
      obs || "",
      unidade || "metros",
      pN(medidaBase),
      pN(precoRS),
      pN(precoBA),
      pN(precoCE),
      pN(precoMG),
      String(peso == null ? "" : peso).trim().slice(0, 200),
      precoAtivoExistente || ""
    ];

    if (linhaEdicao) {
      aba.getRange(linhaEdicao, 1, 1, SCHEMA_CLIENTE.length).setValues([linha]);
    } else {
      aba.appendRow(linha);
    }
    const linhaGravada = linhaEdicao || aba.getLastRow();
    // Formato de data em DataInicio/DataFim (sem ele a linha nova aparecia como
    // "24/11/2026 21:00:00" e, agora, mostraria a hora do meio-dia).
    aba.getRange(linhaGravada, 4, 1, 2).setNumberFormat("dd/MM/yyyy");

    // Código do cliente (coluna Q): a linha nova do "Atualizar preço" herda o da
    // vigência encerrada mais recente que tiver — é o mesmo item (Referencia +
    // MedidaBase + Descricao). copyTo leva também o formato (texto preserva zeros
    // à esquerda). Na edição a Q nem é tocada (a linha gravada vai só de A a N).
    if (!linhaEdicao && modoConflito === "atualizar" && conflitos.length) {
      const comCodigo = conflitos
        .filter(c => c._codigo != null && !(c._codigo instanceof Date) && String(c._codigo).trim() !== "")
        .sort((a, b) => (b._inicioNum || 0) - (a._inicioNum || 0))[0];
      if (comCodigo) aba.getRange(comCodigo.linha, COL_CODIGO_CONF).copyTo(aba.getRange(linhaGravada, COL_CODIGO_CONF));
    }

    // Item repetido deliberado: marca também as linhas conflitantes, para que o
    // preço antigo continue ativo mesmo com a linha nova tendo data mais recente.
    if (duplicarNovo) conflitos.forEach(c => aba.getRange(c.linha, colPrecoAtivo).setValue(1));

    const acao = linhaEdicao ? "EDITAR"
      : duplicarNovo ? "CADASTRAR_DUPLICADO"
      : (modoConflito === "atualizar" && conflitos.length) ? "ATUALIZAR_PRECO"
      : "CADASTRAR";
    _log(vendedorId, acao, `${nomeAba} | ${ref}`);
    return { ok: true, duplicado: duplicarNovo, vigenciasEncerradas: (!linhaEdicao && modoConflito === "atualizar") ? conflitos.length : 0 };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// RENOVAR REFERÊNCIA — fecha período atual e abre novo
// ============================================================
function renovarReferencia(nomeAba, linhaOrigem, dados, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, nomeAba)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const pN = _pN; // parser numérico robusto (aceita "R$ 0,89", "10,50", número puro — ver _pN no topo)
    const { preco, precoRS, precoBA, precoCE, precoMG, dataInicio, dataFim } = dados;

    if (!dataInicio) return { ok: false, erro: "Data de início é obrigatória." };
    if (!pN(precoRS) && !pN(precoBA) && !pN(precoCE) && !pN(precoMG))
      return { ok: false, erro: "Informe pelo menos um preço por estado." };

    const novaDataInicio = _dataDoForm(dataInicio);
    const novaDataFim = dataFim ? _dataDoForm(dataFim) : null;
    if (!novaDataInicio) return { ok: false, erro: "Data de início inválida." };
    if (dataFim && !novaDataFim) return { ok: false, erro: "Data de fim inválida." };
    if (novaDataFim && _diaNum(novaDataFim) < _diaNum(novaDataInicio))
      return { ok: false, erro: "Data de fim não pode ser anterior à data de início." };

    // Lê a linha existente para copiar dados base (até a coluna Q, para saber se
    // há código do cliente a copiar — ver COL_CODIGO_CONF)
    const linha = Number(linhaOrigem);
    const rowData = aba.getRange(linha, 1, 1, Math.min(COL_CODIGO_CONF, aba.getMaxColumns())).getValues()[0];

    // Fecha período atual: DataFim = novaDataInicio − 1 dia
    const dataFimAntiga = _diaAnterior(novaDataInicio);
    const celFim = aba.getRange(linha, 5);
    celFim.setValue(dataFimAntiga);
    celFim.setNumberFormat("dd/MM/yyyy");

    // Nova linha: mesmos dados base + novos preços/datas
    const novaLinha = [
      rowData[0],                        // ref
      rowData[1],                        // descricao
      pN(preco),                         // preco
      novaDataInicio,                    // dataInicio
      novaDataFim || "",                 // dataFim
      rowData[5],                        // obs
      rowData[6],                        // unidade
      rowData[7],                        // medidaBase
      pN(precoRS),
      pN(precoBA),
      pN(precoCE),
      pN(precoMG),
      rowData[12] || "",                 // peso (copiado)
      "",                                // PrecoAtivo: marcação manual não é herdada — a nova vigência já é o preço atual automático
    ];

    aba.appendRow(novaLinha);
    const ultimaLinha = aba.getLastRow();
    aba.getRange(ultimaLinha, 4, 1, 2).setNumberFormat("dd/MM/yyyy");
    // Código do cliente (coluna Q) acompanha o item na nova vigência. copyTo leva
    // também o formato (texto preserva zeros à esquerda).
    if (String(rowData[COL_CODIGO_CONF - 1] == null ? "" : rowData[COL_CODIGO_CONF - 1]).trim() !== "")
      aba.getRange(linha, COL_CODIGO_CONF).copyTo(aba.getRange(ultimaLinha, COL_CODIGO_CONF));

    _log(vendedorId, "RENOVAR", `${nomeAba} | ${rowData[0]} | L${linha}→L${ultimaLinha}`);
    return { ok: true };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// ATIVAR/DESATIVAR PREÇO MANUALMENTE (coluna PrecoAtivo — admin)
// Marca uma linha específica como "preço atual" independente da regra
// automática (data mais nova por referência+medida). Usado nas tabelas
// legadas onde a mesma referência tem itens distintos que só a descrição
// separa (ex: M15055 48f × 48fu.pol.) — o admin força o segundo preço a
// permanecer ativo para consulta. Só afeta linhas vigentes: a marcação em
// linha fora de vigência é ignorada pelo frontend.
// ============================================================
function setPrecoAtivo(nomeAba, linhaAlvo, ativo, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Apenas administradores podem ativar/desativar preços." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const linha = Number(linhaAlvo);
    if (!linha || linha < 2 || linha > aba.getLastRow()) return { ok: false, erro: "Linha inválida." };

    const colPrecoAtivo = SCHEMA_CLIENTE.findIndex(c => c.nome === "PrecoAtivo") + 1;
    aba.getRange(linha, colPrecoAtivo).setValue(ativo ? 1 : "");

    const ref = aba.getRange(linha, 1).getValue();
    _log(vendedorId, ativo ? "ATIVAR_PRECO" : "DESATIVAR_PRECO", `${nomeAba} | ${ref} | L${linha}`);
    return { ok: true };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// CONFERÊNCIA: ENSINAR ASSOCIAÇÃO DE ITEM (admin)
// Grava um "apelido" na célula AC1 (mapa "CODIGO=apelido", fora do SCHEMA_CLIENTE):
// um texto/código que aparece no pedido do cliente e passa a casar com a
// referência escolhida na aba "Conferir" (mesmo mecanismo dos aliases "ant."
// legados). Só admin (coluna D = "*") pode ensinar, para não poluir o cadastro.
// ============================================================
function salvarAliasConf(nomeAba, linhaAlvo, alias, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Apenas administradores podem ensinar itens." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const linha = Number(linhaAlvo);
    if (!linha || linha < 2 || linha > aba.getLastRow()) return { ok: false, erro: "Linha inválida." };
    const refCode = String(aba.getRange(linha, 1).getValue() || "").trim();
    if (!refCode) return { ok: false, erro: "Referência inválida." };

    const novo = String(alias || "").replace(/[|=]/g, " ").replace(/\s+/g, " ").trim();
    if (novo.length < 2) return { ok: false, erro: "Apelido muito curto." };

    // Apelidos ficam na célula AC1 (fora do SCHEMA_CLIENTE — evita as colunas de
    // custo legadas N/O/P), como entradas "CODIGO=apelido" separadas por "|".
    const cel = aba.getRange("AC1");
    const atuais = String(cel.getValue() || "").split("|").map(s => s.trim()).filter(Boolean);
    const entrada = refCode.toUpperCase() + "=" + novo;
    const jaExiste = atuais.some(a => a.toUpperCase() === entrada.toUpperCase());
    if (!jaExiste) atuais.push(entrada);
    cel.setValue(atuais.join("|"));

    _log(vendedorId, "ENSINAR_ALIAS", `${nomeAba} | ${refCode} | "${novo}"`);
    return { ok: true };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// Marca um item como "não pertence a esta tabela de preço" (célula AD1, fora do
// SCHEMA_CLIENTE): a aba Conferir deixa de sinalizar itens cujo texto do pedido
// casa com um desses tokens. Só admin.
function salvarIgnoradoConf(nomeAba, chave, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Apenas administradores podem marcar itens fora da tabela." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(nomeAba);
    if (!aba) return { ok: false, erro: "Aba do cliente não encontrada." };

    const nova = String(chave || "").replace(/\|/g, " ").replace(/\s+/g, " ").trim();
    if (nova.length < 2) return { ok: false, erro: "Descrição muito curta." };

    // Itens ignorados ficam na célula AD1 (fora do SCHEMA_CLIENTE), separados por "|".
    const cel = aba.getRange("AD1");
    const atuais = String(cel.getValue() || "").split("|").map(s => s.trim()).filter(Boolean);
    const jaExiste = atuais.some(a => a.toUpperCase() === nova.toUpperCase());
    if (!jaExiste) atuais.push(nova);
    cel.setValue(atuais.join("|"));

    _log(vendedorId, "IGNORAR_CONF", `${nomeAba} | "${nova}"`);
    return { ok: true, ignorados: atuais };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// CONFERÊNCIA: ENVIAR ITEM NÃO IDENTIFICADO PARA ANÁLISE
// Fluxo à parte da "Comunicar a direção" (que pede cadastro de item/preço):
// aqui o vendedor manda o item + o arquivo do pedido para que um admin (*)
// abra, teste e ENSINE o sistema a associar aquele item. Anexa o arquivo
// original (PDF ou texto .dkn/.dke/.htm — usa dados.mime).
// ============================================================
function enviarItemAnalise(dados, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, dados.cliente)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const abaV = ss.getSheetByName(ABA_VENDEDORES);
    if (!abaV) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const dadosV = abaV.getDataRange().getValues();
    let remetenteNome = "Vendedor", remetenteEmail = "";
    const admins = [];
    for (let i = 1; i < dadosV.length; i++) {
      if (!dadosV[i][0]) continue;
      const id = String(dadosV[i][0]).trim();
      const nome = String(dadosV[i][1] || "");
      const email = String(dadosV[i][4] || "").trim();
      const clientes = String(dadosV[i][3] || "").split("|").map(c => c.trim());
      if (id === String(vendedorId).trim()) { remetenteNome = nome || remetenteNome; remetenteEmail = email; }
      if (clientes.includes("*") && email && email.includes("@")) admins.push({ nome, email });
    }
    if (admins.length === 0) return { ok: false, erro: "Nenhum administrador com email cadastrado." };

    const escH = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const nomeCliente = String(dados.cliente || "").replace(/ CLIENTE$/i, "");
    const arquivo = escH(String(dados.arquivo || ""));
    const ordem = escH(String(dados.ordem || ""));
    const emissao = escH(String(dados.emissao || ""));
    const modalidade = escH(String(dados.modalidade || dados.uf || ""));
    const trecho = escH(String(dados.trecho || "")).replace(/\n/g, "<br>");
    const hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy");

    const attachments = [];
    let notaAnexo = "";
    if (dados.pdfBase64) {
      try {
        const mime = String(dados.mime || "application/pdf");
        const blob = Utilities.newBlob(Utilities.base64Decode(dados.pdfBase64), mime, dados.arquivo || "pedido");
        attachments.push(blob);
        notaAnexo = `<div style="font-size:12px;color:#555;margin-top:14px">&#x1F4CE; Arquivo do pedido em anexo (${arquivo}) — abra na aba "Conferir" para testar e ensinar a associação.</div>`;
      } catch (e) { notaAnexo = ""; }
    } else if (dados.pdfOmitido) {
      notaAnexo = `<div style="font-size:12px;color:#a00;margin-top:14px">&#x26A0; Arquivo não anexado (${dados.pdfOmitido === "tamanho" ? "arquivo muito grande" : "indisponível"}). Peça o arquivo ao vendedor.</div>`;
    }

    const html =
      `<div style="font-family:Arial,sans-serif;max-width:640px;color:#222">
        <h2 style="color:#0d6efd;margin:0 0 4px">&#x1F393; Item não identificado — para análise/ensino</h2>
        <div style="font-size:13px;color:#555;margin-bottom:14px">Cliente <b>${escH(nomeCliente)}</b> &middot; enviado por <b>${escH(remetenteNome)}</b> em ${hoje}</div>
        <p style="font-size:14px">O sistema não conseguiu associar este item do pedido a nenhuma referência da tabela. Abra o arquivo em anexo na aba <b>Conferir</b>, teste e use <b>Identificar / ensinar</b> para vincular o apelido à referência correta (ou marque como fora da tabela).</p>
        <table style="border-collapse:collapse;font-size:14px;margin-top:8px">
          <tr><td style="padding:4px 10px;color:#555">Arquivo</td><td style="padding:4px 10px"><b>${arquivo}</b></td></tr>
          <tr><td style="padding:4px 10px;color:#555">OC / Emissão</td><td style="padding:4px 10px">${ordem || "—"} &middot; ${emissao || "—"}</td></tr>
          <tr><td style="padding:4px 10px;color:#555">Modalidade</td><td style="padding:4px 10px">${modalidade || "—"}</td></tr>
        </table>
        <div style="margin-top:12px;font-size:13px;color:#555">Trecho do pedido:</div>
        <div style="font-family:monospace;font-size:12px;background:#f5f5f5;padding:10px;border-radius:6px;white-space:pre-wrap">${trecho}</div>
        ${notaAnexo}
      </div>`;

    const destinatarios = admins.map(a => a.email).join(",");
    const opcoesEmail = {
      to: destinatarios,
      subject: `[Marfim] Item não identificado para análise — ${nomeCliente}${ordem ? " (OC " + ordem + ")" : ""}`,
      htmlBody: html
    };
    if (remetenteEmail && remetenteEmail.includes("@")) opcoesEmail.replyTo = remetenteEmail;
    if (attachments.length) opcoesEmail.attachments = attachments;
    MailApp.sendEmail(opcoesEmail);

    _log(vendedorId, "ENVIAR_ANALISE", `${dados.cliente} | ${dados.arquivo} | OC ${dados.ordem || "-"} -> ${destinatarios}`);
    return { ok: true, msg: `Item enviado para análise (${admins.length} administrador(es)).${remetenteEmail ? "" : " Atenção: seu cadastro não tem email — a resposta não poderá vir direto para você."}` };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// ADMIN: CRIAR NOVO CLIENTE (nova aba na planilha)
// ============================================================
function criarCliente(nome, token, prazoPagamento) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Sem permissão." };

    const nomeLimpo = String(nome || "").trim();
    if (!nomeLimpo) return { ok: false, erro: "Informe o nome do cliente." };

    // Nomes de abas no Google Sheets não podem ter: \ / ? * [ ] : < > e nem passar de 100 chars
    if (/[\\\/\?\*\[\]\:\<\>]/.test(nomeLimpo)) return { ok: false, erro: "Nome contém caracteres inválidos (\\  /  ?  *  [  ]  :  <  >)." };
    if (nomeLimpo.length > 90) return { ok: false, erro: "Nome muito longo (máximo 90 caracteres)." };

    const nomeAba = nomeLimpo.toUpperCase() + SUFIXO_CLIENTE;

    // getSheetByName é case-sensitive no GAS — varrer todas as abas para comparação segura
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const jaExiste = ss.getSheets().some(s => s.getName().toUpperCase() === nomeAba.toUpperCase());
    if (jaExiste) return { ok: false, erro: `Cliente "${nomeAba}" já existe.` };

    const aba = ss.insertSheet(nomeAba);

    // Cabeçalho conforme SCHEMA_CLIENTE
    const headers = SCHEMA_CLIENTE.map(c => c.nome);
    aba.appendRow(headers);
    aba.getRange(1, 1, 1, headers.length)
       .setFontWeight("bold")
       .setBackground("#0d0f14")
       .setFontColor("#e8a020");
    SCHEMA_CLIENTE.forEach((c, i) => aba.setColumnWidth(i + 1, c.largura));
    aba.getRange(2, 4, 500, 2).setNumberFormat("dd/MM/yyyy");

    // Prazo de pagamento (dias) — salvo na célula S1, fora do SCHEMA_CLIENTE.
    // Aceita um número único ("90") ou parcelado ("60/90", pagamento em parcelas).
    const diasPrazoTodos = String(prazoPagamento || "").match(/\d+/g) || [];
    if (diasPrazoTodos.length) aba.getRange("S1").setValue(diasPrazoTodos.join("/") + " dias");

    _log(vendedorId, "CRIAR_CLIENTE", nomeAba);
    return { ok: true, nomeAba };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// CALCULAR PREÇO PROPORCIONAL
// ============================================================
function calcularPreco(preco, metros) {
  try {
    const p = Number(String(preco).replace(",", "."));
    const m = Number(String(metros).replace(",", "."));
    if (isNaN(p) || isNaN(m) || m <= 0) return { ok: false, erro: "Valores inválidos." };
    return { ok: true, total: (p * m).toFixed(2) };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// ADMIN: LISTAR VENDEDORES
// ============================================================
function getVendedores(token) {
  try {
    const vendedorId = _exigirSessao(token);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(ABA_VENDEDORES);
    if (!aba) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Sem permissão." };

    const dados = aba.getDataRange().getValues();
    const lista = [];
    for (let i = 1; i < dados.length; i++) {
      if (!dados[i][0]) continue;
      lista.push({
        id:       String(dados[i][0] || ""),
        nome:     String(dados[i][1] || ""),
        senha:    String(dados[i][2] || ""),
        clientes: String(dados[i][3] || ""),
        email:    String(dados[i][4] || ""),
        linha:    i + 1
      });
    }
    return { ok: true, vendedores: lista };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// ADMIN: SALVAR VENDEDOR  (coluna E = email)
// ============================================================
function salvarVendedor(token, dados, linhaEdicao) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Sem permissão." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const aba = ss.getSheetByName(ABA_VENDEDORES);
    if (!aba) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const linha = [dados.id, dados.nome, dados.senha, dados.clientes, dados.email || ""];

    if (linhaEdicao) {
      aba.getRange(linhaEdicao, 1, 1, 5).setValues([linha]);
    } else {
      aba.appendRow(linha);
    }

    return { ok: true };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// ADMIN: ENVIAR EMAIL DE ATUALIZAÇÃO DE PREÇOS
// ============================================================
// Texto do campo Peso para emails: vazio/zero → ""; número puro → "25g"; texto livre → como digitado. Já escapado para HTML.
function _pesoEmailHtml(peso) {
  const t = String(peso == null ? "" : peso).trim();
  if (!t || /^0*([.,]0*)?$/.test(t)) return "";
  const txt = /^\d+([.,]\d+)?$/.test(t) ? t + "g" : t;
  return txt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function enviarEmailAtualizacao(nomeAba, token) {
  try {
    const vendedorIdRemetente = _exigirSessao(token);
    if (!_ehAdmin(vendedorIdRemetente)) return { ok: false, erro: "Sem permissão." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const abaV = ss.getSheetByName(ABA_VENDEDORES);
    if (!abaV) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    // Buscar referências vigentes do cliente para montar o email
    const resRefs = _getReferencias(nomeAba, "", vendedorIdRemetente);
    if (!resRefs.ok) return { ok: false, erro: resRefs.erro };
    const refs = resRefs.refs;

    // Identificar vendedores com acesso ao cliente e com email cadastrado
    const dadosV = abaV.getDataRange().getValues();
    const destinatarios = [];
    const semEmail = [];

    for (let i = 1; i < dadosV.length; i++) {
      if (!dadosV[i][0]) continue;
      const clientes = String(dadosV[i][3] || "").split("|").map(c => c.trim().toUpperCase());
      const temAcesso = clientes.includes("*") || clientes.includes(nomeAba.toUpperCase());
      if (!temAcesso) continue;

      const email = String(dadosV[i][4] || "").trim();
      const nome  = String(dadosV[i][1] || "");
      if (email && email.includes("@")) {
        destinatarios.push({ nome, email });
      } else {
        semEmail.push(nome);
      }
    }

    if (destinatarios.length === 0) {
      return { ok: false, erro: "Nenhum vendedor com email cadastrado para este cliente.", semEmail };
    }

    const nomeCliente = nomeAba.replace(/ CLIENTE$/i, "");
    const hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy");

    // Montar linhas da tabela — apenas vigentes no email
    const vigentes = refs.filter(r => r.vigente);
    const fmtBRL = v => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    // Cliente "preço duplo": rótulos origem/destino nas colunas I/J/K; MG não é usada.
    const duploEmail = _ehPrecoDuplo(nomeAba);
    const rotCliEmail = _rotulosPrecoCliente(nomeAba); // rótulos próprios (ex.: BIBI)
    const linhasTabela = vigentes.map(r => {
      const unidLabel = r.unidade === "pares" ? "par" : r.unidade === "pecas" ? "peça" : r.unidade === "kg" ? "kg" : "metro";
      const medLabel = r.medidaBase > 0 ? ` (${r.medidaBase}${r.unidade === "metros" ? "mm" : "cm"})` : "";
      const estados = (duploEmail
        ? [["RS/CE", r.precoRS], ["RS/RS", r.precoBA], ["CE/CE", r.precoCE]]
        : rotCliEmail
          ? [[rotCliEmail[0], r.precoRS], [rotCliEmail[1], r.precoBA], [rotCliEmail[2], r.precoCE], [rotCliEmail[3], r.precoMG]]
          : [["RS", r.precoRS], ["BA", r.precoBA], ["CE", r.precoCE], ["MG", r.precoMG]])
        .filter(([, p]) => p > 0)
        .map(([uf, p]) => `<span style="background:#f5f5f5;border-radius:4px;padding:1px 6px;font-size:11px">${uf}: ${fmtBRL(p)}</span>`)
        .join(" ");
      return `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;font-weight:600">${r.ref}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#555">${r.descricao || "–"}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;text-align:right;font-weight:700;color:#c07010">
          ${fmtBRL(r.preco)}
          <div style="font-size:10px;color:#999;font-weight:400">por ${unidLabel}${medLabel}</div>
          ${estados ? `<div style="margin-top:4px;text-align:left">${estados}</div>` : ""}
        </td>
        <td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;text-align:center;font-size:12px;color:#888">
          ${r.dataInicio || "–"} → ${r.dataFim}
        </td>
        <td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;font-size:12px;color:#777">${_pesoEmailHtml(r.peso) ? `<div><strong>Peso:</strong> ${_pesoEmailHtml(r.peso)}</div>` : ""}${r.obs || ""}</td>
      </tr>`;
    }).join("");

    const erros = [];
    let enviados = 0;

    for (const dest of destinatarios) {
      const corpoHtml = `
      <div style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;color:#222">
        <div style="background:#0d0f14;padding:20px 24px;border-radius:8px 8px 0 0;display:flex;align-items:center;justify-content:space-between">
          <img src="https://i.ibb.co/FGGjdsM/LOGO-MARFIM.jpg" style="height:44px;width:auto">
          <div style="color:#e8a020;font-size:13px;text-align:right">Atualização de Tabela de Preços<br><span style="color:#8890a8;font-size:11px">${hoje}</span></div>
        </div>
        <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;padding:24px;border-radius:0 0 8px 8px">
          <p style="margin-bottom:6px">Olá, <strong>${dest.nome}</strong>.</p>
          <p style="margin-bottom:20px;color:#555">A tabela de preços do cliente <strong>${nomeCliente}</strong> foi atualizada. Confira abaixo os preços vigentes:</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px">
            <thead>
              <tr style="background:#f9f9f9">
                <th style="padding:10px 12px;text-align:left;color:#888;font-size:11px;text-transform:uppercase;border-bottom:2px solid #e5e7eb">Referência</th>
                <th style="padding:10px 12px;text-align:left;color:#888;font-size:11px;text-transform:uppercase;border-bottom:2px solid #e5e7eb">Descrição</th>
                <th style="padding:10px 12px;text-align:right;color:#888;font-size:11px;text-transform:uppercase;border-bottom:2px solid #e5e7eb">Preço Base</th>
                <th style="padding:10px 12px;text-align:center;color:#888;font-size:11px;text-transform:uppercase;border-bottom:2px solid #e5e7eb">Vigência</th>
                <th style="padding:10px 12px;text-align:left;color:#888;font-size:11px;text-transform:uppercase;border-bottom:2px solid #e5e7eb">Obs</th>
              </tr>
            </thead>
            <tbody>${linhasTabela}</tbody>
          </table>
          ${vigentes.length === 0 ? '<p style="color:#999;text-align:center;padding:20px">Nenhum preço vigente no momento.</p>' : ""}
          <p style="margin-top:24px;font-size:12px;color:#aaa">Este é um email automático gerado pelo sistema de tabela de preços Marfim. Não responda a este email.</p>
        </div>
      </div>`;

      try {
        MailApp.sendEmail({
          to: dest.email,
          replyTo: "marco@marfim.ind.br",
          subject: `[Marfim] Atualização de preços — ${nomeCliente}`,
          htmlBody: corpoHtml
        });
        enviados++;
        _log(vendedorIdRemetente, "EMAIL", `${nomeAba} → ${dest.email}`);
      } catch (e) {
        erros.push(`${dest.nome} (${dest.email}): ${e.message}`);
      }
    }

    return {
      ok: true,
      enviados,
      semEmail,
      erros,
      msg: `${enviados} email(s) enviado(s).${semEmail.length ? " Sem email: " + semEmail.join(", ") + "." : ""}${erros.length ? " Falhas: " + erros.join("; ") : ""}`
    };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// NOTIFICAR VENDEDORES — email sobre UMA referência específica
// ============================================================
function enviarEmailReferencia(nomeAba, refDados, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Sem permissão." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const abaV = ss.getSheetByName(ABA_VENDEDORES);
    if (!abaV) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const dadosV = abaV.getDataRange().getValues();
    const destinatarios = [];
    const semEmail = [];

    for (let i = 1; i < dadosV.length; i++) {
      if (!dadosV[i][0]) continue;
      const clientes = String(dadosV[i][3] || "").split("|").map(c => c.trim().toUpperCase());
      const temAcesso = clientes.includes("*") || clientes.includes(nomeAba.toUpperCase());
      if (!temAcesso) continue;
      const email = String(dadosV[i][4] || "").trim();
      const nome  = String(dadosV[i][1] || "");
      if (email && email.includes("@")) destinatarios.push({ nome, email });
      else semEmail.push(nome);
    }

    if (destinatarios.length === 0) {
      return { ok: false, erro: "Nenhum vendedor com email cadastrado para este cliente.", semEmail };
    }

    const pN = _pN; // parser numérico robusto (aceita "R$ 0,89", "10,50", número puro — ver _pN no topo)
    const escH = s => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    const nomeCliente = nomeAba.replace(/ CLIENTE$/i, "");
    const hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy");
    const fmtBRL = v => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    const ref        = escH(String(refDados.ref || ""));
    const descricao  = escH(String(refDados.descricao || ""));
    const unidade    = String(refDados.unidade || "metros");
    const medidaBase = pN(refDados.medidaBase);
    const precoBase  = pN(refDados.preco);
    const precoRS    = pN(refDados.precoRS);
    const precoBA    = pN(refDados.precoBA);
    const precoCE    = pN(refDados.precoCE);
    const precoMG    = pN(refDados.precoMG);
    const dataInicio = escH(String(refDados.dataInicio || "–"));
    const dataFim    = escH(String(refDados.dataFim || "Sem vencimento"));
    const obs        = escH(String(refDados.obs || ""));
    const pesoHtml   = _pesoEmailHtml(refDados.peso);

    const unidLabel  = unidade === "pares" ? "par" : unidade === "pecas" ? "peça" : unidade === "kg" ? "kg" : "metro";
    const medSufixo  = unidade === "metros" ? "mm" : "cm";
    const medLabel   = medidaBase > 0 ? ` (base: ${medidaBase}${medSufixo})` : "";

    // Cliente "preço duplo": rótulos origem/destino (I=RS/CE, J=RS/RS, K=CE/CE); MG não é usada.
    const rotCliItem = _rotulosPrecoCliente(nomeAba); // rótulos próprios (ex.: BIBI)
    const estadosCells = (_ehPrecoDuplo(nomeAba)
      ? [["RS/CE", precoRS], ["RS/RS", precoBA], ["CE/CE", precoCE]]
      : rotCliItem
        ? [[rotCliItem[0], precoRS], [rotCliItem[1], precoBA], [rotCliItem[2], precoCE], [rotCliItem[3], precoMG]]
        : [["RS", precoRS], ["BA", precoBA], ["CE", precoCE], ["MG", precoMG]])
      .filter(([, p]) => p > 0)
      .map(([uf, p]) => `<td style="padding:10px 14px;text-align:center;border-right:1px solid #e5e7eb">
          <div style="font-size:10px;font-weight:700;color:#888;letter-spacing:.08em;margin-bottom:4px">${uf}</div>
          <div style="font-size:15px;font-weight:700;color:#0d0f14">${fmtBRL(p)}</div>
        </td>`)
      .join("");

    const erros = [];
    let enviados = 0;

    for (const dest of destinatarios) {
      const corpoHtml = `
      <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#222">
        <div style="background:#0d0f14;padding:20px 24px;border-radius:8px 8px 0 0">
          <table width="100%" cellpadding="0" cellspacing="0"><tr>
            <td><img src="https://i.ibb.co/FGGjdsM/LOGO-MARFIM.jpg" style="height:44px;width:auto"></td>
            <td align="right" style="color:#e8a020;font-size:13px">
              Atualização de Preço<br><span style="color:#8890a8;font-size:11px">${hoje}</span>
            </td>
          </tr></table>
        </div>
        <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;padding:24px 28px;border-radius:0 0 8px 8px">
          <p style="margin:0 0 6px 0">Olá, <strong>${escH(dest.nome)}</strong>.</p>
          <p style="margin:0 0 20px 0;color:#555">
            O preço da referência abaixo foi atualizado para o cliente <strong>${escH(nomeCliente)}</strong>:
          </p>
          <div style="background:#f8f9fa;border:1px solid #e5e7eb;border-left:4px solid #e8a020;border-radius:6px;padding:18px 20px;margin-bottom:20px">
            <div style="font-size:20px;font-weight:700;color:#0d0f14;margin-bottom:${descricao ? "4px" : "12px"}">${ref}</div>
            ${descricao ? `<div style="font-size:13px;color:#666;margin-bottom:12px">${descricao}</div>` : ""}
            <div style="margin-bottom:${estadosCells ? "14px" : "0"}">
              <span style="font-size:22px;font-weight:700;color:#c07010">${fmtBRL(precoBase || precoRS)}</span>
              <span style="font-size:12px;color:#888;margin-left:6px">por ${unidLabel}${medLabel}</span>
            </div>
            ${estadosCells ? `
            <div style="background:#fff;border:1px solid #e5e7eb;border-radius:4px;overflow:hidden;margin-bottom:14px">
              <div style="padding:6px 14px;background:#f0f0f0;font-size:10px;font-weight:700;color:#888;letter-spacing:.06em">PREÇOS POR ESTADO</div>
              <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${estadosCells}</tr></table>
            </div>` : ""}
            <div style="font-size:12px;color:#666;border-top:1px solid #e5e7eb;padding-top:12px">
              <strong>Vigência:</strong>&nbsp;${dataInicio} &rarr; ${dataFim}
              ${pesoHtml ? `<br><strong>Peso:</strong>&nbsp;${pesoHtml}` : ""}
              ${obs ? `<br><strong>Obs:</strong>&nbsp;${obs}` : ""}
            </div>
          </div>
          <p style="margin:0;font-size:11px;color:#aaa;text-align:center">
            Email automático gerado pelo sistema de tabela de preços Marfim. Não responda.
          </p>
        </div>
      </div>`;

      try {
        MailApp.sendEmail({
          to: dest.email,
          replyTo: "marco@marfim.ind.br",
          subject: `[Marfim] Novo preço — ${nomeCliente}: ${ref}`,
          htmlBody: corpoHtml
        });
        enviados++;
        _log(vendedorId, "EMAIL_REF", `${nomeAba} | ${ref} → ${dest.email}`);
      } catch (e) {
        erros.push(`${dest.nome} (${dest.email}): ${e.message}`);
      }
    }

    return {
      ok: true,
      enviados,
      semEmail,
      erros,
      msg: `${enviados} email(s) enviado(s).${semEmail.length ? " Sem email: " + semEmail.join(", ") + "." : ""}${erros.length ? " Falhas: " + erros.join("; ") : ""}`
    };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// CONFERIR: NOTIFICAR DIREÇÃO SOBRE ITEM SEM PREÇO CADASTRADO
// Disparado pelo botão "Comunicar à direção" quando a conferência de PDF
// encontra um item cuja referência não está cadastrada na tabela do cliente.
// Destinatários: vendedores admin (coluna D = "*") com email cadastrado.
// replyTo: email cadastrado do vendedor que solicitou (não o remetente fixo
// usado nos outros emails), para que a resposta vá direto para quem pediu.
// ============================================================
function notificarItemSemPreco(dados, token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_validarAcesso(vendedorId, dados.cliente)) return { ok: false, erro: "Acesso não autorizado." };

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const abaV = ss.getSheetByName(ABA_VENDEDORES);
    if (!abaV) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const dadosV = abaV.getDataRange().getValues();
    let remetenteNome = "Vendedor", remetenteEmail = "";
    const admins = [];

    for (let i = 1; i < dadosV.length; i++) {
      if (!dadosV[i][0]) continue;
      const id       = String(dadosV[i][0]).trim();
      const nome     = String(dadosV[i][1] || "");
      const email    = String(dadosV[i][4] || "").trim();
      const clientes = String(dadosV[i][3] || "").split("|").map(c => c.trim());

      if (id === String(vendedorId).trim()) {
        remetenteNome = nome || remetenteNome;
        remetenteEmail = email;
      }
      if (clientes.includes("*") && email && email.includes("@")) {
        admins.push({ nome, email });
      }
    }

    if (admins.length === 0) {
      return { ok: false, erro: "Nenhum administrador com email cadastrado." };
    }

    const escH = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const pN = _pN; // parser numérico robusto (aceita "R$ 0,89", "10,50", número puro — ver _pN no topo)
    const fmtBRL = v => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    const nomeCliente = String(dados.cliente || "").replace(/ CLIENTE$/i, "");
    // uf já vem traduzida do frontend (confRotuloUf) — rótulo real da coluna
    // (ex.: "RS/RS" para ANIGER/DAKOTA), não o código interno "BA".
    const uf       = escH(String(dados.uf || ""));
    const arquivo  = escH(String(dados.arquivo || ""));
    const ordem    = escH(String(dados.ordem || ""));
    const marca    = escH(String(dados.marca || ""));
    const emissao  = escH(String(dados.emissao || ""));
    const precoPdf = pN(dados.precoPdf);
    const qtd      = pN(dados.qtd);
    const trecho   = escH(String(dados.trecho || "")).replace(/\n/g, "<br>");
    const hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd/MM/yyyy");

    // status/motivo/refNome: distinguem "referência não identificada" (texto
    // original, item genuinamente não encontrado) de "referência já
    // encontrada, só falta uma informação pontual" (SEM_PRECO da UF ou
    // variante de medida ausente) — sem isso a direção lia "item não
    // cadastrado" e ia procurar algo que já existe na tabela, quando na
    // verdade só falta preencher uma célula específica.
    const status = String(dados.status || "");
    const motivo = escH(String(dados.motivo || ""));
    const refNome = escH(String(dados.refNome || ""));
    const naoCadastrado = !status || status === "NAO_CADASTRADO"; // status vazio = chamadas antigas, mantém texto padrão

    const attachments = [];
    let notaAnexo = "";
    if (dados.pdfBase64) {
      try {
        const blob = Utilities.newBlob(Utilities.base64Decode(dados.pdfBase64), "application/pdf", dados.arquivo || "pedido.pdf");
        attachments.push(blob);
        notaAnexo = `<div style="font-size:12px;color:#555;margin-top:14px">&#x1F4CE; Pedido em anexo (${arquivo}).</div>`;
      } catch (e) {
        notaAnexo = `<div style="font-size:12px;color:#a00;margin-top:14px">Não foi possível anexar o PDF do pedido — verifique o arquivo original (${arquivo}).</div>`;
      }
    } else if (dados.pdfOmitido === "tamanho") {
      notaAnexo = `<div style="font-size:12px;color:#a00;margin-top:14px">Pedido não anexado (arquivo maior que 10MB) — verifique o arquivo original (${arquivo}).</div>`;
    }

    const detalhes = [
      ordem ? `<strong>OC:</strong> ${ordem}` : "",
      marca ? `<strong>Marca:</strong> ${marca}` : "",
      emissao ? `<strong>Emissão:</strong> ${emissao}` : ""
    ].filter(Boolean).join(" &nbsp; ");

    const tituloEmail = naoCadastrado ? "Item sem preço cadastrado" : "Falta cadastro de preço/medida";
    const introTexto = naoCadastrado
      ? `<strong>${escH(remetenteNome)}</strong> está conferindo um pedido do cliente <strong>${escH(nomeCliente)}</strong> (tabela ${uf}) e encontrou um item que não está cadastrado na tabela de preços.`
      : `<strong>${escH(remetenteNome)}</strong> está conferindo um pedido do cliente <strong>${escH(nomeCliente)}</strong> (tabela ${uf}) — a referência${refNome ? " <strong>" + refNome + "</strong>" : ""} já está cadastrada, mas falta uma informação para conferir o preço deste item.`;
    const rotuloCaixa = naoCadastrado ? "ITEM NÃO ENCONTRADO NA TABELA" : "REFERÊNCIA CADASTRADA — FALTA COMPLETAR";
    const linhaMotivo = (!naoCadastrado && motivo)
      ? `<div style="font-size:10px;font-weight:700;color:#888;letter-spacing:.06em;margin:14px 0 6px">O QUE FALTA CADASTRAR</div>
         <div style="font-size:13px;color:#a00;line-height:1.5">${motivo}</div>`
      : "";

    const corpoHtml = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#222">
      <div style="background:#0d0f14;padding:20px 24px;border-radius:8px 8px 0 0">
        <table width="100%" cellpadding="0" cellspacing="0"><tr>
          <td><img src="https://i.ibb.co/FGGjdsM/LOGO-MARFIM.jpg" style="height:44px;width:auto"></td>
          <td align="right" style="color:#e8a020;font-size:13px">
            ${tituloEmail}<br><span style="color:#8890a8;font-size:11px">${hoje}</span>
          </td>
        </tr></table>
      </div>
      <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;padding:24px 28px;border-radius:0 0 8px 8px">
        <p style="margin:0 0 6px 0">Olá, Direção.</p>
        <p style="margin:0 0 20px 0;color:#555">${introTexto}</p>
        <div style="background:#f8f9fa;border:1px solid #e5e7eb;border-left:4px solid #e8a020;border-radius:6px;padding:18px 20px;margin-bottom:20px">
          <div style="font-size:11px;font-weight:700;color:#888;letter-spacing:.06em;margin-bottom:10px">${rotuloCaixa}</div>
          <div style="font-size:13px;color:#444;line-height:1.6">
            <strong>Arquivo:</strong> ${arquivo}<br>
            ${detalhes ? detalhes + "<br>" : ""}
            <strong>Preço no pedido:</strong> ${fmtBRL(precoPdf)} &nbsp; <strong>Quantidade:</strong> ${qtd || "–"}
          </div>
          ${linhaMotivo}
          <div style="font-size:10px;font-weight:700;color:#888;letter-spacing:.06em;margin:14px 0 6px">TRECHO DO PEDIDO (PARA IDENTIFICAÇÃO)</div>
          <div style="background:#fff;border:1px solid #e5e7eb;border-radius:4px;padding:10px 12px;font-family:monospace;font-size:11px;color:#555;white-space:pre-wrap">${trecho}</div>
        </div>
        ${notaAnexo}
        <p style="margin:0;font-size:11px;color:#aaa;text-align:center">
          Solicitado por ${escH(remetenteNome)}${remetenteEmail ? " (" + escH(remetenteEmail) + ")" : ""}. Responda este email para falar diretamente com quem solicitou.
        </p>
      </div>
    </div>`;

    const destinatarios = admins.map(a => a.email).join(",");
    const opcoesEmail = {
      to: destinatarios,
      subject: `[Marfim] ${tituloEmail} — ${nomeCliente}: solicitação de ${remetenteNome}`,
      htmlBody: corpoHtml
    };
    if (remetenteEmail && remetenteEmail.includes("@")) opcoesEmail.replyTo = remetenteEmail;
    if (attachments.length) opcoesEmail.attachments = attachments;

    MailApp.sendEmail(opcoesEmail);
    _log(vendedorId, "NOTIFICAR_SEM_PRECO", `${dados.cliente} | ${arquivo} -> ${destinatarios}`);

    return {
      ok: true,
      msg: `Direção notificada (${admins.length} destinatário(s)).${remetenteEmail ? "" : " Atenção: seu cadastro não tem email — a resposta não poderá vir direto para você."}`
    };
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// UTILITÁRIOS INTERNOS
// ============================================================
function _validarAcesso(vendedorId, nomeAba) {
  const vendedor = _buscarVendedor(vendedorId);
  if (!vendedor) return false;
  const clientes = vendedor.clientes.map(c => c.toUpperCase());
  if (clientes.includes("*")) return true;
  return clientes.includes(String(nomeAba).toUpperCase());
}

function _ehAdmin(vendedorId) {
  const vendedor = _buscarVendedor(vendedorId);
  if (!vendedor) return false;
  return vendedor.clientes.includes("*");
}

function _datasSeOverlapam(ini1, fim1, ini2, fim2) {
  // Compara por DIA (aaaammdd — ver _diaNum), não por instante: datas digitadas
  // na planilha ficam à meia-noite e as gravadas pelo app ao meio-dia. Vazio = sem limite.
  const s1 = _diaNum(ini1) || -Infinity;
  const e1 = _diaNum(fim1) || Infinity;
  const s2 = _diaNum(ini2) || -Infinity;
  const e2 = _diaNum(fim2) || Infinity;
  return s1 <= e2 && s2 <= e1;
}

// ============================================================
// BACKUP AUTOMÁTICO — envia por email um .csv de cada aba de cliente
// a todos os administradores (coluna D = "*") com email cadastrado.
//
// Como ligar: rode UMA VEZ a função criarGatilhoBackup() no editor do
// Apps Script. Ela instala um gatilho de tempo que roda backupQuinzenal()
// diariamente; a função só dispara o email quando já se passaram
// BACKUP_INTERVALO_DIAS dias desde o último envio (guardado em
// PropertiesService). Rodar diário + checar a data é mais confiável que
// pedir ao Google "a cada 15 dias": se uma execução falhar ou o servidor
// pular um dia, o envio se recupera sozinho no dia seguinte.
// ============================================================
const BACKUP_INTERVALO_DIAS = 15;
const BACKUP_PROP_ULTIMO = "backup_ultimo_envio";

// Converte uma aba inteira em texto CSV, com escape correto de aspas,
// vírgulas e quebras de linha, e datas formatadas dd/MM/yyyy.
function _gerarCsvAba(aba) {
  const dados = aba.getDataRange().getValues();
  const tz = Session.getScriptTimeZone();
  return dados.map(linha => linha.map(cel => {
    let v;
    if (cel instanceof Date) v = Utilities.formatDate(cel, tz, "dd/MM/yyyy");
    else v = String(cel == null ? "" : cel);
    if (/[",\n\r]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }).join(",")).join("\r\n");
}

// Monta e envia o email de backup com um anexo CSV por aba de cliente.
// Reutilizável: chamada pelo gatilho (backupQuinzenal) e pelo botão manual
// do admin (enviarBackupManual).
function enviarBackupClientes() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const abaV = ss.getSheetByName(ABA_VENDEDORES);
    if (!abaV) return { ok: false, erro: "Aba VENDEDORES não encontrada." };

    const dadosV = abaV.getDataRange().getValues();
    const admins = [];
    for (let i = 1; i < dadosV.length; i++) {
      if (!dadosV[i][0]) continue;
      const clientes = String(dadosV[i][3] || "").split("|").map(c => c.trim());
      const email = String(dadosV[i][4] || "").trim();
      if (clientes.includes("*") && email && email.includes("@")) admins.push(email);
    }
    if (admins.length === 0) return { ok: false, erro: "Nenhum administrador com email cadastrado." };

    const abasCliente = ss.getSheets().filter(s => s.getName().toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase()));
    if (abasCliente.length === 0) return { ok: false, erro: "Nenhuma aba de cliente encontrada." };

    const tz = Session.getScriptTimeZone();
    const hoje = Utilities.formatDate(new Date(), tz, "dd/MM/yyyy");
    const stamp = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");

    // Um anexo .csv por cliente. O prefixo ﻿ (BOM UTF-8) faz o Excel
    // abrir os acentos corretamente ao dar duplo clique no arquivo.
    const attachments = abasCliente.map(aba => {
      const csv = _gerarCsvAba(aba);
      const nomeArq = aba.getName().replace(/ CLIENTE$/i, "").replace(/[^\w.-]+/g, "_") + "_" + stamp + ".csv";
      return Utilities.newBlob("\uFEFF" + csv, "text/csv", nomeArq);
    });

    const listaClientes = abasCliente
      .map(a => `<li style="margin-bottom:2px">${a.getName().replace(/ CLIENTE$/i, "")}</li>`)
      .join("");

    const corpoHtml = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#222">
      <div style="background:#0d0f14;padding:20px 24px;border-radius:8px 8px 0 0">
        <table width="100%" cellpadding="0" cellspacing="0"><tr>
          <td><img src="https://i.ibb.co/FGGjdsM/LOGO-MARFIM.jpg" style="height:44px;width:auto"></td>
          <td align="right" style="color:#e8a020;font-size:13px">
            Backup das tabelas de preço<br><span style="color:#8890a8;font-size:11px">${hoje}</span>
          </td>
        </tr></table>
      </div>
      <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;padding:24px 28px;border-radius:0 0 8px 8px">
        <p style="margin:0 0 6px 0">Olá, Direção.</p>
        <p style="margin:0 0 16px 0;color:#555">
          Segue o backup automático das tabelas de preço. Cada cliente vem como um arquivo <strong>.csv</strong> em anexo (${abasCliente.length} no total) — guarde este email ou salve os arquivos em local seguro.
        </p>
        <div style="font-size:10px;font-weight:700;color:#888;letter-spacing:.06em;margin-bottom:6px">CLIENTES NESTE BACKUP</div>
        <ul style="margin:0 0 16px 18px;padding:0;font-size:13px;color:#444">${listaClientes}</ul>
        <p style="margin:0;font-size:11px;color:#aaa;text-align:center">
          Email automático gerado pelo sistema de tabela de preços Marfim. Não responda.
        </p>
      </div>
    </div>`;

    MailApp.sendEmail({
      to: admins.join(","),
      subject: `[Marfim] Backup das tabelas de preço — ${hoje}`,
      htmlBody: corpoHtml,
      attachments: attachments
    });

    _log("SISTEMA", "BACKUP", `${abasCliente.length} aba(s) -> ${admins.join(", ")}`);
    return { ok: true, abas: abasCliente.length, destinatarios: admins.length,
             msg: `Backup enviado: ${abasCliente.length} cliente(s) para ${admins.length} administrador(es).` };
  } catch (e) {
    return { ok: false, erro: e.message };
  }
}

// Alvo do gatilho de tempo. Só envia quando já passaram BACKUP_INTERVALO_DIAS
// dias desde o último envio bem-sucedido.
function backupQuinzenal() {
  const props = PropertiesService.getScriptProperties();
  const ultimo = props.getProperty(BACKUP_PROP_ULTIMO);
  const agora = Date.now();
  if (ultimo) {
    const diasPassados = (agora - Number(ultimo)) / (1000 * 60 * 60 * 24);
    if (diasPassados < BACKUP_INTERVALO_DIAS) return; // ainda não é hora
  }
  const res = enviarBackupClientes();
  if (res.ok) props.setProperty(BACKUP_PROP_ULTIMO, String(agora));
}

// Instala (ou reinstala, sem duplicar) o gatilho diário que aciona o backup.
// Rodar UMA vez no editor do Apps Script para ligar os backups automáticos.
function criarGatilhoBackup() {
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction() === "backupQuinzenal") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("backupQuinzenal").timeBased().everyDays(1).atHour(6).create();
  return `Gatilho instalado: verificação diária às 6h, envio a cada ${BACKUP_INTERVALO_DIAS} dias.`;
}

// Botão "Enviar backup agora" da aba Admin — dispara o backup na hora,
// sem esperar o gatilho, e NÃO altera a data do próximo envio automático.
function enviarBackupManual(token) {
  try {
    const vendedorId = _exigirSessao(token);
    if (!_ehAdmin(vendedorId)) return { ok: false, erro: "Sem permissão." };
    return enviarBackupClientes();
  } catch (e) {
    if (e.message === "SESSAO_EXPIRADA") return { ok: false, erro: "Sessão expirada. Faça login novamente.", sessaoExpirada: true };
    return { ok: false, erro: e.message };
  }
}

// ============================================================
// MIGRAÇÃO DE SCHEMA — aplica colunas ausentes em todas as abas de cliente
// Chamada automaticamente pelo setup(). Pode ser executada separadamente
// a qualquer momento sem risco de perda de dados.
// ============================================================
function migrarSchema() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const abasCliente = ss.getSheets().filter(s => s.getName().toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase()));

  const adicionadas = [];
  const erros = [];

  for (const aba of abasCliente) {
    try {
      const colsAdicionadas = _aplicarSchemaAba(aba);
      if (colsAdicionadas.length > 0) {
        adicionadas.push(`${aba.getName()}: +${colsAdicionadas.join(", ")}`);
      }
    } catch(e) {
      erros.push(`${aba.getName()}: ${e.message}`);
    }
  }

  return { adicionadas, erros };
}

// Aplica os cabeçalhos ausentes do SCHEMA_CLIENTE em UMA aba de cliente.
// Retorna os nomes das colunas adicionadas. Idempotente e não destrutivo.
function _aplicarSchemaAba(aba) {
  // Lê exatamente N colunas por posição (N = tamanho do schema).
  // Usar posição em vez de busca por nome evita que colunas de dados sem
  // cabeçalho (criadas por salvarReferencia antes da migração) sejam
  // detectadas como "ausentes" e adicionadas nas colunas erradas.
  const cabecalho = aba.getRange(1, 1, 1, SCHEMA_CLIENTE.length).getValues()[0]
                       .map(v => String(v).trim());

  const colsAdicionadas = [];
  for (let i = 0; i < SCHEMA_CLIENTE.length; i++) {
    const colDef = SCHEMA_CLIENTE[i];
    const colNum = i + 1;
    if (cabecalho[i].toUpperCase() === colDef.nome.toUpperCase()) continue;
    if (cabecalho[i] !== "") continue; // posição ocupada por coluna desconhecida — não sobrescreve
    aba.getRange(1, colNum)
       .setValue(colDef.nome)
       .setFontWeight("bold")
       .setBackground("#0d0f14")
       .setFontColor("#e8a020");
    aba.setColumnWidth(colNum, colDef.largura);
    colsAdicionadas.push(colDef.nome);
  }

  return colsAdicionadas;
}

// ============================================================
// COPIAR A CONFIGURAÇÃO DE PREÇO DE UM CLIENTE PARA OUTRO
// Copia os metadados que ficam FORA do SCHEMA_CLIENTE e definem como os
// preços do cliente são calculados/exibidos:
//   S1      = prazo de pagamento ("90 dias", "60/90 dias")
//   T1/U1/V1 = variação % de BA / CE / MG sobre o preço RS (auto-preenchimento
//              dos campos de preço por estado no cadastro). Em clientes
//              "preço duplo" as mesmas células valem como RS/RS (T1) e
//              CE/CE (U1) sobre o preço base RS/CE — por isso a cópia só é
//              permitida entre clientes do MESMO modelo de preço.
// Também garante os cabeçalhos do schema e o formato de data das colunas
// DataInicio/DataFim na aba de destino (útil quando a aba foi criada à mão,
// e não pelo formulário "Novo Cliente"), e replica os rótulos das colunas de
// preço I–L (ex.: "PrecoRS/CE", "PrecoRS/RS", "PrecoCE/CE" nos clientes
// "preço duplo") — texto do cabeçalho é só visual, o código lê por posição.
//
// NÃO copia preços nem itens — só a configuração. Idempotente: pode rodar
// quantas vezes quiser. Rodar pelo editor do Apps Script (sem token).
// Uso: copiarConfigCliente("DAKOTA CLIENTE", "ANIGER CLIENTE")
// ============================================================
function copiarConfigCliente(nomeAbaOrigem, nomeAbaDestino) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // getSheetByName é case-sensitive no GAS — varrer as abas para casar sem
  // depender de maiúsculas/minúsculas exatas do nome digitado.
  const acharAba = nome => {
    const alvo = String(nome || "").trim().toUpperCase();
    return ss.getSheets().filter(s => s.getName().trim().toUpperCase() === alvo)[0] || null;
  };

  const origem = acharAba(nomeAbaOrigem);
  if (!origem) return { ok: false, erro: `Aba de origem "${nomeAbaOrigem}" não encontrada.` };
  const destino = acharAba(nomeAbaDestino);
  if (!destino) return { ok: false, erro: `Aba de destino "${nomeAbaDestino}" não encontrada.` };
  if (origem.getName() === destino.getName()) return { ok: false, erro: "Origem e destino são a mesma aba." };
  if (!destino.getName().toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase())) {
    return { ok: false, erro: `A aba de destino precisa terminar com "${SUFIXO_CLIENTE}".` };
  }
  if (_ehPrecoDuplo(origem.getName()) !== _ehPrecoDuplo(destino.getName())) {
    // T1/U1/V1 têm papéis diferentes nos clientes "preço duplo" (RS/RS e CE/CE
    // sobre o RS/CE) — copiar entre modelos diferentes gravaria variação errada.
    return { ok: false, erro: "Origem e destino usam modelos de preço diferentes (preço duplo × por estado). Configure manualmente." };
  }

  const colsAdicionadas = _aplicarSchemaAba(destino);

  // Formato de data em DataInicio/DataFim (mesmo padrão de criarCliente).
  const linhasFormato = destino.getMaxRows() - 1; // nunca além do limite da aba
  if (linhasFormato > 0) destino.getRange(2, 4, linhasFormato, 2).setNumberFormat("dd/MM/yyyy");

  // Rótulos das colunas de preço I–L (PrecoRS/PrecoBA/PrecoCE/PrecoMG no
  // modelo por estado; PrecoRS/CE, PrecoRS/RS, PrecoCE/CE nos "preço duplo").
  // Só substitui cabeçalho vazio ou igual ao nome padrão do schema — um rótulo
  // já personalizado no destino é preservado.
  const iPrecoRS = SCHEMA_CLIENTE.findIndex(c => c.nome === "PrecoRS") + 1;
  const nCols = 4; // PrecoRS, PrecoBA, PrecoCE, PrecoMG
  const padroes = SCHEMA_CLIENTE.slice(iPrecoRS - 1, iPrecoRS - 1 + nCols).map(c => c.nome.toUpperCase());
  const rotulosOrigem = origem.getRange(1, iPrecoRS, 1, nCols).getValues()[0];
  const rotulosDestino = destino.getRange(1, iPrecoRS, 1, nCols).getValues()[0];
  const rotulosFinais = rotulosDestino.map((atual, i) => {
    const novo = String(rotulosOrigem[i] || "").trim();
    const texto = String(atual || "").trim();
    const substituivel = texto === "" || texto.toUpperCase() === padroes[i];
    return (novo && substituivel) ? novo : atual;
  });
  destino.getRange(1, iPrecoRS, 1, nCols).setValues([rotulosFinais]);

  const prazo = origem.getRange("S1").getValue();
  const variacoes = origem.getRange("T1:V1").getValues()[0];

  destino.getRange("S1").setValue(prazo);
  destino.getRange("T1:V1").setValues([variacoes]);

  const pN = _pN;
  const duplo = _ehPrecoDuplo(destino.getName());
  const resumo = {
    ok: true,
    origem: origem.getName(),
    destino: destino.getName(),
    precoDuplo: duplo,
    prazoPagamento: String(prazo || ""),
    // Nos clientes "preço duplo": descontoBA = variação RS/RS e
    // descontoCE = variação CE/CE, ambas sobre o preço base RS/CE (coluna I).
    descontoBA: pN(variacoes[0]),
    descontoCE: pN(variacoes[1]),
    descontoMG: pN(variacoes[2]),
    rotulosPreco: rotulosFinais.map(v => String(v || "")),
    colunasAdicionadas: colsAdicionadas
  };

  _log("SISTEMA", "COPIAR_CONFIG_CLIENTE",
       `${resumo.origem} -> ${resumo.destino} | prazo: ${resumo.prazoPagamento || "(vazio)"} | ` +
       (duplo ? `RS/RS: ${resumo.descontoBA}% CE/CE: ${resumo.descontoCE}% (sobre RS/CE)`
              : `BA: ${resumo.descontoBA}% CE: ${resumo.descontoCE}% MG: ${resumo.descontoMG}%`) +
       (colsAdicionadas.length ? ` | +${colsAdicionadas.join(", ")}` : ""));

  return resumo;
}

// Atalho de um clique (rodar pelo editor do Apps Script): configura a aba
// ANIGER CLIENTE com o mesmo sistema de preço da DAKOTA — "preço duplo"
// origem/destino, com preço base RS/CE (coluna I) e variação % de RS/RS e
// CE/CE (células T1/U1) copiada da aba DAKOTA CLIENTE.
// Pré-requisito: "ANIGER" já está em CLIENTES_PRECO_DUPLO (topo do arquivo).
function configurarAnigerComoDakota() {
  const r = copiarConfigCliente("DAKOTA CLIENTE", "ANIGER CLIENTE");
  Logger.log(JSON.stringify(r));
  return r;
}

// ============================================================
// REPARO DAS DATAS GRAVADAS COM O ERRO DE FUSO (rodar pelo editor do Apps Script)
// Até a versão 1.1.1, salvarReferencia / renovarReferencia (inclusive o
// "Atualizar preço" do modal de conflito) gravavam a data do formulário como
// meia-noite UTC = 21:00 do dia anterior em UTC−3 (ver bloco DATAS no topo).
// Essa gravação deixa uma assinatura exata na célula: instante 00:00:00.000 UTC
// cujo dia, no fuso do script, é anterior ao dia em UTC. Datas digitadas direto
// na planilha ficam à meia-noite local e as gravadas a partir da 1.1.2 ao
// meio-dia — nenhuma das duas tem a assinatura, então ficam intocadas.
//   revisarDatasDeslocadas()  → só lista (não altera nada)
//   corrigirDatasDeslocadas() → grava o dia certo (meio-dia, formato dd/MM/yyyy)
// Idempotente: a célula corrigida perde a assinatura e não volta a ser listada.
// Limitação: cada edição recuava mais um dia, mas a assinatura só prova a
// ÚLTIMA gravação — a correção devolve 1 dia. Referência gravada mais de uma vez
// pelo app (contagem na aba LOG) pode ter recuado mais: conferir à mão.
// Rodar logo depois de publicar a 1.1.2 (editar uma linha deslocada antes do
// reparo regrava o dia errado já ao meio-dia, e ele deixa de ser encontrado),
// de preferência fora do expediente (salvar não usa trava).
// ============================================================
function revisarDatasDeslocadas() {
  return _repararDatasDeslocadas(false);
}

function corrigirDatasDeslocadas() {
  return _repararDatasDeslocadas(true);
}

// Célula gravada com o erro de fuso → Date do dia certo (meio-dia local); senão null.
function _corrigirDataDeslocada(v) {
  if (!(v instanceof Date) || isNaN(v.getTime())) return null;
  if (v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds() || v.getUTCMilliseconds()) return null;
  const a = v.getUTCFullYear(), mes = v.getUTCMonth() + 1, d = v.getUTCDate();
  if (_diaNum(v) >= a * 10000 + mes * 100 + d) return null; // fuso em UTC ou a leste: o dia não recuou
  return new Date(a, mes - 1, d, 12);
}

function _repararDatasDeslocadas(aplicar) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fusoScript = _tzScript();
  const fusoPlanilha = ss.getSpreadsheetTimeZone();
  if (aplicar && fusoScript !== fusoPlanilha) {
    const erro = `Fuso do script (${fusoScript}) diferente do fuso da planilha (${fusoPlanilha}). ` +
      "Iguale os dois (Configurações do projeto / Arquivo > Configurações da planilha) antes de corrigir.";
    Logger.log(erro);
    return { ok: false, erro, fusoScript, fusoPlanilha };
  }

  // Quantas vezes cada referência foi gravada pelo app (aba LOG, detalhe
  // "<aba> | <ref>...") — pista de linha que pode ter recuado mais de um dia.
  const gravacoes = {};
  const abaLog = ss.getSheetByName(ABA_LOG);
  if (abaLog && abaLog.getLastRow() > 1) {
    const acoes = ["CADASTRAR", "CADASTRAR_DUPLICADO", "ATUALIZAR_PRECO", "EDITAR", "RENOVAR"];
    abaLog.getRange(2, 1, abaLog.getLastRow() - 1, 4).getValues().forEach(r => {
      if (acoes.indexOf(String(r[2]).trim()) < 0) return;
      const p = String(r[3] || "").split(" | ");
      if (p.length < 2) return;
      const k = p[0].trim().toUpperCase() + "|" + p[1].trim().toUpperCase();
      gravacoes[k] = (gravacoes[k] || 0) + 1;
    });
  }

  const itens = [];
  let celulas = 0, puladas = 0;
  const abasCliente = ss.getSheets().filter(s => s.getName().toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase()));
  for (const aba of abasCliente) {
    const n = aba.getLastRow() - 1;
    if (n < 1) continue;
    const nome = aba.getName();
    aba.getRange(2, 1, n, 5).getValues().forEach((row, i) => { // A (Referencia) .. E (DataFim)
      const ref = String(row[0] || "").trim();
      if (!ref) return;
      const novoIni = _corrigirDataDeslocada(row[3]);
      const novoFim = _corrigirDataDeslocada(row[4]);
      if (!novoIni && !novoFim) return;
      const nIni = _diaNum(novoIni || row[3]), nFim = _diaNum(novoFim || row[4]);
      const invertida = !!(nIni && nFim && nFim < nIni);
      const qtd = gravacoes[nome.toUpperCase() + "|" + ref.toUpperCase()] || 0;
      const avisos = [];
      if (invertida) avisos.push("NÃO corrigida: ficaria com Fim antes do Início — ajustar à mão");
      if (qtd > 1) avisos.push(`gravada ${qtd} vezes pelo app (LOG): pode ter recuado mais de 1 dia — conferir`);
      [[4, "Início", row[3], novoIni], [5, "Fim", row[4], novoFim]].forEach(([col, rotulo, atual, novo]) => {
        if (!novo) return;
        itens.push({ aba: nome, linha: i + 2, ref, coluna: rotulo, atual: _fmtDia(atual, ""),
                     corrigida: _fmtDia(novo, ""), gravacoesLog: qtd, aviso: avisos.join("; ") });
        if (invertida) { puladas++; return; }
        if (aplicar) aba.getRange(i + 2, col).setValue(novo).setNumberFormat("dd/MM/yyyy");
        celulas++;
      });
    });
  }

  Logger.log(`${aplicar ? "CORRIGIR DATAS" : "REVISAR DATAS (nada foi alterado)"} — fuso do script: ${fusoScript} · ` +
             `fuso da planilha: ${fusoPlanilha}${fusoScript !== fusoPlanilha ? " · ATENÇÃO: fusos diferentes" : ""}`);
  itens.forEach(t => Logger.log(`${t.aba} L${t.linha} ${t.ref} · ${t.coluna}: ${t.atual} → ${t.corrigida}${t.aviso ? " · " + t.aviso : ""}`));
  Logger.log(aplicar
    ? `${celulas} célula(s) corrigida(s); ${puladas} para ajustar à mão.`
    : `${celulas} célula(s) a corrigir; ${puladas} para ajustar à mão. Para aplicar: corrigirDatasDeslocadas()`);
  if (aplicar && (celulas || puladas)) _log("SISTEMA", "CORRIGIR_DATAS", `${celulas} célula(s) corrigida(s); ${puladas} para ajustar à mão`);
  return { ok: true, aplicado: aplicar, fusoScript, fusoPlanilha, celulas, puladas, itens };
}

// ============================================================
// REAJUSTE EM MASSA — nova vigência, com o preço reajustado, para TODO item
// ativo de TODAS as abas de cliente. Rodar no editor do Apps Script (sem token):
//   1) revisarReajuste() — só monta a aba "PREVIA REAJUSTE" (uma linha por item:
//      preço atual → novo em cada coluna, e avisos). Nada muda nas abas de cliente.
//   2) aplicarReajuste() — para cada item ativo, cria a linha nova (mesmos dados,
//      preços reajustados, DataInicio = REAJUSTE_INICIO) e encerra a linha atual
//      na véspera (DataFim): o mesmo que o "Atualizar preço", para todos os itens.
// Item ativo = o que o app mostra como "Preço atual" na véspera do início: por
// variante (Referencia + MedidaBase + Descricao — refVarianteKey no Index.html), a
// linha vigente com a DataInicio mais recente (empate: a primeira da planilha),
// mais as linhas vigentes com PrecoAtivo = 1 (duplicata deliberada). Versão mais
// antiga da mesma variante com OUTRO valor na coluna N (custo legado das abas
// importadas, que o app trata como "ativado") não é renovada — duplicaria o preço
// antigo na nova vigência; aparece na prévia como "não renovada".
// Preço: cada coluna (C e I–L) com valor > 0 × (1 + REAJUSTE_PERCENTUAL/100),
// arredondado ao centavo mais próximo (metade para cima, conta em inteiros);
// célula vazia/zero fica como está. A linha nova copia Descricao, Observacoes,
// Unidade, MedidaBase, Peso e o código do cliente (coluna Q); PrecoAtivo só se = 1.
// Vigência que terminava depois da véspera: a linha nova mantém esse fim.
// Rodar de novo não duplica: variante que já tem linha começando em
// REAJUSTE_INICIO não ganha outra (a linha antiga só é encerrada). A linha nova é
// gravada antes de encerrar a antiga: falha no meio nunca deixa item sem preço.
// Rodar fora do expediente (salvar no app não usa trava).
// REAJUSTE_OBS (opcional) é acrescentado ao fim das Observacoes da linha nova
// (separado por " · ", sem repetir). REAJUSTE_ABAS (opcional) limita às abas
// listadas; vazio = todas as abas de cliente.
// 12/2026: desconto PIS/COFINS de 3,65% só na DAKOTA, a partir de 15/12/2026
// (substituiu o reajuste de todos os clientes em 01/01/2027).
// ============================================================
const REAJUSTE_PERCENTUAL = -3.65;    // % sobre o preço atual; negativo = redução
const REAJUSTE_INICIO = "2026-12-15"; // aaaa-mm-dd — DataInicio da linha nova
const REAJUSTE_OBS = "c/ desconto PIS/COFINS de 3,65%";
const REAJUSTE_ABAS = ["DAKOTA CLIENTE"];
const ABA_PREVIA_REAJUSTE = "PREVIA REAJUSTE";

function revisarReajuste() {
  return _reajusteEmMassa(false, REAJUSTE_PERCENTUAL, REAJUSTE_INICIO, REAJUSTE_OBS, REAJUSTE_ABAS);
}

function aplicarReajuste() {
  return _reajusteEmMassa(true, REAJUSTE_PERCENTUAL, REAJUSTE_INICIO, REAJUSTE_OBS, REAJUSTE_ABAS);
}

// Preço reajustado em centavos exatos: valor (até 4 casas) × fator em centésimos
// de ponto (−3,65% → 9635), metade para cima, sem erro de ponto flutuante
// (10,00 × 0,9635 = 9,635 → 9,64). Sem preço (≤ 0) → null.
function _precoReajustado(v, percentual) {
  const base = _pN(v);
  if (!(base > 0)) return null;
  const v4 = Math.round(base * 10000);
  const f4 = Math.round((100 + Number(percentual)) * 100);
  return Math.floor((v4 * f4 + 500000) / 1000000) / 100;
}

// Rótulos das colunas de preço I/J/K/L de um cliente (para a prévia).
function _rotulosColunasPreco(nomeAba) {
  return _rotulosPrecoCliente(nomeAba) || (_ehPrecoDuplo(nomeAba) ? ["RS/CE", "RS/RS", "CE/CE", "-"] : ["RS", "BA", "CE", "MG"]);
}

function _reajusteEmMassa(aplicar, percentual, inicioTxt, obs, nomesAbas) {
  const pct = Number(percentual);
  const inicio = _dataDoForm(inicioTxt);
  if (!inicio || !isFinite(pct) || pct === 0 || pct <= -100) {
    const erro = "Configuração inválida: confira REAJUSTE_INICIO (aaaa-mm-dd) e REAJUSTE_PERCENTUAL (diferente de zero).";
    Logger.log(erro);
    return { ok: false, erro };
  }
  const vespera = _diaAnterior(inicio);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    const erro = "Outra execução do reajuste está em andamento.";
    Logger.log(erro);
    return { ok: false, erro };
  }
  try {
    let abas = ss.getSheets().filter(s => s.getName().toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase()));
    const resumo = [], previa = [], erros = [];
    const filtro = (nomesAbas || []).map(n => String(n).trim().toUpperCase()).filter(Boolean);
    if (filtro.length) {
      abas = abas.filter(a => filtro.indexOf(a.getName().toUpperCase()) >= 0);
      filtro.filter(n => !abas.some(a => a.getName().toUpperCase() === n)).forEach(n => erros.push(`${n}: aba de cliente não encontrada`));
    }
    for (const aba of abas) {
      let r;
      try { r = _reajusteAba(aba, aplicar, pct, inicio, vespera, obs); }
      catch (e) { erros.push(`${aba.getName()}: ${e.message}`); continue; }
      resumo.push(r.resumo);
      r.previa.forEach(l => previa.push(l));
      if (aplicar && (r.resumo.novas || r.resumo.encerradas)) {
        _log("SISTEMA", "REAJUSTE", `${r.resumo.aba} | ${r.resumo.novas} linha(s) nova(s) a partir de ${_fmtDia(inicio, "")} ` +
          `(${pct}%) · ${r.resumo.encerradas} vigência(s) encerrada(s) em ${_fmtDia(vespera, "")}`);
      }
    }
    if (!aplicar) _gravarPreviaReajuste(ss, previa);

    const total = resumo.reduce((t, r) => t + r.novas, 0);
    Logger.log(`${aplicar ? "APLICAR REAJUSTE" : "PRÉVIA DO REAJUSTE (nada foi alterado nas abas de cliente)"} — ` +
               `${pct}% · linhas novas a partir de ${_fmtDia(inicio, "")} · fim das atuais em ${_fmtDia(vespera, "")}`);
    resumo.forEach(r => Logger.log(`${r.aba}: ${r.novas} linha(s) nova(s) · ${r.jaRenovadas} já renovada(s) · ` +
      `${r.semPreco} sem preço · ${r.naoRenovadas} não renovada(s) (custo legado na coluna N)`));
    erros.forEach(e => Logger.log("ERRO " + e + " — rode de novo: o que já foi feito não se repete."));
    Logger.log(aplicar ? `Total: ${total} linha(s) nova(s).`
      : `Total: ${total} linha(s) nova(s). Detalhes na aba "${ABA_PREVIA_REAJUSTE}". Para aplicar: aplicarReajuste()`);
    return { ok: !erros.length, aplicado: aplicar, percentual: pct, inicio: _fmtDia(inicio, ""), fim: _fmtDia(vespera, ""),
             total, resumo, erros, previa };
  } finally {
    lock.releaseLock();
  }
}

// Uma aba de cliente: escolhe as linhas ativas, monta as linhas novas e, ao
// aplicar, grava em bloco (uma escrita para as novas, uma lista para os fins).
function _reajusteAba(aba, aplicar, pct, inicio, vespera, obs) {
  const nome = aba.getName();
  const cliente = nome.replace(/ CLIENTE$/i, "").trim();
  const resumo = { aba: nome, novas: 0, encerradas: 0, jaRenovadas: 0, semPreco: 0, naoRenovadas: 0 };
  const previa = [];
  const nLin = aba.getLastRow() - 1;
  if (nLin < 1) return { resumo, previa };
  const nIni = _diaNum(inicio), nVesp = _diaNum(vespera);
  const nCol = Math.min(COL_CODIGO_CONF, aba.getMaxColumns());
  const dados = aba.getRange(2, 1, nLin, nCol).getValues();
  const rotulos = _rotulosColunasPreco(nome).join(" · ");
  const chave = row => String(row[0]).toUpperCase() + "|" + _pN(row[7]) + "|" + String(row[1] || "").trim().toUpperCase();
  const cel = (row, j) => (row[j] == null ? "" : row[j]);

  // Vigentes na véspera do início; variantes que já têm linha começando no início.
  const vigentes = [], jaTem = {};
  dados.forEach((row, i) => {
    if (!row[0]) return;
    const k = chave(row), dIni = _diaNum(row[3]) || 0, dFim = _diaNum(row[4]);
    if (dIni === nIni) jaTem[k] = true;
    if (dIni <= nVesp && (!dFim || dFim >= nVesp)) vigentes.push({ linha: i + 2, row, k, dIni, dFim });
  });
  const atual = {};
  vigentes.forEach(x => { if (!atual[x.k] || x.dIni > atual[x.k].dIni) atual[x.k] = x; });

  const COLS_PRECO = [2, 8, 9, 10, 11]; // C, I, J, K, L
  const novas = [], origem = [], encerrar = [];
  const prev = (x, situacao, novos, aviso) => {
    const r = x.row, atualCol = j => (_pN(r[j]) > 0 ? _pN(r[j]) : ""), novaCol = j => (novos && novos[j] !== null ? novos[j] : "");
    previa.push([cliente, rotulos, x.linha, String(r[0]), String(cel(r, 1)), cel(r, 7), cel(r, 6), _fmtDia(r[3], ""), situacao,
                 atualCol(8), novaCol(1), atualCol(9), novaCol(2), atualCol(10), novaCol(3), atualCol(11), novaCol(4), aviso]);
  };
  vigentes.forEach(x => {
    const row = x.row, marca = _pN(row[13]);
    if (atual[x.k] !== x && marca !== 1) {
      if (marca > 0) {
        resumo.naoRenovadas++;
        prev(x, "não renovada", null, `versão mais antiga do item (a atual é a linha ${atual[x.k].linha}); ` +
          `o valor ${row[13]} na coluna N é custo legado`);
      }
      return; // vigência antiga superada pela mais recente: não é item ativo
    }
    const novos = COLS_PRECO.map(c => _precoReajustado(row[c], pct));
    if (novos.every(v => v === null)) { resumo.semPreco++; prev(x, "sem preço", null, "nenhuma coluna de preço preenchida"); return; }

    const avisos = [];
    if (novos[0] !== null) avisos.push(`preço base (coluna C) ${_pN(row[2])} → ${novos[0]}`);
    if (String(row[6]).trim().toLowerCase() === "metros" && _pN(row[7]) >= 40 && !/cm/i.test(String(row[7])) &&
        /cad\.|cadar|atacad/i.test(row[0] + " " + row[1])) {
      avisos.push("cadarço com unidade metros e medida sem cm: conferir a unidade (a linha nova copia)");
    }
    if (jaTem[x.k]) {
      resumo.jaRenovadas++;
      if (x.dFim !== nVesp) encerrar.push(x.linha);
      prev(x, "já renovada", null, `a variante já tem linha começando em ${_fmtDia(inicio, "")}`);
      return;
    }
    const fimNova = x.dFim && x.dFim > nVesp ? _dataDoForm(row[4]) : "";
    if (fimNova) avisos.push(`vigência terminava em ${_fmtDia(row[4], "")}: a linha nova mantém esse fim`);
    const preco = (j, c) => (novos[j] !== null ? novos[j] : cel(row, c));
    novas.push([row[0], cel(row, 1), preco(0, 2), inicio, fimNova, _obsReajuste(cel(row, 5), obs), cel(row, 6), cel(row, 7),
                preco(1, 8), preco(2, 9), preco(3, 10), preco(4, 11), cel(row, 12), marca === 1 ? 1 : ""]);
    origem.push(x);
    if (x.dFim !== nVesp) encerrar.push(x.linha);
    prev(x, "renovar", novos, avisos.join("; "));
  });

  if (aplicar && novas.length) {
    const ini = aba.getLastRow() + 1, ult = ini + novas.length - 1;
    if (ult > aba.getMaxRows()) aba.insertRowsAfter(aba.getMaxRows(), ult - aba.getMaxRows());
    aba.getRange(ini, 1, novas.length, SCHEMA_CLIENTE.length).setValues(novas);
    aba.getRange(ini, 4, novas.length, 2).setNumberFormat("dd/MM/yyyy");
    // Código do cliente (coluna Q) acompanha o item, como no renovarReferencia
    // (copyTo leva o formato: texto preserva zeros à esquerda).
    if (nCol >= COL_CODIGO_CONF) origem.forEach((x, j) => {
      const q = x.row[COL_CODIGO_CONF - 1];
      if (String(q == null ? "" : q).trim() !== "") aba.getRange(x.linha, COL_CODIGO_CONF).copyTo(aba.getRange(ini + j, COL_CODIGO_CONF));
    });
  }
  if (aplicar && encerrar.length) {
    for (let p = 0; p < encerrar.length; p += 400) {
      const lista = aba.getRangeList(encerrar.slice(p, p + 400).map(l => "E" + l));
      lista.setValue(vespera);
      lista.setNumberFormat("dd/MM/yyyy");
    }
  }
  resumo.novas = novas.length;
  resumo.encerradas = encerrar.length;
  return { resumo, previa };
}

// Observacoes da linha nova: a atual + o texto do reajuste (" · " entre os dois),
// sem repetir se já estiver lá. Sem texto de reajuste, fica como está.
function _obsReajuste(atual, extra) {
  const e = String(extra == null ? "" : extra).trim();
  if (!e) return atual;
  const o = String(atual == null ? "" : atual).trim();
  if (o.toUpperCase().indexOf(e.toUpperCase()) >= 0) return o;
  return o ? o + " · " + e : e;
}

function _gravarPreviaReajuste(ss, linhas) {
  const cab = ["Cliente", "Colunas I · J · K · L", "Linha", "Referencia", "Descricao", "Medida", "Unidade", "Vigente desde",
               "Situacao", "I atual", "I novo", "J atual", "J novo", "K atual", "K novo", "L atual", "L novo", "Aviso"];
  const aba = ss.getSheetByName(ABA_PREVIA_REAJUSTE) || ss.insertSheet(ABA_PREVIA_REAJUSTE);
  aba.clear();
  const todas = [cab].concat(linhas);
  if (todas.length > aba.getMaxRows()) aba.insertRowsAfter(aba.getMaxRows(), todas.length - aba.getMaxRows());
  aba.getRange(1, 1, todas.length, cab.length).setValues(todas);
  aba.getRange(1, 1, 1, cab.length).setFontWeight("bold");
  aba.setFrozenRows(1);
  if (linhas.length) aba.getRange(2, 10, linhas.length, 8).setNumberFormat("0.00");
}

// ============================================================
// AJUSTE RS/RS e CE/CE sobre o preço base RS/CE (cliente "preço duplo") —
// rodar no editor do Apps Script (sem token), fora do expediente:
//   RS/RS (coluna J, % em T1): revisarAjusteRsRs() / aplicarAjusteRsRs()
//   CE/CE (coluna K, % em U1): revisarAjusteCeCe() / aplicarAjusteCeCe()
// revisar… só lista no log (linha, referência, atual → novo); aplicar… copia a
// aba para "BACKUP <aba> <data hora>", grava só as células que mudam e grava o
// percentual na célula de variação (T1/U1), que o formulário usa para preencher
// o preço dos itens novos.
// Toda linha com RS/CE (coluna I) > 0, inclusive vencida/superada: a coluna alvo
// passa a ser I × (1 + %/100), arredondado ao centavo (metade para cima, conta em
// inteiros — _precoReajustado). Vazio é preenchido; acima ou abaixo é corrigido;
// linha sem RS/CE fica como está. Rodar de novo não muda nada (tudo já confere).
// ============================================================
const AJUSTE_RSRS_ABA = "DAKOTA CLIENTE";
const AJUSTE_RSRS_PCT = 14;
const AJUSTE_CECE_ABA = "DAKOTA CLIENTE";
const AJUSTE_CECE_PCT = 16;
const AJUSTE_COLUNAS_DUPLO = {
  rsrs: { col: 10, letra: "J", cel: "T1", rotulo: "RS/RS", acao: "AJUSTE_RSRS" },
  cece: { col: 11, letra: "K", cel: "U1", rotulo: "CE/CE", acao: "AJUSTE_CECE" }
};

function revisarAjusteRsRs() {
  return _ajusteColunaDuplo(false, AJUSTE_RSRS_ABA, "rsrs", AJUSTE_RSRS_PCT);
}

function aplicarAjusteRsRs() {
  return _ajusteColunaDuplo(true, AJUSTE_RSRS_ABA, "rsrs", AJUSTE_RSRS_PCT);
}

function revisarAjusteCeCe() {
  return _ajusteColunaDuplo(false, AJUSTE_CECE_ABA, "cece", AJUSTE_CECE_PCT);
}

function aplicarAjusteCeCe() {
  return _ajusteColunaDuplo(true, AJUSTE_CECE_ABA, "cece", AJUSTE_CECE_PCT);
}

function _ajusteRsRs(aplicar, nomeAba, pct) {
  return _ajusteColunaDuplo(aplicar, nomeAba, "rsrs", pct);
}

function _ajusteColunaDuplo(aplicar, nomeAba, alvo, pct) {
  const cfg = AJUSTE_COLUNAS_DUPLO[alvo];
  if (!cfg) return _ajusteRsRsErro("Coluna inválida: " + alvo);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const aba = ss.getSheetByName(nomeAba);
  if (!aba) return _ajusteRsRsErro("Aba não encontrada: " + nomeAba);
  if (!_ehPrecoDuplo(nomeAba)) return _ajusteRsRsErro(nomeAba + " não é cliente de preço duplo (CLIENTES_PRECO_DUPLO).");
  if (!isFinite(Number(pct)) || Number(pct) <= -100) return _ajusteRsRsErro("Percentual inválido: " + pct);
  const n = aba.getLastRow() - 1;
  if (n < 1) return _ajusteRsRsErro("A aba " + nomeAba + " está vazia.");

  const dados = aba.getRange(2, 1, n, cfg.col).getValues();
  const porValor = {};
  const itens = [];
  const cont = { subiu: 0, baixou: 0, preenchido: 0, jaOk: 0, semBase: 0 };

  dados.forEach((r, i) => {
    if (!String(r[0]).trim()) return;
    const novo = _precoReajustado(r[8], pct);
    if (novo === null) { cont.semBase++; return; }
    const atual = _pN(r[cfg.col - 1]);
    const cAtual = Math.round(atual * 100), cNovo = Math.round(novo * 100);
    if (cAtual === cNovo) { cont.jaOk++; return; }
    cont[atual <= 0 ? "preenchido" : cAtual < cNovo ? "subiu" : "baixou"]++;
    (porValor[novo] = porValor[novo] || []).push(cfg.letra + (i + 2));
    itens.push({ linha: i + 2, ref: String(r[0]), medida: String(r[7]), atual: atual > 0 ? atual : null, novo });
  });

  const celAtual = _pN(aba.getRange(cfg.cel).getValue());
  const mudaCel = celAtual !== Number(pct);
  const resumo = `${nomeAba} | ${cfg.rotulo} = RS/CE ${pct > 0 ? "+" : ""}${pct}% | subiram ${cont.subiu} · baixaram ${cont.baixou}` +
    ` · preenchidos ${cont.preenchido} · já conferiam ${cont.jaOk} · sem RS/CE ${cont.semBase}` +
    (mudaCel ? ` | ${cfg.cel}: ${celAtual} -> ${pct}` : "");
  let backup = "";
  if (aplicar && (itens.length || mudaCel)) {
    if (itens.length) {
      backup = "BACKUP " + nomeAba + " " + Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), "yyyy-MM-dd HHmm");
      aba.copyTo(ss).setName(backup);
      Object.keys(porValor).forEach(v => aba.getRangeList(porValor[v]).setValue(Number(v)));
    }
    if (mudaCel) aba.getRange(cfg.cel).setValue(Number(pct));
    SpreadsheetApp.flush();
    _log("SISTEMA", cfg.acao, resumo);
  }
  Logger.log((aplicar ? "APLICADO: " : "PRÉVIA (nada gravado): ") + resumo + (backup ? "\nCópia: " + backup : "") + "\n" +
    itens.map(x => `L${x.linha} ${x.ref} ${x.medida}: ${x.atual === null ? "vazio" : x.atual.toFixed(2)} -> ${x.novo.toFixed(2)}`).join("\n"));
  return { ok: true, aplicado: aplicar, resumo, cont, itens, backup };
}

function _ajusteRsRsErro(erro) {
  Logger.log(erro);
  return { ok: false, erro };
}

// ============================================================
// REAJUSTE DA RAMARIM (12/2026) — só a aba RAMARIM CLIENTE. É separado do
// reajuste em massa acima (REAJUSTE_* / aplicarReajuste, que vale só para a
// DAKOTA): não usa a configuração dele nem muda o que ele faz. Rodar no editor
// do Apps Script (sem token), fora do expediente:
//   1) revisarReajusteRamarim() — só monta a aba "PREVIA REAJUSTE RAMARIM" (preço
//      atual → novo por coluna, avisos e o novo início). Nada muda na aba do cliente.
//   2) aplicarReajusteRamarim() — grava, nesta ordem:
//      a) o BA (coluna J) vazio/zero de cada item ativo, NA LINHA ATUAL:
//         RS × (1 + percentualBA/100) — ou o BA de uma versão mais antiga do item,
//         ainda vigente (M60119 "Nordeste": o BA especial 1,07 só na linha anterior);
//      b) a linha nova de cada item ativo, com cada preço (C e I–L) × (1 +
//         percentual/100) — o BA sobre o BA completado — e DataInicio = inicio;
//      c) o fim da linha atual na véspera.
// Item ativo = o "Preço atual" do app na véspera: por variante (Referencia +
// MedidaBase + Descricao), a linha vigente com a DataInicio mais recente (empate:
// a primeira), mais as vigentes com PrecoAtivo = 1 (a linha nova leva o 1).
// Versão antiga com outro valor na coluna N (custo legado, que o app mostra como
// "ativado") não é renovada e é encerrada na véspera. Coluna vazia na linha atual
// com preço numa versão mais antiga do item, ainda vigente, usa esse preço
// (M60121/M60122: o RS só na linha anterior). Itens fora de uso (vencidos,
// versões antigas sem marca) ficam como estão. Arredondamento: _precoReajustado.
// Rodar de novo não duplica (variante que já tem linha no início não ganha outra).
// Aba que, pelo LOG, já recebeu um reajuste com o mesmo % e OUTRO início, e ainda
// tem linhas começando nessa data, é recusada sem alterar nada (desconto em dobro).
// ============================================================
const REAJUSTE_RAMARIM = {
  aba: "RAMARIM CLIENTE",
  percentual: -3.65,          // % sobre o preço atual (RS e BA); negativo = redução
  inicio: "2026-12-18",       // aaaa-mm-dd — DataInicio da linha nova
  percentualBA: -3,           // BA vazio = RS × (1 + %/100), gravado antes do reajuste
  previa: "PREVIA REAJUSTE RAMARIM",
  funcao: "aplicarReajusteRamarim()"
};

function revisarReajusteRamarim() {
  return _reajusteClienteBA(false, REAJUSTE_RAMARIM);
}

function aplicarReajusteRamarim() {
  return _reajusteClienteBA(true, REAJUSTE_RAMARIM);
}

function _reajusteClienteBA(aplicar, cfg) {
  const falha = erro => { Logger.log(erro); return { ok: false, erro }; };
  const nomeAba = String(cfg.aba || "");
  const pct = Number(cfg.percentual), inicio = _dataDoForm(cfg.inicio);
  if (!inicio || !isFinite(pct) || pct === 0 || pct <= -100) {
    return falha(`Configuração inválida (${nomeAba}): confira o início (aaaa-mm-dd) e o percentual (diferente de zero).`);
  }
  const vBA = cfg.percentualBA, pctBA = Number(vBA);
  if (vBA === "" || vBA === null || vBA === undefined || typeof vBA === "boolean" || !isFinite(pctBA) || pctBA <= -100) {
    return falha(`Configuração inválida (${nomeAba}): o % do BA (${vBA}) não é um percentual.`);
  }
  if (_ehPrecoDuplo(nomeAba) || _rotulosPrecoCliente(nomeAba)) {
    return falha(`Configuração inválida: em ${nomeAba} a coluna J não é o preço BA.`);
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const aba = ss.getSheetByName(nomeAba);
  if (!aba) return falha(`Aba ${nomeAba} não encontrada.`);
  const vespera = _diaAnterior(inicio);
  const nomePrevia = cfg.previa || ABA_PREVIA_REAJUSTE + " " + nomeAba.replace(/ CLIENTE$/i, "");
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return falha("Outra execução do reajuste está em andamento.");
  try {
    const anteriores = _reajustesAnterioresNoLog(ss, nomeAba, pct, inicio);
    let r;
    try { r = _reajusteAbaBA(aba, aplicar, pct, inicio, vespera, pctBA, anteriores); }
    catch (e) { return falha(`${nomeAba}: ${e.message} — rode de novo: o que já foi feito não se repete.`); }
    if (r.erro) return falha(`${nomeAba}: ${r.erro}`);
    const s = r.resumo;
    if (aplicar && (s.novas || s.encerradas || s.baCompletados || s.baDeOutraLinha)) {
      _log("SISTEMA", "REAJUSTE", `${s.aba} | ${s.novas} linha(s) nova(s) a partir de ${s.inicio} (${pct}%) · ` +
        `${s.encerradas} vigência(s) encerrada(s) em ${s.fim}` + _textoBAReajuste(s, pctBA));
    }
    if (!aplicar) _gravarPreviaReajusteBA(ss, r.previa, nomePrevia);
    Logger.log(`${aplicar ? "APLICAR REAJUSTE" : "PRÉVIA DO REAJUSTE (nada foi alterado na aba)"} — ${nomeAba} — ${pct}%`);
    Logger.log(`${s.novas} linha(s) nova(s) a partir de ${s.inicio} (fim das atuais em ${s.fim}) · ${s.jaRenovadas} já renovada(s) · ` +
      `${s.semPreco} sem preço · ${s.naoRenovadas} versão(ões) antiga(s) com custo legado na coluna N, encerrada(s)` +
      _textoBAReajuste(s, pctBA));
    if (!aplicar) Logger.log(`Detalhes na aba "${nomePrevia}". Para aplicar: ${cfg.funcao || "a função aplicar… deste cliente"}`);
    return { ok: true, aplicado: aplicar, percentual: pct, inicio: s.inicio, fim: s.fim, total: s.novas, resumo: [s], previa: r.previa };
  } finally {
    lock.releaseLock();
  }
}

// Resumo do BA completado (LOG e log de execução); vazio se nada foi completado.
function _textoBAReajuste(s, pctBA) {
  if (!(s.baCompletados || s.baDeOutraLinha)) return "";
  return ` · BA completado em ${s.baCompletados + s.baDeOutraLinha} linha(s) atual(is): ${s.baCompletados} com RS ${pctBA}%` +
         (s.baDeOutraLinha ? `, ${s.baDeOutraLinha} com o BA da versão mais antiga do item` : "");
}

// Inícios de reajustes anteriores DESTA aba com o mesmo % e outro início, pelo
// LOG ("<aba> | N linha(s) nova(s) a partir de dd/mm/aaaa (<pct>%) · ..."):
// { aaaammdd: "dd/mm/aaaa" }. Só os que criaram linhas.
function _reajustesAnterioresNoLog(ss, nomeAba, pct, inicio) {
  const datas = {};
  const log = ss.getSheetByName(ABA_LOG);
  if (!log || log.getLastRow() < 2) return datas;
  const nIni = _diaNum(inicio), alvo = String(nomeAba).trim().toUpperCase();
  const rx = /^(.+?) \| (\d+) linha\(s\) nova\(s\) a partir de (\d{2}\/\d{2}\/\d{4}) \((-?\d+(?:\.\d+)?)%\)/;
  log.getRange(2, 3, log.getLastRow() - 1, 2).getValues().forEach(l => {
    if (l[0] !== "REAJUSTE") return;
    const m = rx.exec(String(l[1]));
    if (!m || m[1].trim().toUpperCase() !== alvo || !(Number(m[2]) > 0) || Math.abs(Number(m[4]) - pct) > 1e-9) return;
    const n = _diaNum(m[3]);
    if (n && n !== nIni) datas[n] = m[3];
  });
  return datas;
}

// Uma aba: escolhe os itens ativos, completa o BA, monta as linhas novas e, ao
// aplicar, grava em bloco — uma escrita para as linhas novas, blocos de linhas
// seguidas para o BA (só as células que mudam) e uma lista de intervalos para os
// fins. Ordem novas → BA → fins: falha no meio nunca deixa item sem preço.
function _reajusteAbaBA(aba, aplicar, pct, inicio, vespera, pctBA, anteriores) {
  const nome = aba.getName();
  const cliente = nome.replace(/ CLIENTE$/i, "").trim();
  const resumo = { aba: nome, inicio: _fmtDia(inicio, ""), fim: _fmtDia(vespera, ""), novas: 0, encerradas: 0,
                   jaRenovadas: 0, semPreco: 0, naoRenovadas: 0, baCompletados: 0, baDeOutraLinha: 0 };
  const previa = [];
  const nLin = aba.getLastRow() - 1;
  if (nLin < 1) return { resumo, previa };
  const nIni = _diaNum(inicio), nVesp = _diaNum(vespera);
  const nCol = Math.min(COL_CODIGO_CONF, aba.getMaxColumns());
  const dados = aba.getRange(2, 1, nLin, nCol).getValues();
  const rotulosCol = _rotulosColunasPreco(nome), rotulos = rotulosCol.join(" · ");
  const nomeCol = ["preço base (coluna C)"].concat(rotulosCol.map((r, j) => `${r} (coluna ${"IJKL"[j]})`));
  const chave = row => String(row[0]).toUpperCase() + "|" + _pN(row[7]) + "|" + String(row[1] || "").trim().toUpperCase();
  const cel = (row, j) => (row[j] == null ? "" : row[j]);

  // Vigentes na véspera do início; variantes que já têm linha começando no início;
  // linhas começando no início de um reajuste anterior com o mesmo % (LOG).
  const vigentes = [], jaTem = {}, deOutro = [], datasOutro = {};
  dados.forEach((row, i) => {
    if (!row[0]) return;
    const k = chave(row), dIni = _diaNum(row[3]) || 0, dFim = _diaNum(row[4]);
    if (dIni === nIni) jaTem[k] = true;
    if (anteriores[dIni]) { deOutro.push(i + 2); datasOutro[dIni] = anteriores[dIni]; }
    if (dIni <= nVesp && (!dFim || dFim >= nVesp)) vigentes.push({ linha: i + 2, row, k, dIni, dFim });
  });
  if (deOutro.length) {
    const datas = Object.keys(datasOutro).sort().map(n => datasOutro[n]);
    return { resumo, previa, erro: `nada foi alterado: pelo LOG, a aba já recebeu um reajuste de ${pct}% com início em ` +
      `${datas.join(", ")} e ainda tem ${deOutro.length} linha(s) começando nessa data (linha ` +
      `${deOutro.slice(0, 5).join(", ")}${deOutro.length > 5 ? "…" : ""}). Rodar com início em ${_fmtDia(inicio, "")} ` +
      `daria o desconto em dobro. Para usar a data nova, desfaça aquele reajuste nesta aba: apague essas linhas e limpe ` +
      `o fim ${datas.map(t => _fmtDia(_diaAnterior(t), "")).join(", ")} das linhas que ele encerrou.` };
  }
  const atual = {};
  vigentes.forEach(x => { if (!atual[x.k] || x.dIni > atual[x.k].dIni) atual[x.k] = x; });
  // Versões mais antigas de cada item, ainda vigentes e sem a marca 1 (a mais
  // recente primeiro; empate: a primeira da planilha): fonte do preço que falte
  // na linha atual.
  const antigas = {};
  vigentes.forEach(x => { if (atual[x.k] !== x && _pN(x.row[13]) !== 1) (antigas[x.k] = antigas[x.k] || []).push(x); });
  Object.keys(antigas).forEach(k => antigas[k].sort((a, b) => b.dIni - a.dIni));

  const COLS_PRECO = [2, 8, 9, 10, 11]; // C, I, J, K, L
  const novas = [], origem = [], encerrar = [], gravarBA = [];
  // atuais: preço por coluna (C, I, J, K, L) já com o de outra linha / o BA completado.
  const prev = (x, situacao, atuais, novos, aviso) => {
    const r = x.row;
    const atualCol = j => { const v = atuais ? atuais[j] : _pN(r[COLS_PRECO[j]]); return v > 0 ? v : ""; };
    const novaCol = j => (novos && novos[j] !== null ? novos[j] : "");
    previa.push([cliente, rotulos, x.linha, String(r[0]), String(cel(r, 1)), cel(r, 7), cel(r, 6), _fmtDia(r[3], ""), situacao,
                 atualCol(1), novaCol(1), atualCol(2), novaCol(2), atualCol(3), novaCol(3), atualCol(4), novaCol(4), aviso,
                 situacao === "renovar" ? _fmtDia(inicio, "") : ""]);
  };
  vigentes.forEach(x => {
    const row = x.row, marca = _pN(row[13]);
    if (atual[x.k] !== x && marca !== 1) {
      if (marca > 0) {
        resumo.naoRenovadas++;
        if (x.dFim !== nVesp) encerrar.push(x.linha);
        prev(x, "não renovada", null, null, `versão mais antiga do item (a atual é a linha ${atual[x.k].linha}); o valor ` +
          `${row[13]} na coluna N é custo legado, que o app trata como "preço ativado": vigência encerrada em ${_fmtDia(vespera, "")}`);
      }
      return; // vigência antiga superada pela mais recente: não é item ativo
    }
    const atuais = COLS_PRECO.map(c => _pN(row[c]));
    const notas = [], avisos = [];
    // Coluna vazia na linha atual com preço numa versão mais antiga do mesmo item.
    if (atual[x.k] === x) COLS_PRECO.forEach((c, j) => {
      if (atuais[j] > 0) return;
      const fonte = (antigas[x.k] || []).find(y => _pN(y.row[c]) > 0);
      if (!fonte) return;
      atuais[j] = _pN(fonte.row[c]);
      notas.push(`${nomeCol[j]} ${atuais[j]} da linha ${fonte.linha} (versão mais antiga do item; a linha atual está sem)` +
                 (j === 2 ? ", gravado também na linha atual" : ""));
    });
    // BA (coluna J) vazio na linha atual: completado e gravado nela.
    if (!(_pN(row[9]) > 0)) {
      if (atuais[2] > 0) resumo.baDeOutraLinha++;
      else {
        const rs = atuais[1] > 0 ? atuais[1] : atuais[0];
        if (rs > 0) {
          atuais[2] = _precoReajustado(rs, pctBA);
          resumo.baCompletados++;
          notas.push(`BA completado na linha atual: RS ${rs} ${pctBA > 0 ? "+" : ""}${pctBA}% = ${atuais[2]}`);
        }
      }
      if (atuais[2] > 0) gravarBA.push({ linha: x.linha, valor: atuais[2] });
    }
    const novos = atuais.map(v => _precoReajustado(v, pct));
    if (novos.every(v => v === null)) { resumo.semPreco++; prev(x, "sem preço", null, null, "nenhuma coluna de preço preenchida"); return; }

    if (novos[0] !== null) avisos.push(`preço base (coluna C) ${atuais[0]} → ${novos[0]}`);
    if (String(row[6]).trim().toLowerCase() === "metros" && _pN(row[7]) >= 40 && !/cm/i.test(String(row[7])) &&
        /cad\.|cadar|atacad/i.test(row[0] + " " + row[1])) {
      avisos.push("cadarço com unidade metros e medida sem cm: conferir a unidade (a linha nova copia)");
    }
    if (jaTem[x.k]) {
      resumo.jaRenovadas++;
      if (x.dFim !== nVesp) encerrar.push(x.linha);
      prev(x, "já renovada", atuais, null, [`a variante já tem linha começando em ${_fmtDia(inicio, "")}`].concat(notas).join("; "));
      return;
    }
    const fimNova = x.dFim && x.dFim > nVesp ? _dataDoForm(row[4]) : "";
    if (fimNova) avisos.push(`vigência terminava em ${_fmtDia(row[4], "")}: a linha nova mantém esse fim`);
    const preco = (j, c) => (novos[j] !== null ? novos[j] : cel(row, c));
    novas.push([row[0], cel(row, 1), preco(0, 2), inicio, fimNova, cel(row, 5), cel(row, 6), cel(row, 7),
                preco(1, 8), preco(2, 9), preco(3, 10), preco(4, 11), cel(row, 12), marca === 1 ? 1 : ""]);
    origem.push(x);
    if (x.dFim !== nVesp) encerrar.push(x.linha);
    prev(x, "renovar", atuais, novos, notas.concat(avisos).join("; "));
  });

  if (aplicar && novas.length) {
    const ini = aba.getLastRow() + 1, ult = ini + novas.length - 1;
    if (ult > aba.getMaxRows()) aba.insertRowsAfter(aba.getMaxRows(), ult - aba.getMaxRows());
    aba.getRange(ini, 1, novas.length, SCHEMA_CLIENTE.length).setValues(novas);
    aba.getRange(ini, 4, novas.length, 2).setNumberFormat("dd/MM/yyyy");
    // Código do cliente (coluna Q) acompanha o item, como no renovarReferencia
    // (copyTo leva o formato: texto preserva zeros à esquerda).
    if (nCol >= COL_CODIGO_CONF) origem.forEach((x, j) => {
      const q = x.row[COL_CODIGO_CONF - 1];
      if (String(q == null ? "" : q).trim() !== "") aba.getRange(x.linha, COL_CODIGO_CONF).copyTo(aba.getRange(ini + j, COL_CODIGO_CONF));
    });
  }
  // BA completado: só as células que mudam, em blocos de linhas seguidas (nunca a
  // coluna inteira — regravar valores lidos trocaria fórmula por valor).
  if (aplicar && gravarBA.length) {
    gravarBA.sort((a, b) => a.linha - b.linha);
    for (let p = 0; p < gravarBA.length;) {
      let q = p + 1;
      while (q < gravarBA.length && gravarBA[q].linha === gravarBA[q - 1].linha + 1) q++;
      aba.getRange(gravarBA[p].linha, 10, q - p, 1).setValues(gravarBA.slice(p, q).map(g => [g.valor]));
      p = q;
    }
  }
  if (aplicar && encerrar.length) {
    for (let p = 0; p < encerrar.length; p += 400) {
      const lista = aba.getRangeList(encerrar.slice(p, p + 400).map(l => "E" + l));
      lista.setValue(vespera);
      lista.setNumberFormat("dd/MM/yyyy");
    }
  }
  resumo.novas = novas.length;
  resumo.encerradas = encerrar.length;
  return { resumo, previa };
}

// Prévia do reajuste com BA (uma linha por item; a última coluna diz o novo início).
function _gravarPreviaReajusteBA(ss, linhas, nomeAba) {
  const cab = ["Cliente", "Colunas I · J · K · L", "Linha", "Referencia", "Descricao", "Medida", "Unidade", "Vigente desde",
               "Situacao", "I atual", "I novo", "J atual", "J novo", "K atual", "K novo", "L atual", "L novo", "Aviso",
               "Novo preço a partir de"];
  const aba = ss.getSheetByName(nomeAba) || ss.insertSheet(nomeAba);
  aba.clear();
  const todas = [cab].concat(linhas);
  if (todas.length > aba.getMaxRows()) aba.insertRowsAfter(aba.getMaxRows(), todas.length - aba.getMaxRows());
  aba.getRange(1, 1, todas.length, cab.length).setValues(todas);
  aba.getRange(1, 1, 1, cab.length).setFontWeight("bold");
  aba.setFrozenRows(1);
  if (linhas.length) aba.getRange(2, 10, linhas.length, 8).setNumberFormat("0.00");
}

// ============================================================
// REAJUSTE DA DASS (12/2026) — só a aba DASS CLIENTE: desconto PIS/COFINS de
// 3,65% em nova vigência. Separado dos reajustes da DAKOTA (REAJUSTE_* /
// aplicarReajuste) e da RAMARIM: não usa a configuração deles nem muda o que
// eles fazem. Mesma regra do reajuste em massa (_reajusteAba, reaproveitada sem
// alteração): cada coluna de preço (C e I–L) × (1 + percentual/100) sobre o
// próprio valor — coluna vazia fica vazia (nenhum preço é completado) —, o texto
// obs acrescentado ao fim das Observacoes da linha nova e a linha atual encerrada
// na véspera. Rodar no editor do Apps Script (sem token), fora do expediente:
//   1) revisarReajusteDass() — só monta a aba "PREVIA REAJUSTE DASS" (preço atual
//      → novo por coluna, avisos e o novo início). Nada muda na aba do cliente.
//   2) aplicarReajusteDass() — grava.
// Rodar de novo não duplica (variante que já tem linha no início não ganha outra).
// Aba que, pelo LOG, já recebeu um reajuste com o mesmo % e OUTRO início, e ainda
// tem linhas começando nessa data, é recusada sem alterar nada (desconto em dobro).
// Outro cliente com a mesma necessidade: outro objeto de configuração e outro par
// de funções chamando _reajusteCliente.
// ============================================================
const REAJUSTE_DASS = {
  aba: "DASS CLIENTE",
  percentual: -3.65,                 // % sobre o preço atual de cada coluna; negativo = redução
  inicio: "2026-12-18",              // aaaa-mm-dd — DataInicio da linha nova
  obs: "desc. de 3,65% PIS/COFINS",  // acrescentado às Observacoes da linha nova (" · ", sem repetir)
  previa: "PREVIA REAJUSTE DASS",
  funcao: "aplicarReajusteDass()"
};

function revisarReajusteDass() {
  return _reajusteCliente(false, REAJUSTE_DASS);
}

function aplicarReajusteDass() {
  return _reajusteCliente(true, REAJUSTE_DASS);
}

function _reajusteCliente(aplicar, cfg) {
  const falha = erro => { Logger.log(erro); return { ok: false, erro }; };
  const nomeAba = String(cfg.aba || "").trim();
  const pct = Number(cfg.percentual), inicio = _dataDoForm(cfg.inicio);
  if (!inicio || !isFinite(pct) || pct === 0 || pct <= -100) {
    return falha(`Configuração inválida (${nomeAba}): confira o início (aaaa-mm-dd) e o percentual (diferente de zero).`);
  }
  if (!nomeAba.toUpperCase().endsWith(SUFIXO_CLIENTE.toUpperCase())) {
    return falha(`Configuração inválida: "${nomeAba}" não é aba de cliente.`);
  }
  const nomePrevia = String(cfg.previa || ABA_PREVIA_REAJUSTE + " " + nomeAba.replace(/ CLIENTE$/i, "")).trim();
  if (!/^PREVIA /i.test(nomePrevia)) { // a aba da prévia é apagada e regravada a cada revisão
    return falha(`Configuração inválida: a aba da prévia ("${nomePrevia}") deve começar com "PREVIA ".`);
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const aba = ss.getSheetByName(nomeAba);
  if (!aba) return falha(`Aba ${nomeAba} não encontrada.`);
  const obs = String(cfg.obs == null ? "" : cfg.obs).trim();
  const vespera = _diaAnterior(inicio);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return falha("Outra execução do reajuste está em andamento.");
  try {
    const dobro = _reajusteEmDobro(aba, _reajustesAnterioresNoLog(ss, nomeAba, pct, inicio), pct, inicio);
    if (dobro) return falha(`${nomeAba}: ${dobro}`);
    let r;
    try { r = _reajusteAba(aba, aplicar, pct, inicio, vespera, obs); }
    catch (e) { return falha(`${nomeAba}: ${e.message} — rode de novo: o que já foi feito não se repete.`); }
    const s = Object.assign(r.resumo, { inicio: _fmtDia(inicio, ""), fim: _fmtDia(vespera, "") });
    if (aplicar && (s.novas || s.encerradas)) {
      _log("SISTEMA", "REAJUSTE", `${s.aba} | ${s.novas} linha(s) nova(s) a partir de ${s.inicio} (${pct}%) · ` +
        `${s.encerradas} vigência(s) encerrada(s) em ${s.fim}`);
    }
    const previa = r.previa.map(l => l.concat([l[8] === "renovar" ? s.inicio : ""]));
    if (!aplicar) _gravarPreviaReajusteBA(ss, previa, nomePrevia);
    Logger.log(`${aplicar ? "APLICAR REAJUSTE" : "PRÉVIA DO REAJUSTE (nada foi alterado na aba)"} — ${nomeAba} — ${pct}%` +
      (obs ? ` — observação: "${obs}"` : ""));
    Logger.log(`${s.novas} linha(s) nova(s) a partir de ${s.inicio} (fim das atuais em ${s.fim}) · ${s.jaRenovadas} já renovada(s) · ` +
      `${s.semPreco} sem preço · ${s.naoRenovadas} não renovada(s) (custo legado na coluna N)`);
    if (!aplicar) Logger.log(`Detalhes na aba "${nomePrevia}". Para aplicar: ${cfg.funcao || "a função aplicar… deste cliente"}`);
    return { ok: true, aplicado: aplicar, percentual: pct, inicio: s.inicio, fim: s.fim, total: s.novas, resumo: [s], previa };
  } finally {
    lock.releaseLock();
  }
}

// Trava contra desconto em dobro: linhas da aba (com referência) que começam no
// início de um reajuste anterior com o mesmo % (anteriores: _reajustesAnterioresNoLog).
// Devolve o texto do erro, ou "" se não houver.
function _reajusteEmDobro(aba, anteriores, pct, inicio) {
  if (!Object.keys(anteriores).length || aba.getLastRow() < 2) return "";
  const linhas = [], datas = {};
  aba.getRange(2, 1, aba.getLastRow() - 1, 4).getValues().forEach((row, i) => {
    const n = row[0] ? _diaNum(row[3]) : 0;
    if (n && anteriores[n]) { linhas.push(i + 2); datas[n] = anteriores[n]; }
  });
  if (!linhas.length) return "";
  const lista = Object.keys(datas).sort().map(n => datas[n]);
  return `nada foi alterado: pelo LOG, a aba já recebeu um reajuste de ${pct}% com início em ${lista.join(", ")} e ainda ` +
    `tem ${linhas.length} linha(s) começando nessa data (linha ${linhas.slice(0, 5).join(", ")}${linhas.length > 5 ? "…" : ""}). ` +
    `Rodar com início em ${_fmtDia(inicio, "")} daria o desconto em dobro. Para usar a data nova, desfaça aquele reajuste ` +
    `nesta aba: apague essas linhas e limpe o fim ${lista.map(t => _fmtDia(_diaAnterior(t), "")).join(", ")} das linhas que ele encerrou.`;
}

// ============================================================
// SETUP — rodar para criar a estrutura inicial ou após atualizações
// ============================================================
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ui = SpreadsheetApp.getUi();

  let criadas = [];
  let jaExistiam = [];

  // ── ABA VENDEDORES ──────────────────────────────────────────
  let abaV = ss.getSheetByName(ABA_VENDEDORES);
  if (!abaV) {
    abaV = ss.insertSheet(ABA_VENDEDORES);
    abaV.appendRow(["ID", "Nome", "Senha", "Clientes", "Email"]);
    // Admin padrão: id=ADMIN, senha=1234, acesso total
    abaV.appendRow(["ADMIN", "Administrador", "1234", "*", ""]);
    abaV.getRange(1, 1, 1, 5).setFontWeight("bold").setBackground("#0d0f14").setFontColor("#e8a020");
    abaV.setColumnWidth(1, 80);
    abaV.setColumnWidth(2, 180);
    abaV.setColumnWidth(3, 100);
    abaV.setColumnWidth(4, 280);
    abaV.setColumnWidth(5, 200);
    criadas.push(ABA_VENDEDORES);
  } else {
    // Garantir coluna Email no cabeçalho se já existir a aba
    const cab = abaV.getRange(1, 1, 1, 5).getValues()[0];
    if (!cab[4] || cab[4].toString().trim() === "") {
      abaV.getRange(1, 5).setValue("Email");
    }
    jaExistiam.push(ABA_VENDEDORES);
  }

  // ── ABA LOG ────────────────────────────────────────────────
  let abaLog = ss.getSheetByName(ABA_LOG);
  if (!abaLog) {
    abaLog = ss.insertSheet(ABA_LOG);
    abaLog.appendRow(["Data/Hora", "Vendedor", "Ação", "Detalhe"]);
    abaLog.getRange(1, 1, 1, 4).setFontWeight("bold").setBackground("#0d0f14").setFontColor("#e8a020");
    abaLog.setColumnWidth(1, 160);
    abaLog.setColumnWidth(2, 140);
    abaLog.setColumnWidth(3, 120);
    abaLog.setColumnWidth(4, 300);
    criadas.push(ABA_LOG);
  } else {
    jaExistiam.push(ABA_LOG);
  }

  // ── ABA EXEMPLO DE CLIENTE ─────────────────────────────────
  const abaExemplo = "EXEMPLO CLIENTE";
  let abaEx = ss.getSheetByName(abaExemplo);
  if (!abaEx) {
    abaEx = ss.insertSheet(abaExemplo);
    abaEx.appendRow(SCHEMA_CLIENTE.map(c => c.nome));
    abaEx.getRange(1, 1, 1, SCHEMA_CLIENTE.length).setFontWeight("bold").setBackground("#0d0f14").setFontColor("#e8a020");
    // Linhas de exemplo
    abaEx.appendRow(["CAD001-BRANCO", "Cadarço Tênis Branco", 1.00, new Date(), "", "Preço por par", "pares", 100, 0, 0, 0, 0]);
    abaEx.appendRow(["FIT001-PRETO", "Fita Elástica Preta 10mm", 0.90, new Date(), "", "Preço por metro", "metros", 10, 0, 0, 0, 0]);
    SCHEMA_CLIENTE.forEach((c, i) => abaEx.setColumnWidth(i + 1, c.largura));
    // Formatar coluna de datas
    abaEx.getRange(2, 4, 100, 2).setNumberFormat("dd/MM/yyyy");
    criadas.push(abaExemplo);
  } else {
    jaExistiam.push(abaExemplo);
  }

  // ── PROTEGER ABA LOG (somente leitura para editores) ───────
  try {
    const protecoes = abaLog.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    if (protecoes.length === 0) {
      const prot = abaLog.protect().setDescription("LOG protegido — não editar manualmente");
      prot.removeEditors(prot.getEditors());
      if (prot.canDomainEdit()) prot.setDomainEdit(false);
    }
  } catch(e) { /* ignora erro de permissão */ }

  // ── MIGRAÇÃO DE SCHEMA ─────────────────────────────────────
  const migracao = migrarSchema();

  // ── RELATÓRIO FINAL ────────────────────────────────────────
  const msg = [
    "✅ Setup concluído!\n",
    criadas.length              ? "Criadas: "                + criadas.join(", ")           : "",
    jaExistiam.length           ? "Já existiam: "            + jaExistiam.join(", ")        : "",
    migracao.adicionadas.length ? "\n── Colunas adicionadas ──\n" + migracao.adicionadas.join("\n") : "── Schema das abas de cliente: OK",
    migracao.erros.length       ? "\n⚠️ Erros na migração:\n"  + migracao.erros.join("\n")  : "",
    "",
    "── Credencial admin padrão ──",
    "ID: ADMIN",
    "Senha: 1234",
    "(Altere a senha após o primeiro acesso)"
  ].filter(Boolean).join("\n");

  ui.alert("Setup — Tabela de Preços Marfim", msg, ui.ButtonSet.OK);
}

function _log(vendedor, acao, detalhe) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let aba = ss.getSheetByName(ABA_LOG);
    if (!aba) {
      aba = ss.insertSheet(ABA_LOG);
      aba.appendRow(["Data/Hora", "Vendedor", "Ação", "Detalhe"]);
    }
    aba.appendRow([new Date(), vendedor, acao, detalhe]);
  } catch (e) { /* log não pode travar o sistema */ }
}
