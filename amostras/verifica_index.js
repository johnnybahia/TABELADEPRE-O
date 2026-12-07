"use strict";
// Carrega o <script> real do Index.html num sandbox com stubs de DOM e roda as
// funções portadas (confValidar + funções DAKOTA) contra os 23 arquivos, para
// confirmar que batem com o harness (52 OK / 65 DIV / 6 NC / 1 SP).
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const DIR = __dirname;

const html = fs.readFileSync(path.join(DIR, "..", "Index.html"), "utf8");
const m = html.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/i);
if (!m) { console.error("script inline não encontrado"); process.exit(1); }
let code = m[1];

// stub de elemento DOM "engole tudo"
const el = new Proxy(function(){}, {
  get(){ return el; }, set(){ return true; }, apply(){ return el; }, construct(){ return el; }
});
const documentStub = new Proxy({}, { get(){ return function(){ return el; }; } });
const noop = new Proxy(function(){ return el; }, { get(){ return noop; }, apply(){ return el; } });

const sandbox = {
  console, Math, Date, JSON, parseInt, parseFloat, isNaN, RegExp, String, Number, Array, Object, Boolean, setTimeout, clearTimeout,
  window: {}, document: documentStub, navigator: { userAgent: "node" }, location: { href: "" },
  localStorage: { getItem(){return null;}, setItem(){}, removeItem(){} },
  google: { script: { run: {}, host: {} } },
  fetch: noop, alert: noop, confirm: ()=>true, FileReader: function(){}, Blob: function(){},
};
sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// remove IIFEs que dependem de DOM real de eventos, mas o Proxy já cobre; roda direto
try { vm.runInContext(code, sandbox, { timeout: 5000 }); }
catch (e) { console.error("Erro ao avaliar script:", e.message); process.exit(1); }

const F = sandbox; // funções ficam no escopo global do sandbox
["confValidar","confDakotaLerFixo","confDakotaLerHtm","confParseItemBlocoDakotaFixo","confParseItemBlocoDakotaHtm","confDakotaEhFixo","confDakotaEhHtm","confArredCentPadrao","confAnigerEhEdi","confAnigerLerEdi","confParseItemBlocoAnigerEdi","confAliasSugerido","confIsAnigerPdf","confParseCampos","confExtrairBlocosAnigerPdf","confParseItemBlocoAnigerPdf","confIsBeiraRio","confExtrairBlocosBeiraRio","confParseItemBlocoBeiraRio","confIsBibi","confExtrairBlocosBibi","confParseItemBlocoBibi","confBibiModalidade","confBibiModalUf","confAliasCasaBloco","confBibiEhAncora","confTextoAposMm","confLarguraLinha","confFamiliasCitadas","confCombinarRefs","confExtrairBlocos","confIsDilly","confExtrairBlocosDilly","confParseItemBlocoDilly","confRenderResultados"].forEach(fn=>{
  if(typeof F[fn]!=="function"){console.error("Função ausente no sandbox:",fn);process.exit(1);}
});

// tabela DAKOTA
function parseCSV(t){const R=[];let r=[],c="",q=false;for(let i=0;i<t.length;i++){const x=t[i];if(q){if(x==='"'){if(t[i+1]==='"'){c+='"';i++;}else q=false;}else c+=x;}else{if(x==='"')q=true;else if(x===','){r.push(c);c="";}else if(x==="\n"){r.push(c);R.push(r);r=[];c="";}else if(x==="\r"){}else c+=x;}}if(c.length||r.length){r.push(c);R.push(r);}return R;}
const csv=parseCSV(fs.readFileSync(path.join(DIR,"..","tabela de preços - DAKOTA CLIENTE (1).csv"),"utf8"));
const pBR=v=>{v=String(v==null?"":v).trim();if(!v)return 0;v=v.replace(/\./g,"").replace(",",".");const n=parseFloat(v);return isNaN(n)?0:n;};
const refs=csv.slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBR(r[2]),dataInicio:(r[3]||"").trim(),dataFim:(r[4]||"").trim(),obs:(r[5]||"").trim(),unidade:(r[6]||"metros").trim(),medidaBase:pBR(r[7]),medidaBaseLabel:(r[7]||"").trim(),precoRS:pBR(r[8]),precoBA:pBR(r[9]),precoCE:pBR(r[10]),precoMG:pBR(r[11]),aliasesConf:""}));

const ROOT=path.join(DIR,"..");  // os 23 arquivos-amostra e a CSV DAKOTA ficam na raiz do repo
const files=fs.readdirSync(ROOT).filter(f=>/\.(dkn|dke|htm)$/i.test(f)).sort();
let tot=0;const cnt={OK:0,DIVERGENTE:0,AMBIGUO:0,NAO_CADASTRADO:0,SEM_PRECO:0,SEM_MEDIDA:0,VENCIDO:0,IGNORADO:0};const modCnt={};
for(const f of files){
  const texto=fs.readFileSync(path.join(ROOT,f),"latin1");
  let leitura,parseFn;
  if(F.confDakotaEhFixo(f,texto)){leitura=F.confDakotaLerFixo(texto);parseFn=F.confParseItemBlocoDakotaFixo;}
  else if(F.confDakotaEhHtm(f,texto)){leitura=F.confDakotaLerHtm(texto);parseFn=F.confParseItemBlocoDakotaHtm;}
  else{console.log("?? não detectado:",f);continue;}
  modCnt[leitura.campos.modalidade]=(modCnt[leitura.campos.modalidade]||0)+1;
  const out=F.confValidar(leitura.blocos,refs,leitura.campos.uf,"",parseFn,{arred:F.confArredCentPadrao,ignorados:[]});
  out.forEach(r=>{tot++;cnt[r.status]=(cnt[r.status]||0)+1;});
}
console.log("(Index.html real) Arquivos:",files.length,"| Itens:",tot);
console.log("Modalidades:",JSON.stringify(modCnt));
console.log("Status:",JSON.stringify(cnt));
const esperado={OK:52,DIVERGENTE:56,AMBIGUO:9,NAO_CADASTRADO:6,SEM_PRECO:1,SEM_MEDIDA:0,VENCIDO:0,IGNORADO:0};
const ok=Object.keys(esperado).every(k=>cnt[k]===esperado[k]);
console.log(ok?"\n✅ BATE com o harness (código real do Index.html confere)":"\n❌ DIVERGE do harness — revisar portabilidade");

// ===== verificação do fluxo de ensinar (código real do Index.html) =====
let ensinarOk=false;
(function(){
  const refs2=refs.map(r=>({...r,aliasesConf:r.ref==="M1294"?"LS11628":""}));
  const ign=["FITA REFORCO FR"];
  let antesNC=0,viraramOK=0,viraramIgn=0;
  for(const f of files){
    const texto=fs.readFileSync(path.join(ROOT,f),"latin1");
    let leitura,parseFn;
    if(F.confDakotaEhFixo(f,texto)){leitura=F.confDakotaLerFixo(texto);parseFn=F.confParseItemBlocoDakotaFixo;}
    else if(F.confDakotaEhHtm(f,texto)){leitura=F.confDakotaLerHtm(texto);parseFn=F.confParseItemBlocoDakotaHtm;}
    else continue;
    const antes=F.confValidar(leitura.blocos,refs.map(r=>({...r,aliasesConf:""})),leitura.campos.uf,"",parseFn,{arred:F.confArredCentPadrao,ignorados:[]});
    const depois=F.confValidar(leitura.blocos,refs2,leitura.campos.uf,"",parseFn,{arred:F.confArredCentPadrao,ignorados:ign});
    antes.forEach((r,i)=>{if(r.status==="NAO_CADASTRADO"){antesNC++;if(depois[i].status==="OK")viraramOK++;if(depois[i].status==="IGNORADO")viraramIgn++;}});
  }
  console.log("\n[Ensinar] NAO_CADASTRADO antes:",antesNC,"| viraram OK (alias):",viraramOK,"| viraram IGNORADO:",viraramIgn);
  ensinarOk=(antesNC===6&&viraramOK===3&&viraramIgn===3);
  console.log(ensinarOk?"✅ fluxo de ensinar OK":"❌ fluxo de ensinar diverge");
})();
// ===== portas de entrada do arquivo (bug real: .edi era barrado antes de
// chegar no leitor, com "Ignorado (formato nao suportado)") =====
(function(){
  const problemas=[];
  const mAccept=html.match(/id="conf-file"[^>]*accept="([^"]+)"/i);
  if(!mAccept)problemas.push("input #conf-file sem accept");
  else if(!/(^|,)\s*\.edi\s*(,|$)/i.test(mAccept[1]))problemas.push("accept do #conf-file nao aceita .edi");
  const mFiltro=code.match(/\/\\\.\(([a-z|]+)\)\$\/i\.test\(f\.name\)/);
  if(!mFiltro)problemas.push("filtro de extensao de confArquivosSelecionados nao encontrado");
  else{
    const rx=new RegExp("\\.("+mFiltro[1]+")$","i");
    ["pedido.edi","pedido.dkn","pedido.dke","pedido.htm"].forEach(n=>{if(!rx.test(n))problemas.push("filtro JS barra "+n);});
  }
  problemas.forEach(p=>console.log("   !",p));
  console.log(problemas.length?"❌ portas de entrada do arquivo com problema":"\n[Entrada] accept + filtro JS aceitam .edi ✅");
  if(problemas.length)process.exitCode=1;
})();

// ===== extracao do formato ANIGER (.edi) =====
// A tabela ANIGER ainda nao existe como CSV aqui (aba nova, sem itens
// cadastrados), entao esta parte valida a EXTRACAO — cabecalho, codigos,
// quantidades e precos — e nao o casamento com a tabela de precos.
let anigerOk=false;
(function(){
  const edis=fs.readdirSync(ROOT).filter(f=>/\.edi$/i.test(f)).sort();
  if(!edis.length){console.log("\n[ANIGER] nenhum .edi na raiz — pulado");anigerOk=true;return;}
  let itens=0,erros=[];const modal={},prazos={},produtos={};
  for(const f of edis){
    const texto=fs.readFileSync(path.join(ROOT,f),"latin1");
    if(!F.confAnigerEhEdi(f,texto)){erros.push(f+": nao detectado como .edi da Aniger");continue;}
    const leitura=F.confAnigerLerEdi(texto);
    const c=leitura.campos;
    modal[c.modalidade||"(vazia)"]=(modal[c.modalidade||"(vazia)"]||0)+1;
    prazos[c.prazoPagamento||"(vazio)"]=(prazos[c.prazoPagamento||"(vazio)"]||0)+1;
    if(!c.ordem)erros.push(f+": OC nao extraida");
    if(!/^\d{2}\/\d{2}\/\d{4}$/.test(c.emissao||""))erros.push(f+": emissao invalida ("+c.emissao+")");
    if(c.clienteHint!=="ANIGER")erros.push(f+": clienteHint errado");
    leitura.blocos.forEach(bl=>{
      const it=F.confParseItemBlocoAnigerEdi(bl);
      if(!it){erros.push(f+": bloco sem parse -> "+bl.slice(0,60));return;}
      itens++;
      if(!(it.preco>0))erros.push(f+": preco invalido");
      if(!(it.qtd>0))erros.push(f+": qtd invalida");
      if(it.unit!=="PR")erros.push(f+": unidade inesperada "+it.unit);
      if(!it.semTamanho)erros.push(f+": deveria marcar semTamanho");
      // preco empacotado (4 casas) deve bater com o preco impresso na descricao
      const mtxt=bl.match(/R\$\s*([\d.]+,\d+)/);
      if(mtxt){const t=parseFloat(mtxt[1].replace(/\./g,"").replace(",","."));
        if(Math.abs(t-it.preco)>1e-9)erros.push(f+": preco empacotado "+it.preco+" != texto "+t);}
      const mp=bl.match(/\bPROD\s+(\d+)/);
      if(!mp)erros.push(f+": bloco sem codigo de produto");
      else{produtos[mp[1]]=produtos[mp[1]]||new Set();produtos[mp[1]].add(it.preco);
        if(F.confAliasSugerido(bl)!==mp[1])erros.push(f+": apelido sugerido != codigo de produto");}
    });
  }
  console.log("\n[ANIGER] arquivos:",edis.length,"| itens:",itens,"| modalidades:",JSON.stringify(modal),"| prazos:",JSON.stringify(prazos));
  console.log("[ANIGER] produtos -> precos:",JSON.stringify(Object.fromEntries(Object.entries(produtos).map(([k,v])=>[k,[...v]]))));
  erros.slice(0,10).forEach(e=>console.log("   !",e));
  // Conferencia ponta a ponta com uma tabela SINTETICA (a aba ANIGER ainda nao
  // tem itens): valida o caminho apelido (codigo Aniger em AC1) -> linha da
  // tabela -> preco direto, sem tamanho no pedido. Os precos abaixo sao
  // fabricados: 294434/294433 batem os do pedido, 290791 diverge de proposito.
  const refsFake=[
    {linha:2,ref:"M99001",descricao:"ATACADOR POLIESTER RECICLADO",unidade:"PAR",medidaBase:100,medidaBaseLabel:"100cm",preco:0,precoRS:0.80,precoBA:0.90,precoCE:0.93,precoMG:0,dataInicio:"01/01/2026",dataFim:"",aliasesConf:"294434"},
    {linha:3,ref:"M99002",descricao:"ATACADOR POLIESTER RECICLADO FINO",unidade:"PAR",medidaBase:100,medidaBaseLabel:"100cm",preco:0,precoRS:0.75,precoBA:0.80,precoCE:0.85,precoMG:0,dataInicio:"01/01/2026",dataFim:"",aliasesConf:"294433"},
    {linha:4,ref:"M99003",descricao:"ATACADOR POLIESTER RECICLADO GROSSO",unidade:"PAR",medidaBase:100,medidaBaseLabel:"100cm",preco:0,precoRS:0.70,precoBA:0.75,precoCE:0.86,precoMG:0,dataInicio:"01/01/2026",dataFim:"",aliasesConf:"290791"}
  ];
  const cntA={};
  for(const f of edis){
    const texto=fs.readFileSync(path.join(ROOT,f),"latin1");
    const l=F.confAnigerLerEdi(texto);
    F.confValidar(l.blocos,refsFake,l.campos.uf,"",F.confParseItemBlocoAnigerEdi,{arred:F.confArredCentPadrao,ignorados:[]})
     .forEach(r=>{cntA[r.status]=(cntA[r.status]||0)+1;});
  }
  console.log("[ANIGER] conferencia com tabela sintetica:",JSON.stringify(cntA));
  const e2eOk=(cntA.OK===15&&cntA.DIVERGENTE===12&&!cntA.SEM_MEDIDA&&!cntA.NAO_CADASTRADO);
  anigerOk=(erros.length===0&&itens===27&&edis.length===5&&e2eOk);
  console.log(anigerOk?"✅ extracao + conferencia ANIGER OK":"❌ ANIGER com problemas");
})();

// ===== formato ANIGER/MELBROS em PDF =====
// Roda sobre as LINHAS ja extraidas (amostras/aniger_pdf_linhas.json), geradas
// pelo mesmo confExtrairLinhas do Index.html — assim o harness nao precisa do
// pdf.js instalado. Cobre cabecalho (OC/emissao/prazo/marca/modalidade/cliente),
// extracao dos itens e a conferencia contra a tabela REAL da ANIGER CLIENTE
// ("tabela de preços - ANIGER CLIENTE.csv" na raiz, subida em 2026-09).
let anigerPdfOk=false;
(function(){
  const fx=path.join(DIR,"aniger_pdf_linhas.json");
  const csvPathAniger=path.join(ROOT,"tabela de preços - ANIGER CLIENTE.csv");
  if(!fs.existsSync(fx)||!fs.existsSync(csvPathAniger)){console.log("\n[ANIGER PDF] fixture/tabela ausente — pulado");anigerPdfOk=true;return;}
  const amostras=JSON.parse(fs.readFileSync(fx,"utf8"));
  // Mesma tabela usada pela BEIRA-RIO tem celulas de preco com "R$" como texto —
  // reusa o pBRcel (definido na secao BEIRA RIO abaixo nao ajuda aqui por ordem
  // de execucao, entao repete o mesmo padrao local).
  const pBRcelA=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const csvA=parseCSV(fs.readFileSync(csvPathAniger,"utf8"));
  const refsAniger=csvA.slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcelA(r[2]),
    dataInicio:(r[3]||"").trim(),dataFim:(r[4]||"").trim(),obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcelA(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcelA(r[8]),precoBA:pBRcelA(r[9]),precoCE:pBRcelA(r[10]),precoMG:pBRcelA(r[11]),aliasesConf:""
  }));
  // esperado por arquivo: [cliente, modalidade, coluna, prazo, nº de itens]
  const esperadoPdf={
    "20109721.pdf":["ANIGER","CE/CE","CE","45",3],
    "80144715.pdf":["ANIGER","CE/CE","CE","45",1],
    "20116455.pdf":["ANIGER","RS/CE","RS","45",1],
    "60001709.pdf":["ANIGER","RS/RS","BA","45",1], // Melbros filial /0002-28 (Campo Bom/RS) = mesmo cliente, tabela ANIGER
    "60002935.pdf":["ANIGER","RS/CE","RS","45",29] // Melbros filial /0001-47 (Taua/CE): MESMA raiz de CNPJ do anterior, destino CE
  };
  const problemas=[];const cntP={};
  for(const [nome,linhas] of Object.entries(amostras)){
    if(!F.confIsAnigerPdf(linhas)){problemas.push(nome+": layout nao detectado");continue;}
    const c=F.confParseCampos(linhas);
    const blocos=F.confExtrairBlocosAnigerPdf(linhas);
    const exp=esperadoPdf[nome];
    if(exp){
      if(c.clienteHint!==exp[0])problemas.push(nome+": cliente "+c.clienteHint+" != "+exp[0]);
      if(c.modalidade!==exp[1])problemas.push(nome+": modalidade "+c.modalidade+" != "+exp[1]);
      if(c.uf!==exp[2])problemas.push(nome+": coluna "+c.uf+" != "+exp[2]);
      if(c.prazoPagamento!==exp[3])problemas.push(nome+": prazo "+c.prazoPagamento+" != "+exp[3]);
      if(blocos.length!==exp[4])problemas.push(nome+": "+blocos.length+" itens != "+exp[4]);
    }
    if(!/^\d{2}\/\d{2}\/\d{4}$/.test(c.emissao||""))problemas.push(nome+": emissao invalida");
    if(!c.ordem)problemas.push(nome+": OC nao extraida");
    blocos.forEach(b=>{const it=F.confParseItemBlocoAnigerPdf(b);
      if(!it){problemas.push(nome+": bloco sem parse");return;}
      if(!(it.preco>0)||!(it.qtd>0))problemas.push(nome+": preco/qtd invalidos");
      if(it.unit==="PR"&&!it.cm)problemas.push(nome+": item PR sem tamanho em cm");});
    F.confValidar(blocos,refsAniger,c.uf,"",F.confParseItemBlocoAnigerPdf,{arred:F.confArredCentPadrao,ignorados:[],duplo:true})
     .forEach(r=>{cntP[r.status]=(cntP[r.status]||0)+1;});
  }
  // Achados reais confirmados contra a tabela real (nao bugs de parser):
  // M2173 (RS/CE) diverge -- pedido cobra 2,38, cadastro tem 2,80 na RS/CE;
  // M41552 (RS/RS, pedido da Melbros Campo Bom) fica SEM_PRECO -- a coluna
  // RS/RS desse item nao tem preco cadastrado (so RS/CE e CE/CE), embora o
  // pedido real mostre 2,18 pago nessa modalidade — vale cadastrar esse valor.
  // Pedido da Melbros Taua/CE (60002935, RS/CE): 12 OK (M2173, M41552, M51100);
  // M5124 15mm SEM_PRECO x7 -- a linha 15mm so tem preco na coluna RS/RS (J), a
  // RS/CE (I) esta vazia; MR13010, M31129 e J31180 nao existem na tabela
  // (NAO_CADASTRADO x10, incluindo a cor MERLOT de M31129, que NAO e o elastico MER).
  console.log("\n[ANIGER PDF] arquivos:",Object.keys(amostras).length,"| conferencia com tabela real:",JSON.stringify(cntP));
  // Pedido 60002935 em detalhe: modalidade correta, aviso de SEM_PRECO e falso match MER<-MERLOT.
  (function(){
    const nome="60002935.pdf",linhas=amostras[nome];
    if(!linhas){problemas.push(nome+": fixture ausente");return;}
    const c=F.confParseCampos(linhas),blocos=F.confExtrairBlocosAnigerPdf(linhas);
    const res=F.confValidar(blocos,refsAniger,c.uf,"",F.confParseItemBlocoAnigerPdf,{arred:F.confArredCentPadrao,ignorados:[],duplo:true});
    const por=ref=>res.filter(r=>r.refNome===ref);
    ["M2173","M41552","M51100"].forEach(ref=>{const l=por(ref);if(!l.length||l.some(r=>r.status!=="OK"))problemas.push(nome+": "+ref+" deveria ser OK em RS/CE");});
    const m5124=res.filter(r=>/M5124/.test(r.bloco));
    if(m5124.length!==7)problemas.push(nome+": esperados 7 itens M5124, achou "+m5124.length);
    m5124.forEach(r=>{
      if(r.status!=="SEM_PRECO")problemas.push(nome+": M5124 15mm deveria ser SEM_PRECO (era comparado com o preco da linha 22mm), veio "+r.status);
      else if(r.motivo.indexOf("A tabela nao tem preco RS/CE para M5124 15mm (vigencia 17/09/2026")!==0)problemas.push(nome+": aviso de SEM_PRECO inesperado: "+r.motivo);
      else if(!r.faltaCadastro||r.medidaLabel!=="15mm")problemas.push(nome+": SEM_PRECO sem faltaCadastro/medidaLabel");
    });
    const merlot=res.filter(r=>/MERLOT/.test(r.bloco));
    if(merlot.length!==1||merlot[0].status!=="NAO_CADASTRADO"||merlot[0].refNome!=="")problemas.push(nome+": 'M31129 ... MERLOT' nao pode casar com a referencia MER");
  })();
  problemas.slice(0,10).forEach(p=>console.log("   !",p));
  anigerPdfOk=(problemas.length===0&&cntP.OK===16&&cntP.DIVERGENTE===1&&cntP.SEM_PRECO===8&&cntP.NAO_CADASTRADO===10);
  console.log(anigerPdfOk?"✅ ANIGER/MELBROS em PDF OK":"❌ ANIGER/MELBROS em PDF com problemas");
})();

// ===== destino ANIGER/MELBROS (CNPJ da filial / CEP), referencia so-letras e
// fallback de vigencia anterior (mesma MedidaBase) =====
// Achados reais da OC Melbros 60002935 (filial /0001-47, Taua/CE): a MESMA raiz
// de CNPJ (11366487) tem filial no RS (/0002-28) e no CE; o destino vinha so da
// raiz e o pedido saia RS/RS (coluna errada, "sem preco RS/RS") em vez de RS/CE.
let regrasOk=false;
(function(){
  const falhas=[];let nVerif=0;
  const eq=(rotulo,obtido,esperado)=>{nVerif++;if(obtido!==esperado)falhas.push(rotulo+": obtido "+JSON.stringify(obtido)+" != esperado "+JSON.stringify(esperado));};
  // 1) destino: CNPJ completo -> CEP -> vazio (nunca chuta pela raiz)
  eq("destino Melbros Taua/CE",F.confAnigerDestino("11.366.487/0001-47","63660-000"),"CE");
  eq("destino Melbros Campo Bom/RS",F.confAnigerDestino("11366487000228","93712-075"),"RS");
  eq("destino Aniger Quixeramobim/CE (.edi, sem CEP)",F.confAnigerDestino("94316999000983",""),"CE");
  eq("filial nova so pelo CEP (CE)",F.confAnigerDestino("11366487000999","63660-000"),"CE");
  eq("filial nova so pelo CEP (RS)",F.confAnigerDestino("11366487000999","93712075"),"RS");
  eq("filial nova sem CEP -> vazio",F.confAnigerDestino("94316999000100",""),"");
  eq("estado fora de RS/CE -> vazio",F.confAnigerDestino("11366487000999","40000-000"),"");
  // 2) caminho do CEP no parse real do PDF: CNPJ de filial desconhecida (trocado no fixture)
  const fx=JSON.parse(fs.readFileSync(path.join(DIR,"aniger_pdf_linhas.json"),"utf8"));
  const troca=(nome,de,para)=>fx[nome].map(l=>l.split(de).join(para));
  const ceDesc=troca("60002935.pdf","11.366.487/0001-47","11.366.487/0009-99");
  eq("parse: filial desconhecida no CE, pelo CEP",F.confParseCampos(ceDesc).modalidade,"RS/CE");
  eq("parse: filial desconhecida no RS, pelo CEP",F.confParseCampos(troca("60001709.pdf","11.366.487/0002-28","11.366.487/0009-99")).modalidade,"RS/RS");
  eq("parse: filial desconhecida sem CEP -> modalidade vazia",F.confParseCampos(ceDesc.map(l=>l.replace("CEP:63660-000","CEP:"))).modalidade,"");
  eq("parse: cliente segue ANIGER (raiz mapeada) em filial desconhecida",F.confParseCampos(ceDesc).clienteHint,"ANIGER");
  // 3) referencia 100% alfabetica da tabela nao casa prefixo de palavra; apelido (legado) casa
  eq("MER (tabela) nao casa MERLOT",F.confRefRegex("MER",true).test("29171404698 FITA GORGURAO POLIE M31129 20MM MERLOT 338"),false);
  eq("MER (tabela) casa a palavra inteira",F.confRefRegex("MER",true).test("ELASTICO REDONDO MER 3MM"),true);
  eq("MER (tabela) casa no fim do texto",F.confRefRegex("MER",true).test("ELASTICO MER"),true);
  eq("MFGP (tabela) casa 'MFGP 15MM'",F.confRefRegex("MFGP",true).test("FITA MFGP 15MM"),true);
  eq("codigo com digito segue casando (M2173)",F.confRefRegex("M2173",true).test("FITA ELAS M2173 15MM"),true);
  eq("codigo com digito: digito a mais = outro codigo",F.confRefRegex("M2173",true).test("FITA ELAS M21730 15MM"),false);
  eq("apelido (sem palavraInteira) continua casando prefixo de palavra",F.confRefRegex("MER").test("FITA MERLOT 338"),true);
  // 4) confValidar sintetico: fallback de vigencia anterior so com a MESMA MedidaBase
  const mkRow=o=>Object.assign({linha:2,ref:"ZZ100",descricao:"TESTE",unidade:"METRO",preco:0,precoRS:0,precoBA:0,precoCE:0,precoMG:0,dataInicio:"01/01/2023",dataFim:"",obs:"",aliasesConf:""},o);
  const bloco=(cod,preco)=>"29000000001 FITA TESTE "+cod+" 10,0000 M R$ "+preco+" 0 0 10,00 01/01/2027\n15MM BRANCO";
  const opts={arred:F.confArredCentPadrao,ignorados:[]};
  const rodar=(blocoTxt,rows)=>F.confValidar([blocoTxt],rows,"RS","",F.confParseItemBlocoAnigerPdf,opts)[0];
  let r=rodar(bloco("ZZ100","1,0000"),[mkRow({medidaBase:15,medidaBaseLabel:"15mm",dataInicio:"01/09/2024"}),mkRow({medidaBase:15,medidaBaseLabel:"15mm",precoRS:1.0,dataInicio:"01/01/2023"})]);
  eq("fallback mesma largura: status",r.status,"OK");
  eq("fallback mesma largura: usa a vigencia anterior",!!r.vigenciaAnterior,true);
  r=rodar(bloco("ZZ100","1,3600"),[mkRow({medidaBase:15,medidaBaseLabel:"15mm",dataInicio:"01/09/2024"}),mkRow({medidaBase:22,medidaBaseLabel:"22mm",precoRS:1.9,dataInicio:"01/01/2023"})]);
  eq("fallback outra largura: status (nao compara com o preco da outra largura)",r.status,"SEM_PRECO");
  eq("fallback outra largura: aviso",r.motivo.replace(/\u00a0/g," "),"A tabela nao tem preco RS para ZZ100 15mm (vigencia 01/09/2024 → Sem vencimento). O pedido pede R$ 1,36.");
  // apelido cortado no meio de uma palavra (confAliasSugerido corta em 40 caracteres) segue casando
  r=rodar("29000000002 FITA TESTE ESPECIAL 10,0000 M R$ 1,0000 0 0 10,00 01/01/2027\n15MM BRANCO",[mkRow({ref:"ZZ200",medidaBase:15,medidaBaseLabel:"15mm",precoRS:1.0,aliasesConf:"FITA TESTE ESPEC"})]);
  eq("apelido cortado no meio da palavra continua casando",r.status+"|"+r.refNome,"OK|ZZ200");
  // 5) tamanhos cadastrados com precos diferentes (ANIGER MR130.010: 18cm/20cm com desconto) e
  // nenhum e o do pedido (85cm): nao ha base unica -> nao calcula, so avisa (texto fixo definido
  // pelo usuario; vale para o card e para o e-mail da direcao). Medida exata e base unica seguem calculando.
  const blocoPar=cm=>"30438051262 ATACADOR POLIE MR13010 34,0000 PR R$ "+(cm===85?"0,7500":"0,1500")+" 0 0 25,50 16/10/2026\nCHATO MONOCOLOR 6MM\n"+cm+"CM BRANCO CRU 4171";
  const rowPar=(cm,preco)=>mkRow({ref:"MR13010",unidade:"PAR",medidaBase:cm,medidaBaseLabel:cm+"cm",precoRS:preco});
  r=rodar(blocoPar(85),[rowPar(18,0.13),rowPar(20,0.15)]);
  eq("multi-medida sem a do pedido: status",r.status,"SEM_MEDIDA");
  eq("multi-medida sem a do pedido: texto",r.motivo,"Este item tem tamanhos cadastrados com precos diferentes (18cm, 20cm), sem base de calculo para conferir. Informar o preco do tamanho solicitado (85cm) na tabela de precos.");
  eq("multi-medida sem a do pedido: habilita Comunicar a direcao",r.faltaCadastro,true);
  r=rodar(blocoPar(20),[rowPar(18,0.13),rowPar(20,0.15)]);
  eq("multi-medida com a medida exata cadastrada: confere",r.status+"|"+r.esperado,"OK|0.15");
  r=rodar(blocoPar(85),[rowPar(100,0.88)]);
  eq("base unica: calcula proporcional (85/100 x 0,88 = 0,75)",r.status+"|"+r.esperado,"OK|0.75");
  // 6) apelido ensinado na referencia sem espessura ("MR130.010=MR13010", linhas 18/20cm) vale tambem
  // para a variante "MR130.010 6MM" (100cm, cadastrada depois): o pedido 6MM de 85cm calcula pela
  // base de 100cm; sem 6MM no pedido, ou com 20cm exato, segue nas linhas 18/20cm.
  const rowMr=(ref,cm,preco,alias)=>mkRow({ref:ref,unidade:"PAR",medidaBase:cm,medidaBaseLabel:cm+"cm",precoRS:preco,aliasesConf:alias||""});
  const tabMr=[rowMr("MR130.010",20,0.48,"MR13010"),rowMr("MR130.010",18,0.38,"MR13010"),rowMr("MR130.010 6MM",100,0.88)];
  r=rodar(blocoPar(85),tabMr);
  eq("apelido herdado pela variante 6MM: 85cm calcula pela base de 100cm",r.status+"|"+r.esperado+"|"+r.refNome,"OK|0.75|MR130.010 6MM");
  r=rodar(blocoPar(20).replace("0,1500","0,4800"),tabMr);
  eq("apelido herdado: 20cm exato segue na linha de 20cm",r.status+"|"+r.esperado+"|"+r.refNome,"OK|0.48|MR130.010");
  r=rodar(blocoPar(85).replace("CHATO MONOCOLOR 6MM","CHATO MONOCOLOR"),tabMr);
  eq("apelido herdado: pedido sem 6MM nao cai na variante 6MM",r.status+"|"+r.refNome,"SEM_MEDIDA|MR130.010");
  r=rodar(blocoPar(85).replace("6MM","8MM"),tabMr);
  eq("apelido herdado: pedido 8MM nao cai na variante 6MM",r.status+"|"+r.refNome,"SEM_MEDIDA|MR130.010");
  // 7) preco ausente na coluna do pedido: outra variante VIGENTE (outra Descricao) com preco
  // -> confere por ela, sem chamar de "vigencia anterior" (achado real BIBI 3842008: MEER 6MM
  // lurex sem BA/BA x "IGUAL MERR"). A "vigencia anterior" so vale para o MESMO item
  // (Referencia+MedidaBase+Descricao): linha vencida de outra descricao nao serve -> SEM_PRECO.
  const v15=o=>mkRow(Object.assign({ref:"ZZ300",medidaBase:15,medidaBaseLabel:"15mm"},o));
  r=rodar(bloco("ZZ300","1,0000"),[v15({descricao:"LUREX",dataInicio:"01/09/2024"}),v15({descricao:"NORMAL",precoRS:1.0,dataInicio:"01/01/2023"})]);
  eq("outra variante vigente com preco: confere por ela",r.status+"|"+r.esperado+"|"+r.descricao,"OK|1|NORMAL");
  eq("outra variante vigente com preco: nao e vigencia anterior",!!r.vigenciaAnterior||/vigencia anterior/.test(r.motivo),false);
  eq("outra variante vigente com preco: aviso cita as duas",/variante "LUREX".*variante "NORMAL"/.test(r.motivo),true);
  r=rodar(bloco("ZZ300","1,0000"),[v15({descricao:"NOVA",dataInicio:"01/09/2024"}),v15({descricao:"ANTIGA",precoRS:1.0,dataInicio:"01/01/2023",dataFim:"31/08/2024"})]);
  eq("linha vencida de outra descricao nao vira vigencia anterior",r.status,"SEM_PRECO");
  r=rodar(bloco("ZZ300","1,0000"),[v15({descricao:"NOVA",dataInicio:"01/09/2024"}),v15({descricao:"NOVA",precoRS:1.0,dataInicio:"01/01/2023",dataFim:"31/08/2024"})]);
  eq("mesmo item: vigencia anterior continua",r.status+"|"+!!r.vigenciaAnterior,"OK|true");
  falhas.slice(0,12).forEach(f=>console.log("   !",f));
  regrasOk=falhas.length===0;
  console.log(regrasOk?"\n[ANIGER destino + regras da conferencia] ✅ "+nVerif+" verificacoes OK":"\n[ANIGER destino + regras da conferencia] ❌ "+falhas.length+" falha(s)");
})();

// ===== formato BEIRA RIO (PDF do ERP proprio) =====
// Roda sobre as LINHAS ja extraidas (amostras/beira_rio_pdf_linhas.json,
// {arquivo: linhas[]}) — mesmo truque do fixture ANIGER, evita exigir pdf.js
// instalado. Diferente da ANIGER (tabela sintetica), a aba BEIRA-RIO CLIENTE
// ja tem cadastro real ("tabela de preços - BEIRA-RIO CLIENTE.csv" na raiz) —
// a conferencia roda contra ele. Baseline calibrado nos 2 PDFs de amostra:
// 47 OK, 6 DIVERGENTE (achados reais, nao bug do parser — ver CLAUDE.md,
// seção "Aba 'Conferir' — formato BEIRA-RIO"), 3 NAO_CADASTRADO (referencia
// "REF.MFGP" do pedido ainda sem apelido ensinado para M41565 na AC1).
let beiraRioOk=false;
(function(){
  const fx=path.join(DIR,"beira_rio_pdf_linhas.json");
  const csvPath=path.join(ROOT,"tabela de preços - BEIRA-RIO CLIENTE.csv");
  if(!fs.existsSync(fx)||!fs.existsSync(csvPath)){console.log("\n[BEIRA RIO] fixture/tabela ausente — pulado");beiraRioOk=true;return;}
  const amostras=JSON.parse(fs.readFileSync(fx,"utf8"));
  const csvB=parseCSV(fs.readFileSync(csvPath,"utf8"));
  // A tabela BEIRA-RIO tem celulas de preco digitadas como texto com prefixo
  // de moeda ("R$ 0,98") — o pBR do harness (acima) nao trata "R$" porque a
  // amostra DAKOTA nunca trouxe esse caso na CSV exportada; o _pN real do
  // backend (Codigo.gs) trata. Usa um pBR local equivalente ao _pN aqui.
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const refsBeiraRio=csvB.slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:(r[3]||"").trim(),dataFim:(r[4]||"").trim(),obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),aliasesConf:""
  }));
  // esperado por arquivo: [ordem, emissao, uf, prazo, nº de itens]
  const esperadoPdf={
    "OrdemCompra6ee4564329e847029cbce391560cc9a7_8281.pdf":["14146396","08/09/2026","RS","7",5],
    "OrdemComprad8d168b405ee41e699d336105716860d_8281.pdf":["14204030","15/09/2026","RS","7",51]
  };
  const problemas=[];const cnt={};
  for(const [nome,linhas] of Object.entries(amostras)){
    if(!F.confIsBeiraRio(linhas)){problemas.push(nome+": layout nao detectado");continue;}
    const c=F.confParseCampos(linhas);
    const blocos=F.confExtrairBlocosBeiraRio(linhas);
    const exp=esperadoPdf[nome];
    if(exp){
      if(c.ordem!==exp[0])problemas.push(nome+": ordem "+c.ordem+" != "+exp[0]);
      if(c.emissao!==exp[1])problemas.push(nome+": emissao "+c.emissao+" != "+exp[1]);
      if(c.uf!==exp[2])problemas.push(nome+": uf "+c.uf+" != "+exp[2]);
      if(c.prazoPagamento!==exp[3])problemas.push(nome+": prazo "+c.prazoPagamento+" != "+exp[3]);
      if(blocos.length!==exp[4])problemas.push(nome+": "+blocos.length+" blocos != "+exp[4]);
    }
    F.confValidar(blocos,refsBeiraRio,c.uf||"RS",c.emissao,F.confParseItemBlocoBeiraRio)
     .forEach(r=>{cnt[r.status]=(cnt[r.status]||0)+1;});
  }
  console.log("\n[BEIRA RIO] arquivos:",Object.keys(amostras).length,"| conferencia com tabela real:",JSON.stringify(cnt));
  problemas.slice(0,10).forEach(p=>console.log("   !",p));
  beiraRioOk=(problemas.length===0&&cnt.OK===47&&cnt.DIVERGENTE===6&&cnt.NAO_CADASTRADO===3);
  console.log(beiraRioOk?"✅ BEIRA RIO OK":"❌ BEIRA RIO com problemas");
})();


// ===== formato BIBI (PDF do ERP Safetech, layout proprio) =====
// Roda sobre as LINHAS ja extraidas (amostras/bibi_pdf_linhas.json, gerado com o
// mesmo algoritmo de confExtrairLinhas via pdfjs-dist) contra a tabela REAL
// ("tabela de preços - BIBI CLIENTE.csv" na raiz). Colunas da aba: I=RS/BA ·
// J=RS/RS · K=BA/BA (codigos de coluna RS · BA · CE). Conferencia sempre contra o
// PRECO ATUAL (emissao vazia). Achados reais esperados (nao sao bug de parser):
//  - 3827105 (RS→RS): J31133 OK · M9043 DIVERGENTE (1,66 x 0,54) · "SU-15MM"
//    NAO_CADASTRADO (codigo do pedido != cadastro: MTM 15MM) · "ATAC ELAST. REDONDO
//    MEER-2MM" 47cm = MER 2MM (regra "MEER em item REDONDO = MER", 1.6.0; antes
//    NAO_CADASTRADO) DIVERGENTE (0,92 x 0,88 = 47/100 x RS/RS 1,88)
//  - 3813667 (BA→BA): MEER 6MM DIVERGENTE x2 (pedido 1,27 x BA/BA 1,23 do "IGUAL
//    MERR") · "REF4027" NAO_CADASTRADO (cadastro M4027, sem o "M")
//  - 3826047 (RS→BA): M5163 20MM DIVERGENTE (1,98 x RS/BA 1,75 — a linha ganhou
//    preco RS/BA no snapshot de 11/2026; antes era SEM_PRECO)
//  - 3842008 (BA→BA, 11/2026): MEER 6MM DIVERGENTE x3 (0,89 x 1,23). O preco 0,89
//    esta na linha renomeada para "MEER 6MM NORMAL": o pedido nao traz "NORMAL" e
//    ela nunca vira candidata. A variante mais recente ("lurex irize") nao tem BA/BA:
//    confere pela variante "IGUAL MERR" (nao e "vigencia anterior"). Corrigindo a
//    planilha (renomear para "MEER 6MM" + DataFim na IGUAL MERR) os 3 viram OK.
//    "REF4027" NAO_CADASTRADO sem o apelido.
//  - 3842826 (RS→RS, 12/2026): 7 x "ATAC ELAST. REDONDO MEER-2MM" = MER 2MM (par
//    100cm, RS/RS 1,88; ver secao "Codigo escrito errado"): OK 39/40/42cm e 49cm
//    denim; DIVERGENTE 45cm (0,82 x 0,85), 49cm caramelo (1,00 x 0,92) e 42cm
//    grafite (1,00 x 0,79) — preco do pedido.
let bibiOk=false;
(function(){
  const fx=path.join(DIR,"bibi_pdf_linhas.json");
  const csvPath=path.join(ROOT,"tabela de preços - BIBI CLIENTE.csv");
  if(!fs.existsSync(fx)||!fs.existsSync(csvPath)){console.log("\n[BIBI] fixture/tabela ausente — pulado");bibiOk=true;return;}
  const amostras=JSON.parse(fs.readFileSync(fx,"utf8"));
  const csvB=parseCSV(fs.readFileSync(csvPath,"utf8"));
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const refsBibi=csvB.slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:(r[3]||"").trim(),dataFim:(r[4]||"").trim(),obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),aliasesConf:""
  }));
  // esperado por OC: [emissao, modalidade, coluna, prazo, status por item na ordem do pedido]
  const esperado={
    "3827105":["14/05/2026","RS/RS","BA","60",["DIVERGENTE","DIVERGENTE","NAO_CADASTRADO","OK"]],
    "3813667":["05/11/2025","BA/BA","CE","60",["DIVERGENTE","DIVERGENTE","NAO_CADASTRADO"]],
    "3826047":["04/05/2026","RS/BA","RS","60",["DIVERGENTE"]],
    "3842008":["25/11/2026","BA/BA","CE","60",["DIVERGENTE","DIVERGENTE","DIVERGENTE","NAO_CADASTRADO"]],
    "3842826":["07/12/2026","RS/RS","BA","60",["OK","OK","OK","DIVERGENTE","DIVERGENTE","OK","DIVERGENTE"]]
  };
  const problemas=[];
  for(const [oc,linhas] of Object.entries(amostras)){
    const exp=esperado[oc];
    if(!F.confIsBibi(linhas)){problemas.push(oc+": layout nao detectado");continue;}
    const c=F.confParseCampos(linhas);
    const blocos=F.confExtrairBlocosBibi(linhas);
    if(!exp){problemas.push(oc+": sem esperado");continue;}
    if(c.ordem!==oc)problemas.push(oc+": ordem "+c.ordem);
    if(c.emissao!==exp[0])problemas.push(oc+": emissao "+c.emissao+" != "+exp[0]);
    if(c.modalidade!==exp[1])problemas.push(oc+": modalidade "+c.modalidade+" != "+exp[1]);
    if(c.uf!==exp[2])problemas.push(oc+": coluna "+c.uf+" != "+exp[2]);
    if(c.prazoPagamento!==exp[3])problemas.push(oc+": prazo "+c.prazoPagamento+" != "+exp[3]);
    if(c.clienteHint!=="BIBI")problemas.push(oc+": clienteHint "+c.clienteHint);
    if(blocos.length!==exp[4].length)problemas.push(oc+": "+blocos.length+" blocos != "+exp[4].length);
    const out=F.confValidar(blocos,refsBibi,c.uf,"",F.confParseItemBlocoBibi,{arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]});
    const st=out.map(r=>r.status);
    if(JSON.stringify(st)!==JSON.stringify(exp[4]))problemas.push(oc+": status "+st.join(",")+" != "+exp[4].join(","));
    out.forEach(r=>{if(/ sem preco | preco (RS|BA|CE) /i.test(r.motivo||"")&&/\b(BA|CE)\b(?!\/)/.test(r.motivo||"")&&!/RS\/|BA\/BA/.test(r.motivo||""))problemas.push(oc+": rotulo cru no motivo: "+r.motivo);});
    // rotulo real da coluna na mensagem de preco ausente ("RS/BA", nao o codigo cru
    // "RS"): simula a linha M5163 sem RS/BA, como no snapshot anterior da tabela
    if(oc==="3826047"){
      const semRsBa=refsBibi.map(r=>r.ref==="M5163"?Object.assign({},r,{precoRS:0}):r);
      const o=F.confValidar(blocos,semRsBa,c.uf,"",F.confParseItemBlocoBibi,{arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]});
      if(o[0].status!=="SEM_PRECO"||!/RS\/BA/.test(o[0].motivo||""))problemas.push(oc+": M5163 sem RS/BA -> "+o[0].status+" "+o[0].motivo);
    }
    // itens conferidos: preco e medida lidos do pedido
    if(oc==="3827105"){
      const p=blocos.map(F.confParseItemBlocoBibi);
      if(p[0].unit!=="PR"||p[0].cm!==47||p[0].mm!==2)problemas.push(oc+": item 1 (atacador PR) -> "+JSON.stringify(p[0]));
      if(p[1].preco!==1.66||p[1].mm!==1.5||p[1].qtd!==700)problemas.push(oc+": item 2 -> "+JSON.stringify(p[1]));
      if(p[3].preco!==2.86||p[3].mm!==15)problemas.push(oc+": item 4 -> "+JSON.stringify(p[3]));
    }
    if(oc==="3813667"){
      const p=blocos.map(F.confParseItemBlocoBibi);
      if(p[0].qtd!==1000||p[1].qtd!==2000)problemas.push(oc+": qtd US (1,000.000) -> "+p[0].qtd+"/"+p[1].qtd);
    }
  }
  // apelido ensinado (AC1): "REF4027" do pedido = M4027 do cadastro (sem o "M").
  // Item 3 da OC 3813667 (BA/BA, C/GOMA, 15mm) passa de NAO_CADASTRADO para OK
  // com 0,75 — o desconto de 14/07/2025 da linha c/goma, coluna K (BA/BA).
  (function(){
    const l=amostras["3813667"];if(!l)return;
    const refsEns=refsBibi.map(r=>Object.assign({},r,{aliasesConf:r.ref==="M4027"?"REF4027":""}));
    const o=F.confValidar(F.confExtrairBlocosBibi(l),refsEns,"CE","",F.confParseItemBlocoBibi,{arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]});
    if(o[2].status!=="OK"||o[2].esperado!==0.75)problemas.push("apelido REF4027→M4027: "+o[2].status+" esperado "+o[2].esperado);
  })();
  // 3842008 (11/2026): o preco certo (0,89) esta na linha "MEER 6MM NORMAL" — o texto
  // depois da espessura impede o casamento. A variante mais recente ("lurex irize") nao
  // tem BA/BA: confere pela variante "IGUAL MERR" (1,23), com a descricao DELA e sem
  // chamar de "vigencia anterior". Corrigida a planilha, os 3 itens viram OK.
  (function(){
    const l=amostras["3842008"];if(!l)return;
    const blocos=F.confExtrairBlocosBibi(l);
    const opt={arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]};
    const rodar=refs=>F.confValidar(blocos,refs,"CE","",F.confParseItemBlocoBibi,opt);
    let o=rodar(refsBibi);
    o.slice(0,3).forEach((r,i)=>{
      if(r.esperado!==1.23||r.descricao!=="(IGUAL MERR)"||r.vigenciaAnterior||/vigencia anterior/i.test(r.motivo)
        ||!/variante "\(elast\.tear pol\.c\/lurex irize\)".*variante "\(IGUAL MERR\)"/.test(r.motivo))
        problemas.push("3842008 item "+(i+1)+" (planilha atual): "+JSON.stringify({st:r.status,esp:r.esperado,desc:r.descricao,vigAnt:r.vigenciaAnterior,motivo:r.motivo}));
    });
    // planilha corrigida: "MEER 6MM NORMAL" -> "MEER 6MM" e DataFim na "IGUAL MERR"
    const renomeada=refsBibi.map(r=>r.ref==="MEER 6MM NORMAL"?Object.assign({},r,{ref:"MEER 6MM"}):r);
    const corrigida=renomeada.map(r=>r.ref==="MEER 6MM"&&r.descricao==="(IGUAL MERR)"?Object.assign({},r,{dataFim:"04/04/2026"}):r);
    o=rodar(corrigida);
    o.slice(0,3).forEach((r,i)=>{if(r.status!=="OK"||r.esperado!==0.89||r.opcoes)problemas.push("3842008 item "+(i+1)+" (planilha corrigida): "+r.status+" "+r.esperado+" opcoes "+JSON.stringify(r.opcoes));});
    // so renomeada (IGUAL MERR ainda vigente): OK, mas o card lista as 2 opcoes
    o=rodar(renomeada);
    o.slice(0,3).forEach((r,i)=>{if(r.status!=="OK"||r.esperado!==0.89||!r.opcoes||r.opcoes.length!==2)problemas.push("3842008 item "+(i+1)+" (so renomeada): "+r.status+" "+r.esperado+" opcoes "+JSON.stringify(r.opcoes));});
    // apelido da AC1 real da aba ("M4027=REF4027 15MM"): item 4 OK 0,75 (c/goma, BA/BA)
    o=rodar(refsBibi.map(r=>Object.assign({},r,{aliasesConf:r.ref==="M4027"?"REF4027 15MM":""})));
    if(o[3].status!=="OK"||o[3].esperado!==0.75)problemas.push("3842008 item 4 com apelido: "+o[3].status+" "+o[3].esperado);
  })();
  // alerta do cadastro: texto depois da espessura (goma e parenteses nao contam)
  [["MEER 6MM NORMAL","NORMAL"],["MEER 6MM",""],["MTM 100MM ENGOMADO",""],["MTM 20MM C/GOMA",""],
   ["M21048(elást.red.2,5mm tranç.16f.)",""],["LS 11628 PRETO (7MM)",""],["M2173 6MM BRANCO","BRANCO"]]
    .forEach(([ref,esp])=>{const v=F.confTextoAposMm(ref);if(v!==esp)problemas.push("confTextoAposMm("+ref+") = "+JSON.stringify(v)+" != "+JSON.stringify(esp));});
  // "Identificar / ensinar": o apelido sugerido tem que casar de volta no proprio
  // item (achado real 2026-10: sugeria "8141 3 MARINHO-063 SU-15MM 58062000/1 MT",
  // com seq e NCM e sem o "ELASTICO" do meio -> salvava e o item voltava a pedir
  // associacao). Vale para todos os itens das 3 OCs; o apelido antigo (nao
  // continuo) e rejeitado pela trava; ensinando "SU-15MM" o item vira MTM 15MM
  // e o preco do pedido (2,19) diverge do cadastrado (1,65 na coluna RS/RS).
  (function(){
    Object.entries(amostras).forEach(([oc,l])=>{
      F.confExtrairBlocosBibi(l).forEach((b,i)=>{
        const sug=F.confAliasSugerido(b);
        if(!F.confAliasCasaBloco(sug,b))problemas.push(oc+" item "+(i+1)+": apelido sugerido nao casa o bloco: "+JSON.stringify(sug));
        if(/\b\d{8}\/\d|^\d+\s+\d\s/.test(sug))problemas.push(oc+" item "+(i+1)+": apelido com NCM/seq: "+JSON.stringify(sug));
      });
    });
    const b3=F.confExtrairBlocosBibi(amostras["3827105"])[2];
    if(F.confAliasCasaBloco("8141 3 MARINHO-063 SU-15MM 58062000/1 MT",b3))problemas.push("apelido nao continuo deveria ser rejeitado pela trava");
    if(!F.confAliasCasaBloco("SU-15MM",b3))problemas.push("apelido SU-15MM deveria casar o bloco");
    const refsSu=refsBibi.map(r=>Object.assign({},r,{aliasesConf:r.ref==="MTM 15MM"?"SU-15MM":""}));
    const o=F.confValidar([b3],refsSu,"BA","",F.confParseItemBlocoBibi,{arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]});
    if(o[0].status!=="DIVERGENTE"||o[0].refNome!=="MTM 15MM"||o[0].esperado!==1.65)problemas.push("apelido SU-15MM: "+o[0].status+" "+o[0].refNome+" esperado "+o[0].esperado);
  })();
  // modalidade nao mapeada: filial desconhecida cai no seletor (vazio), nao chuta
  if(F.confBibiModalidade("RS","")!=="")problemas.push("modalidade com destino desconhecido deveria ser vazia");
  if(F.confBibiModalUf("RS/BA")!=="RS"||F.confBibiModalUf("RS/RS")!=="BA"||F.confBibiModalUf("BA/BA")!=="CE")problemas.push("mapa modalidade→coluna");
  // a DILLY (mesmo ERP) nao pode ser capturada como BIBI
  const dillyLinhas=["Ordem Compra 435918","Forma de Abertura Normal Data Emissão: 10/10/2025","CALCADOS DILLY LTDA","Dias Parcela Valor Parcela"];
  if(F.confIsBibi(dillyLinhas))problemas.push("DILLY detectada como BIBI");
  console.log("\n[BIBI] arquivos:",Object.keys(amostras).length);
  problemas.slice(0,10).forEach(p=>console.log("   !",p));
  bibiOk=problemas.length===0;
  console.log(bibiOk?"✅ BIBI OK":"❌ BIBI com problemas");
})();

// ===== DASS + DILLY (PDF): item com mais de uma referencia e largura na descricao =====
// Linhas ja extraidas com o mesmo algoritmo de confExtrairLinhas (pdfjs-dist
// 3.11.174): amostras/dass_pdf_linhas.json (OC 16200530) e
// amostras/dilly_pdf_linhas.json (OCs 392730, 473864, 477450, 482415), contra as
// tabelas REAIS (DASS: snapshot de 12/2026).
// Achado real DASS (12/2026): "ATACADOR M21020 MR 110.002 6MM ... C/ M21020" — o
// cliente mistura a M21020 com a MR110.002 (versao reciclada dela). Antes so a
// "M21020 6mm" era conferida (codigo mais longo vencia) e, na MR110.002, o preco de
// 8mm entrava como opcao (a largura dessas linhas esta so na Descricao). Agora o
// item e conferido contra as duas referencias, so na largura do pedido.
let dassOk=false;
(function(){
  const fxD=path.join(DIR,"dass_pdf_linhas.json"),fxDi=path.join(DIR,"dilly_pdf_linhas.json");
  const csvD=path.join(ROOT,"tabela de preços - DASS CLIENTE.csv"),csvDi=path.join(ROOT,"tabela de preços - DILLY CLIENTE (1).csv");
  if(![fxD,fxDi,csvD,csvDi].every(f=>fs.existsSync(f))){console.log("\n[DASS/DILLY] fixture/tabela ausente — pulado");dassOk=true;return;}
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  // datas como o getReferencias devolve (dd/MM/yyyy): a planilha tem "1/11/2022" e
  // "01/09/2026 21:00:00" (gravada com o erro de fuso ate a 1.1.1)
  const dia=s=>{const m=String(s||"").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:"";};
  const lerRefs=p=>parseCSV(fs.readFileSync(p,"utf8")).slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:dia(r[3]),dataFim:dia(r[4])||"Sem vencimento",obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),precoAtivo:pBRcel(r[13])>0,aliasesConf:""
  }));
  const refsDass=lerRefs(csvD),refsDilly=lerRefs(csvDi);
  const problemas=[];let nVerif=0;
  const eq=(nome,obtido,esperado)=>{nVerif++;if(JSON.stringify(obtido)!==JSON.stringify(esperado))problemas.push(nome+": "+JSON.stringify(obtido)+" != "+JSON.stringify(esperado));};
  const cent=v=>v==null?null:Math.round(v*100+1e-9);
  const txt=s=>String(s||"").replace(/ /g," ");
  // 1) amostras reais: cabecalho + status (nada muda com as regras novas)
  const dass=JSON.parse(fs.readFileSync(fxD,"utf8"));
  const l16=dass["16200530.pdf"],c16=F.confParseCampos(l16);
  eq("16200530 cabecalho",[c16.ordem,c16.emissao,c16.uf,c16.prazoPagamento,c16.marca],["16200530","23/09/2026","BA","90","ASICS"]);
  eq("16200530 status",F.confValidar(F.confExtrairBlocos(l16),refsDass,c16.uf,c16.emissao,null).map(r=>r.status),["OK","OK","OK","OK"]);
  const dilly=JSON.parse(fs.readFileSync(fxDi,"utf8"));const stDilly={};
  for(const [k,l] of Object.entries(dilly)){
    if(!F.confIsDilly(l)){problemas.push(k+": DILLY nao detectada");continue;}
    const c=F.confParseCampos(l);
    F.confValidar(F.confExtrairBlocosDilly(l),refsDilly,c.uf,c.emissao,F.confParseItemBlocoDilly).forEach(r=>{stDilly[r.status]=(stDilly[r.status]||0)+1;});
  }
  eq("DILLY 4 OCs: status",stDilly,{OK:11});
  // 2) item do print (OC DASS, Seq 44): M21020 e MR110.002 no mesmo item, 140cm, coluna BA
  const item=(desc,preco)=>["44 1363644 ATACADOR "+desc+" PAR PAR 54074200","18/01/2027 "+preco+" 0,00 "+preco+" ITA0360889-A 16436154","FIO PET",
    "Quantidade: | 140CM/53 | Vlr.desc: 0,0000 Vlr.desp: 0,0000 Qtde total: 53,0000 Vlr. total: "+(53*parseFloat(preco.replace(",","."))).toFixed(4).replace(".",",")].join("\n");
  const MIX6="M21020 MR 110.002 6MM EARTH STRATA 5975 100%PET C/ M21020 MR";
  const conf=(bloco,refs,uf)=>F.confValidar([bloco],refs||refsDass,uf||"BA","25/11/2026",null)[0];
  let r=conf(item(MIX6,"1,3000"));
  eq("print: status",r.status,"DIVERGENTE");
  eq("print: referencias citadas",[r.refNome,r.multiRef,r.refsCitadas],["M21020 6mm / MR110.002",true,["M21020 6mm","MR110.002"]]);
  eq("print: esperado de cada uma (0,92 e 1,36)",(r.esperadoLista||[]).map(cent),[92,136]);
  eq("print: opcoes so na largura do pedido (sem o 8mm da MR110.002)",(r.opcoes||[]).map(o=>[o.ref,o.descricao,cent(o.esperado)]),[["M21020 6mm","(cad.tear reflexx/Polimp)",92],["MR110.002","(cad.tear tub.recicl.6mm M21020)",136]]);
  eq("print: motivo",txt(r.motivo).indexOf("Pedido: R$ 1,30 · Tabela vigente: M21020 6mm R$ 0,92 · MR110.002 R$ 1,36.")>=0,true);
  r=conf(item(MIX6,"1,3600"));
  eq("print a 1,36: confere com a MR110.002",[r.status,r.refNome,r.descricao,cent(r.esperado),r.multiRef],["OK","MR110.002","(cad.tear tub.recicl.6mm M21020)",136,true]);
  eq("print a 1,36: cita a outra",/Tambem citada: M21020 6mm R\$ 0,92\./.test(txt(r.motivo)),true);
  r=conf(item(MIX6,"0,9200"));
  eq("print a 0,92: confere com a M21020 6mm",[r.status,r.refNome,cent(r.esperado)],["OK","M21020 6mm",92]);
  r=conf(item("M21020 MR 110.002 8MM EARTH STRATA C/ M21020 MR","1,3000"));
  eq("8MM: as duas na largura 8mm (M21020 1,04 · MR110.002 8MM 1,39)",[r.status,r.refNome,(r.esperadoLista||[]).map(cent)],["DIVERGENTE","M21020 / MR110.002 8MM",[104,139]]);
  // pedido sem largura: nada e filtrado — as variantes de largura das duas entram
  r=conf(item("M21020 MR 110.002 EARTH STRATA","1,3000"));
  eq("sem largura: 4 opcoes, nenhuma confere",[r.status,(r.opcoes||[]).length,(r.esperadoLista||[]).length],["DIVERGENTE",4,4]);
  // 3) largura na descricao (uma referencia so)
  r=conf(item("MR 110.002 6MM EARTH STRATA","1,3000"));
  eq("MR110.002 6MM: so a linha de 6mm (antes: opcao de 8mm, CONFIRME O ITEM)",[r.status,r.descricao,cent(r.esperado),!!r.opcoes],["DIVERGENTE","(cad.tear tub.recicl.6mm M21020)",136,false]);
  // sem a linha "FIO PET": com ela a versao reciclada MR110.002 8MM entra junto (ver
  // secao [Versao reciclada (PET/REC)])
  r=conf(item("M21020 8MM EARTH STRATA","1,3000").replace("\nFIO PET",""));
  eq("M21020 8MM: so a linha de 8mm (antes: opcao 6mm New Balance)",[r.status,r.refNome,r.descricao,cent(r.esperado),!!r.opcoes],["DIVERGENTE","M21020","(cad.tear fio Relfexx 8mm)",104,false]);
  [[{ref:"M21020 6mm",descricao:"(cad.tear reflexx/Polimp)"},6],
   [{ref:"MR110.002",descricao:"(cad.tear tub.recicl.6mm M21020)"},6],
   [{ref:"M21020",descricao:"(cad.tear fio reflexx 6mm New Balance)"},6],
   [{ref:"M22042 6MM",descricao:"(cad.tear pol. 6mm c/um fio refletivo 1mm)"},6],
   [{ref:"M4175",descricao:"(cad.tear pol.c/ 2 fios refletivo 1mm)"},0],
   [{ref:"M31134",descricao:"(cad.tear 93fios pol. c/borda3mm e centro 6mm)"},0],
   [{ref:"M21048(elást.red.2,5mm tranç.16f.)",descricao:""},0],
   [{ref:"M4140",descricao:"(fita pol.tear 12mm)",unidade:"METRO",medidaBaseLabel:"12mm"},0]]
    .forEach(([row,esp])=>eq("confLarguraLinha "+row.ref+" "+row.descricao,F.confLarguraLinha(Object.assign({unidade:"PAR",medidaBaseLabel:"100cm"},row)),esp));
  // 4) referencia sem preco na coluna
  r=conf(item(MIX6,"1,3000"),null,"MG");
  eq("nenhuma com preco MG: status da 1a + Comunicar a direcao",[r.status,r.multiRef,r.faltaCadastro],["SEM_PRECO",true,true]);
  const semBaMr=refsDass.map(x=>/^MR110\.002/.test(x.ref)?Object.assign({},x,{precoBA:0}):x);
  r=conf(item(MIX6,"1,3000"),semBaMr);
  eq("so a M21020 com preco BA: divergente, MR110.002 listada sem preco",[r.status,(r.esperadoLista||[]).map(cent),r.faltaCadastro,/MR110\.002 sem preco BA/.test(txt(r.motivo))],["DIVERGENTE",[92],true,true]);
  // 5) codigo que e so pedaco de outro maior no mesmo trecho nao conta como 2a referencia
  const mf=(ref,preco)=>({linha:2,ref:ref,descricao:"",preco:0,dataInicio:"01/01/2024",dataFim:"Sem vencimento",obs:"",unidade:"METRO",medidaBase:15,medidaBaseLabel:"15mm",precoRS:preco,precoBA:preco,precoCE:preco,precoMG:0,aliasesConf:""});
  r=F.confValidar(["10 1234567 FITA MFGP/T2 15MM PRETO 58063200\n01/01/2027 0,5000 0,00 0,5000 ITA0000001-A 1\nQuantidade: | 100,00 M | Vlr.desc: 0,0000 Vlr.desp: 0,0000 Qtde total: 100,0000 Vlr. total: 50,0000"],
    [mf("MFGP",0.4),mf("MFGP/T2",0.5)],"BA","25/11/2026",null)[0];
  eq("MFGP dentro de MFGP/T2: uma referencia so",[r.status,r.refNome,!!r.multiRef],["OK","MFGP/T2",false]);
  // 6) card: esperado de cada uma, selo e referencia em cada linha da lista
  const html=F.confRenderResultados({id:1,campos:{},prazoCadastradoTodos:[],resultados:[conf(item(MIX6,"1,3000"))]});
  eq("card: esperado das duas",/Esperado: <strong[^>]*>R\$\s0,92 ou R\$\s1,36<\/strong>/.test(html),true);
  eq("card: selo e lista",[/2 referencias no pedido/.test(html),/<strong>MR110\.002<\/strong>: R\$\s1,36/.test(html)],[true,true]);
  console.log("\n[DASS/DILLY multi-referencia + largura] "+(problemas.length?"❌ "+problemas.length+" falha(s)":"✅ "+nVerif+" verificacoes OK"));
  problemas.slice(0,12).forEach(p=>console.log("   !",p));
  dassOk=problemas.length===0;
})();

// ===== codigo do cliente (coluna Q): base de consulta procurada PRIMEIRO =====
// O codigo que o cliente usa no pedido (campo proprio de cada formato) e digitado
// pelo usuario na coluna Q da linha da tabela — casos pontuais, pedido sem padrao.
// Casou → a mesma conferencia de sempre sobre as linhas vinculadas, sem aviso nem
// nada novo no card; nao casou → leitura normal. Sem codigo na tabela nada muda
// (todas as secoes acima rodam sem codigoConf).
let codigoOk=false;
(function(){
  const problemas=[];let nVerif=0;
  const eq=(nome,obtido,esperado)=>{nVerif++;if(JSON.stringify(obtido)!==JSON.stringify(esperado))problemas.push(nome+": "+JSON.stringify(obtido)+" != "+JSON.stringify(esperado));};
  ["confCodigoNorm","confCodigosCelula","confIndiceCodigos","confHitsPorCodigo","confParseItemBlocoRamarim"].forEach(fn=>{if(typeof F[fn]!=="function")problemas.push("funcao ausente: "+fn);});
  if(problemas.length){console.log("\n[Codigo do cliente] ❌",problemas.join("; "));return;}
  const ld=n=>JSON.parse(fs.readFileSync(path.join(DIR,n),"utf8"));
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const dia=s=>{const m=String(s||"").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:"";};
  const lerRefs=p=>parseCSV(fs.readFileSync(path.join(ROOT,p),"utf8")).slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:dia(r[3]),dataFim:dia(r[4])||"Sem vencimento",obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),precoAtivo:pBRcel(r[13])>0,aliasesConf:"",codigoConf:""
  }));
  const comQ=(refs,mapa)=>refs.map(r=>mapa[r.linha]!==undefined?Object.assign({},r,{codigoConf:mapa[r.linha]}):r);
  const resumo=o=>o.map(r=>[r.status,r.refNome,r.esperado==null?null:Math.round(r.esperado*100+1e-9),r.motivo]);
  const linhaQ=(o)=>Object.assign({linha:2,ref:"",descricao:"teste",preco:0,dataInicio:"01/01/2026",dataFim:"Sem vencimento",obs:"",unidade:"PAR",medidaBase:100,medidaBaseLabel:"100cm",precoRS:0,precoBA:0,precoCE:0,precoMG:0,precoAtivo:false,aliasesConf:"",codigoConf:""},o);
  // bloco sintetico no layout DASS: "<seq> <codigo> <descricao>" + linha Quantidade
  const blocoDass=(cod,desc,preco,cm)=>"1 "+cod+" "+desc+" PAR PAR 54074200 21/10/2026 "+preco+" 0,00 "+preco+" X 1\nQuantidade: | "+cm+"/10 | Vlr.desc: 0,0000 Vlr.desp: 0,0000 Qtde total: 10,0000 Vlr. total: "+(10*parseFloat(preco.replace(",","."))).toFixed(4).replace(".",",");

  // 1) codigo lido do campo proprio de cada formato (amostras reais)
  const dass=ld("dass_pdf_linhas.json")["16200530.pdf"],bDass=F.confExtrairBlocos(dass);
  eq("DASS: coluna Codigo",bDass.map(b=>F.confParseItemBloco(b).codigos),[["1229356"],["1229356"],["1229330"],["1229330"]]);
  eq("DASS: seq continua igual",bDass.map(b=>F.confParseItemBloco(b).seq),[1,2,3,4]);
  const dilly=ld("dilly_pdf_linhas.json");
  eq("DILLY: <codigo> <seq> (linha-ancora ou seguinte)",Object.keys(dilly).map(k=>F.confExtrairBlocosDilly(dilly[k]).map(b=>F.confParseItemBlocoDilly(b).codigos[0])),
    [["98465","108800","108801"],["203764","203764","203764","203764"],["196599","196599","196599"],["63735"]]);
  const bibi=ld("bibi_pdf_linhas.json");
  eq("BIBI: <item> da linha-ancora",F.confExtrairBlocosBibi(bibi["3827105"]).map(b=>F.confParseItemBlocoBibi(b).codigos[0]),["539196","541602","8141","526966"]);
  const beira=ld("beira_rio_pdf_linhas.json"),nomesBeira=Object.keys(beira);
  eq("BEIRA-RIO: Codigo NNNNNN",F.confExtrairBlocosBeiraRio(beira[nomesBeira[0]]).map(b=>F.confParseItemBlocoBeiraRio(b).codigos[0]),["174711","174711","174711","208382","208382"]);
  eq("ANIGER PDF: material + produto",F.confExtrairBlocosAnigerPdf(ld("aniger_pdf_linhas.json")["20109721.pdf"]).map(b=>F.confParseItemBlocoAnigerPdf(b).codigos),
    [["29079122563","290791"],["29443322563","294433"],["29443422563","294434"]]);
  eq("ANIGER .edi: COD + PROD",F.confAnigerLerEdi(fs.readFileSync(path.join(ROOT,"20118480__CEARA.edi"),"latin1")).blocos.map(b=>F.confParseItemBlocoAnigerEdi(b).codigos),[["29443400004","294434"]]);
  const htm=F.confDakotaLerHtm(fs.readFileSync(path.join(ROOT,"oc86488ddkn.htm"),"latin1"));
  eq("DAKOTA .htm: COD.CLI. so letras/digitos",htm.blocos.map(b=>F.confParseItemBlocoDakotaHtm(b).codigos),[["050025851"]]);
  eq("DAKOTA .htm: marcador fora do trecho exibido",F.confDescBloco(htm.blocos[0]),"FITA FT 726 MARFIM 114 10MM (MFP) (D3052 CD)");
  const dkn=F.confDakotaLerFixo(fs.readFileSync(path.join(ROOT,"1 - JHONY 1.dkn"),"latin1"));
  eq("DAKOTA .dkn: 9 digitos apos o IPI",dkn.blocos.map(b=>F.confParseItemBlocoDakotaFixo(b).codigos[0]),["006459141","006459258","027709208","027709244"]);
  let totDkn=0,semDkn=0;
  fs.readdirSync(ROOT).filter(f=>/\.(dkn|dke)$/i.test(f)).forEach(f=>F.confDakotaLerFixo(fs.readFileSync(path.join(ROOT,f),"latin1")).blocos.forEach(b=>{totDkn++;if(!/^\d{9}$/.test((F.confParseItemBlocoDakotaFixo(b).codigos||[])[0]||""))semDkn++;}));
  eq("DAKOTA .dkn/.dke: todos os 122 itens com codigo",[totDkn,semDkn],[122,0]);
  eq("RAMARIM: ATAxxxxxxx",F.confParseItemBlocoRamarim("1 ATA0012345 CADARCO M1308 100CM 10/10/2026 100 PR 1,23 123,00").codigos,["ATA0012345"]);

  // 2) comparacao: so letras/digitos, sem zeros a esquerda; varios por celula
  eq("norm",["05002.585/1","006459141","ata0012345",1229356,""].map(F.confCodigoNorm),["50025851","6459141","ATA0012345","1229356",""]);
  eq("celula com varios codigos",F.confCodigosCelula(" 471949 | 471987;1229356, ATA0012345\n006459141 "),["471949","471987","1229356","ATA0012345","6459141"]);
  eq("celula vazia",[F.confCodigosCelula(""),F.confCodigosCelula(null)],[[],[]]);

  // 3) BEIRA-RIO real: "174711 - GORGURAO REF.MFGP 7MM" nao casa por texto (a
  // referencia certa e M41565, linha 9). Com 174711 na Q → identificado e
  // conferido como qualquer item: a linha M41565 comeca em 15/09/2026 e o pedido e
  // de 08/09/2026 → VENCIDO (a BEIRA-RIO confere pela data do pedido), com o
  // motivo padrao. Os outros 53 itens ficam exatamente iguais.
  const refsBR=lerRefs("tabela de preços - BEIRA-RIO CLIENTE.csv"),refsBRQ=comQ(refsBR,{9:"174711"});
  let difOutros=0,viraram=[];const cntQ={};
  for(const nome of nomesBeira){
    const l=beira[nome],c=F.confParseCampos(l),b=F.confExtrairBlocosBeiraRio(l);
    const sem=F.confValidar(b,refsBR,c.uf||"RS",c.emissao,F.confParseItemBlocoBeiraRio),com=F.confValidar(b,refsBRQ,c.uf||"RS",c.emissao,F.confParseItemBlocoBeiraRio);
    com.forEach((r,i)=>{cntQ[r.status]=(cntQ[r.status]||0)+1;
      if(sem[i].status==="NAO_CADASTRADO")viraram.push([r.status,r.refNome,Math.round(r.esperado*100),r.motivo]);
      else if(JSON.stringify(resumo([sem[i]]))!==JSON.stringify(resumo([r])))difOutros++;});
  }
  const vencBR="Preco sem vigencia na data 08/09/2026. Ultima tabela: 15/09/2026 → Sem vencimento.";
  eq("BEIRA-RIO: os 3 MFGP identificados pela Q, motivo padrao",viraram,[["VENCIDO","M41565",68,vencBR],["VENCIDO","M41565",68,vencBR],["VENCIDO","M41565",68,vencBR]]);
  eq("BEIRA-RIO: demais itens identicos",difOutros,0);
  eq("BEIRA-RIO: totais",cntQ,{VENCIDO:3,OK:47,DIVERGENTE:6});

  // 4) o codigo vem PRIMEIRO: DASS 1229356 (texto M13741) vinculado na Q a M21020 6mm
  // → conferido pela M21020 6mm (vigencia mais nova, 0,66 BA; 130cm = 0,858 e
  // 140cm = 0,924)
  const refsD=lerRefs("tabela de preços - DASS CLIENTE.csv"),cD=F.confParseCampos(dass);
  const semD=F.confValidar(bDass,refsD,cD.uf,cD.emissao,null),comD=F.confValidar(bDass,comQ(refsD,{339:"1229356"}),cD.uf,cD.emissao,null);
  eq("DASS sem Q: leitura normal",semD.map(r=>[r.status,r.refNome]),[["OK","M13741"],["OK","M13741"],["OK","M18006"],["OK","M18006"]]);
  eq("DASS com Q: codigo manda, conferencia igual",resumo(comD).slice(0,2).map(r=>r.slice(0,3)),[["DIVERGENTE","M21020 6mm",86],["DIVERGENTE","M21020 6mm",92]]);
  eq("DASS com Q: motivo padrao, sem aviso novo",/^O cliente enviou este pedido com o preco errado\. Pedido: R\$\s0,91 · Tabela vigente: R\$\s0,86\.$/.test(String(comD[0].motivo).replace(/ /g," ")),true);
  eq("DASS com Q: item de outro codigo igual",resumo(comD).slice(2),resumo(semD).slice(2));

  // 5) reajuste sem o codigo na linha nova: entram as outras vigencias do mesmo
  // item (Referencia + MedidaBase + Descricao) → preco atual, nao "vencido"
  const ant=linhaQ({linha:2,ref:"XQ100",precoBA:1.00,dataInicio:"01/01/2025",dataFim:"31/12/2025",codigoConf:"7770001"});
  const nov=linhaQ({linha:3,ref:"XQ100",precoBA:1.10,dataInicio:"01/01/2026"});
  let r=F.confValidar([blocoDass("7770001","CADARCO SEM PADRAO","1,1000","100")],[ant,nov],"BA","25/11/2026",null)[0];
  eq("vigencia nova sem codigo",[r.status,r.refNome,r.esperado,r.vigencia,r.motivo],["OK","XQ100",1.1,"01/01/2026 → Sem vencimento",""]);
  r=F.confValidar([blocoDass("7770001","CADARCO SEM PADRAO","1,1000","100")],[Object.assign({},ant,{codigoConf:""}),nov],"BA","25/11/2026",null)[0];
  eq("sem a Q: leitura normal (nao identifica)",r.status,"NAO_CADASTRADO");
  r=F.confValidar([blocoDass("7770009","CADARCO XQ100","1,1000","100")],[ant,nov],"BA","25/11/2026",null)[0];
  eq("codigo do pedido fora da Q: leitura normal",[r.status,r.refNome],["OK","XQ100"]);

  // 6) mesmo codigo em 2 referencias → regra de varias referencias que ja existe
  const a2=linhaQ({linha:2,ref:"AQ100",precoBA:1.00,codigoConf:"7770002"}),b2=linhaQ({linha:3,ref:"BQ200",precoBA:1.10,codigoConf:"7770002"});
  r=F.confValidar([blocoDass("7770002","CADARCO","1,1000","100")],[a2,b2],"BA","25/11/2026",null)[0];
  eq("codigo em 2 referencias",[r.status,r.refNome,r.multiRef],["OK","BQ200",true]);

  // 7) goma: linhas com e sem goma no mesmo codigo → as do atributo do pedido
  const g1=linhaQ({linha:2,ref:"GQ100 C/GOMA",precoBA:1.00,codigoConf:"7770003"}),g2=linhaQ({linha:3,ref:"GQ100",precoBA:0.90,codigoConf:"7770003"});
  r=F.confValidar([blocoDass("7770003","CADARCO","0,9000","100")],[g1,g2],"BA","25/11/2026",null)[0];
  eq("goma: pedido sem goma",[r.status,r.refNome,r.motivo],["OK","GQ100",""]);
  r=F.confValidar([blocoDass("7770003","CADARCO C/GOMA","1,0000","100")],[g1,g2],"BA","25/11/2026",null)[0];
  eq("goma: pedido com goma",[r.status,r.refNome,r.motivo],["OK","GQ100 C/GOMA",""]);

  // 8) outros formatos: produto ANIGER (6 digitos), zeros a esquerda (.dkn), .htm
  const anB=F.confExtrairBlocosAnigerPdf(ld("aniger_pdf_linhas.json")["20109721.pdf"]).slice(0,1);
  const zq=q=>[linhaQ({ref:"ZQ999",precoCE:0.89,codigoConf:q})];
  const anR=q=>F.confValidar(anB,zq(q),"CE","",F.confParseItemBlocoAnigerPdf,{arred:F.confArredCentPadrao,ignorados:[],duplo:true})[0];
  eq("ANIGER: codigo completo e so o produto",[anR("29079122563").refNome,anR("290791").refNome,anR("29079122564").status],["ZQ999","ZQ999","NAO_CADASTRADO"]);
  r=F.confValidar(dkn.blocos.slice(0,1),[linhaQ({ref:"DQ100",precoRS:0.75,codigoConf:"6459141"})],dkn.campos.uf,"",F.confParseItemBlocoDakotaFixo,{arred:F.confArredCentPadrao,ignorados:[],duplo:true})[0];
  eq("DAKOTA .dkn: zeros a esquerda perdidos no Sheets",[r.status,r.refNome],["OK","DQ100"]);
  r=F.confValidar(htm.blocos,[linhaQ({ref:"HQ100",unidade:"METRO",medidaBase:10,medidaBaseLabel:"10mm",precoCE:0.67,codigoConf:"05002.585/1"})],htm.campos.uf,"",F.confParseItemBlocoDakotaHtm,{arred:F.confArredCentPadrao,ignorados:[],duplo:true})[0];
  eq("DAKOTA .htm: COD.CLI. com pontuacao",[r.status,r.refNome],["OK","HQ100"]);
  const refsK=lerRefs("tabela de preços - DAKOTA CLIENTE (1).csv");
  eq("DAKOTA .htm sem Q: igual a antes",resumo(F.confValidar(htm.blocos,refsK,htm.campos.uf,"",F.confParseItemBlocoDakotaHtm,{arred:F.confArredCentPadrao,ignorados:[],duplo:true})).map(x=>x.slice(0,2)),[["SEM_PRECO","MFP"]]);

  // 9) card: nada novo no HTML (mesmo card de um item identificado pela leitura)
  const okQ=F.confValidar(F.confExtrairBlocosBeiraRio(beira[nomesBeira[0]]).slice(0,1),refsBRQ,"RS","",F.confParseItemBlocoBeiraRio);
  const htmlCard=F.confRenderResultados({id:1,campos:{},prazoCadastradoTodos:[],resultados:okQ});
  eq("card sem nada novo",[/OK/.test(htmlCard),/coluna Q|codigo do cliente|Cod\. cliente/i.test(htmlCard)],[true,false]);

  console.log("\n[Codigo do cliente (coluna Q)] "+(problemas.length?"❌ "+problemas.length+" falha(s)":"✅ "+nVerif+" verificacoes OK"));
  problemas.slice(0,12).forEach(p=>console.log("   !",p));
  codigoOk=problemas.length===0;
})();

// ===== versao reciclada citada pelo codigo original (PET/REC) =====
// Achado real DASS (pedido 16472400, 12/2026): "ATACADOR M10046 6MM C/FIO PET ...
// 100%PES REC." — o cliente escreve o codigo original (M10046, CE 0,83) para o item
// reciclado, que na tabela e a MR110.001 "(cad.tub.tear recicl.6mm M10046)" (CE 1,12).
// Antes: 3 x DIVERGENTE contra a M10046. Agora, com PET/REC no pedido, a versao
// reciclada que a tabela liga ao codigo citado entra na conferencia (mesma
// combinacao da 1.3.0): 3 x OK pela MR110.001, citando o preco da M10046.
let recicOk=false;
(function(){
  const problemas=[];let nVerif=0;
  const eq=(nome,obtido,esperado)=>{nVerif++;if(JSON.stringify(obtido)!==JSON.stringify(esperado))problemas.push(nome+": "+JSON.stringify(obtido)+" != "+JSON.stringify(esperado));};
  ["confMapaReciclados","confIndicadorReciclado","confReciclagens"].forEach(fn=>{if(typeof F[fn]!=="function")problemas.push("funcao ausente: "+fn);});
  if(problemas.length){console.log("\n[Versao reciclada] ❌",problemas.join("; "));return;}
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const dia=s=>{const m=String(s||"").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:"";};
  const lerRefs=p=>parseCSV(fs.readFileSync(path.join(ROOT,p),"utf8")).slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:dia(r[3]),dataFim:dia(r[4])||"Sem vencimento",obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),precoAtivo:pBRcel(r[13])>0,aliasesConf:"",codigoConf:""
  }));
  const cent=v=>v==null?null:Math.round(v*100+1e-9);
  const txt=s=>String(s||"").replace(/ /g," ");
  const tabelas=fs.readdirSync(ROOT).filter(f=>/^tabela de pre.*CLIENTE.*\.csv$/.test(f));
  const csv=nome=>tabelas.find(f=>f.indexOf(nome+" CLIENTE")>=0);
  if(!["DASS","DILLY","RAMARIM"].every(csv)||!fs.existsSync(path.join(DIR,"dass_pdf_linhas.json"))){console.log("\n[Versao reciclada] tabela/fixture ausente — pulado");recicOk=true;return;}
  const refsD=lerRefs(csv("DASS")),refsDi=lerRefs(csv("DILLY"));

  // 1) a ligacao vem da tabela: familia reciclada (MR... ou recicl./rec./PET) que cita
  // outro codigo da tabela. 38 pares nas tabelas reais; nenhum nas outras 4.
  const pares={};tabelas.forEach(f=>{const rel=F.confMapaReciclados(lerRefs(f));pares[f.replace(/^tabela de pre\S+ - /,"").replace(/ CLIENTE.*$/,"")]=Object.keys(rel).reduce((a,k)=>a+rel[k].length,0);});
  eq("pares original → reciclada por tabela",pares,{ANIGER:0,"BEIRA-RIO":0,BIBI:0,DAKOTA:0,DASS:15,DILLY:10,RAMARIM:13});
  const relD=F.confMapaReciclados(refsD),relDi=F.confMapaReciclados(refsDi);
  eq("DASS: M10046 → MR110.001; M12125 → 6mm e 8mm; M21020 → MR110.002",[relD.M10046,relD.M12125,relD.M21020],[["MR110001"],["MR110004","MR110006"],["MR110002"]]);
  eq("DILLY: M15051 → so a MR140.018 (M15105 'c/detalhe M15051' nao e reciclada)",relDi.M15051,["MR140018"]);
  eq("indicador no pedido: palavra inteira",["C/FIO PET BRANCO 100%PES REC.","PETITE JOLIE","SITUACAO RECEBIDA","PRECO","FIO RPET","CADARCO RECICLADO","RECYCLED"].map(F.confIndicadorReciclado),
    ["PET/REC","","","","RPET","RECICLADO","RECYCLED"]);

  // 2) pedido real 16472400 (Marfim CE → coluna CE)
  const l=JSON.parse(fs.readFileSync(path.join(DIR,"dass_pdf_linhas.json"),"utf8"))["16472400.pdf"],c=F.confParseCampos(l);
  eq("16472400 cabecalho",[c.ordem,c.emissao,c.uf,c.prazoPagamento,c.marca],["16472400","03/12/2026","CE","90","ADIDAS"]);
  const res=F.confValidar(F.confExtrairBlocos(l),refsD,c.uf,c.emissao,null);
  eq("16472400: 3 OK pela MR110.001 (CE 1,12: 110/115/120cm)",res.map(r=>[r.status,r.refNome,cent(r.esperado),r.multiRef,r.refsInferidas]),
    [["OK","MR110.001",123,true,["MR110.001"]],["OK","MR110.001",129,true,["MR110.001"]],["OK","MR110.001",134,true,["MR110.001"]]]);
  eq("16472400: motivo cita a M10046 e o preco dela",txt(res[0].motivo),
    "O pedido cita M10046 com material reciclado (PET/REC); conferido tambem pela versao reciclada MR110.001: o preco confere com MR110.001. Tambem considerada: M10046 R$ 0,91.");
  eq("16472400 sem PET/REC: igual a antes (so a M10046)",F.confValidar(F.confExtrairBlocos(l.map(x=>x.replace(" C/FIO PET","").replace(" 100%PES REC.",""))),refsD,c.uf,c.emissao,null)
    .map(r=>[r.status,r.refNome,cent(r.esperado),!!r.multiRef]),[["DIVERGENTE","M10046",91,false],["DIVERGENTE","M10046",95,false],["DIVERGENTE","M10046",100,false]]);

  // 3) os dois lados: preco da original → OK por ela; preco de nenhuma → as duas
  const it=(desc,preco,cm)=>"1 1370234 ATACADOR "+desc+" PAR PAR 54074200 17/12/2026 "+preco+" 0,00 "+preco+" 0\nQuantidade: | "+cm+"CM/17 | Vlr.desc: 0,0000 Vlr.desp: 0,0000 Qtde total: 17,0000 Vlr. total: "+(17*parseFloat(preco.replace(",","."))).toFixed(4).replace(".",",");
  const V=(b,refs,uf,em)=>F.confValidar([b],refs||refsD,uf||"CE",em||"03/12/2026",null)[0];
  const DESC="M10046 6MM C/FIO PET BRANCO 2 5972 100%PES REC. M10046 .2 5972";
  let r=V(it(DESC,"0,9100",110));
  eq("preco da M10046: OK por ela, citando a MR110.001",[r.status,r.refNome,cent(r.esperado),/Tambem considerada: MR110\.001 R\$ 1,23\./.test(txt(r.motivo))],["OK","M10046",91,true]);
  r=V(it(DESC,"1,0000",110));
  eq("preco de nenhuma: DIVERGENTE com o esperado das duas",[r.status,r.refNome,(r.esperadoLista||[]).map(cent),r.refsInferidas],["DIVERGENTE","M10046 / MR110.001",[91,123],["MR110.001"]]);

  // 4) largura: M12125 (so "M12125 6mm") → MR.110.004 (6mm, CE 1,04) e MR110.006 (8mm, CE 1,24)
  r=V(it("M12125 6MM C/FIO PET","1,1400",110));
  eq("6MM: so a reciclada de 6mm",[r.status,r.refNome,r.refsCitadas,r.refsInferidas],["OK","MR.110.004",["M12125 6mm","MR.110.004"],["MR.110.004"]]);
  r=V(it("M12125 8MM C/FIO PET","1,3600",110));
  eq("8MM (original sem 8mm): confere pela reciclada de 8mm",[r.status,r.refNome,cent(r.esperado),!!r.multiRef,txt(r.motivo)],
    ["OK","MR110.006",136,false,"O pedido cita M12125 8MM (sem essa variante na tabela) com material reciclado (PET); conferido pela versao reciclada MR110.006."]);
  eq("8MM sem PET: Nao cadastrado, como antes",V(it("M12125 8MM","1,3600",110)).status,"NAO_CADASTRADO");
  r=V(it("M12125 C/FIO PET","1,0000",110));
  eq("sem largura: as duas recicladas",[r.status,r.refNome,(r.esperadoLista||[]).map(cent)],["DIVERGENTE","MR.110.004 / MR110.006",[114,136]]);
  r=V(it("M21020 8MM EARTH STRATA FIO PET","1,3000",140),null,"BA","25/11/2026");
  eq("M21020 8MM + PET: entra a MR110.002 8MM (a 6mm nao)",[r.status,r.refNome,(r.esperadoLista||[]).map(cent)],["DIVERGENTE","M21020 / MR110.002 8MM",[104,139]]);

  // 5) o que nao muda: pedido que ja cita as duas (1.3.0), codigo na coluna Q, DILLY
  r=V(it("M21020 MR 110.002 6MM EARTH STRATA 5975 100%PET C/ M21020 MR","1,3600",140),null,"BA","25/11/2026");
  eq("1.3.0 (cita as duas): sem referencia inferida",[r.status,r.refNome,r.refsInferidas],["OK","MR110.002",undefined]);
  const comQ=refsD.map(x=>x.ref==="M10046"?Object.assign({},x,{codigoConf:"1370234"}):x);
  eq("codigo na coluna Q manda: sem inferencia",F.confValidar(F.confExtrairBlocos(l),comQ,c.uf,c.emissao,null).map(x=>[x.status,x.refNome,!!x.multiRef])[0],["DIVERGENTE","M10046",false]);
  r=V(it("M15051 8MM FIO PET","1,4600",100),refsDi,"RS","25/11/2026");
  eq("DILLY M15051 + PET: OK pela MR140.018",[r.status,r.refNome,r.refsInferidas],["OK","MR140.018",["MR140.018"]]);

  // 6) card: selo e titulo da lista dizem "consideradas"; o da 1.3.0 continua "no pedido"
  const html=F.confRenderResultados({id:1,campos:{},prazoCadastradoTodos:[],resultados:res.slice(0,1)});
  eq("card",[/2 referencias consideradas/.test(html),/Referencias consideradas \(o pedido indica material reciclado\)/.test(html),/<strong>MR110\.001<\/strong>: R\$\s1,23/.test(html),/<strong>M10046<\/strong>: R\$\s0,91/.test(html),/referencias no pedido/.test(html)],
    [true,true,true,true,false]);

  console.log("\n[Versao reciclada (PET/REC)] "+(problemas.length?"❌ "+problemas.length+" falha(s)":"✅ "+nVerif+" verificacoes OK"));
  problemas.slice(0,12).forEach(p=>console.log("   !",p));
  recicOk=problemas.length===0;
})();

// ===== Codigo escrito errado pelo cliente (CONF_CODIGO_CORRIGIDO, 1.6.0) =====
// Achado real BIBI (pedido 3842826, 12/2026): "ATAC ELAST. REDONDO MEER-2MM". MEER e
// o elastico chato de tear (6 a 40mm, so na tabela BIBI); o redondo e o MER (MER 2MM,
// par de 100cm, RS/RS 1,88). Decisao do usuario: item REDONDO que cita MEER e o MER.
// Antes: 7 x NAO_CADASTRADO ("base MEER existe, mas sem 2MM").
let corrOk=false;
(function(){
  const problemas=[];let nVerif=0;
  const eq=(nome,obtido,esperado)=>{nVerif++;if(JSON.stringify(obtido)!==JSON.stringify(esperado))problemas.push(nome+": "+JSON.stringify(obtido)+" != "+JSON.stringify(esperado));};
  if(typeof F.confNotaCorrecao!=="function"||!Array.isArray(F.CONF_CODIGO_CORRIGIDO)){console.log("\n[Codigo escrito errado] ❌ funcao/constante ausente");return;}
  const fx=path.join(DIR,"bibi_pdf_linhas.json"),csvPath=path.join(ROOT,"tabela de preços - BIBI CLIENTE.csv");
  if(!fs.existsSync(fx)||!fs.existsSync(csvPath)){console.log("\n[Codigo escrito errado] fixture/tabela ausente — pulado");corrOk=true;return;}
  const pBRcel=v=>pBR(String(v==null?"":v).replace(/R\$/gi,"").trim());
  const refs=parseCSV(fs.readFileSync(csvPath,"utf8")).slice(1).filter(r=>r[0]&&r[0].trim()).map((r,i)=>({
    linha:i+2,ref:(r[0]||"").trim(),descricao:(r[1]||"").trim(),preco:pBRcel(r[2]),
    dataInicio:(r[3]||"").trim(),dataFim:(r[4]||"").trim(),obs:(r[5]||"").trim(),
    unidade:(r[6]||"metros").trim(),medidaBase:pBRcel(r[7]),medidaBaseLabel:(r[7]||"").trim(),
    precoRS:pBRcel(r[8]),precoBA:pBRcel(r[9]),precoCE:pBRcel(r[10]),precoMG:pBRcel(r[11]),aliasesConf:"",codigoConf:""
  }));
  const amostras=JSON.parse(fs.readFileSync(fx,"utf8"));
  if(!amostras["3842826"]){problemas.push("fixture sem a OC 3842826");}
  const cent=v=>v==null?null:Math.round(v*100+1e-9);
  const txt=s=>String(s||"").replace(/\u00a0/g," ");
  const opt={arred:F.confArredCentPadrao,ignorados:[],rotulos:["RS/BA","RS/RS","BA/BA",null]};
  const V=(blocos,rf,uf)=>F.confValidar(blocos,rf||refs,uf||"BA","",F.confParseItemBlocoBibi,opt);
  const NOTA="O pedido escreve MEER em item REDONDO: conferido como MER (elastico redondo).";
  const blocos=F.confExtrairBlocosBibi(amostras["3842826"]||[]),b1=blocos[0]||"";

  // 1) pedido real 3842826: os 7 itens lidos como MER 2MM (par 100cm, RS/RS 1,88)
  const c=F.confParseCampos(amostras["3842826"]||[]);
  eq("3842826 cabecalho",[c.ordem,c.emissao,c.modalidade,c.uf,c.prazoPagamento],["3842826","07/12/2026","RS/RS","BA","60"]);
  const res=V(blocos,null,c.uf);
  eq("3842826: MER 2MM proporcional (39/40/42/45/49/49/42cm)",res.map(r=>[r.status,r.refNome,cent(r.esperado),r.medidaLabel]),
    [["OK","MER 2MM",73,"39cm"],["OK","MER 2MM",75,"40cm"],["OK","MER 2MM",79,"42cm"],["DIVERGENTE","MER 2MM",85,"45cm"],
     ["DIVERGENTE","MER 2MM",92,"49cm"],["OK","MER 2MM",92,"49cm"],["DIVERGENTE","MER 2MM",79,"42cm"]]);
  eq("linha PAR (nao a METRO 2MM)",res.map(r=>r.descricao).filter(d=>d!=="(Elast. Redondo 2mm c/ponteira)").length,0);
  eq("nota no item OK",txt(res[0].motivo),NOTA);
  eq("nota no DIVERGENTE, depois do preco",txt(res[3].motivo),"O cliente enviou este pedido com o preco errado. Pedido: R$ 0,82 · Tabela vigente: R$ 0,85. "+NOTA);

  // 2) o pedido antigo 3827105 (47cm, 0,92): era NAO_CADASTRADO
  const r0=V([F.confExtrairBlocosBibi(amostras["3827105"])[0]])[0];
  eq("3827105 item 1: MER 2MM DIVERGENTE (0,92 x 0,88)",[r0.status,r0.refNome,cent(r0.esperado),txt(r0.motivo).indexOf(NOTA)>=0],["DIVERGENTE","MER 2MM",88,true]);

  // 3) sem o indicio nada muda; indicio abreviado/feminino vale; ARREDONDADO nao
  let r=V([b1.replace("REDONDO ","")])[0];
  eq("sem REDONDO: como antes (base MEER sem 2MM)",[r.status,r.refNome,/^A referencia base MEER existe na tabela.*O pedido pede 2MM/.test(r.motivo)],["NAO_CADASTRADO","MEER",true]);
  eq("REDONDA / REDOND. / ARREDONDADO",["REDONDA","REDOND.","ARREDONDADO"].map(w=>{const x=V([b1.replace("REDONDO",w)])[0];return [x.status,x.refNome];}),
    [["OK","MER 2MM"],["OK","MER 2MM"],["NAO_CADASTRADO","MEER"]]);
  // MEER chato (sem REDONDO) continua MEER
  eq("3842008 (MEER-6MM, sem REDONDO): continua MEER 6MM",V(F.confExtrairBlocosBibi(amostras["3842008"]).slice(0,3),null,"CE").map(x=>[x.status,x.refNome,cent(x.esperado)]),
    [["DIVERGENTE","MEER 6MM",123],["DIVERGENTE","MEER 6MM",123],["DIVERGENTE","MEER 6MM",123]]);

  // 4) REDONDO com espessura que o MER nao tem: MER (a regra manda), MEER 6MM fica de fora
  r=V([b1.replace("MEER-2MM","MEER-6MM")])[0];
  eq("REDONDO MEER-6MM: Nao cadastrado citando o MER",[r.status,r.refNome,txt(r.motivo)],["NAO_CADASTRADO","MER",
    "O pedido escreve MEER em item REDONDO: lido como MER (elastico redondo). A referencia base MER existe na tabela, mas cadastrada apenas na(s) medida(s) 1MM, 2MM, 3MM. O pedido pede 6MM, que nao esta cadastrada para esta referencia. Verifique se falta cadastrar essa variante; se realmente nao existir, comunique a direcao."]);

  // 5) vale para todo cliente: tabela com "MER" sem espessura no codigo (DAKOTA/ANIGER/DILLY)
  const sint=[{linha:2,ref:"MER",descricao:"(elast.redondo)",preco:0,dataInicio:"01/01/2025",dataFim:"",obs:"",unidade:"PAR",medidaBase:100,medidaBaseLabel:"100CM",precoRS:0,precoBA:1.88,precoCE:0,precoMG:0,aliasesConf:"",codigoConf:""}];
  r=V([b1],sint)[0];
  eq("MER sem espessura no codigo",[r.status,r.refNome,cent(r.esperado),txt(r.motivo)],["OK","MER",73,NOTA]);

  // 6) o que nao muda: coluna Q primeiro; apelido ensinado (texto literal) manda
  r=V([b1],refs.map(x=>x.ref==="MER 3MM"?Object.assign({},x,{codigoConf:"548998"}):x))[0];
  eq("coluna Q manda, sem nota",[r.refNome,txt(r.motivo).indexOf(NOTA)>=0],["MER 3MM",false]);
  r=V([F.confExtrairBlocosBibi(amostras["3827105"])[0]],refs.map(x=>Object.assign({},x,{aliasesConf:x.ref==="MER 2MM"?"539196 1 ATAC ELAST. REDONDO MEER-2MM":""})))[0];
  eq("apelido antigo da AC1 (com o item 539196) ainda casa no pedido dele",[r.status,r.refNome,cent(r.esperado),/apelido ensinado/.test(r.motivo)],["DIVERGENTE","MER 2MM",88,true]);
  r=V([b1],refs.map(x=>Object.assign({},x,{aliasesConf:x.ref==="MEER 6MM"?"REDONDO MEER":""})))[0];
  eq("apelido que contem o codigo vence a regra",[r.refNome,/apelido ensinado \("REDONDO MEER"\)/.test(r.motivo),txt(r.motivo).indexOf(NOTA)>=0],["MEER 6MM",true,false]);

  // 7) card
  const html=F.confRenderResultados({id:1,campos:{},prazoCadastradoTodos:[],resultados:res.slice(0,1)});
  eq("card mostra a nota",txt(html).indexOf(NOTA)>=0,true);

  console.log("\n[Codigo escrito errado (MEER redondo = MER)] "+(problemas.length?"❌ "+problemas.length+" falha(s)":"✅ "+nVerif+" verificacoes OK"));
  problemas.slice(0,12).forEach(p=>console.log("   !",p));
  corrOk=problemas.length===0;
})();

process.exit(ok&&ensinarOk&&anigerOk&&anigerPdfOk&&regrasOk&&beiraRioOk&&bibiOk&&dassOk&&codigoOk&&recicOk&&corrOk?0:1);
