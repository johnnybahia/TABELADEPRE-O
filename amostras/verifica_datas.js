"use strict";
// Teste das DATAS do Codigo.gs: gravar/comparar DataInicio e DataFim e reparar as
// datas gravadas com o erro de fuso (versão 1.1.1 e anteriores recuavam 1 dia a
// cada salvamento). Carrega o Codigo.gs REAL num sandbox com uma planilha
// simulada no fuso America/Sao_Paulo (UTC−3, o da planilha real).
// Uso: node amostras/verifica_datas.js [caminho/do/Codigo.gs]
const TZ = "America/Sao_Paulo";
if (process.env.TZ !== TZ) { // o fuso local do processo precisa ser o do script do Apps Script
  const r = require("child_process").spawnSync(process.execPath, [__filename, ...process.argv.slice(2)],
    { stdio: "inherit", env: Object.assign({}, process.env, { TZ }) });
  process.exit(r.status === null ? 1 : r.status);
}
const fs = require("fs"), vm = require("vm"), path = require("path");
const arquivo = process.argv[2] || path.join(__dirname, "..", "Codigo.gs");

// ---------- Utilities.formatDate ----------
function fmtTz(d, tz, pat) {
  const p = {};
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(d).forEach(x => { p[x.type] = x.value; });
  const m = { yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second };
  return pat.replace(/yyyy|MM|dd|HH|mm|ss/g, t => m[t]);
}

// ---------- planilha simulada (só o que o Codigo.gs usa aqui) ----------
const colNum = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const vazio = x => x === "" || x == null;
class Aba {
  constructor(nome, linhas) { this.nome = nome; this.v = []; this.fmt = {}; (linhas || []).forEach(l => this.appendRow(l)); }
  getName() { return this.nome; }
  getLastRow() { for (let r = this.v.length; r >= 1; r--) if ((this.v[r - 1] || []).some(x => !vazio(x))) return r; return 0; }
  getLastColumn() { return Math.max(0, ...this.v.map(l => { for (let c = l.length; c >= 1; c--) if (!vazio(l[c - 1])) return c; return 0; })); }
  getMaxRows() { return this.limiteLinhas || Math.max(1000, this.v.length); } // limiteLinhas: simula aba "cheia"
  insertRowsAfter(pos, n) { if (this.limiteLinhas) this.limiteLinhas += n; this.linhasInseridas = (this.linhasInseridas || 0) + n; return this; }
  getMaxColumns() { return this.maxCols || Math.max(26, ...this.v.map(l => l.length)); }
  _get(r, c) { const x = (this.v[r - 1] || [])[c - 1]; return x instanceof Date ? new Date(x.getTime()) : (x == null ? "" : x); }
  _set(r, c, x) {
    while (this.v.length < r) this.v.push([]);
    const l = this.v[r - 1]; while (l.length < c) l.push("");
    l[c - 1] = x instanceof Date ? new Date(x.getTime()) : x;
  }
  getRange(a, b, nr, nc) {
    let it;
    if (typeof a === "string") {
      const m = a.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
      const r = +m[2], c = colNum(m[1]);
      it = new Intervalo(this, r, c, m[3] ? +m[4] - r + 1 : 1, m[3] ? colNum(m[3]) - c + 1 : 1);
    } else it = new Intervalo(this, a, b, nr || 1, nc || 1);
    // como no Apps Script: intervalo além da última linha da aba é erro (appendRow estende)
    if (this.limiteLinhas && it.r + it.nr - 1 > this.limiteLinhas) throw new Error("intervalo fora da aba");
    return it;
  }
  getRangeList(lista) {
    const rs = lista.map(a => this.getRange(a));
    this.chamadasRangeList = (this.chamadasRangeList || 0) + 1;
    return { setValue(x) { rs.forEach(r => r.setValue(x)); return this; },
             setNumberFormat(f) { rs.forEach(r => r.setNumberFormat(f)); return this; } };
  }
  clear() { this.v = []; this.fmt = {}; return this; }
  setFrozenRows(n) { this.congeladas = n; return this; }
  getDataRange() { return new Intervalo(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  appendRow(l) { const r = this.getLastRow() + 1; l.forEach((x, i) => this._set(r, i + 1, x)); if (this.limiteLinhas && r > this.limiteLinhas) this.limiteLinhas = r; return this; }
  copyTo(ss) { const c = new Aba("Cópia de " + this.nome); c.v = this.v.map(l => l.slice()); ss.abas[c.nome] = c; return c; }
  setName(n) { delete planilha.abas[this.nome]; this.nome = n; planilha.abas[n] = this; return this; }
}
class Intervalo {
  constructor(aba, r, c, nr, nc) { Object.assign(this, { aba, r, c, nr, nc }); }
  _cada(f) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) f(this.r + i, this.c + j, i, j); return this; }
  getValues() { const o = []; this._cada((r, c, i) => { (o[i] = o[i] || []).push(this.aba._get(r, c)); }); return o; }
  getValue() { return this.aba._get(this.r, this.c); }
  setValues(m) { return this._cada((r, c, i, j) => this.aba._set(r, c, m[i][j])); }
  setValue(x) { return this._cada((r, c) => this.aba._set(r, c, x)); }
  setNumberFormat(f) { return this._cada((r, c) => { this.aba.fmt[r + "," + c] = f; }); }
  setFontWeight() { return this; }
  getNumberFormat() { return this.aba.fmt[this.r + "," + this.c] || ""; }
  copyTo(dest) { // valor + formato, como o Range.copyTo do Apps Script
    return this._cada((r, c, i, j) => {
      const k = (dest.r + i) + "," + (dest.c + j), f = this.aba.fmt[r + "," + c];
      dest.aba._set(dest.r + i, dest.c + j, this.aba._get(r, c));
      if (f) dest.aba.fmt[k] = f; else delete dest.aba.fmt[k];
    });
  }
}
const planilha = {
  abas: {}, tz: TZ,
  getId() { return "TESTE"; },
  getSheetByName(n) { return this.abas[n] || null; },
  getSheets() { return Object.values(this.abas); },
  insertSheet(n) { return (this.abas[n] = new Aba(n)); },
  getSpreadsheetTimeZone() { return this.tz; }
};
const CABECALHO = ["Referencia", "Descricao", "Preco", "DataInicio", "DataFim", "Observacoes", "Unidade",
  "MedidaBase", "PrecoRS", "PrecoBA", "PrecoCE", "PrecoMG", "Peso", "PrecoAtivo"];
const novaAba = (nome, linhas) => (planilha.abas[nome] = new Aba(nome, [CABECALHO].concat(linhas || [])));
planilha.abas.VENDEDORES = new Aba("VENDEDORES", [["ID", "Nome", "Senha", "Clientes", "Email"], ["ADM", "Admin", "x", "*", ""]]);

// ---------- sandbox com o Codigo.gs real ----------
const logger = [];
const sb = {
  console, Math, Date, JSON, parseInt, parseFloat, isNaN, RegExp, String, Number, Array, Object, Boolean, Intl, Error,
  SpreadsheetApp: { getActiveSpreadsheet: () => planilha, flush() {} },
  Session: { getScriptTimeZone: () => TZ },
  Utilities: { formatDate: (d, tz, pat) => {
    if (!(d instanceof Date) || isNaN(d.getTime())) throw new Error("Invalid argument");
    return fmtTz(d, tz, pat);
  } },
  CacheService: { getScriptCache: () => ({ get: () => "ADM", put() {}, remove() {} }) },
  Logger: { log: s => { logger.push(String(s)); } },
  LockService: { getScriptLock: () => ({ tryLock: () => !sb.travado, releaseLock() {} }) }
};
vm.createContext(sb);
vm.runInContext(fs.readFileSync(arquivo, "utf8"), sb, { filename: "Codigo.gs" });

// ---------- utilitários do teste ----------
let total = 0, falhas = 0;
const ok = (cond, msg) => { total++; if (!cond) { falhas++; console.log("   ✗ " + msg); } };
const secao = (nome, f) => {
  const antes = falhas;
  try { f(); } catch (e) { falhas++; total++; console.log("   ✗ exceção: " + e.message); }
  console.log((falhas === antes ? "✅ " : "❌ ") + nome);
};
const dia = d => d instanceof Date ? fmtTz(d, TZ, "dd/MM/yyyy") : String(d);
const hora = d => d instanceof Date ? fmtTz(d, TZ, "HH:mm") : "";
const toISO = s => (!s || s === "Sem vencimento") ? "" : s.split("/").reverse().join("-"); // igual ao Index.html
const dados = o => Object.assign({ ref: "", descricao: "teste", preco: 0, dataInicio: "", dataFim: "", obs: "",
  unidade: "metros", medidaBase: "6", precoRS: "1,00", precoBA: "", precoCE: "", precoMG: "", peso: "" }, o);
const refs = aba => sb.getReferencias(aba, "", "tok").refs;
const linhaPlan = (...vals) => { const l = CABECALHO.map(() => ""); vals.forEach((v, i) => { l[i] = v; }); return l; };

// ---------- 1. helpers ----------
secao("helpers de data (_diaNum, _dataDoForm, _diaAnterior, _fmtDia)", () => {
  ok(sb._diaNum("2026-11-25") === 20261125, "aaaa-mm-dd");
  ok(sb._diaNum("25/11/2026") === 20261125, "dd/mm/aaaa");
  ok(sb._diaNum("2026-02-31") === null && sb._diaNum("31/02/2026") === null, "data inexistente vira null");
  ok(sb._diaNum("29/02/2028") === 20280229, "29/02 em ano bissexto");
  ok(sb._diaNum("") === null && sb._diaNum(null) === null && sb._diaNum("abc") === null, "vazio/texto");
  ok(sb._diaNum(new Date(2026, 3, 6)) === 20260406, "data digitada na planilha (meia-noite local)");
  ok(sb._diaNum(new Date("2026-04-06")) === 20260405, "gravação antiga (meia-noite UTC) aparece no dia anterior");
  const d = sb._dataDoForm("2026-04-06");
  ok(dia(d) === "06/04/2026" && hora(d) === "12:00", "_dataDoForm grava o dia certo ao meio-dia: " + dia(d) + " " + hora(d));
  ok(dia(sb._diaAnterior("2026-03-01")) === "28/02/2026", "_diaAnterior vira o mês");
  ok(sb._fmtDia("2026-01-05", "-") === "05/01/2026" && sb._fmtDia("", "-") === "-", "_fmtDia");
});

// ---------- 2. salvar → ler → editar 3x mantém a data ----------
const abaT = novaAba("TESTE CLIENTE");
secao("cadastrar e editar 3x não recua a data", () => {
  let r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M1", dataInicio: "2026-04-06", dataFim: "2026-12-31" }), "tok", null, "");
  ok(r.ok, "cadastro: " + JSON.stringify(r));
  for (let i = 1; i <= 3; i++) {
    const ref = refs("TESTE CLIENTE").find(x => x.ref === "M1");
    ok(ref.dataInicio === "06/04/2026" && ref.dataFim === "31/12/2026", `leitura ${i}: ${ref.dataInicio} → ${ref.dataFim}`);
    r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M1", dataInicio: toISO(ref.dataInicio), dataFim: toISO(ref.dataFim) }), "tok", ref.linha, "");
    ok(r.ok, `edição ${i}: ` + JSON.stringify(r));
  }
  const ref = refs("TESTE CLIENTE").find(x => x.ref === "M1");
  ok(ref.dataInicio === "06/04/2026" && ref.dataFim === "31/12/2026", `após 3 edições: ${ref.dataInicio} → ${ref.dataFim}`);
  ok(abaT.getRange(2, 4).getNumberFormat() === "dd/MM/yyyy" && abaT.getRange(2, 5).getNumberFormat() === "dd/MM/yyyy", "formato dd/MM/yyyy em D:E");
  ok(hora(abaT.getRange(2, 4).getValue()) === "12:00", "gravada ao meio-dia");
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M9", dataInicio: "2026-13-01" }), "tok", null, "");
  ok(!r.ok && /inválida/.test(r.erro), "data inválida é recusada: " + JSON.stringify(r));
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M9", dataInicio: "2026-05-10", dataFim: "2026-05-09" }), "tok", null, "");
  ok(!r.ok && /anterior/.test(r.erro), "fim antes do início é recusado");
});

// ---------- 3. Atualizar preço (renovarReferencia) ----------
secao("Atualizar preço: fim da linha antiga = véspera do novo início", () => {
  const r = sb.renovarReferencia("TESTE CLIENTE", 2, { preco: 0, precoRS: "2,00", precoBA: "", precoCE: "", precoMG: "", dataInicio: "2026-11-25", dataFim: "" }, "tok");
  ok(r.ok, "renovar: " + JSON.stringify(r));
  const lista = refs("TESTE CLIENTE");
  const antiga = lista.find(x => x.linha === 2), nova = lista.find(x => x.linha === 3);
  ok(antiga.dataFim === "24/11/2026", "fim da antiga: " + antiga.dataFim);
  ok(nova && nova.dataInicio === "25/11/2026" && nova.dataFim === "Sem vencimento", "início da nova: " + (nova && nova.dataInicio));
  ok(abaT.getRange(3, 4).getNumberFormat() === "dd/MM/yyyy", "formato na linha nova");
  const inv = sb.renovarReferencia("TESTE CLIENTE", 3, { preco: 0, precoRS: "2,00", dataInicio: "2026-02-30", dataFim: "" }, "tok");
  ok(!inv.ok && /inválida/.test(inv.erro), "data inválida é recusada");
});

// ---------- 4. conflito de vigência comparado por DIA ----------
secao("conflito de vigência no mesmo dia (início digitado à mão × novo)", () => {
  abaT.appendRow(linhaPlan("M2", "legado", 0, new Date(2026, 10, 25), "", "", "metros", 6, 1));
  const linhaM2 = abaT.getLastRow();
  let r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M2", descricao: "legado", dataInicio: "2026-11-25" }), "tok", null, "atualizar");
  ok(!r.ok && /igual ou posterior/.test(r.erro), "mesmo dia no modo atualizar é bloqueado: " + JSON.stringify(r));
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M2", descricao: "legado", dataInicio: "2026-11-25" }), "tok", null, "");
  ok(!r.ok && r.conflito, "mesmo dia abre o modal de conflito");
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M2", descricao: "legado", dataInicio: "2026-11-26" }), "tok", null, "atualizar");
  ok(r.ok && r.vigenciasEncerradas === 1, "dia seguinte encerra a anterior: " + JSON.stringify(r));
  const lista = refs("TESTE CLIENTE");
  ok(lista.find(x => x.linha === linhaM2).dataFim === "25/11/2026", "fim da legada = 25/11/2026");
  ok(lista.some(x => x.ref === "M2" && x.dataInicio === "26/11/2026"), "nova começa em 26/11/2026");

  abaT.appendRow(linhaPlan("M3", "legado", 0, new Date(2026, 0, 1), new Date(2026, 10, 25), "", "metros", 6, 1));
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M3", descricao: "legado", dataInicio: "2026-11-25" }), "tok", null, "");
  ok(!r.ok && r.conflito, "início no mesmo dia do fim digitado à mão é conflito");
  ok(r.conflitos && r.conflitos[0].dataFim === "25/11/2026", "modal mostra o fim certo");
  r = sb.salvarReferencia("TESTE CLIENTE", dados({ ref: "M3", descricao: "legado", dataInicio: "2026-11-26" }), "tok", null, "");
  ok(r.ok, "dia seguinte ao fim não conflita");
});

// ---------- 5. reparo das datas gravadas com o erro ----------
secao("revisarDatasDeslocadas / corrigirDatasDeslocadas", () => {
  const abaR = novaAba("REPARO CLIENTE", [
    linhaPlan("R1", "digitada", 0, new Date(2021, 0, 21)),                          // L2 intocada
    linhaPlan("M10", "bug 1x", 0, new Date("2026-04-06")),                         // L3 05/04 → 06/04
    linhaPlan("R4", "bug ini+fim", 0, new Date("2026-11-25"), new Date("2026-12-31")), // L4 → 25/11 e 31/12
    linhaPlan("R5", "ja corrigida", 0, new Date(2026, 3, 6, 12)),                  // L5 intocada
    linhaPlan("R6", "inverteria", 0, new Date("2026-05-10"), new Date(2026, 4, 9)), // L6 pulada
    linhaPlan("R7", "texto", 0, "15/03/2026"),                                     // L7 ignorada
    linhaPlan("", "sem ref", 0, new Date("2026-06-01"))                            // L8 ignorada
  ]);
  const log = planilha.getSheetByName("LOG") || planilha.insertSheet("LOG");
  log.appendRow([new Date(), "ADM", "EDITAR", "REPARO CLIENTE | m10"]);
  log.appendRow([new Date(), "ADM", "EDITAR", "REPARO CLIENTE | M10"]);

  let r = sb.revisarDatasDeslocadas();
  ok(r.ok && r.celulas === 3 && r.puladas === 1, `revisar: ${r.celulas} a corrigir, ${r.puladas} pulada(s)`);
  ok(r.itens.every(t => t.aba === "REPARO CLIENTE"), "nada listado nas linhas gravadas pela versão nova (TESTE CLIENTE)");
  ok(dia(abaR.getRange(3, 4).getValue()) === "05/04/2026", "revisar não altera a planilha");
  const m10 = r.itens.find(t => t.ref === "M10");
  ok(m10 && m10.atual === "05/04/2026" && m10.corrigida === "06/04/2026" && m10.gravacoesLog === 2 && /2 vezes/.test(m10.aviso),
    "M10 listada com o aviso do LOG: " + JSON.stringify(m10));

  r = sb.corrigirDatasDeslocadas();
  ok(r.ok && r.celulas === 3 && r.puladas === 1, `corrigir: ${r.celulas} corrigida(s), ${r.puladas} pulada(s)`);
  ok(dia(abaR.getRange(2, 4).getValue()) === "21/01/2021", "digitada à mão intocada");
  ok(dia(abaR.getRange(3, 4).getValue()) === "06/04/2026" && hora(abaR.getRange(3, 4).getValue()) === "12:00", "M10 → 06/04/2026 ao meio-dia");
  ok(dia(abaR.getRange(4, 4).getValue()) === "25/11/2026" && dia(abaR.getRange(4, 5).getValue()) === "31/12/2026", "R4 início e fim");
  ok(abaR.getRange(4, 5).getNumberFormat() === "dd/MM/yyyy", "formato aplicado");
  ok(hora(abaR.getRange(5, 4).getValue()) === "12:00" && dia(abaR.getRange(5, 4).getValue()) === "06/04/2026", "já corrigida intocada");
  ok(dia(abaR.getRange(6, 4).getValue()) === "09/05/2026", "a que inverteria não foi alterada");
  ok(abaR.getRange(7, 4).getValue() === "15/03/2026", "texto intocado");
  ok(dia(abaR.getRange(8, 4).getValue()) === "31/05/2026", "linha sem referência intocada");
  ok(log.getDataRange().getValues().some(l => l[2] === "CORRIGIR_DATAS"), "registrado no LOG");

  r = sb.revisarDatasDeslocadas();
  ok(r.celulas === 0 && r.puladas === 1, "segunda revisão: nada a corrigir (idempotente)");

  planilha.tz = "America/Manaus";
  r = sb.corrigirDatasDeslocadas();
  ok(!r.ok && /Fuso do script/.test(r.erro), "fusos diferentes: corrigir recusa");
  ok(sb.revisarDatasDeslocadas().ok && logger.some(l => /fusos diferentes/.test(l)), "fusos diferentes: revisar avisa");
  planilha.tz = TZ;
});

// ---------- 6. coluna Q: código do cliente (fora do SCHEMA_CLIENTE) ----------
secao("coluna Q (código do cliente): leitura, edição, renovar e atualizar preço", () => {
  const Q = vm.runInContext("COL_CODIGO_CONF", sb); // const de topo não vira propriedade do sandbox
  ok(Q === 17, "COL_CODIGO_CONF = 17 (coluna Q)");
  const abaQ = novaAba("CODIGO CLIENTE", [
    linhaPlan("Q1", "item q", 0, new Date(2026, 0, 1), "", "", "metros", 6, 1),     // L2 texto
    linhaPlan("Q2", "sem codigo", 0, new Date(2026, 0, 1), "", "", "metros", 6, 1), // L3
    linhaPlan("Q3", "numero", 0, new Date(2026, 0, 1), "", "", "metros", 6, 1),     // L4 número
    linhaPlan("Q4", "data", 0, new Date(2026, 0, 1), "", "", "metros", 6, 1)        // L5 data
  ]);
  abaQ.getRange(1, Q).setValue("Codigo do cliente"); // cabeçalho livre: ignorado
  abaQ.getRange(2, Q).setValue(" 05002.585/1 | 471949 ").setNumberFormat("@");
  abaQ.getRange(4, Q).setValue(1229356);
  abaQ.getRange(5, Q).setValue(new Date(2026, 4, 1));
  const lista = refs("CODIGO CLIENTE"), por = l => lista.find(x => x.linha === l);
  ok(por(2).codigoConf === "05002.585/1 | 471949", "texto lido e aparado: " + JSON.stringify(por(2).codigoConf));
  ok(por(3).codigoConf === "", "linha sem código: vazio");
  ok(por(4).codigoConf === "1229356", "número vira texto: " + JSON.stringify(por(4).codigoConf));
  ok(por(5).codigoConf === "", "data (célula mal digitada) fica de fora");

  let r = sb.salvarReferencia("CODIGO CLIENTE", dados({ ref: "Q1", descricao: "item q", dataInicio: "2026-01-01", precoRS: "1,10" }), "tok", 2, "");
  ok(r.ok && abaQ.getRange(2, Q).getValue() === " 05002.585/1 | 471949 ", "edição pelo formulário preserva a Q: " + JSON.stringify(r));

  const renovar = (linha, ini) => sb.renovarReferencia("CODIGO CLIENTE", linha, { preco: 0, precoRS: "1,20", precoBA: "", precoCE: "", precoMG: "", dataInicio: ini, dataFim: "" }, "tok");
  r = renovar(2, "2026-06-01");
  let nova = abaQ.getLastRow();
  ok(r.ok && abaQ.getRange(nova, 1).getValue() === "Q1" && abaQ.getRange(nova, Q).getValue() === " 05002.585/1 | 471949 "
    && abaQ.getRange(nova, Q).getNumberFormat() === "@", "renovar copia o código (e o formato texto) para a nova vigência");
  r = renovar(3, "2026-06-01");
  ok(r.ok && abaQ.getRange(abaQ.getLastRow(), Q).getValue() === "", "renovar linha sem código: Q vazia");

  r = sb.salvarReferencia("CODIGO CLIENTE", dados({ ref: "Q3", descricao: "numero", dataInicio: "2026-07-01", precoRS: "1,30" }), "tok", null, "atualizar");
  nova = abaQ.getLastRow();
  ok(r.ok && r.vigenciasEncerradas === 1 && abaQ.getRange(nova, 1).getValue() === "Q3" && abaQ.getRange(nova, Q).getValue() === 1229356,
    "Atualizar preço: linha nova herda o código da vigência encerrada: " + JSON.stringify(r));
  r = sb.salvarReferencia("CODIGO CLIENTE", dados({ ref: "Q2", descricao: "sem codigo", dataInicio: "2026-08-01", precoRS: "1,40" }), "tok", null, "atualizar");
  ok(r.ok && abaQ.getRange(abaQ.getLastRow(), Q).getValue() === "", "Atualizar preço de item sem código: Q vazia");
  r = sb.salvarReferencia("CODIGO CLIENTE", dados({ ref: "Q9", descricao: "novo", dataInicio: "2026-07-01" }), "tok", null, "");
  ok(r.ok && abaQ.getRange(abaQ.getLastRow(), Q).getValue() === "", "cadastro novo: Q vazia");

  abaQ.maxCols = 14; // aba com menos colunas que a Q
  r = renovar(4, "2026-09-01");
  ok(r.ok, "aba sem a coluna Q: renovar funciona: " + JSON.stringify(r));
  abaQ.maxCols = 0;
});

// ---------- 7. reajuste em massa (revisarReajuste / aplicarReajuste) ----------
secao("reajuste em massa: prévia, linhas novas, fim das atuais, idempotência", () => {
  // regras do reajuste com início em 01/01/2027, todas as abas e sem observação
  const rev = () => sb._reajusteEmMassa(false, -3.65, "2027-01-01");
  const apl = () => sb._reajusteEmMassa(true, -3.65, "2027-01-01");
  const pr = sb._precoReajustado;
  ok(pr(0.68, -3.65) === 0.66 && pr(0.71, -3.65) === 0.68 && pr(3.7, -3.65) === 3.56 && pr(2.88, -3.65) === 2.77,
    "arredonda ao centavo mais próximo (planilha da simulação)");
  ok(pr(10, -3.65) === 9.64 && pr("R$ 0,89", -3.65) === 0.86 && pr("1.234,56", -3.65) === 1189.5,
    "metade para cima sem erro de ponto flutuante (10,00 → 9,64), texto R$ e milhar");
  ok(pr("", -3.65) === null && pr(0, -3.65) === null && pr("abc", -3.65) === null, "sem preço → null");
  ok(pr(170, -3.65) === 163.8 && pr(1, 5) === 1.05 && pr(1, 1.5) === 1.02 && pr(0.3, -5) === 0.29 && pr(4.6, -2.5) === 4.49,
    "metade sempre para cima, também onde a conta em ponto flutuante erra (163,795 → 163,80; 1,015 → 1,02; 0,285 → 0,29; 4,485 → 4,49)");

  const Q = vm.runInContext("COL_CODIGO_CONF", sb);
  const d = (a, m, dd) => new Date(a, m - 1, dd);
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n)) delete planilha.abas[n]; }); // só as abas deste teste
  const aba = novaAba("REAJ CLIENTE", [
    linhaPlan("A1", "fita", 0, d(2026, 1, 1), "", "obs a1", "metros", 6, 1, 0.97, "", ""),     // L2 atual
    linhaPlan("A1", "fita", 0, d(2025, 1, 1), "", "", "metros", 6, 1.1, 1.05),                 // L3 versão antiga (sem marca)
    linhaPlan("A2", "atac", 0, d(2026, 3, 1), d(2027, 3, 31), "", "pares", "100cm", 10),       // L4 fim depois da véspera
    linhaPlan("A3", "x", 0, d(2024, 1, 1), "", "", "PAR", "100cm", 2, 2, "", "", "", "1,06"),  // L5 antiga c/ custo legado na N
    linhaPlan("A3", "x", 0, d(2026, 5, 1), "", "", "PAR", "100cm", 2.2, 2.1),                  // L6 atual
    linhaPlan("A4", "y", 0, d(2025, 6, 1), "", "obs 1", "metros", 6, 1.5, "", "", "", "", 1),  // L7 duplicata deliberada (N = 1)
    linhaPlan("A4", "y", 0, d(2026, 6, 1), "", "obs 2", "metros", 6, 1.6),                     // L8 atual
    linhaPlan("A5", "sem preco", 0, d(2026, 1, 1), "", "", "metros", 6, 0, "", ""),            // L9 sem preço
    linhaPlan("A6", "vencida", 0, d(2026, 1, 1), d(2026, 11, 30), "", "metros", 6, 3),         // L10 vencida
    linhaPlan("A7", "com codigo", 0, d(2026, 2, 1), "", "", "metros", 6, 1.2, "", "", "", "12g"), // L11 código na Q, peso
    linhaPlan("A8", "texto", 0, d(2026, 2, 1), "", "", "metros", 6, "R$ 0,89", "R$ 0,90"),     // L12 preço em texto
    linhaPlan("A9", "ja", 0, d(2026, 1, 1), "", "", "metros", 6, 1),                           // L13 atual de item já renovado
    linhaPlan("A9", "ja", 0, d(2027, 1, 1), "", "", "metros", 6, 0.96),                        // L14 renovação já feita
    linhaPlan("A10", "(cad.tear pol.)", 0, d(2026, 1, 1), "", "", "metros", 100, 1),           // L15 cadarço como metros/100
    linhaPlan("A11", "preto", 0, d(2026, 1, 1), "", "", "metros", 6, 1),                       // L16 variante por descrição
    linhaPlan("A11", "cores", 0, d(2026, 1, 1), "", "", "metros", 6, 1.3),                     // L17 outra variante
    linhaPlan("", "linha sem referencia", 0, d(2026, 1, 1), "", "", "metros", 6, 1)            // L18 ignorada
  ]);
  aba.getRange(11, Q).setValue("006459141").setNumberFormat("@");
  const antes = JSON.stringify(aba.v);

  // prévia: nada muda nas abas de cliente
  let r = rev();
  ok(r.ok && !r.aplicado && JSON.stringify(aba.v) === antes, "revisar não altera a aba do cliente");
  const pv = planilha.abas["PREVIA REAJUSTE"];
  ok(pv && pv.getLastRow() === r.previa.length + 1 && pv.congeladas === 1, "prévia gravada na aba PREVIA REAJUSTE");
  const sit = l => (r.previa.find(p => p[2] === l) || [])[8];
  ok(["renovar", "renovar", "renovar", "renovar", "renovar", "renovar", "renovar", "renovar", "renovar", "renovar"]
      .every((s, i) => sit([2, 4, 6, 7, 8, 11, 12, 15, 16, 17][i]) === s), "itens ativos: renovar");
  ok(sit(5) === "não renovada" && sit(9) === "sem preço" && sit(13) === "já renovada" && !sit(3) && !sit(10) && !sit(14) && !sit(18),
    "custo legado / sem preço / já renovada / antiga / vencida / sem referência");
  ok(r.total === 10 && r.resumo[0].novas === 10 && r.resumo[0].naoRenovadas === 1 && r.resumo[0].semPreco === 1 && r.resumo[0].jaRenovadas === 1,
    "resumo da prévia: " + JSON.stringify(r.resumo[0]));
  const pl2 = r.previa.find(p => p[2] === 2);
  ok(pl2[1] === "RS · BA · CE · MG" && pl2[9] === 1 && pl2[10] === 0.96 && pl2[11] === 0.97 && pl2[12] === 0.93 && pl2[13] === "" && pl2[14] === "",
    "prévia: rótulos e preço atual → novo por coluna: " + JSON.stringify(pl2));
  ok(/unidade metros/.test(r.previa.find(p => p[2] === 15)[17]), "prévia avisa cadarço com unidade metros");
  ok(/31\/03\/2027/.test(r.previa.find(p => p[2] === 4)[17]), "prévia avisa fim mantido");

  // aplicar
  const ultimaAntes = aba.getLastRow();
  aba.limiteLinhas = ultimaAntes; // aba "cheia": o bloco novo exige inserir linhas
  r = apl();
  ok(r.ok && r.aplicado && r.total === 10, "aplicar: " + JSON.stringify(r.resumo));
  ok(aba.linhasInseridas === 10 && aba.getLastRow() === ultimaAntes + 10, "linhas novas no fim (com inserção de linhas na aba cheia)");
  ok(aba.chamadasRangeList === 1, "fins gravados numa única lista de intervalos");
  const nova = l => aba.v[ultimaAntes + [2, 4, 6, 7, 8, 11, 12, 15, 16, 17].indexOf(l)]; // ordem da planilha
  const c = (row, j) => row[j];
  let n = nova(2);
  ok(c(n, 0) === "A1" && c(n, 1) === "fita" && dia(c(n, 3)) === "01/01/2027" && hora(c(n, 3)) === "12:00" && c(n, 4) === ""
    && c(n, 5) === "obs a1" && c(n, 6) === "metros" && c(n, 7) === 6 && c(n, 8) === 0.96 && c(n, 9) === 0.93 && c(n, 10) === "" && c(n, 13) === "",
    "linha nova copia os dados com preço novo e início 01/01/2027: " + JSON.stringify(n));
  ok(aba.fmt[(ultimaAntes + 1) + ",4"] === "dd/MM/yyyy" && aba.fmt[(ultimaAntes + 1) + ",5"] === "dd/MM/yyyy", "formato de data nas linhas novas");
  ok(dia(aba.v[1][4]) === "31/12/2026" && hora(aba.v[1][4]) === "12:00" && aba.fmt["2,5"] === "dd/MM/yyyy", "linha atual encerrada em 31/12/2026");
  ok(aba.v[2][4] === "" && aba.v[4][4] === "" && aba.v[8][4] === "" && dia(aba.v[9][4]) === "30/11/2026",
    "versão antiga, custo legado, sem preço e vencida: intocadas");
  n = nova(4);
  ok(c(n, 7) === "100cm" && c(n, 8) === 9.64 && dia(c(n, 4)) === "31/03/2027" && dia(aba.v[3][4]) === "31/12/2026",
    "fim depois da véspera: linha nova mantém o fim; R$ 10,00 → 9,64");
  ok(c(nova(6), 6) === "PAR" && c(nova(6), 8) === 2.12 && c(nova(6), 13) === "", "unidade legada copiada como está; custo legado da N não vai para a linha nova");
  ok(c(nova(7), 13) === 1 && c(nova(7), 5) === "obs 1" && c(nova(8), 13) === "" && c(nova(8), 8) === 1.54, "duplicata deliberada (N = 1) renovada com a marca");
  n = nova(11);
  ok(c(n, 12) === "12g" && aba.getRange(ultimaAntes + 6, Q).getValue() === "006459141" && aba.getRange(ultimaAntes + 6, Q).getNumberFormat() === "@",
    "peso e código do cliente (coluna Q, formato texto) copiados");
  ok(c(nova(12), 8) === 0.86 && c(nova(12), 9) === 0.87, "preço em texto (R$ 0,89) vira número reajustado");
  ok(dia(aba.v[12][4]) === "31/12/2026" && aba.v.filter(l => l[0] === "A9").length === 2, "item já renovado: só encerra a atual, sem linha nova");
  ok(c(nova(16), 8) === 0.96 && c(nova(17), 8) === 1.25, "variantes por descrição renovadas cada uma");
  const logs = planilha.abas.LOG.v.filter(l => l[2] === "REAJUSTE");
  ok(logs.length === 1 && /REAJ CLIENTE \| 10 linha\(s\) nova\(s\) a partir de 01\/01\/2027 \(-3\.65%\) · 11 vigência\(s\) encerrada\(s\) em 31\/12\/2026/.test(logs[0][3]),
    "LOG REAJUSTE: " + (logs[0] || [])[3]);

  // rodar de novo não duplica nada
  const depois = JSON.stringify(aba.v);
  r = apl();
  ok(r.ok && r.total === 0 && r.resumo[0].jaRenovadas === 11 && JSON.stringify(aba.v) === depois, "segunda execução: nada novo, nada muda");

  // configuração inválida e execução concorrente
  ok(!sb._reajusteEmMassa(true, 0, "2027-01-01").ok && !sb._reajusteEmMassa(true, -3.65, "2027-02-31").ok, "configuração inválida recusada");
  sb.travado = true;
  ok(!apl().ok, "outra execução em andamento: recusa");
  sb.travado = false;
  aba.limiteLinhas = 0;
});

secao("ajuste RS/RS = RS/CE + 14% (revisarAjusteRsRs / aplicarAjusteRsRs)", () => {
  const nome = "DAKOTA CLIENTE";
  const aba = novaAba(nome, [
    linhaPlan("250", "abaixo", 0, "15/06/2021", "", "", "PAR", "100cm", 1.3, 1.44),
    linhaPlan("M41495", "acima", 0, "27/10/2020", "", "", "METRO", "10mm", 0.44, 0.55),
    linhaPlan("M/EXP", "sem RS/RS", 0, "25/01/2021", "", "", "METRO", "60mm", 10.95, ""),
    linhaPlan("M16214", "ja confere (meio centavo)", 0, "23/04/2026", "", "", "PAR", "100cm", 0.75, 0.86),
    linhaPlan("TXT", "preco em texto", 0, "01/01/2025", "", "", "METRO", "5mm", "R$ 0,63", "R$ 0,70"),
    linhaPlan("SEMBASE", "sem RS/CE", 0, "01/01/2025", "", "", "METRO", "5mm", "", 1.11),
    linhaPlan("VENC", "vencida", 0, "08/11/2023", "10/11/2023", "", "PAR", "100cm", 1.32, 1.46),
    linhaPlan("", "linha sem referencia", 0, "", "", "", "", "", 1, 1)
  ]);
  const antes = JSON.stringify(aba.v);
  let r = sb.revisarAjusteRsRs();
  ok(r.ok && !r.aplicado && JSON.stringify(aba.v) === antes && !planilha.getSheets().some(a => /^BACKUP /.test(a.getName())),
    "prévia não altera nada nem cria cópia");
  ok(r.cont.subiu === 3 && r.cont.baixou === 1 && r.cont.preenchido === 1 && r.cont.jaOk === 1 && r.cont.semBase === 1,
    "contagem: 3 sobem, 1 baixa, 1 preenchido, 1 já confere, 1 sem RS/CE");
  r = sb.aplicarAjusteRsRs();
  const J = l => aba.getRange(l, 10).getValue();
  ok(r.ok && J(2) === 1.48 && J(3) === 0.5 && J(4) === 12.48 && J(5) === 0.86 && J(6) === 0.72 && J(7) === 1.11 && J(8) === 1.5 && J(9) === 1,
    "J = I × 1,14 ao centavo (abaixo sobe, acima baixa, vazio preenche, texto lido, sem RS/CE e sem referência intactos, vencida ajustada)");
  ok(aba.getRange(6, 9).getValue() === "R$ 0,63" && aba.getRange(2, 9).getValue() === 1.3, "coluna RS/CE não é alterada");
  const bkp = planilha.getSheetByName(r.backup);
  ok(/^BACKUP DAKOTA CLIENTE \d{4}-\d{2}-\d{2} \d{4}$/.test(r.backup) && bkp && JSON.stringify(bkp.v) === antes && !/ CLIENTE$/.test(r.backup),
    "cópia de segurança com os valores antigos e nome fora do padrão ' CLIENTE'");
  ok(planilha.getSheetByName("LOG").v.some(l => l[2] === "AJUSTE_RSRS"), "LOG AJUSTE_RSRS");
  const depois = JSON.stringify(aba.v), nAbas = planilha.getSheets().length;
  r = sb.aplicarAjusteRsRs();
  ok(r.ok && r.itens.length === 0 && JSON.stringify(aba.v) === depois && planilha.getSheets().length === nAbas, "segunda execução: nada muda, sem cópia nova");
  novaAba("DASS CLIENTE", [linhaPlan("M1", "x", 0, "01/01/2025", "", "", "METRO", "5mm", 1, 1)]);
  ok(!sb._ajusteRsRs(true, "DASS CLIENTE", 14).ok && !sb._ajusteRsRs(true, "XYZ CLIENTE", 14).ok, "recusa cliente que não é preço duplo e aba inexistente");

  // snapshot real da DAKOTA (12/2026), se estiver na raiz
  const csv = path.join(__dirname, "..", "tabela de preços - DAKOTA CLIENTE (1).csv");
  if (fs.existsSync(csv)) {
    const campos = l => { const o = []; let c = "", q = false; for (const ch of l) { if (ch === '"') { q = !q; continue; } if (ch === "," && !q) { o.push(c); c = ""; continue; } c += ch; } o.push(c); return o; };
    const linhas = fs.readFileSync(csv, "utf8").split(/\r?\n/).filter(Boolean).slice(1).map(campos)
      .map(c => linhaPlan(c[0], c[1], 0, c[3], c[4], c[5], c[6], c[7], c[8], c[9]));
    planilha.abas[nome] = new Aba(nome, [CABECALHO].concat(linhas));
    r = sb.revisarAjusteRsRs();
    ok(r.cont.subiu === 181 && r.cont.baixou === 3 && r.cont.preenchido === 1 && r.cont.jaOk === 48,
      `snapshot DAKOTA: 181 sobem, 3 baixam, 1 preenchido, 48 já conferem (obtido ${JSON.stringify(r.cont)})`);
    const l25 = r.itens.find(x => x.linha === 25), l146 = r.itens.find(x => x.linha === 146);
    ok(l25 && l25.novo === 12.48 && l146 && l146.novo === 0.5, "snapshot DAKOTA: M/EXP 60mm 12,48 · M41495 0,55 → 0,50");
  }
});

secao("ajuste CE/CE = RS/CE + 16% (revisarAjusteCeCe / aplicarAjusteCeCe)", () => {
  const nome = "DAKOTA CLIENTE";
  const aba = novaAba(nome, [
    linhaPlan("M12193", "abaixo", 0, "23/04/2026", "", "", "PAR", "100cm", 0.86, 0.98, 0.99),
    linhaPlan("ACIMA", "acima", 0, "01/01/2025", "", "", "PAR", "100cm", 1.00, 1.14, 1.20),
    linhaPlan("250", "sem CE/CE", 0, "15/06/2021", "", "", "PAR", "100cm", 1.3, 1.44, ""),
    linhaPlan("M9022", "ja confere", 0, "03/05/2023", "", "", "METRO", "1000mm", 0.27, 0.3, 0.31),
    linhaPlan("SEMBASE", "sem RS/CE", 0, "01/01/2025", "", "", "METRO", "5mm", "", 1.11, 1.13),
    linhaPlan("VENC", "vencida", 0, "08/11/2023", "10/11/2023", "", "PAR", "100cm", 1.32, 1.46, "")
  ]);
  aba.getRange("T1:U1").setValues([[14, 14]]);
  const antes = JSON.stringify(aba.v);
  let r = sb.revisarAjusteCeCe();
  ok(r.ok && JSON.stringify(aba.v) === antes, "prévia não altera nada (nem U1)");
  ok(r.cont.subiu === 1 && r.cont.baixou === 1 && r.cont.preenchido === 2 && r.cont.jaOk === 1 && r.cont.semBase === 1 && /U1: 14 -> 16/.test(r.resumo),
    "contagem e aviso da troca de U1");
  r = sb.aplicarAjusteCeCe();
  const K = l => aba.getRange(l, 11).getValue(), J = l => aba.getRange(l, 10).getValue();
  ok(K(2) === 1 && K(3) === 1.16 && K(4) === 1.51 && K(5) === 0.31 && K(6) === 1.13 && K(7) === 1.53, "K = I × 1,16 ao centavo (abaixo, acima, vazio, vencida); sem RS/CE intacto");
  ok(J(2) === 0.98 && J(4) === 1.44 && aba.getRange("T1").getValue() === 14 && aba.getRange("U1").getValue() === 16, "RS/RS e T1 intactos; U1 = 16");
  ok(r.backup && planilha.getSheetByName("LOG").v.some(l => l[2] === "AJUSTE_CECE"), "cópia de segurança e LOG AJUSTE_CECE");
  const depois = JSON.stringify(aba.v), nAbas = planilha.getSheets().length;
  r = sb.aplicarAjusteCeCe();
  ok(r.ok && r.itens.length === 0 && !r.backup && JSON.stringify(aba.v) === depois && planilha.getSheets().length === nAbas, "segunda execução: nada muda");
  aba.getRange("U1").setValue(14);
  r = sb.aplicarAjusteCeCe();
  ok(r.ok && !r.backup && aba.getRange("U1").getValue() === 16 && planilha.getSheets().length === nAbas, "preços já certos e U1 diferente: só regrava U1, sem cópia");
  ok(!sb._ajusteColunaDuplo(true, nome, "mg", 16).ok, "coluna inválida recusada");

  const csv = path.join(__dirname, "..", "tabela de preços - DAKOTA CLIENTE (1).csv");
  if (fs.existsSync(csv)) {
    const campos = l => { const o = []; let c = "", q = false; for (const ch of l) { if (ch === '"') { q = !q; continue; } if (ch === "," && !q) { o.push(c); c = ""; continue; } c += ch; } o.push(c); return o; };
    const linhas = fs.readFileSync(csv, "utf8").split(/\r?\n/).filter(Boolean).slice(1).map(campos)
      .map(c => linhaPlan(c[0], c[1], 0, c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10]));
    planilha.abas[nome] = new Aba(nome, [CABECALHO].concat(linhas));
    r = sb.revisarAjusteCeCe();
    ok(r.cont.subiu === 2 && r.cont.baixou === 0 && r.cont.preenchido === 194 && r.cont.jaOk === 37,
      `snapshot DAKOTA: 2 sobem, 194 preenchidos, 37 já conferem (obtido ${JSON.stringify(r.cont)})`);
  }
});

secao("reajuste configurado (12/2026): desconto PIS/COFINS 3,65% só na DAKOTA a partir de 15/12/2026", () => {
  ok(vm.runInContext("REAJUSTE_INICIO", sb) === "2026-12-15" && vm.runInContext("REAJUSTE_PERCENTUAL", sb) === -3.65
    && vm.runInContext("REAJUSTE_OBS", sb) === "c/ desconto PIS/COFINS de 3,65%"
    && JSON.stringify(vm.runInContext("REAJUSTE_ABAS", sb)) === '["DAKOTA CLIENTE"]', "constantes do reajuste");
  const o = sb._obsReajuste;
  ok(o("", "X") === "X" && o("obs", "X") === "obs · X" && o("obs · x", "X") === "obs · x" && o("obs", "") === "obs" && o(null, "") === null,
    "observação: acrescenta no fim, sem repetir; sem texto fica igual");
  const d = (a, m, dd) => new Date(a, m - 1, dd);
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n)) delete planilha.abas[n]; });
  const dk = novaAba("DAKOTA CLIENTE", [
    linhaPlan("M13499", "(cad.tranç.32fus.pol.bicol)", 0, d(2026, 7, 8), "", "", "PAR", "100cm", 1.15, 1.31, 1.33),       // L2 atual
    linhaPlan("M13745", "(cad.tranç.32fu.pol.2 e 3fios pol.p/espula)", 0, d(2023, 11, 8), d(2023, 11, 10), "", "PAR", "100cm", 1.32, 1.5, 1.53), // L3 vencida
    linhaPlan("M13745", "(cad.tranç.32fu.pol.2 e 3fios pol.p/espula)", 0, d(2023, 11, 8), "", "(desconto especial concedido) ", "PAR", "100cm", 0.98, 1.12, 1.14), // L4 atual c/ obs
    linhaPlan("MFGP", "(fita pol.tear)", 0, d(2020, 12, 3), "", "", "METRO", "10mm", 0.41, 0.47, 0.48),                  // L5 superada
    linhaPlan("MFGP", "(fita pol.tear)", 0, d(2026, 7, 8), "", "", "METRO", "10mm", 0.48, 0.55, 0.56)                    // L6 atual
  ]);
  const outro = novaAba("DASS CLIENTE", [linhaPlan("M1", "x", 0, d(2026, 1, 1), "", "", "metros", 6, 1, 1, 1)]);
  const outroAntes = JSON.stringify(outro.v), dkAntes = JSON.stringify(dk.v);
  let r = sb.revisarReajuste();
  ok(r.ok && r.total === 3 && r.resumo.length === 1 && r.resumo[0].aba === "DAKOTA CLIENTE" && JSON.stringify(dk.v) === dkAntes,
    "prévia: só a DAKOTA, 3 itens ativos, nada gravado");
  const ultima = dk.getLastRow();
  r = sb.aplicarReajuste();
  ok(r.ok && r.total === 3 && r.inicio === "15/12/2026" && r.fim === "14/12/2026" && JSON.stringify(outro.v) === outroAntes,
    "aplicar: 3 linhas novas a partir de 15/12/2026; outro cliente intocado");
  const nv = dk.v.slice(ultima);
  ok(nv.length === 3 && nv.every(l => dia(l[3]) === "15/12/2026" && l[4] === ""), "linhas novas com início 15/12/2026");
  ok(nv[0][0] === "M13499" && nv[0][8] === 1.11 && nv[0][9] === 1.26 && nv[0][10] === 1.28 && nv[0][5] === "c/ desconto PIS/COFINS de 3,65%",
    "M13499: 1,15/1,31/1,33 → 1,11/1,26/1,28 com a observação");
  ok(nv[1][0] === "M13745" && nv[1][5] === "(desconto especial concedido) · c/ desconto PIS/COFINS de 3,65%" && nv[1][8] === 0.94,
    "observação existente mantida, com o desconto no fim");
  ok(nv[2][0] === "MFGP" && nv[2][8] === 0.46 && nv[2][9] === 0.53 && nv[2][10] === 0.54, "MFGP 10mm: 0,48/0,55/0,56 → 0,46/0,53/0,54");
  ok(dia(dk.v[1][4]) === "14/12/2026" && dia(dk.v[3][4]) === "14/12/2026" && dia(dk.v[5][4]) === "14/12/2026"
    && dia(dk.v[2][4]) === "10/11/2023" && dk.v[4][4] === "", "atuais encerradas em 14/12/2026; vencida e superada intocadas");
  const depois = JSON.stringify(dk.v);
  r = sb.aplicarReajuste();
  ok(r.ok && r.total === 0 && JSON.stringify(dk.v) === depois, "segunda execução: nada muda (sem desconto em dobro)");
  delete planilha.abas["DAKOTA CLIENTE"];
  r = sb.revisarReajuste();
  ok(!r.ok && /DAKOTA CLIENTE: aba de cliente não encontrada/.test(r.erros.join()), "aba da lista inexistente: erro, nada feito");
});

// ---------- 11. reajuste da RAMARIM (bloco próprio, separado do reajuste geral) ----------
// Configuração real do Codigo.gs: REAJUSTE_RAMARIM (aba RAMARIM CLIENTE, −3,65%, início
// 18/12/2026, BA = RS −3%). O reajuste geral (aplicarReajuste) segue só na DAKOTA: um não
// mexe na aba do outro. Casos modelados nas linhas reais da RAMARIM (M60140 8MM, M31144,
// M34013 5MM, M60109, M60119 "Nordeste", M60121).
secao("reajuste RAMARIM (bloco próprio): BA = RS −3% antes, −3,65% nas duas colunas, início 18/12/2026", () => {
  const cfgR = vm.runInContext("REAJUSTE_RAMARIM", sb);
  ok(cfgR.aba === "RAMARIM CLIENTE" && cfgR.percentual === -3.65 && cfgR.inicio === "2026-12-18" && cfgR.percentualBA === -3 &&
     cfgR.previa === "PREVIA REAJUSTE RAMARIM" && vm.runInContext("REAJUSTE_INICIO", sb) === "2026-12-15" &&
     JSON.stringify(vm.runInContext("REAJUSTE_ABAS", sb)) === '["DAKOTA CLIENTE"]', "configuração: RAMARIM própria; geral só DAKOTA em 15/12");
  const d = (a, m, dd) => new Date(a, m - 1, dd);
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n) || /^PREVIA REAJUSTE/.test(n)) delete planilha.abas[n]; });
  const ram = novaAba("RAMARIM CLIENTE", [
    linhaPlan("M60140 8MM", "cad.tranç.", "", d(2026, 12, 1), "", "", "pares", 100, 1.05, 0),           // L2 BA 0 (formulário)
    linhaPlan("M31144", "fita tear", "", d(2026, 8, 25), "", "cor especial", "metros", 13, 0.74, ""),  // L3 BA vazio, com observação
    linhaPlan("M34013 5MM", "elást.", "", d(2026, 10, 27), "", "", "pares", 100, 3.6, "0,00"),         // L4 BA "0,00" texto
    linhaPlan("M60109", "cad.", "", d(2026, 10, 20), "", "", "pares", 100, 1.05, 1.02),                // L5 BA já preenchido
    linhaPlan("M60119", "nordeste", "", d(2023, 6, 6), "", "", "PAR", "100cm", 1.58, 1.07, "", "", "", "1,58"), // L6 antiga: BA especial + custo na N
    linhaPlan("M60119", "nordeste", "", d(2023, 9, 6), "", "", "PAR", "100cm", 1.58, ""),              // L7 atual sem BA
    linhaPlan("M60121", "10mm", "", d(2024, 2, 15), "", "", "PAR", "100cm", "", 1.38, "", "", "", "1,42"), // L8 atual só com BA
    linhaPlan("M60121", "10mm", "", d(2023, 9, 6), "", "", "PAR", "100cm", 1.42, ""),                  // L9 antiga com o RS
    linhaPlan("M7", "sem preco", "", d(2026, 1, 1), "", "", "metros", 6, "", ""),                      // L10 sem preço
    linhaPlan("M8", "vencida", "", d(2025, 1, 1), d(2026, 11, 30), "", "metros", 6, 2, ""),            // L11 fora de uso (vencida)
    linhaPlan("M9", "x", "", d(2022, 1, 1), "", "", "metros", 6, 1.9, ""),                             // L12 versão antiga (fora de uso)
    linhaPlan("M9", "x", "", d(2026, 1, 1), "", "", "metros", 6, 2, ""),                               // L13 atual
    linhaPlan("M10", "dup", "", d(2025, 1, 1), "", "", "metros", 6, 1, "", "", "", "", 1),             // L14 duplicata deliberada (N = 1)
    linhaPlan("M10", "dup", "", d(2026, 1, 1), "", "", "metros", 6, 1.1, ""),                          // L15 atual
    linhaPlan("M11", "meio centavo", "", d(2026, 1, 1), "", "", "metros", 6, 2.5, "")                  // L16 2,50 × 0,97 = 2,425 (float erra: 2,42)
  ]);
  const dk = novaAba("DAKOTA CLIENTE", [
    linhaPlan("M13499", "(cad.tranç.32fus.pol.bicol)", 0, d(2026, 7, 8), "", "", "PAR", "100cm", 1.15, 1.31, 1.33)
  ]);
  const outro = novaAba("OUTRO CLIENTE", [linhaPlan("X1", "fita", "", d(2026, 1, 1), "", "", "metros", 6, 1, 0.97)]);
  const antesR = JSON.stringify(ram.v), antesD = JSON.stringify(dk.v), antesO = JSON.stringify(outro.v);

  // prévia só da RAMARIM
  let r = sb.revisarReajusteRamarim();
  ok(r.ok && !r.aplicado && JSON.stringify(ram.v) === antesR && JSON.stringify(dk.v) === antesD && JSON.stringify(outro.v) === antesO,
    "revisar não altera nenhuma aba");
  const pv = planilha.abas["PREVIA REAJUSTE RAMARIM"];
  ok(pv && !planilha.abas["PREVIA REAJUSTE"] && pv.v[0].length === 19 && pv.v[0][18] === "Novo preço a partir de" && pv.congeladas === 1,
    "prévia na aba PREVIA REAJUSTE RAMARIM (a do reajuste geral fica como está), com a coluna do novo início");
  ok(r.resumo.length === 1 && r.inicio === "18/12/2026" && r.fim === "17/12/2026" && r.previa.every(p => p[0] === "RAMARIM"),
    "só a aba RAMARIM, início 18/12/2026");
  const s = r.resumo[0];
  ok(s.novas === 10 && s.baCompletados === 7 && s.baDeOutraLinha === 1 && s.naoRenovadas === 1 && s.semPreco === 1 && s.jaRenovadas === 0,
    "resumo: " + JSON.stringify(s));
  const pl = l => r.previa.find(p => p[2] === l) || [];
  ok(pl(2)[9] === 1.05 && pl(2)[11] === 1.02 && pl(2)[10] === 1.01 && pl(2)[12] === 0.98 && pl(2)[18] === "18/12/2026" &&
     /BA completado na linha atual: RS 1\.05 -3% = 1\.02/.test(pl(2)[17]), "prévia: BA completado (atual → novo) e aviso: " + JSON.stringify(pl(2)));
  ok(pl(7)[11] === 1.07 && pl(7)[12] === 1.03 && /BA \(coluna J\) 1\.07 da linha 6 .*gravado também na linha atual/.test(pl(7)[17]),
    "prévia: BA especial da versão antiga (1,07), não RS −3% (1,53): " + pl(7)[17]);
  ok(pl(8)[9] === 1.42 && pl(8)[10] === 1.37 && pl(8)[11] === 1.38 && /RS \(coluna I\) 1\.42 da linha 9/.test(pl(8)[17]),
    "prévia: RS da versão antiga quando a atual só tem BA: " + pl(8)[17]);
  ok(pl(6)[8] === "não renovada" && /encerrada em 17\/12\/2026/.test(pl(6)[17]) && pl(10)[8] === "sem preço" &&
     !pl(9).length && !pl(11).length && !pl(12).length, "custo legado (encerrada) / sem preço / fora de uso fora da prévia");

  // aplicar só a RAMARIM
  const chamadasJ = [], gr = ram.getRange.bind(ram);
  ram.getRange = (a, b, nr, nc) => { if (b === 10) chamadasJ.push([a, nr]); return gr(a, b, nr, nc); };
  r = sb.aplicarReajusteRamarim();
  delete ram.getRange;
  ok(r.ok && r.aplicado && r.total === 10 && JSON.stringify(dk.v) === antesD && JSON.stringify(outro.v) === antesO,
    "aplicar: só a RAMARIM muda (DAKOTA e outro cliente intocados)");
  const J = l => ram.v[l - 1][9], I = l => ram.v[l - 1][8], E = l => ram.v[l - 1][4];
  ok(J(2) === 1.02 && J(3) === 0.72 && J(4) === 3.49 && J(13) === 1.94 && J(14) === 0.97 && J(15) === 1.07 && J(16) === 2.43,
    "BA = RS −3% gravado nas linhas atuais (1,05→1,02; 0,74→0,72; 3,60→3,49; 2→1,94; 1→0,97; 1,1→1,07; 2,50→2,43, metade para cima)");
  ok(J(7) === 1.07, "M60119: linha atual recebe o BA especial da versão antiga (1,07)");
  ok(J(5) === 1.02 && J(8) === 1.38 && J(6) === 1.07, "BA já preenchido: não muda");
  ok(J(9) === "" && J(10) === "" && J(11) === "" && J(12) === "" && I(8) === "", "fora de uso, sem preço e RS da linha atual: intocados");
  ok(JSON.stringify(chamadasJ) === JSON.stringify([[2, 3], [7, 1], [13, 4]]), "BA gravado só nas células que mudam, em blocos de linhas seguidas: " + JSON.stringify(chamadasJ));
  const novasR = ram.v.slice(16);
  const nv = ref => novasR.filter(l => l[0] === ref);
  ok(novasR.length === 10 && novasR.every(l => dia(l[3]) === "18/12/2026" && hora(l[3]) === "12:00" && l[4] === ""),
    "10 linhas novas, início 18/12/2026");
  ok(nv("M31144")[0][5] === "cor especial" && novasR.every(l => !/PIS|COFINS/.test(String(l[5]))),
    "observação copiada como está (sem o texto PIS/COFINS da DAKOTA)");
  const precos = ref => nv(ref).map(l => [l[8], l[9]]);
  ok(JSON.stringify(precos("M60140 8MM")) === "[[1.01,0.98]]" && JSON.stringify(precos("M31144")) === "[[0.71,0.69]]" &&
     JSON.stringify(precos("M34013 5MM")) === "[[3.47,3.36]]" && JSON.stringify(precos("M60109")) === "[[1.01,0.98]]",
    "−3,65% no RS e no BA (BA sobre o BA com −3%): 0,98 · 0,69 · 3,36 (planilha enviada) · 0,98");
  ok(JSON.stringify(precos("M60119")) === "[[1.52,1.03]]" && JSON.stringify(precos("M60121")) === "[[1.37,1.33]]",
    "M60119 1,58/1,07 → 1,52/1,03; M60121 RS da versão antiga 1,42 → 1,37 e BA 1,38 → 1,33");
  ok(JSON.stringify(precos("M9")) === "[[1.93,1.87]]" && JSON.stringify(nv("M10").map(l => [l[8], l[9], l[13]])) === "[[0.96,0.93,1],[1.06,1.03,\"\"]]" &&
     JSON.stringify(precos("M11")) === "[[2.41,2.34]]", "atual comum, duplicata deliberada (marca 1 mantida) e 2,50/2,43 → 2,41/2,34");
  ok([2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16].every(l => dia(E(l)) === "17/12/2026") && E(9) === "" && E(10) === "" && E(12) === "" &&
     dia(E(11)) === "30/11/2026", "fim 17/12/2026 nas atuais e na antiga com custo na N; o resto intocado");
  const logR = () => planilha.abas.LOG.v.filter(l => l[2] === "REAJUSTE" && /^RAMARIM/.test(l[3]));
  ok(logR().length === 1 && logR()[0][3] === "RAMARIM CLIENTE | 10 linha(s) nova(s) a partir de 18/12/2026 (-3.65%) · " +
     "11 vigência(s) encerrada(s) em 17/12/2026 · BA completado em 8 linha(s) atual(is): 7 com RS -3%, 1 com o BA da versão mais antiga do item",
    "LOG REAJUSTE: " + (logR()[0] || [])[3]);

  // rodar de novo não refaz nada; o reajuste geral (DAKOTA) não toca na RAMARIM
  const depois = JSON.stringify(ram.v);
  r = sb.aplicarReajusteRamarim();
  ok(r.ok && r.total === 0 && r.resumo[0].jaRenovadas === 10 && r.resumo[0].baCompletados === 0 && JSON.stringify(ram.v) === depois &&
     logR().length === 1, "segunda execução da RAMARIM: nada muda, nada no LOG");
  r = sb.aplicarReajuste();
  const novaD = dk.v[2] || [];
  ok(r.ok && r.resumo.length === 1 && JSON.stringify(ram.v) === depois && JSON.stringify(outro.v) === antesO &&
     dia(novaD[3]) === "15/12/2026" && novaD[8] === 1.11 && novaD[5] === "c/ desconto PIS/COFINS de 3,65%" && dia(dk.v[1][4]) === "14/12/2026",
    "reajuste geral: só a DAKOTA (15/12/2026, com a observação dela); RAMARIM e outro cliente intocados");

  // trava contra desconto em dobro: o LOG diz que a aba já teve o mesmo % com outro início
  delete planilha.abas["PREVIA REAJUSTE RAMARIM"];
  const ram2 = novaAba("RAMARIM CLIENTE", [
    linhaPlan("M1", "a", "", d(2026, 1, 1), d(2026, 12, 31), "", "metros", 6, 1, ""),
    linhaPlan("M1", "a", "", d(2027, 1, 1), "", "", "metros", 6, 0.96, "")
  ]);
  const antes2 = JSON.stringify(ram2.v);
  planilha.abas.LOG.appendRow([new Date(), "SISTEMA", "REAJUSTE", "RAMARIM CLIENTE | 1 linha(s) nova(s) a partir de 01/01/2027 (5%) · 1 vigência(s) encerrada(s) em 31/12/2026"]);
  r = sb.revisarReajusteRamarim();
  ok(r.ok, "LOG com outro % na mesma data: não recusa");
  delete planilha.abas["PREVIA REAJUSTE RAMARIM"];
  planilha.abas.LOG.appendRow([new Date(), "SISTEMA", "REAJUSTE", "RAMARIM CLIENTE | 1 linha(s) nova(s) a partir de 01/01/2027 (-3.65%) · 1 vigência(s) encerrada(s) em 31/12/2026"]);
  r = sb.revisarReajusteRamarim();
  ok(!r.ok && !planilha.abas["PREVIA REAJUSTE RAMARIM"], "revisar também recusa (sem prévia)");
  r = sb.aplicarReajusteRamarim();
  ok(!r.ok && /RAMARIM CLIENTE: nada foi alterado: pelo LOG, a aba já recebeu um reajuste de -3\.65% com início em 01\/01\/2027 e ainda tem 1 linha\(s\) começando nessa data \(linha 3\)/.test(r.erro) &&
     /limpe o fim 31\/12\/2026/.test(r.erro) && JSON.stringify(ram2.v) === antes2, "mesmo % com outro início e linhas dele na aba: recusa sem alterar: " + r.erro);
  ram2.v.splice(2, 1);
  ram2.v[1][4] = "";
  r = sb.aplicarReajusteRamarim();
  ok(r.ok && r.total === 1 && dia(ram2.v[2][3]) === "18/12/2026" && ram2.v[2][8] === 0.96 && ram2.v[2][9] === 0.93 && ram2.v[1][9] === 0.97,
    "reajuste anterior desfeito na aba: roda normalmente");
  const ram3 = novaAba("RAMARIM CLIENTE", [
    linhaPlan("M2", "b", "", d(2025, 1, 1), "", "", "metros", 6, 1, ""),
    linhaPlan("M2", "b", "", d(2026, 12, 15), "", "", "metros", 6, 1.2, "")
  ]);
  r = sb.aplicarReajusteRamarim();
  ok(r.ok && r.total === 1 && ram3.v[3][8] === 1.16 && ram3.v[3][9] === 1.12 && ram3.v[2][9] === 1.16 && ram3.v[1][4] === "",
    "preço cadastrado à mão em 15/12/2026 (data do reajuste da DAKOTA): não recusa; é o preço atual");

  // configuração inválida e execução concorrente
  const cfg = o => sb._reajusteClienteBA(false, Object.assign({}, cfgR, o));
  ok(!cfg({ percentual: 0 }).ok && !cfg({ inicio: "2026-02-31" }).ok && !cfg({ percentualBA: "abc" }).ok && !cfg({ percentualBA: "" }).ok &&
     !cfg({ percentualBA: null }).ok && !cfg({ percentualBA: true }).ok, "recusa percentual, início e % do BA inválidos");
  ok(!cfg({ aba: "DAKOTA CLIENTE" }).ok && !cfg({ aba: "BIBI CLIENTE" }).ok && /não encontrada/.test(cfg({ aba: "NAOEXISTE CLIENTE" }).erro),
    "recusa cliente em que a coluna J não é BA (preço duplo, rótulos próprios) e aba inexistente");
  sb.travado = true;
  ok(!sb.aplicarReajusteRamarim().ok, "outra execução em andamento: recusa");
  sb.travado = false;
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n)) delete planilha.abas[n]; });
});

// ---------- 12. reajuste da DASS (bloco próprio: desconto PIS/COFINS em nova vigência) ----------
// Configuração real do Codigo.gs: REAJUSTE_DASS (aba DASS CLIENTE, −3,65% em cada coluna sobre o
// próprio valor, início 18/12/2026, observação "desc. de 3,65% PIS/COFINS"; nenhum preço vazio é
// completado). Usa a regra do reajuste em massa (_reajusteAba) sem alterá-la; DAKOTA e RAMARIM
// seguem com os blocos deles. Casos modelados nas linhas reais da DASS (M60109, M2140, M5124,
// M21216, MFG só com RS, MR100.008 sem RS, J31169 com marca 1, M4139 sem preço, M13741 cadarço
// cadastrado como metros).
secao("reajuste DASS (bloco próprio): −3,65% em cada coluna, sem completar preço, obs PIS/COFINS, início 18/12/2026", () => {
  const cfgD = vm.runInContext("REAJUSTE_DASS", sb);
  ok(cfgD.aba === "DASS CLIENTE" && cfgD.percentual === -3.65 && cfgD.inicio === "2026-12-18" && cfgD.obs === "desc. de 3,65% PIS/COFINS" &&
     cfgD.previa === "PREVIA REAJUSTE DASS" && vm.runInContext("REAJUSTE_INICIO", sb) === "2026-12-15" &&
     JSON.stringify(vm.runInContext("REAJUSTE_ABAS", sb)) === '["DAKOTA CLIENTE"]' && vm.runInContext("REAJUSTE_RAMARIM", sb).aba === "RAMARIM CLIENTE",
    "configuração: DASS própria; DAKOTA (15/12) e RAMARIM como estavam");
  const d = (a, m, dd) => new Date(a, m - 1, dd);
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n) || /^PREVIA REAJUSTE/.test(n)) delete planilha.abas[n]; });
  const Q = vm.runInContext("COL_CODIGO_CONF", sb);
  const das = novaAba("DASS CLIENTE", [
    linhaPlan("MFG", "", "", d(2026, 1, 12), "", "", "METRO", "15mm", 1.71, "", ""),                                 // L2 só RS
    linhaPlan("M60109", "(cad.tranç.48fu.)", "", d(2026, 9, 1), "", "", "PAR", "100cm", 1.28, 1.24, 1.24, "0"),        // L3 MG "0"
    linhaPlan("M2140", "(elás.red.2,5mm ponteirado)", "", d(2026, 3, 1), "", "ponteirado", "PEÇA", "100cm", 2.01, 1.95, 1.95), // L4 com obs
    linhaPlan("M5124", "(fita tear)", "", d(2026, 10, 20), "", "desc. de 3,65% PIS/COFINS", "metros", 15, 1.68, 1.63, 1.63), // L5 obs já com o texto
    linhaPlan("M4139", "(fita tear fio helanca cores)", "", d(2024, 10, 15), "", "", "METRO", "10mm", "", "", ""),     // L6 sem preço
    linhaPlan("M5021", "", "", d(2022, 1, 12), "", "", "METRO", "10mm", 1, 0.97, 0.97),                                // L7 versão antiga aberta
    linhaPlan("M5021", "", "", d(2026, 1, 12), "", "", "METRO", "10mm", 1.1, 1.07, 1.07),                              // L8 atual
    linhaPlan("J31169", "(fita jacquard)", "", d(2025, 1, 21), "", "", "METRO", "12mm", 0.78, "", "", "", "", 1),      // L9 marca 1
    linhaPlan("M8", "vencida", "", d(2025, 1, 1), d(2026, 11, 30), "", "metros", 6, 2, 1.94, 1.94),                    // L10 vencida
    linhaPlan("M21216", "(elástico tear)", "", d(2026, 9, 13), "", "", "metros", 6, "R$ 0,82", "0,80", 0.8),           // L11 preço em texto
    linhaPlan("MR100.008", "(fita tear fio pet)", "", d(2026, 2, 1), "", "", "METRO", "15mm", "", 1.48, 1.48),         // L12 sem RS
    linhaPlan("M11", "meio centavo", "", d(2026, 1, 1), "", "", "metros", 6, 10, 170, ""),                             // L13 9,635 / 163,795
    linhaPlan("M13741", "(cad.tranç.32fu.2/3fios)", "", d(2024, 2, 29), "", "", "metros", 100, 0.72, 0.7, 0.7),        // L14 cadarço como metros
    linhaPlan("M60119", "com codigo", "", d(2026, 2, 1), "", "", "PAR", "100cm", 1.5, "", ""),                         // L15 código na Q
    linhaPlan("M60200", "fim depois", "", d(2026, 6, 1), d(2026, 12, 31), "", "PAR", "100cm", 1, 0.97, 0.97)           // L16 fim após a véspera
  ]);
  das.getRange(15, Q).setValue("006459141").setNumberFormat("@");
  das.getRange("T1:U1").setValues([[-3, -3]]);
  const dk = novaAba("DAKOTA CLIENTE", [linhaPlan("M13499", "(cad.tranç.32fus.pol.bicol)", 0, d(2026, 7, 8), "", "", "PAR", "100cm", 1.15, 1.31, 1.33)]);
  const ram = novaAba("RAMARIM CLIENTE", [linhaPlan("M60140 8MM", "cad.tranç.", "", d(2026, 12, 1), "", "", "pares", 100, 1.05, "")]);
  const antesD = JSON.stringify(das.v), antesK = JSON.stringify(dk.v), antesR = JSON.stringify(ram.v);
  const LOG = () => (planilha.abas.LOG ? planilha.abas.LOG.v : []);
  const logD = () => LOG().filter(l => l[2] === "REAJUSTE" && /^DASS CLIENTE/.test(l[3]));
  const nLog = LOG().length, nLogD = logD().length;

  // prévia só da DASS
  let r = sb.revisarReajusteDass();
  ok(r.ok && !r.aplicado && r.inicio === "18/12/2026" && r.fim === "17/12/2026" && JSON.stringify(das.v) === antesD &&
     JSON.stringify(dk.v) === antesK && JSON.stringify(ram.v) === antesR && LOG().length === nLog, "revisar não altera nenhuma aba nem o LOG");
  const pv = planilha.abas["PREVIA REAJUSTE DASS"];
  ok(pv && !planilha.abas["PREVIA REAJUSTE"] && !planilha.abas["PREVIA REAJUSTE RAMARIM"] && pv.v[0].length === 19 &&
     pv.v[0][18] === "Novo preço a partir de" && pv.congeladas === 1 && pv.v.length === r.previa.length + 1,
    "prévia na aba PREVIA REAJUSTE DASS (as da DAKOTA e da RAMARIM ficam como estão)");
  const s = r.resumo[0];
  ok(r.resumo.length === 1 && s.aba === "DASS CLIENTE" && s.novas === 12 && s.semPreco === 1 && s.naoRenovadas === 0 && s.jaRenovadas === 0 &&
     r.previa.every(p => p[0] === "DASS"), "resumo: " + JSON.stringify(s));
  const pl = l => r.previa.find(p => p[2] === l) || [];
  ok(pl(3)[9] === 1.28 && pl(3)[10] === 1.23 && pl(3)[11] === 1.24 && pl(3)[12] === 1.19 && pl(3)[13] === 1.24 && pl(3)[14] === 1.19 &&
     pl(3)[15] === "" && pl(3)[18] === "18/12/2026", "prévia M60109: RS/BA/CE atual → novo, MG vazio, novo início: " + JSON.stringify(pl(3)));
  ok(pl(2)[11] === "" && pl(2)[12] === "" && pl(12)[9] === "" && pl(12)[10] === "", "prévia: coluna vazia continua vazia (MFG sem BA/CE, MR100.008 sem RS)");
  ok(pl(6)[8] === "sem preço" && pl(6)[18] === "" && !pl(7).length && !pl(10).length, "sem preço sem novo início; versão antiga e vencida fora da prévia");
  ok(/cadarço com unidade metros/.test(pl(14)[17]) && /vigência terminava em 31\/12\/2026/.test(pl(16)[17]), "avisos: cadarço como metros e fim mantido");

  // aplicar só a DASS
  const ultima = das.getLastRow();
  r = sb.aplicarReajusteDass();
  ok(r.ok && r.aplicado && r.total === 12 && JSON.stringify(dk.v) === antesK && JSON.stringify(ram.v) === antesR,
    "aplicar: 12 linhas novas só na DASS (DAKOTA e RAMARIM intocadas)");
  const novas = das.v.slice(ultima);
  const nv = ref => novas.filter(l => l[0] === ref);
  ok(novas.length === 12 && novas.every(l => dia(l[3]) === "18/12/2026" && hora(l[3]) === "12:00") &&
     novas.filter(l => l[4] !== "").length === 1 && dia(nv("M60200")[0][4]) === "31/12/2026",
    "linhas novas com início 18/12/2026; só a de fim após a véspera mantém o fim (31/12/2026)");
  const p = ref => JSON.stringify(nv(ref).map(l => [l[8], l[9], l[10], l[11]]));
  ok(p("M60109") === '[[1.23,1.19,1.19,"0"]]' && p("M2140") === '[[1.94,1.88,1.88,""]]' && p("M5124") === '[[1.62,1.57,1.57,""]]' &&
     p("M5021") === '[[1.06,1.03,1.03,""]]' && p("M13741") === '[[0.69,0.67,0.67,""]]',
    "−3,65% em cada coluna sobre o próprio valor: M60109 1,28/1,24/1,24 → 1,23/1,19/1,19; M2140; M5124; M5021; M13741");
  ok(p("MFG") === '[[1.65,"","",""]]' && p("MR100.008") === '[["",1.43,1.43,""]]' && p("J31169") === '[[0.75,"","",""]]',
    "coluna vazia continua vazia (nenhum preço completado): MFG só RS 1,71 → 1,65; MR100.008 sem RS; J31169");
  ok(p("M21216") === '[[0.79,0.77,0.77,""]]' && p("M11") === '[[9.64,163.8,"",""]]',
    "preço em texto (R$ 0,82 / 0,80) e metade para cima (10,00 → 9,64; 170,00 → 163,80)");
  ok(nv("M2140")[0][5] === "ponteirado · desc. de 3,65% PIS/COFINS" && nv("M5124")[0][5] === "desc. de 3,65% PIS/COFINS" &&
     nv("MFG")[0][5] === "desc. de 3,65% PIS/COFINS" && novas.every(l => /desc\. de 3,65% PIS\/COFINS$/.test(l[5])),
    "observação: acrescentada no fim de todas, sem repetir");
  ok(nv("J31169")[0][13] === 1 && novas.filter(l => l[13] === 1).length === 1, "marca 1 (J31169) vai para a linha nova; as outras sem marca");
  const jq = novas.findIndex(l => l[0] === "M60119");
  ok(novas[jq][Q - 1] === "006459141" && das.getRange(ultima + 1 + jq, Q).getNumberFormat() === "@", "código do cliente (coluna Q) copiado com o formato texto");
  const E = l => das.v[l - 1][4];
  ok([2, 3, 4, 5, 8, 9, 11, 12, 13, 14, 15, 16].every(l => dia(E(l)) === "17/12/2026") && E(6) === "" && E(7) === "" && dia(E(10)) === "30/11/2026",
    "fim 17/12/2026 nas 12 linhas atuais; sem preço, versão antiga e vencida intocadas");
  const semE = l => JSON.stringify(l.slice(0, 4).concat(l.slice(5)));
  ok(JSON.parse(antesD).every((l, i) => semE(l) === semE(JSON.parse(JSON.stringify(das.v[i])))) && JSON.stringify(das.v[0].slice(19, 21)) === "[-3,-3]",
    "linhas existentes: só o fim muda (preços, observação, marca e T1/U1 = −3/−3 intactos)");
  ok(logD().length === nLogD + 1 && logD()[logD().length - 1][3] ===
     "DASS CLIENTE | 12 linha(s) nova(s) a partir de 18/12/2026 (-3.65%) · 12 vigência(s) encerrada(s) em 17/12/2026",
    "LOG REAJUSTE: " + (logD()[logD().length - 1] || [])[3]);

  // rodar de novo não refaz nada; os reajustes da DAKOTA e da RAMARIM não tocam na DASS
  const depois = JSON.stringify(das.v);
  r = sb.aplicarReajusteDass();
  ok(r.ok && r.total === 0 && r.resumo[0].jaRenovadas === 12 && JSON.stringify(das.v) === depois && logD().length === nLogD + 1,
    "segunda execução: nada muda, nada no LOG (sem desconto em dobro)");
  r = sb.aplicarReajuste();
  ok(r.ok && JSON.stringify(das.v) === depois && dia((dk.v[2] || [])[3]) === "15/12/2026", "reajuste da DAKOTA (aplicarReajuste) não mexe na DASS");
  r = sb.aplicarReajusteRamarim();
  ok(r.ok && JSON.stringify(das.v) === depois && dia((ram.v[2] || [])[3]) === "18/12/2026" && !/PIS|COFINS/.test(String((ram.v[2] || [])[5])),
    "reajuste da RAMARIM não mexe na DASS (e continua sem a observação PIS/COFINS)");

  // trava contra desconto em dobro: o LOG diz que a aba já teve o mesmo % com outro início
  delete planilha.abas["PREVIA REAJUSTE DASS"];
  const das2 = novaAba("DASS CLIENTE", [
    linhaPlan("M1", "a", "", d(2026, 1, 1), d(2026, 12, 31), "", "metros", 6, 1, 0.97, 0.97),
    linhaPlan("M1", "a", "", d(2027, 1, 1), "", "", "metros", 6, 0.96, 0.93, 0.93)
  ]);
  const antes2 = JSON.stringify(das2.v);
  planilha.abas.LOG.appendRow([new Date(), "SISTEMA", "REAJUSTE", "DASS CLIENTE | 1 linha(s) nova(s) a partir de 01/01/2027 (5%) · 1 vigência(s) encerrada(s) em 31/12/2026"]);
  r = sb.revisarReajusteDass();
  ok(r.ok, "LOG com outro % na mesma data: não recusa");
  delete planilha.abas["PREVIA REAJUSTE DASS"];
  planilha.abas.LOG.appendRow([new Date(), "SISTEMA", "REAJUSTE", "DASS CLIENTE | 1 linha(s) nova(s) a partir de 01/01/2027 (-3.65%) · 1 vigência(s) encerrada(s) em 31/12/2026"]);
  r = sb.revisarReajusteDass();
  ok(!r.ok && !planilha.abas["PREVIA REAJUSTE DASS"], "revisar também recusa (sem prévia)");
  r = sb.aplicarReajusteDass();
  ok(!r.ok && /DASS CLIENTE: nada foi alterado: pelo LOG, a aba já recebeu um reajuste de -3\.65% com início em 01\/01\/2027 e ainda tem 1 linha\(s\) começando nessa data \(linha 3\)/.test(r.erro) &&
     /limpe o fim 31\/12\/2026/.test(r.erro) && JSON.stringify(das2.v) === antes2, "mesmo % com outro início e linhas dele na aba: recusa sem alterar: " + r.erro);
  das2.v.splice(2, 1);
  das2.v[1][4] = "";
  r = sb.aplicarReajusteDass();
  ok(r.ok && r.total === 1 && dia(das2.v[2][3]) === "18/12/2026" && das2.v[2][8] === 0.96 && das2.v[2][9] === 0.93 &&
     das2.v[2][5] === "desc. de 3,65% PIS/COFINS", "reajuste anterior desfeito na aba: roda normalmente");
  const das3 = novaAba("DASS CLIENTE", [
    linhaPlan("M2", "b", "", d(2025, 1, 1), "", "", "metros", 6, 1, ""),
    linhaPlan("M2", "b", "", d(2026, 12, 15), "", "", "metros", 6, 1.2, "")
  ]);
  r = sb.aplicarReajusteDass();
  ok(r.ok && r.total === 1 && das3.v[3][8] === 1.16 && das3.v[3][9] === "" && das3.v[1][4] === "" && dia(das3.v[2][4]) === "17/12/2026",
    "preço cadastrado à mão em 15/12/2026 (data da DAKOTA): não recusa; é o preço atual; BA vazio continua vazio");

  // configuração inválida e execução concorrente
  const cfg = o => sb._reajusteCliente(false, Object.assign({}, cfgD, o));
  ok(!cfg({ percentual: 0 }).ok && !cfg({ percentual: "abc" }).ok && !cfg({ percentual: -100 }).ok && !cfg({ inicio: "2026-02-31" }).ok &&
     !cfg({ inicio: "" }).ok, "recusa percentual e início inválidos");
  ok(/não é aba de cliente/.test(cfg({ aba: "LOG" }).erro) && /não encontrada/.test(cfg({ aba: "NAOEXISTE CLIENTE" }).erro) &&
     /deve começar com "PREVIA "/.test(cfg({ previa: "DASS CLIENTE" }).erro) && planilha.abas["DASS CLIENTE"] === das3 && das3.v.length === 4,
    "recusa aba que não é de cliente, aba inexistente e prévia com nome de outra aba (seria apagada)");
  sb.travado = true;
  ok(!sb.aplicarReajusteDass().ok && !sb.revisarReajusteDass().ok, "outra execução em andamento: recusa");
  sb.travado = false;
  Object.keys(planilha.abas).forEach(n => { if (/ CLIENTE$/.test(n)) delete planilha.abas[n]; });
});

console.log(`\n${total - falhas}/${total} verificações OK`);
process.exit(falhas ? 1 : 0);
