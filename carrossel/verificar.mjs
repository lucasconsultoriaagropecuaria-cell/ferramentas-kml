#!/usr/bin/env node
/* ==========================================================================
   verificar.mjs — confere um carrossel contra as regras do CLAUDE.md

   Cada regra escrita no CLAUDE.md vira uma checagem automática. Em vez de
   torcer para que a regra seja lembrada, o carrossel é aberto no Chromium
   (como no render.mjs), o próprio motor é consultado e o resultado real é
   medido: tamanho e posição de cada texto, tempos das animações, e o
   primeiro frame comparado pixel a pixel com o último.

   uso:  node carrossel/verificar.mjs carrossel/<slug>/index.html [outros.html]
         node carrossel/verificar.mjs --todos            todas as pastas de carrossel/
     --resumo        só a contagem de erros/avisos por carrossel e por regra
     --sem-avisos    mostra só os erros

   ✗ erro  = quebra uma regra obrigatória do CLAUDE.md → corrija antes de renderizar
   ⚠ aviso = regra "aproximada" (~) ou de bom senso    → olhe e decida
   Sai com código 1 se houver algum erro (o render.mjs usa isso para barrar o export).

   Achou um problema que o verificador não pegou? Não acrescente mais uma
   frase ao CLAUDE.md: acrescente uma checagem aqui.
   ========================================================================== */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const AQUI = dirname(fileURLToPath(import.meta.url));

/* números do CLAUDE.md — mude aqui (e lá) se a regra mudar */
export const LIMITES = {
  W: 1080, H: 1350,
  slides: [4, 8],
  margem: 90,            // px de margem segura
  rodape: 140,           // px inferiores sem texto importante (barra + "arraste")
  titulo: 76, corpo: 36, legenda: 26, pesoTitulo: 700,   // px em 1080
  palavrasTitulo: 12, palavrasSlide: 25,                 // "~": aviso
  duracoes: [6, 8], bpm: 120,
  grade: 0.25,           // data-at em múltiplos de 0,25 s
  primeira: 0.5,         // primeiro elemento entra em ≤ 0,5 s
  folgaFinal: 1.2,       // última entrada termina até dur − 1,2 s
  entrada: [0.5, 0.8],   // duração das entradas (s)
  entradaLonga: ['draw', 'grow', 'grow-y', 'drop'],      // traços, barras e objetos que caem: podem ser mais longos
  saida: [0.4, 0.5],     // duração das saídas (s)
  saidaJanela: 0.6,      // saída começa no máximo dur − 0,6 s (padrão do motor) e termina até dur
  tiposEntrada: 3,       // tipos de data-in por slide
  tiposNaoContam: [],    // presets que não contam como "tipo de entrada" (ex.: destaques e traços)
  irmaos: 0.25,          // intervalo mínimo entre irmãos com texto (aviso)
  sfxSlide: [6, 12],     // efeitos por slide ("~": aviso)
  loopDif: 0.001,        // fração de pixels diferentes tolerada entre 1º e último frame
  fps: 30,
};

/* =================== roda DENTRO da página (não usa nada de fora) =================== */
async function inspecionar(L) {
  const C = window.__carousel;
  await C.ready;
  const P = [];
  const EPS = 1e-3;
  const fmt = v => String(+(+v).toFixed(2)).replace('.', ',');
  const desc = el => {
    if (!el) return '';
    const tag = el.tagName.toLowerCase();
    const cls = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(c => '.' + c).join('');
    let t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t.length > 40) t = t.slice(0, 38) + '…';
    return `<${tag}${cls}>` + (t ? ` "${t}"` : '');
  };
  const add = (slide, nivel, regra, msg, el) => P.push({ slide, nivel, regra, msg, alvo: desc(el) });

  /* catálogo do motor e presets do engine.css */
  const cat = C.catalogo ? C.catalogo() : null;
  if (!cat) add(null, 'aviso', 'motor', 'engine.js sem __carousel.catalogo(): sons e músicas não foram conferidos');
  const SFX_OK = new Set([...(cat ? cat.sfx : []), 'ticker', 'type', 'auto']);
  const MUS_OK = new Set([...(cat ? cat.musicas : []), 'none']);
  /* um preset existe se o navegador criou a animação dele (não dá para ler o engine.css via file://) */
  const temAnim = (el, nome) => el.getAnimations().some(a => a.animationName === nome);

  const slides = [...document.querySelectorAll('.slide')];
  const info = C.slides();
  const n = slides.length;
  if (n < L.slides[0] || n > L.slides[1]) add(null, 'erro', 'formato', `${n} slides; o formato pede de ${L.slides[0]} a ${L.slides[1]}`);

  /* ---------- chrome comum ---------- */
  const tpl = document.getElementById('chrome');
  const chromeCls = new Set();
  if (!tpl) add(null, 'erro', 'chrome', 'falta <template id="chrome"> (marca, contador n / total, "arraste →", barra de progresso)');
  else {
    [...tpl.content.children].forEach(c => chromeCls.add(c.getAttribute('class') || ''));
    if (!tpl.content.querySelector('.n') || !tpl.content.querySelector('.total')) add(null, 'erro', 'chrome', 'o chrome não tem o contador n / total (.n e .total)');
    if (!tpl.content.querySelector('[data-progress]')) add(null, 'erro', 'chrome', 'o chrome não tem a barra de progresso ([data-progress])');
    if (!/arraste/i.test(tpl.content.textContent)) add(null, 'erro', 'chrome', 'o chrome não tem o "arraste →"');
  }
  const chromeRoots = new Set();
  slides.forEach(s => {
    const kids = [...s.children];
    for (let k = kids.length - 1; k >= 0 && chromeCls.has(kids[k].getAttribute('class') || ''); k--) chromeRoots.add(kids[k]);
  });
  const isChrome = el => { for (let e = el; e && !e.classList?.contains('slide'); e = e.parentElement) if (chromeRoots.has(e)) return true; return false; };

  const musicas = new Set(info.map(s => s.music));
  if (musicas.size > 1) add(null, 'erro', 'som', `músicas diferentes entre slides (${[...musicas].join(', ')}); use a mesma em todos`);

  const textoTotal = [];
  const RE_IA = /(?<![\p{L}\p{N}])(IA|I\.A\.)(?![\p{L}\p{N}])|intelig[êe]ncia artificial|\bprompts?\b|\bLLMs?\b|\bGPT|ChatGPT|\bClaude\b|\bGemini\b|machine learning|modelo de linguagem|\bchatbots?\b/iu;
  const RE_IA_SIGLA = /(?<![\p{L}\p{N}])(IA|I\.A\.)(?![\p{L}\p{N}])/u;   // "IA" só em maiúsculas (evita "ia" de "ia fazer")
  const RE_CTA = /link na bio|\bsalv[ae]\b|\bsalva (esse|este)|\bmanda\b|\bmande\b|\benvi[ae]\b|\bmarc[ae]\b|compartilh|\bcomente\b|\bcomenta\b|\bsiga\b|\bsegue\b|\bchama\b|\bme chama\b/i;

  for (let i = 0; i < n; i++) {
    const s = slides[i], si = info[i], dur = si.dur;
    const ad = (nivel, regra, msg, el) => add(i, nivel, regra, msg, el);
    const sr = s.getBoundingClientRect();

    /* ---------- formato e ritmo do slide ---------- */
    if (s.tagName !== 'SECTION') ad('erro', 'formato', 'o slide precisa ser <section class="slide">', s);
    if (Math.round(sr.width) !== L.W || Math.round(sr.height) !== L.H) ad('erro', 'formato', `slide com ${Math.round(sr.width)}×${Math.round(sr.height)} px; o formato é ${L.W}×${L.H}`);
    if (!L.duracoes.includes(dur)) ad('erro', 'ritmo', `data-dur="${dur}"; use ${L.duracoes.join(' ou ')} s`);
    if (si.bpm !== L.bpm) ad('erro', 'ritmo', `data-bpm="${si.bpm}"; o compasso de 2 s pede ${L.bpm} BPM`);
    if (cat && !MUS_OK.has(si.music)) ad('erro', 'som', `música "${si.music}" não existe no motor (${[...MUS_OK].join(', ')}): o vídeo sairia mudo`);

    /* ---------- chrome deste slide ---------- */
    const roots = [...s.children].filter(c => chromeRoots.has(c));
    const nEl = roots.map(r => r.querySelector('.n')).find(Boolean), tEl = roots.map(r => r.querySelector('.total')).find(Boolean);
    if (tpl && (!nEl || !tEl || nEl.textContent.trim() !== String(i + 1) || tEl.textContent.trim() !== String(n)))
      ad('erro', 'chrome', `contador errado ou ausente (esperado ${i + 1} / ${n})`);
    if (tpl && !roots.some(r => r.matches('[data-progress]') || r.querySelector('[data-progress]'))) ad('erro', 'chrome', 'slide sem a barra de progresso do chrome');
    const temArraste = roots.some(r => /arraste/i.test(r.textContent));
    if (tpl && i === n - 1 && temArraste) ad('erro', 'chrome', 'o último slide mostra "arraste →"; ponha data-no-swipe no <section> do CTA');
    if (tpl && i < n - 1 && !temArraste) ad('erro', 'chrome', 'falta o "arraste →" (só o último slide fica sem)');

    /* ---------- animações: entradas, saídas, loops ---------- */
    const entradas = [], saidas = [];
    const animados = [...s.querySelectorAll('[data-in],[data-out],[data-loop],[data-type],[data-count]')];
    const sons = [];
    for (const el of animados) {
      const d = el.dataset, ch = isChrome(el);
      if (d.in && !temAnim(el, 'in-' + d.in)) ad('erro', 'motor', `data-in="${d.in}" não existe no engine.css: o elemento não anima`, el);
      if (d.out && !temAnim(el, 'out-' + d.out)) ad('erro', 'motor', `data-out="${d.out}" não existe no engine.css: o elemento não sai`, el);
      if (d.loop && !temAnim(el, 'loop-' + d.loop.trim().split(/\s+/)[0])) ad('erro', 'motor', `data-loop="${d.loop}" não existe no engine.css`, el);
      if (d.at != null) {
        const q = +d.at / L.grade;
        if (Math.abs(q - Math.round(q)) > 1e-6) ad('erro', 'ritmo', `data-at="${d.at}" fora da grade de ${fmt(L.grade)} s (use ${fmt(Math.floor(q) * L.grade)} ou ${fmt(Math.ceil(q) * L.grade)})`, el);
      }
      for (const a of el.getAnimations()) {
        const nome = a.animationName || '', tm = a.effect.getTiming();
        const at = (tm.delay || 0) / 1000, du = (tm.duration || 0) / 1000;
        if (nome.startsWith('in-')) entradas.push({ el, ch, preset: nome.slice(3), at, du, fim: at + du });
        else if (nome.startsWith('out-')) saidas.push({ el, ch, at, du, fim: at + du });
      }
      if (d.type != null) { const at = +(d.at || 0); entradas.push({ el, ch, preset: 'type', at, du: +d.typeEnd - at, fim: +d.typeEnd }); }
      if (d.count != null) { const at = +(d.at || 0), du = +(d.dur || 1.5); entradas.push({ el, ch, preset: 'count', at, du, fim: at + du }); }

      if (d.in === 'draw') {
        const cs = getComputedStyle(el);
        if (!(el instanceof SVGGeometryElement)) ad('erro', 'motor', 'data-in="draw" só funciona em path/linha/círculo SVG', el);
        else if (cs.fill !== 'none' && +cs.fillOpacity > 0) {
          let pai = null; for (let p = el.parentElement; p && p !== el.closest('.slide'); p = p.parentElement) if (p.dataset.in || p.dataset.type != null) { pai = p; break; }
          if (!pai) ad('erro', 'loop', 'data-in="draw" só desenha o traço: o preenchimento já aparece no frame 0. Use fill:none e um path de preenchimento separado com data-in="fade"', el);
          else ad('aviso', 'ritmo', 'data-in="draw" só desenha o traço: o preenchimento aparece junto com o pai, antes do traço. Prefira fill:none + path de preenchimento com data-in="fade"', el);
        }
      }
      if (d.in && d.ease === 'in') ad('erro', 'ritmo', 'entrada com data-ease="in"; entradas são ease out', el);
      if (d.loop && d.in) {
        const loopMove = !/^(blink|shimmer)\b/.test(d.loop.trim()), inMove = !['fade', 'wipe', 'wipe-up', 'marker', 'draw'].includes(d.in);
        if (loopMove && inMove) ad('erro', 'loop', `data-loop e data-in="${d.in}" no mesmo elemento: um transform apaga o outro; ponha o loop num wrapper`, el);
      }
      /* som */
      if (d.sfx) {
        if (cat && !SFX_OK.has(d.sfx)) ad('erro', 'som', `data-sfx="${d.sfx}" não existe no motor (fica mudo)`, el);
        else if (d.sfx === 'ticker' && d.count == null) ad('erro', 'som', 'data-sfx="ticker" só toca em contador (data-count)', el);
        else if (d.sfx === 'type' && d.type == null) ad('erro', 'som', 'data-sfx="type" só toca em digitação (data-type)', el);
        else if (!d.in && d.count == null && d.type == null) ad('erro', 'som', 'som sem movimento: o elemento tem data-sfx mas não tem entrada', el);
        if (d.sfxOut) ad('erro', 'som', 'mais de 1 efeito no mesmo elemento (data-sfx + data-sfx-out)', el);
      }
      if (d.sfxOut && cat && !SFX_OK.has(d.sfxOut)) ad('erro', 'som', `data-sfx-out="${d.sfxOut}" não existe no motor`, el);
      if (!ch && (d.sfx || d.sfxOut)) sons.push(el);
    }

    const conteudo = entradas.filter(e => !e.ch);
    if (!conteudo.length) ad('erro', 'ritmo', 'nenhum elemento entra neste slide');
    else {
      const prim = conteudo.reduce((a, b) => (b.at < a.at ? b : a));
      if (prim.at > L.primeira + EPS) ad('erro', 'ritmo', `o primeiro elemento só entra em ${fmt(prim.at)} s; o limite é ${fmt(L.primeira)} s`, prim.el);
    }
    const limite = dur - L.folgaFinal;
    for (const e of entradas) {
      if (e.fim > limite + EPS) ad('erro', 'ritmo', `entrada termina em ${fmt(e.fim)} s; a última deve terminar até ${fmt(limite)} s (dur − ${fmt(L.folgaFinal)})`, e.el);
      if (!['type', 'count'].includes(e.preset) && !L.entradaLonga.includes(e.preset) && (e.du < L.entrada[0] - EPS || e.du > L.entrada[1] + EPS))
        ad('erro', 'ritmo', `entrada "${e.preset}" de ${fmt(e.du)} s; use ${fmt(L.entrada[0])}–${fmt(L.entrada[1])} s`, e.el);
    }
    const tipos = [...new Set(conteudo.filter(e => !['type', 'count', ...L.tiposNaoContam].includes(e.preset)).map(e => e.preset))];
    if (tipos.length > L.tiposEntrada) ad('erro', 'ritmo', `${tipos.length} tipos de entrada (${tipos.join(', ')}); o máximo é ${L.tiposEntrada}`);

    /* saída: todo conteúdo sai, junto, no fim */
    const comSaida = new Set(saidas.map(o => o.el));
    for (const e of conteudo) {
      let ok = false;
      for (let p = e.el; p && p !== s; p = p.parentElement) if (comSaida.has(p)) { ok = true; break; }
      if (!ok) ad('erro', 'saída', 'entra mas não sai (sem data-out nele nem num pai): fica no último frame e o loop não fecha', e.el);
    }
    const inicios = [...new Set(saidas.map(o => +o.at.toFixed(2)))];
    if (inicios.length > 1) ad('erro', 'saída', `saídas em instantes diferentes (${inicios.map(fmt).join(', ')} s); todos saem juntos`);
    for (const o of saidas) {
      if (o.du < L.saida[0] - EPS || o.du > L.saida[1] + EPS) ad('erro', 'saída', `saída de ${fmt(o.du)} s; use ${fmt(L.saida[0])}–${fmt(L.saida[1])} s`, o.el);
      if (o.at < dur - L.saidaJanela - EPS) ad('erro', 'saída', `saída começa em ${fmt(o.at)} s, cedo demais (a partir de ${fmt(dur - L.saidaJanela)} s)`, o.el);
      if (o.fim > dur + EPS) ad('erro', 'saída', `saída termina em ${fmt(o.fim)} s, depois do fim do slide (${dur} s)`, o.el);
    }

    /* o inverso: algo que já aparece no frame 0 (sem entrada) mas some na saída → o loop pula */
    C.seek(i, 0);
    const NAO_RENDER = new Set(['defs', 'clippath', 'mask', 'pattern', 'symbol', 'marker', 'lineargradient', 'radialgradient', 'filter']);
    const desenha = el => {
      for (let p = el; p && p !== s; p = p.parentElement) if (NAO_RENDER.has(p.localName.toLowerCase())) return false;
      if (el instanceof SVGGraphicsElement && !(el instanceof SVGSVGElement) && !(el instanceof SVGGElement)) return true;
      if (/^(IMG|CANVAS|VIDEO)$/.test(el.tagName)) return true;
      if ([...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) return true;
      const cs = getComputedStyle(el);
      if (cs.backgroundImage !== 'none' || !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(cs.backgroundColor)) return true;
      return ['Top', 'Right', 'Bottom', 'Left'].some(k => parseFloat(cs['border' + k + 'Width']) > 0 && cs['border' + k + 'Style'] !== 'none');
    };
    const visivel = el => { let op = 1; for (let e = el; e && e !== s.parentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none') return false; op *= +cs.opacity; } return op > .05 && getComputedStyle(el).visibility !== 'hidden'; };
    for (const o of new Set(saidas.filter(x => !x.ch).map(x => x.el))) {
      let entraAntes = false;
      for (let p = o; p && p !== s; p = p.parentElement) if (p.dataset.in || p.dataset.type != null) { entraAntes = true; break; }
      if (entraAntes) continue;
      const parados = [o, ...o.querySelectorAll('*')].filter(e => {
        for (let p = e; p && p !== o.parentElement; p = p.parentElement) if (p.dataset.in || p.dataset.type != null) return false;
        return desenha(e) && visivel(e);
      });
      if (parados.length) ad('erro', 'loop', `${parados.length === 1 ? 'já aparece' : parados.length + ' partes já aparecem'} no frame 0 (sem data-in) e some na saída: o vídeo pula a cada volta. Dê entrada a ${parados.length === 1 ? 'ele' : 'elas'}`, o);
    }

    /* frame estático: tudo visível */
    const h = si.hold;
    for (const e of entradas) if (h < e.fim - EPS) ad('erro', 'hold', `no PNG estático (data-hold=${fmt(h)}) ainda está entrando (termina em ${fmt(e.fim)} s)`, e.el);
    for (const o of saidas) if (h > o.at + EPS) ad('erro', 'hold', `no PNG estático (data-hold=${fmt(h)}) já está saindo (sai em ${fmt(o.at)} s)`, o.el);

    /* sons por slide e séries */
    if (sons.length < L.sfxSlide[0] || sons.length > L.sfxSlide[1]) ad('aviso', 'som', `${sons.length} elementos com som; o normal é ~${L.sfxSlide[0]}–${L.sfxSlide[1]} por slide`);
    const porPai = new Map();
    for (const el of sons) { const k = el.parentElement; if (!porPai.has(k)) porPai.set(k, []); porPai.get(k).push(el); }
    for (const grupo of porPai.values()) {
      const porTipo = new Map();
      grupo.forEach(el => { const t = el.dataset.sfx; if (t) { if (!porTipo.has(t)) porTipo.set(t, []); porTipo.get(t).push(el); } });
      for (const [t, els] of porTipo) if (els.length >= 3 && els.slice(1).some(el => !(el.dataset.sfxGain != null && +el.dataset.sfxGain <= .6)))
        ad('aviso', 'som', `série de ${els.length} "${t}" seguidos sem data-sfx-gain=".5"`, els[1]);
    }

    /* irmãos com texto entrando quase juntos */
    const irm = new Map();
    for (const e of conteudo) {
      if (!e.el.textContent.trim() || e.preset === 'marker') continue;
      const k = e.el.parentElement; if (!irm.has(k)) irm.set(k, []); irm.get(k).push(e);
    }
    for (const g of irm.values()) {
      g.sort((a, b) => a.at - b.at);
      for (let k = 1; k < g.length; k++) if (g[k].at - g[k - 1].at < L.irmaos - EPS)
        ad('aviso', 'ritmo', `entra ${fmt(g[k].at - g[k - 1].at)} s depois do irmão anterior; uma ideia por vez pede ${fmt(L.irmaos)}–0,4 s`, g[k].el);
    }

    /* ---------- texto no frame estático ---------- */
    C.seek(i, h);
    const textos = [];
    const tw = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
      const tn = tw.currentNode; if (!tn.textContent.trim()) continue;
      const el = tn.parentElement; if (!el || el.closest('style,script,template')) continue;
      let op = 1, oculto = false;
      for (let e = el; e && e !== s.parentElement; e = e.parentElement) { const cs = getComputedStyle(e); op *= +cs.opacity; if (cs.display === 'none') oculto = true; }
      if (oculto || op < .05 || getComputedStyle(el).visibility === 'hidden') continue;
      const rg = document.createRange(); rg.selectNodeContents(tn);
      const rects = [...rg.getClientRects()].filter(q => q.width > .5 && q.height > .5)
        .map(q => ({ l: q.left - sr.left, r: q.right - sr.left, t: q.top - sr.top, b: q.bottom - sr.top }));
      if (!rects.length) continue;
      const cs = getComputedStyle(el);
      let fs = parseFloat(cs.fontSize);
      if (el instanceof SVGElement && el.getScreenCTM) { const m = el.getScreenCTM(); if (m) fs *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); }
      textos.push({ tn, el, rects, fs, peso: +cs.fontWeight || 400, ch: isChrome(el), tit: el.closest('h1,h2,.h1,.h2') });
    }

    const visto = new Set();
    const umaVez = (el, regra, nivel, msg) => { const k = regra + '|' + nivel + '|' + msg.split(';')[0].replace(/[\d,]+ px/g, '') ; const key = k + '|' + desc(el); if (visto.has(key)) return; visto.add(key); ad(nivel, regra, msg, el); };
    for (const t of textos) {
      if (t.ch) continue;
      const fsr = Math.round(t.fs);
      if (t.tit) { if (t.fs < L.titulo - .5) umaVez(t.el, 'texto', 'erro', `título com ${fsr} px; mínimo ${L.titulo} px`); if (t.peso < L.pesoTitulo) umaVez(t.el, 'texto', 'erro', `título com peso ${t.peso}; use ${L.pesoTitulo}+`); }
      else if (t.el.closest('.p')) { if (t.fs < L.corpo - .5) umaVez(t.el, 'texto', 'erro', `corpo (.p) com ${fsr} px; mínimo ${L.corpo} px`); }
      else if (t.fs < L.legenda - .5) umaVez(t.el, 'texto', 'erro', `texto com ${fsr} px; o mínimo (legenda) é ${L.legenda} px`);
      for (const q of t.rects) {
        if (q.r < 0 || q.l > L.W || q.b < 0 || q.t > L.H || q.l < -1 || q.r > L.W + 1 || q.t < -1 || q.b > L.H + 1) { umaVez(t.el, 'margem', 'erro', 'texto cortado pela borda do slide'); continue; }
        if (q.l < L.margem - 1) umaVez(t.el, 'margem', 'erro', `texto a ${Math.round(q.l)} px da borda esquerda; a margem segura é ${L.margem} px`);
        if (q.r > L.W - L.margem + 1) umaVez(t.el, 'margem', 'erro', `texto a ${Math.round(L.W - q.r)} px da borda direita; a margem segura é ${L.margem} px`);
        if (q.t < L.margem - 1) umaVez(t.el, 'margem', 'erro', `texto a ${Math.round(q.t)} px do topo; a margem segura é ${L.margem} px`);
        if (q.b > L.H - L.rodape + 1) umaVez(t.el, 'margem', 'erro', `texto a ${Math.round(L.H - q.b)} px do pé; os ${L.rodape} px de baixo são da barra e do "arraste"`);
      }
      /* cortado por um pai com overflow */
      for (let p = t.el.parentElement; p && p !== s; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflow === 'visible' && cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const pr = p.getBoundingClientRect(), pl = pr.left - sr.left, pt = pr.top - sr.top;
        if (t.rects.some(q => q.l < pl - 2 || q.r > pl + pr.width + 2 || q.t < pt - 2 || q.b > pt + pr.height + 2)) { umaVez(t.el, 'margem', 'erro', `texto cortado por ${desc(p).split(' ')[0]}`); break; }
      }
    }
    /* sobreposição de textos (usa a faixa central de cada linha, não a caixa inteira da fonte) */
    const nucleos = [];
    textos.forEach((t, k) => t.rects.forEach(q => { const cy = (q.t + q.b) / 2; nucleos.push({ k, el: t.el, l: q.l, r: q.r, t: cy - .33 * t.fs, b: cy + .33 * t.fs }); }));
    const pares = new Set();
    for (let a = 0; a < nucleos.length; a++) for (let b = a + 1; b < nucleos.length; b++) {
      const A = nucleos[a], B = nucleos[b];
      if (A.k === B.k || A.el === B.el) continue;
      const w = Math.min(A.r, B.r) - Math.max(A.l, B.l), hh = Math.min(A.b, B.b) - Math.max(A.t, B.t);
      if (w > 6 && hh > 6) {
        const key = A.k + '-' + B.k; if (pares.has(key)) continue; pares.add(key);
        ad('erro', 'sobreposição', `texto sobreposto a ${desc(B.el)}`, A.el);
      }
    }
    /* palavras e linhas */
    const visiveis = textos.filter(t => !t.ch);
    const palavras = str => (str.match(/[\p{L}\p{N}][\p{L}\p{N}%,.'’\-]*/gu) || []).length;
    const totalPal = visiveis.reduce((a, t) => a + palavras(t.tn.textContent), 0);
    if (totalPal > L.palavrasSlide) ad('aviso', 'copy', `${totalPal} palavras no slide; o alvo é ~${L.palavrasSlide}`);
    const titulos = [...s.querySelectorAll('h1,h2,.h1,.h2')].filter(t => !t.parentElement.closest('h1,h2,.h1,.h2') && !isChrome(t));
    for (const tt of titulos) {
      const pw = palavras(tt.textContent);
      if (pw > L.palavrasTitulo) ad('aviso', 'copy', `título com ${pw} palavras; o alvo é ~${L.palavrasTitulo}`, tt);
      const linhas = [];
      visiveis.filter(t => tt.contains(t.el)).forEach(t => t.rects.forEach(q => { const cy = (q.t + q.b) / 2; if (!linhas.some(y => Math.abs(y - cy) < t.fs * .5)) linhas.push(cy); }));
      if (linhas.length > 2) ad('aviso', 'copy', `título em ${linhas.length} linhas; mais de 2 pesa na leitura`, tt);
    }
    textoTotal.push(visiveis.map(t => t.tn.textContent).join(' '));
  }

  /* ---------- copy do carrossel inteiro ---------- */
  const tudo = textoTotal.join(' ');
  const ia = tudo.match(RE_IA_SIGLA) || tudo.replace(RE_IA_SIGLA, '').match(RE_IA);
  if (ia) add(null, 'erro', 'copy', `jargão de IA no texto ("${ia[0]}"); o carrossel fala do trabalho, não da ferramenta`);
  if (n && !RE_CTA.test(textoTotal[n - 1] || '')) add(n - 1, 'erro', 'copy', 'o último slide não tem CTA (link na bio, salva, manda pra alguém, marca quem…)');

  C.slides().forEach((_, i) => C.seek(i, 0));
  return { n, musica: [...musicas].join('/'), labels: info.map(s => s.label), duracoes: info.map(s => s.dur), problemas: P };
}

/* compara dois PNG (base64) dentro da página: fração de pixels diferentes e a caixa onde estão */
async function diferenca([a64, b64]) {
  const carrega = b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return createImageBitmap(new Blob([u], { type: 'image/png' })); };
  const [A, B] = await Promise.all([carrega(a64), carrega(b64)]);
  const w = A.width, h = A.height, cv = new OffscreenCanvas(w, h), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(A, 0, 0); const da = cx.getImageData(0, 0, w, h).data;
  cx.clearRect(0, 0, w, h); cx.drawImage(B, 0, 0); const db = cx.getImageData(0, 0, w, h).data;
  let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let i = 0, p = 0; i < da.length; i += 4, p++) {
    if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) > 12) {
      n++; const x = p % w, y = (p / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return { frac: n / (w * h), caixa: n ? [x0, y0, x1, y1] : null };
}

/* =================== checagens no arquivo-fonte =================== */
function checarFonte(arquivo) {
  const P = [], add = (nivel, regra, msg) => P.push({ slide: null, nivel, regra, msg, alvo: '' });
  const src = readFileSync(arquivo, 'utf8');
  if (!existsSync(join(dirname(arquivo), '..', 'engine.js'))) add('erro', 'formato', 'o carrossel deve ficar em carrossel/<slug>/index.html (ao lado do motor)');
  if (!/<link[^>]+href=["']\.\.\/engine\.css["']/.test(src)) add('erro', 'formato', 'não usa ../engine.css');
  if (!/<script[^>]+src=["']\.\.\/engine\.js["']/.test(src)) add('erro', 'formato', 'não usa ../engine.js');
  const estilos = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n') + '\n' + [...src.matchAll(/style="([^"]*)"/g)].map(m => m[1]).join(';');
  if (/(^|[;{\s])transition(-[a-z-]+)?\s*:/m.test(estilos)) add('erro', 'ritmo', 'usa transition no CSS; o motor só navega em @keyframes (use data-in/data-out)');
  return P;
}

/* =================== orquestra um arquivo =================== */
export async function verificarArquivo(browser, arquivo, L = LIMITES) {
  arquivo = resolve(arquivo);
  const problemas = checarFonte(arquivo);
  const page = await browser.newPage({ viewport: { width: L.W, height: L.H }, deviceScaleFactor: 1 });
  const errosJs = [];
  page.on('pageerror', e => errosJs.push(e.message));
  let r = { n: 0, musica: '?', labels: [], duracoes: [], problemas: [] };
  try {
    await page.goto(pathToFileURL(arquivo).href + '?export=1');
    const temMotor = await page.evaluate(() => !!window.__carousel);
    if (!temMotor) throw new Error('a página não carregou o motor (window.__carousel)');
    r = await page.evaluate(inspecionar, L);
    problemas.push(...r.problemas);

    /* loop: o último frame tem que ser igual ao primeiro (sem a barra de progresso, que anda de propósito) */
    await page.evaluate(() => document.querySelectorAll('[data-progress]').forEach(e => { e.style.visibility = 'hidden'; }));
    for (let i = 0; i < r.n; i++) {
      const loc = page.locator('.slide').nth(i);
      await page.evaluate(([k, t]) => window.__carousel.seek(k, t), [i, 0]);
      const a = await loc.screenshot({ type: 'png' });
      const tf = r.duracoes[i] - 1 / L.fps;
      await page.evaluate(([k, t]) => window.__carousel.seek(k, t), [i, tf]);
      const b = await loc.screenshot({ type: 'png' });
      const d = await page.evaluate(diferenca, [a.toString('base64'), b.toString('base64')]);
      if (d.frac > L.loopDif) {
        const [x0, y0, x1, y1] = d.caixa;
        problemas.push({ slide: i, nivel: 'erro', regra: 'loop', alvo: '', msg: `o último frame (${String(+tf.toFixed(2)).replace('.', ',')} s) difere do primeiro em ${(d.frac * 100).toFixed(1).replace('.', ',')}% dos pixels, na região x ${x0}–${x1}, y ${y0}–${y1}: o loop não fecha` });
      }
      await page.evaluate(k => window.__carousel.seek(k, 0), i);
    }
  } catch (e) {
    problemas.push({ slide: null, nivel: 'erro', regra: 'motor', alvo: '', msg: 'não consegui verificar: ' + e.message.split('\n')[0] });
  }
  for (const m of errosJs) problemas.push({ slide: null, nivel: 'erro', regra: 'motor', alvo: '', msg: 'erro de JavaScript na página: ' + m });
  await page.close();
  return { arquivo, n: r.n, musica: r.musica, labels: r.labels, problemas };
}

/* =================== saída no terminal =================== */
export function imprimir(res, { semAvisos = false } = {}) {
  const rel = relative(process.cwd(), res.arquivo) || res.arquivo;
  const ps = res.problemas.filter(p => !semAvisos || p.nivel === 'erro');
  const ne = res.problemas.filter(p => p.nivel === 'erro').length, na = res.problemas.length - ne;
  const cab = `${ne ? '✗' : '✓'} ${rel} · ${res.n} slides · ${res.musica} · ${ne} erro${ne === 1 ? '' : 's'}, ${na} aviso${na === 1 ? '' : 's'}`;
  console.log(cab);
  const grupos = new Map();
  for (const p of ps) { const k = p.slide == null ? -1 : p.slide; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); }
  for (const k of [...grupos.keys()].sort((a, b) => a - b)) {
    console.log(k < 0 ? '  carrossel' : `  slide ${k + 1} · ${res.labels[k] || ''}`);
    for (const p of grupos.get(k).sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'erro' ? -1 : 1)))
      console.log(`    ${p.nivel === 'erro' ? '✗' : '⚠'} ${p.regra.padEnd(12)} ${p.msg}${p.alvo ? '  → ' + p.alvo : ''}`);
  }
  return ne;
}

export function resumo(lista) {
  const porRegra = new Map();
  for (const r of lista) {
    const ne = r.problemas.filter(p => p.nivel === 'erro').length, na = r.problemas.length - ne;
    console.log(`${ne ? '✗' : '✓'} ${relative(process.cwd(), r.arquivo).padEnd(44)} ${String(ne).padStart(3)} erros ${String(na).padStart(3)} avisos`);
    const vistos = new Set();
    for (const p of r.problemas) {
      const k = `${p.nivel === 'erro' ? '✗' : '⚠'} ${p.regra.padEnd(12)} ${p.msg.replace(/[\d]+([,.]\d+)?/g, '#').replace(/"[^"]*"/g, '"…"').replace(/\([^)]*\)/g, '(…)').slice(0, 90)}`;
      if (!porRegra.has(k)) porRegra.set(k, { total: 0, carrosseis: 0 });
      const o = porRegra.get(k); o.total++; if (!vistos.has(k)) { vistos.add(k); o.carrosseis++; }
    }
  }
  console.log('\nproblemas mais comuns (carrosséis afetados · ocorrências):');
  [...porRegra.entries()].sort((a, b) => b[1].carrosseis - a[1].carrosseis || b[1].total - a[1].total).slice(0, 30)
    .forEach(([k, o]) => console.log(`  ${String(o.carrosseis).padStart(2)} · ${String(o.total).padStart(4)}  ${k}`));
}

export async function abrirNavegador() {
  const require = createRequire(import.meta.url);
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch { try { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); } catch { console.error('playwright não encontrado: npm i -D playwright && npx playwright install chromium'); process.exit(2); } }
  return chromium.launch();
}

/* =================== CLI =================== */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let arquivos = args.filter(a => a.endsWith('.html'));
  if (args.includes('--todos')) arquivos = readdirSync(AQUI, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(AQUI, d.name, 'index.html'))).map(d => join(AQUI, d.name, 'index.html'));
  if (!arquivos.length) { console.error('uso: node carrossel/verificar.mjs carrossel/<slug>/index.html [...]  |  --todos  [--resumo] [--sem-avisos]'); process.exit(2); }
  const browser = await abrirNavegador();
  const lista = [];
  let erros = 0;
  for (const f of arquivos) {
    const r = await verificarArquivo(browser, f);
    lista.push(r);
    if (!args.includes('--resumo')) { erros += imprimir(r, { semAvisos: args.includes('--sem-avisos') }); console.log(''); }
    else erros += r.problemas.filter(p => p.nivel === 'erro').length;
  }
  if (args.includes('--resumo')) resumo(lista);
  await browser.close();
  process.exit(erros ? 1 : 0);
}
