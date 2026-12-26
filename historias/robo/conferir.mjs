#!/usr/bin/env node
/* Robô conferente das histórias.
   uso: node historias/robo/conferir.mjs [--so "trecho do título"] [--sorteios 3] [--album] [--saida pasta] [--familia "codigo"]
   Abre a página como um celular, toca todas as histórias com o relógio acelerado e confere frase por frase.
   Gera <saida>/relatorio.html (com fotos) e <saida>/relatorio.json. Sai com erro (1) se achar problema GRAVE. */
import http from 'node:http';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname, join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const AQUI = dirname(fileURLToPath(import.meta.url)), RAIZ = resolve(AQUI, '..');
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i+1] : d; };
const SO = opt('--so', ''), SORTEIOS = +opt('--sorteios', 3), ALBUM = args.includes('--album'), FAMILIA = opt('--familia', ''), SAIDA = resolve(opt('--saida', join(AQUI, 'saida')));
const PASSO = 300, EXCECOES = JSON.parse(readFileSync(join(AQUI, 'excecoes.json'), 'utf8'));

/* ---------- servidor local: entrega a página com o gancho do robô encaixado ---------- */
const TIPO = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.mp3':'audio/mpeg','.webp':'image/webp','.png':'image/png','.webmanifest':'application/manifest+json'};
const gancho = readFileSync(join(AQUI, 'gancho.js'), 'utf8');
const servidor = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'), f = resolve(RAIZ, '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
  if (!f.startsWith(RAIZ + sep) || !existsSync(f) || !statSync(f).isFile()){ r.writeHead(404).end(); return; }
  let b = readFileSync(f);
  if (u.searchParams.has('robo')){ const h = b.toString('utf8'), i = h.lastIndexOf('})();'); if (i < 0) throw new Error('não achei o fim do script da página'); b = Buffer.from(h.slice(0, i) + gancho + h.slice(i)); }
  r.writeHead(200, {'Content-Type': TIPO[extname(f)] || 'application/octet-stream', 'Content-Length': b.length}).end(b); });
await new Promise(ok => servidor.listen(0, 'localhost', ok));
const URL0 = `http://localhost:${servidor.address().port}/`   // localhost: o modo sem internet só liga em https ou localhost
;

/* ---------- lista de problemas ---------- */
const achados = [];
const anota = (nivel, regra, onde, frase, msg, extra = {}) => { const ex = EXCECOES.find(e => (e.regra === regra || e.regra === '*') && onde.includes(e.historia) && (frase || '').includes(e.frase || ''));
  achados.push({nivel: ex ? 'aceito' : nivel, regra, onde, frase, msg, motivo: ex && ex.motivo, ...extra}); };

/* ---------- áudio: lê os quadros do MP3 (duração real, arquivo estragado) ---------- */
function mp3(f){ const b = readFileSync(f); let i = 0, s = 0, n = 0, lixo = 0; if (b.toString('latin1',0,3) === 'ID3') i = 10 + ((b[6]&127)<<21 | (b[7]&127)<<14 | (b[8]&127)<<7 | (b[9]&127));
  const BR1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320], BR2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160], SR = {3:[44100,48000,32000],2:[22050,24000,16000],0:[11025,12000,8000]};
  while (i + 4 < b.length){ const v = b[i+1]>>3&3, L = b[i+1]>>1&3, br = b[i+2]>>4, sr = b[i+2]>>2&3; if (b[i] !== 255 || (b[i+1]&224) !== 224 || v === 1 || L !== 1 || !br || br === 15 || sr === 3){ i++; lixo++; continue; }
    const k = (v === 3 ? BR1 : BR2)[br]*1000, h = SR[v][sr], am = v === 3 ? 1152 : 576; s += am/h; n++; i += Math.floor(am/8*k/h) + (b[i+2]>>1&1); }
  return {s, n, lixo}; }

const nav = await chromium.launch({...(process.env.ROBO_NAVEGADOR ? {channel:process.env.ROBO_NAVEGADOR} : {}), args:['--autoplay-policy=no-user-gesture-required']});
const errosPagina = [];
async function abre(q = '?robo'){ const cx = await nav.newContext({viewport:{width:390,height:664}, serviceWorkers:'block'}), p = await cx.newPage();
  p.on('pageerror', e => errosPagina.push(e.message)); await p.goto(URL0 + q); if (q.includes('robo')) await p.waitForFunction(() => window.__robo, null, {timeout:15000});
  if (q.includes('robo')) await p.waitForFunction(() => window.__robo.fundosProntos(), null, {timeout:6000}).catch(() => {});   // imagem faltando é anotada mais abaixo
  if (FAMILIA && q.includes('robo')) await p.evaluate(c => window.__robo.familia(c), FAMILIA);
  return p; }

const p0 = await abre(), D = await p0.evaluate(() => window.__robo.dados());
const [W, H] = D.palco;
console.log(`Robô: ${D.historias.length} histórias, ${D.cantigas.length} cantigas, tela ${W}×${H}, ${SORTEIOS} sorteios de posição.`);

/* ---------- 1) áudios e fundos ---------- */
const dir = join(RAIZ, 'vozes'), arq = new Set(readdirSync(dir).filter(f => f.endsWith('.mp3')).map(f => f.slice(0,-4))), lista = new Set(D.vozes), dur = new Map();
for (const h of arq){ const m = mp3(join(dir, h + '.mp3')); dur.set(h, m.s*1000); if (m.n < 5) anota('grave', 'áudio estragado', 'vozes', h + '.mp3', 'o arquivo de voz não toca'); }
for (const h of lista) if (!arq.has(h)) anota('grave', 'áudio faltando', 'vozes', h + '.mp3', 'a página espera este áudio, mas o arquivo não existe');
const soltos = [...arq].filter(h => !lista.has(h)); if (soltos.length) anota('aviso', 'áudio sem uso', 'vozes', '', `${soltos.length} arquivos de voz não são usados por nenhuma frase`);
for (const [k, f] of Object.entries(D.fundos)) if (!existsSync(join(RAIZ, f))) anota('grave', 'fundo faltando', 'fundos', f, `o cenário "${k}" está sem a imagem`);

for (const [h, b] of Object.entries(D.vozesFam)){ lista.add(h); arq.add(h); dur.set(h, b/6); }   // vozes da família, já abertas pela página

/* ---------- 2) texto ---------- */
const limpa = l => l.replace(/^§/, ''), titulos = new Map();
for (const h of D.historias){ if (titulos.has(h.titulo)) anota('grave', 'título repetido', h.titulo, '', 'duas histórias com o mesmo nome'); titulos.set(h.titulo, 1);
  const vistas = new Map();
  for (const l of h.linhas){ const t = limpa(l); if (l[0] === '§') continue;
    if (!/[.!?…:”"»]$/.test(t)) anota('aviso', 'pontuação', h.titulo, t, 'a frase não termina com ponto');
    if (/\s[,.!?;:]|\s\s|,,|(?<!\.)\.\.(?!\.)/.test(t)) anota('aviso', 'pontuação', h.titulo, t, 'espaço ou pontuação sobrando');
    const m = t.match(/(?<![\wÀ-ú])(de|da|do|a|o|e|que|um|uma|na|no|para|com|se|ela|ele|os|as) \1(?![\wÀ-ú])/i); if (m) anota('grave', 'palavra repetida', h.titulo, t, `"${m[0]}"`);
    if (/^[a-zà-ú]/.test(t)) anota('aviso', 'pontuação', h.titulo, t, 'começa com letra minúscula');
    if (t.length > 170) anota('aviso', 'frase comprida', h.titulo, t, `${t.length} letras: difícil de acompanhar aos 4 anos`);
    vistas.set(t, (vistas.get(t)||0)+1); }
  for (const l of h.linhas){ const t = limpa(l), cod = await p0.evaluate(x => window.__robo.codigo(x), t); (h.ms ||= []).push(dur.get(cod) || 1800 + t.length*75);
    if (!lista.has(cod) || !arq.has(cod)) anota('grave', 'frase sem voz', h.titulo, t, 'esta frase não tem voz de estúdio: tocaria com a voz do celular');
    else { const cps = t.replace(/[^A-Za-zÀ-ú]/g,'').length / Math.max(.3, dur.get(cod)/1000 - .8); if (t.length > 25 && (cps > 24 || cps < (h.tipo === 'ingles' ? 2.5 : 5))) anota('aviso', 'voz fora do ritmo', h.titulo, t, `${(dur.get(cod)/1000).toFixed(1)} s para ${t.length} letras: o áudio pode estar cortado ou trocado`); } } }

/* ---------- 3) toca as histórias e olha a tela ---------- */
const fila = D.historias.filter(h => SO !== 'familia' ? h.titulo.toLowerCase().includes(SO.toLowerCase()) : h.tipo === 'familia'), resumo = [];
const NUM = {dois:2,duas:2,três:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10}, COR = {amarel:'#ffd23f',vermelh:'#e53935',azul:'#3d8bfd',azui:'#3d8bfd',rosa:'#ff8fc8',branc:'#ffffff',verde:'#43a047',rox:'#9c6ade',lil:'#9c6ade',laranj:'#ff9f43',dourad:'#f5c542',ouro:'#f5c542',prat:'#c9d1db',pret:'#3a3a3a',marro:'#8d5a3b'};
const EN_N = {one:1,two:2,three:3,four:4,five:5}, nomesEn = [...new Set(Object.values(D.en))].filter(n => n !== 'Maria').sort((a,b)=>b.length-a.length);
const plural = n => n === 'strawberry' ? 'strawberries' : n + 's';
const acha = (t, w) => new RegExp(`(^|[^a-zà-ú-])(${w})(?![a-zà-ú-])`, 'i').test(t);

async function confere(p, h){
  const linhas = h.linhas, ms = h.ms, ingles = h.tipo === 'ingles', seeds = Array.from({length:SORTEIOS}, (_,i) => 101 + i*7919), R = [];
  for (const seed of seeds) R.push(await p.evaluate(a => window.__robo.tocar(a), {linhas, ms, seed, ingles, W, H, passo:PASSO}));
  const meus = [], diz = (nivel, regra, k, msg, chave = '') => meus.push({nivel, regra, k, msg, chave});
  R.forEach((r, s) => { let ultImg = 0, ultMov = 0, rel = 0, ultTroca = null; const citado = new Map();
    r.forEach((l, k) => { if (l.erro) diz('grave', 'erro de programa', k, l.erro);
      l.cit.forEach(c => { if (!c.itens.length) return; const ok = c.itens.filter(i => i.f >= .5), n = c.itens[0].l;
        c.itens.forEach(i => citado.set(i.id, k));
        if (!ok.length && c.key === 'casa' && l.trocou && l.set === 'casa') return;   // entrou na casa: agora mostra o lado de dentro
        if (!ok.length && c.gen && l.cit.some(x => x.nome && x.itens.some(i => i.f >= .5))) return;   // "uma menina chamada Maria": é a Maria
        if (!ok.length) diz('grave', 'falou e não apareceu', k, `"${n}" foi falado, mas não aparece na tela`, n);
        else { if (c.num > 1 && !c.nome && ok.length < Math.min(c.num,5)) diz('grave', 'quantidade errada', k, `falou ${c.num} "${n}", mas aparecem ${ok.length}`, n);
          const i = ok[0]; if (i.quando !== null && i.quando - Math.max(0,c.pedido) > 2500) diz('aviso', 'aparece atrasado', k, `"${n}" só aparece ${((i.quando-c.pedido)/1000).toFixed(1)} s depois de falado`, n);
          if (i.coberto > .8 && !i.grande) diz('aviso', 'escondido atrás', k, `"${n}" fica quase todo atrás de outro desenho`, n);
          if (i.alt < 26) diz('aviso', 'muito pequeno', k, `"${n}" aparece com só ${Math.round(i.alt)} pontos de altura`, n); }
        if (c.cor && c.itens.some(i => i.corOk === false && !i.vivo)) { const i = c.itens.find(i => i.corOk === false); diz('grave', 'cor errada', k, `a cor falada para "${n}" não é a que aparece`, n); vistasCor.set(h.titulo+k+n, [c.cor, i.vista]); } });
      // o robô usa o próprio dicionário de números e cores, para não repetir um engano da página
      const pal = l.t.toLowerCase().split(/[^a-zà-ú]+/), nums = pal.map(w => NUM[w]).filter(Boolean), tons = pal.flatMap(w => Object.keys(COR).filter(c => w.startsWith(c)).map(c => COR[c]));
      l.cit.forEach(c => { if (c.num > 1 && nums.length && !c.nome && !nums.map(n => Math.min(n,5)).includes(c.num)) diz('grave', 'quantidade errada', k, `a frase fala ${nums.join(', ')}, mas a página entendeu ${c.num} "${c.key}"`, c.key);
        if (c.cor && !c.mem && /^#[0-9a-f]{6}$/.test(c.cor) && !/com a tinta/i.test(l.t) && tons.length && !tons.includes(c.cor)) diz('grave', 'cor errada', k, `a página trocou o nome da cor de "${c.key}"`, c.key); });
      const nomes = l.tela.filter(e => e.nome).map(e => e.k); nomes.filter((n,i) => nomes.indexOf(n) !== i).forEach(n => diz('grave', 'personagem repetido', k, `há mais de uma "${n}" na tela`, n));
      { const visto = new Map(); l.cit.forEach(c => { if (c.num > 1 || c.plural || c.outro || c.nome) return; c.itens.forEach(i => { const o = visto.get(c.key); if (o && o.id !== i.id && o.cor === c.cor) diz('grave', 'desenho repetido', k, `a frase fala de um "${i.l}", mas aparecem dois`, c.key); visto.set(c.key, {id:i.id, cor:c.cor}); }); }); }
      l.rostos.forEach(r => { if (r.ha > 24000) diz('grave', 'rosto parado', k, `"${r.l}" continua "${r.m.toLowerCase()}" há ${Math.round(r.ha/1000)} s`, r.l); });
      const frase = l.t.toLowerCase(), m = frase.match(/\b(seis|sete|oito|nove|dez)\b/); if (m && l.cit.some(c => c.num >= 5)) diz('aviso', 'quantidade errada', k, `fala "${m[1]}", mas a página desenha no máximo 5`);
      if (ingles && !l.titulo){ const nomes = nomesEn.filter(n => acha(frase, n) || acha(frase, plural(n))), cores = D.coresEn.filter(n => acha(frase, n));
        nomes.forEach(n => { if (!l.tela.some(e => e.en && (e.en === n || e.en.endsWith(' '+n)))) diz('grave', 'inglês sem figura', k, `fala "${n}", mas não há ${n} na tela`, n); });
        cores.forEach(n => { if (!l.tela.some(e => e.corEn === n)) diz('grave', 'inglês sem figura', k, `fala "${n}", mas não há nada dessa cor na tela`, n); });
        const nums = Object.keys(EN_N).filter(n => acha(frase, n)); if (nums.length){ const q = Math.max(...nums.map(n => EN_N[n])), conta = {}; l.tela.filter(e => !e.gente).forEach(e => conta[e.k] = (conta[e.k]||0)+1); if (!Object.values(conta).includes(q)) diz('grave', 'inglês sem figura', k, `conta até ${q}, mas não há ${q} coisas iguais na tela`, 'n'+q); } }
      // ritmo: quanto tempo a tela fica sem novidade
      l.mudou.filter(x => ['novo','cenario','ceu'].includes(x[0])).map(x => rel + x[1]).sort((a,b)=>a-b).forEach(q => { if (q - ultImg > (ingles ? 40000 : 26000))   // no inglês repetir a mesma figura é de propósito
         diz('aviso', 'muito tempo sem imagem nova', k, `${Math.round((q-ultImg)/1000)} s só com o que já estava na tela, até esta frase`); ultImg = q; });
      l.mudou.map(x => rel + x[1]).sort((a,b)=>a-b).forEach(q => { if (q - ultMov > 9000) diz('aviso', 'tela parada', k, `${Math.round((q-ultMov)/1000)} s sem nada mudar, até esta frase`); ultMov = q; });
      if (l.trocou){ if (ultTroca !== null && rel - ultTroca < 3500) diz('aviso', 'cenário troca rápido demais', k, `o cenário anterior ficou só ${((rel-ultTroca)/1000).toFixed(1)} s`); ultTroca = rel;
        const leva = l.tela.filter(e => e.char && !e.gente && citado.has(e.id) && k - citado.get(e.id) > 3); if (leva.length) diz('aviso', 'bicho no cenário errado', k, `${[...new Set(leva.map(e=>e.l))].join(', ')} foi junto de ${l.trocou} para ${l.set}`); }
      if (l.maxPers > 9) diz('aviso', 'tela lotada', k, `${l.maxPers} personagens ao mesmo tempo`);
      rel += l.dur; }); });
  // junta o que se repete entre os sorteios; o que só acontece às vezes vira aviso
  const juntos = new Map(); meus.forEach(m => { const id = [m.regra,m.k,m.chave].join('|'), j = juntos.get(id); if (j) j.vezes++; else juntos.set(id, {...m, vezes:1}); });
  const lst = [...juntos.values()]; lst.forEach(m => { if (m.nivel === 'grave' && m.vezes*2 < SORTEIOS && m.regra !== 'erro de programa'){ m.nivel = 'aviso'; m.msg += ` (só em ${m.vezes} de ${SORTEIOS} sorteios de posição)`; } });
  const querFoto = ALBUM ? linhas.map((_,i)=>i).filter(i => i % 3 === 2) : [...new Set(lst.map(m=>m.k))]; let fotos = {};
  if (querFoto.length){ const r = await p.evaluate(a => window.__robo.tocar(a), {linhas, ms, seed:seeds[0], ingles, W, H, passo:PASSO, fotos:querFoto}); r.forEach((l,k) => { if (l.foto) fotos[k] = l.foto; }); }
  lst.sort((a,b)=>a.k-b.k).forEach(m => anota(m.nivel, m.regra, h.titulo, limpa(linhas[m.k]), m.msg, {foto:fotos[m.k], n:m.k+1}));
  const total = ms.reduce((a,b)=>a+b+300,0); resumo.push({titulo:h.titulo, emoji:h.emoji, tipo:h.tipo, frases:linhas.length, segundos:Math.round(total/1000), album: ALBUM ? querFoto.map(k => ({k, t:limpa(linhas[k]), foto:fotos[k]})) : null});
  process.stdout.write('.'); }
const vistasCor = new Map();
{ const q = fila.slice(); await Promise.all(Array.from({length:4}, async () => { const p = await abre(); while (q.length) await confere(p, q.shift()); await p.context().close(); })); }
console.log('');

/* ---------- 4) cantigas e jogo "Cadê?" ---------- */
if (!SO){
  for (const c of D.cantigas){ const linhas = ['§🎵 '+c.titulo, c.abre, ...c.linhas], r = await p0.evaluate(a => window.__robo.tocar(a), {linhas, ms:linhas.map(()=>4500), seed:101, ingles:false, W, H, passo:PASSO, ritmo:false});
    r.forEach(l => { if (l.erro) anota('grave', 'erro de programa', 'Cantiga: '+c.titulo, l.t, l.erro); }); if (!r[1].cit.some(x => x.itens.some(i => i.f >= .5))) anota('grave', 'falou e não apareceu', 'Cantiga: '+c.titulo, c.abre, 'a cantiga começa sem nenhum personagem na tela'); }
  for (const g of D.jogo){ const [l] = await p0.evaluate(a => window.__robo.tocar(a), {linhas:[g], ms:[4000], seed:101, ingles:false, W, H, passo:PASSO, ritmo:false});
    l.cit.forEach(c => c.itens.forEach(i => { if (i.f < .6) anota('grave', 'jogo sem o bicho', 'Jogo Cadê?', g, `"${i.l}" não aparece inteiro para a criança achar`); else if (i.coberto > .7) anota('aviso', 'escondido atrás', 'Jogo Cadê?', g, `"${i.l}" fica atrás de outro`); })); } }

/* ---------- 5) uso de verdade: tela do celular, toque numa história, voz, sem internet ---------- */
for (const w of [360, 390, 430]){ const cx = await nav.newContext({viewport:{width:w,height:780}}), p = await cx.newPage(); p.on('pageerror', e => errosPagina.push(e.message)); await p.goto(URL0); await p.waitForTimeout(500);
  const s = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (s > 0) anota('grave', 'tela cortada', 'Página', `celular de ${w} pontos`, `sobram ${s} pontos para o lado`); await cx.close(); }
{ const cx = await nav.newContext({viewport:{width:390,height:844}}), p = await cx.newPage(); p.on('pageerror', e => errosPagina.push(e.message)); let vozes = 0; p.on('response', r => { if (r.url().includes('/vozes/') && r.ok()) vozes++; });
  await p.goto(URL0); await p.evaluate(() => Promise.race([navigator.serviceWorker.ready, new Promise(ok => setTimeout(ok, 8000))])); await p.reload(); await p.waitForTimeout(600); const n = await p.locator('#starters button').count(), publicas = D.historias.filter(h => h.tipo !== 'familia').length;
  if (n !== publicas + D.cantigas.length) anota('grave', 'botões', 'Página', '', `há ${n} botões para ${publicas + D.cantigas.length} histórias e cantigas`);
  await p.locator('#starters button[data-i="0"]').click(); await p.waitForTimeout(4000); if (!vozes) anota('grave', 'voz não toca', 'Página', '', 'toquei na primeira história e nenhuma voz foi carregada');
  await cx.setOffline(true); await p.reload().catch(()=>{}); await p.waitForTimeout(800); if (await p.locator('#starters button').count() !== n) anota('grave', 'sem internet', 'Página', '', 'a página não abre com a internet desligada'); await cx.close(); }
[...new Set(errosPagina)].forEach(e => anota('grave', 'erro de programa', 'Página', '', e));

/* ---------- 6) palavras que ainda não têm desenho (ideias, não erros) ---------- */
const ART = /^(o|a|os|as|um|uma|uns|umas|no|na|nos|nas|do|da|num|numa|dois|duas|tres|quatro|cinco|muitos|muitas)$/, sem = new Map();
const ABSTRATO = new Set('gente abraco historia meio hora vez vezes dia noite lado alto fundo fim vontade minha meu minhas seus suas caminho pouquinho grande outro outra mais mesmo mesma dois duas tres quatro cinco nome'.split(' '));
for (const h of fila) for (const l of h.linhas) for (const pc of limpa(l).split(/[.!?;]+/)){ const r = await p0.evaluate(x => window.__robo.le(x), pc); r.tk.forEach((w, i) => { if (w.length > 3 && ART.test(r.tk[i-1]||'') && !r.usados.includes(i) && !ABSTRATO.has(w)){ const x = sem.get(w) || {n:0, ex:limpa(l)}; x.n++; sem.set(w, x); } }); }
await nav.close(); servidor.close();

/* ---------- relatório ---------- */
const ORD = {grave:0, aviso:1, aceito:2}; achados.sort((a,b) => ORD[a.nivel]-ORD[b.nivel]);
const conta = n => achados.filter(a => a.nivel === n).length, esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const min = s => `${Math.floor(s/60)}min${String(s%60).padStart(2,'0')}`, ideias = [...sem].sort((a,b)=>b[1].n-a[1].n).slice(0,60);
const cartao = a => `<article class="${a.nivel}">${a.foto ? `<img src="${a.foto}" alt="">` : ''}<div><b>${esc(a.regra)}</b> <span>${esc(a.onde)}${a.n ? ` · frase ${a.n}` : ''}</span><p>${esc(a.msg)}</p>${a.frase ? `<q>${esc(a.frase)}</q>` : ''}${a.motivo ? `<p class="m">Aceito: ${esc(a.motivo)}</p>` : ''}</div></article>`;
mkdirSync(SAIDA, {recursive:true});
writeFileSync(join(SAIDA, 'relatorio.json'), JSON.stringify({data:new Date().toISOString(), graves:conta('grave'), avisos:conta('aviso'), aceitos:conta('aceito'), historias:resumo.map(({album,...r})=>r), achados:achados.map(({foto,...a})=>a), cores:[...vistasCor], ideias}, null, 1));
writeFileSync(join(SAIDA, 'relatorio.html'), `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Robô das histórias</title><style>
body{font:16px/1.5 Inter,system-ui,sans-serif;background:#f4f9f0;color:#173a16;margin:0;padding:20px 16px 60px}main{max-width:820px;margin:auto}h1{margin:0}h2{margin:32px 0 10px}
.topo{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0}.topo div{background:#fff;border-radius:14px;padding:12px 18px;flex:1;min-width:120px}.topo b{display:block;font-size:1.8rem}
article{display:flex;gap:14px;background:#fff;border-radius:14px;padding:12px;margin:10px 0;border-left:6px solid #e0a100}article.grave{border-color:#c0392b}article.aceito{border-color:#9bb795;opacity:.8}article img{width:110px;border-radius:10px;align-self:flex-start}article span{color:#5b7356;font-size:.9rem}article p{margin:4px 0}q{color:#444;font-style:italic}.m{font-size:.9rem;color:#5b7356}
table{border-collapse:collapse;width:100%;background:#fff;border-radius:14px}td,th{text-align:left;padding:6px 10px;border-bottom:1px solid #e9f3e2}.album{display:flex;gap:8px;overflow-x:auto;padding-bottom:8px}.album figure{margin:0;width:130px;flex:none;font-size:.75rem}.album img{width:130px;border-radius:8px}
</style><main><h1>🤖 Robô das histórias</h1><p>${new Date().toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} · ${resumo.length} histórias, ${resumo.reduce((a,r)=>a+r.frases,0)} frases, cada uma tocada ${SORTEIOS} vezes.</p>
<div class="topo"><div><b>${conta('grave')}</b>erros para corrigir</div><div><b>${conta('aviso')}</b>avisos para olhar</div><div><b>${conta('aceito')}</b>aceitos de propósito</div></div>
${conta('grave') ? '<h2>Erros para corrigir</h2>'+achados.filter(a=>a.nivel==='grave').map(cartao).join('') : '<h2>✅ Nenhum erro</h2>'}
${conta('aviso') ? '<h2>Avisos para olhar</h2>'+achados.filter(a=>a.nivel==='aviso').map(cartao).join('') : ''}
${ALBUM ? '<h2>Álbum</h2>'+resumo.map(r=>`<h3>${esc(r.emoji)} ${esc(r.titulo)}</h3><div class="album">${r.album.map(f=>`<figure><img src="${f.foto}" alt=""><figcaption>${esc(f.t)}</figcaption></figure>`).join('')}</div>`).join('') : ''}
<h2>Histórias conferidas</h2><table><tr><th>História</th><th>Frases</th><th>Duração</th><th>Erros</th><th>Avisos</th></tr>${resumo.map(r=>{const f=n=>achados.filter(a=>a.onde===r.titulo&&a.nivel===n).length;return `<tr><td>${esc(r.emoji)} ${esc(r.titulo)}</td><td>${r.frases}</td><td>${min(r.segundos)}</td><td>${f('grave')||'✅'}</td><td>${f('aviso')||'—'}</td></tr>`}).join('')}</table>
<h2>Ideias de desenhos novos</h2><p>Palavras faladas que ainda não têm desenho: ${ideias.map(([w,x])=>`${esc(w)}${x.n>1?` (${x.n}×)`:''}`).join(', ') || 'nenhuma'}.</p>
${conta('aceito') ? '<h2>Aceitos de propósito</h2>'+achados.filter(a=>a.nivel==='aceito').map(cartao).join('') : ''}</main></html>`);
const porRegra = {}; achados.filter(a=>a.nivel!=='aceito').forEach(a => { const k = `${a.nivel}: ${a.regra}`; porRegra[k] = (porRegra[k]||0)+1; });
console.log(porRegra); console.log(`${conta('grave')} erros, ${conta('aviso')} avisos, ${conta('aceito')} aceitos → ${join(SAIDA,'relatorio.html')}`);
process.exit(conta('grave') ? 1 : 0);
