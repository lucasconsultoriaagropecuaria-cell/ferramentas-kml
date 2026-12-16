#!/usr/bin/env node
/* ==========================================================================
   corrigir.mjs — conserta sozinho o que o verificador acusa e não precisa
   de decisão humana. Edita só o index.html do carrossel (não gera vídeo).

   uso:  node carrossel/corrigir.mjs carrossel/<slug>/index.html [outros.html]
         node carrossel/corrigir.mjs --todos
     --ver      mostra o que mudaria, sem gravar

   O que ele conserta (nesta ordem, recarregando a página a cada etapa):
     traço       draw com preenchimento → traço sem fill + path de preenchimento com fade
     estrutura   som no elemento errado (ticker/type vão para o contador/digitação),
                 saída faltando (data-out="fade"), partes paradas no frame 0
                 (o grupo ganha data-in="fade"), volume de séries (data-sfx-gain=".5")
     tipos       mais de 3 tipos de entrada no slide: troca dentro da mesma família de
                 movimento, nesta ordem: left/right/sink/blur/wipe → rise, zoom/spin → pop,
                 fade → rise (só em texto/bloco sem transform próprio e sem data-loop;
                 forma de SVG continua fade). O que não fechar em 3 fica para você.
     tempo       data-at na grade de 0,25 s sem juntar irmãos; entradas fora de 0,5–0,8 s
     fim         entradas que terminam depois de dur − 1,2 s (mantendo a ordem) e o data-hold
     fonte       texto abaixo do mínimo (legenda 26, corpo 36, título 76): sobe o
                 font-size na regra CSS do carrossel (ou no style do elemento)
   Depois roda o verificador e lista o que sobrou para você (sobreposição,
   margem, tipos de entrada que não fecharam, número de slides, copy…).
   ========================================================================== */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { LIMITES, verificarArquivo, imprimir, abrirNavegador } from './verificar.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
export const ETAPAS = ['traço', 'estrutura', 'tipos', 'tempo', 'fim', 'fonte'];

/* =================== roda DENTRO da página: decide o que mudar =================== */
async function planejar([L, etapa]) {
  const C = window.__carousel;
  await C.ready;
  const EPS = 1e-3, G = L.grade;
  const gr = v => Math.round(v / G + 1e-9) * G, piso = v => Math.floor(v / G + 1e-9) * G;
  const n3 = v => +(+v).toFixed(3);
  const deck = document.querySelector('.deck');
  const slides = [...document.querySelectorAll('.slide')];
  const tpl = document.getElementById('chrome');
  const chromeCls = new Set(tpl ? [...tpl.content.children].map(c => c.getAttribute('class') || '') : []);
  const roots = new Set();
  slides.forEach(s => { const k = [...s.children]; for (let i = k.length - 1; i >= 0 && chromeCls.has(k[i].getAttribute('class') || ''); i--) roots.add(k[i]); });
  const isChrome = el => { for (let e = el; e && e !== deck; e = e.parentElement) if (roots.has(e)) return true; return false; };
  const lista = [...deck.querySelectorAll('*')].filter(e => !isChrome(e));
  const idx = new Map(lista.map((e, i) => [e, i]));
  const ops = [], css = [], notas = [];
  const op = (el, o, motivo) => { ops.push({ i: idx.get(el), ...o }); if (motivo) notas.push(motivo); };
  const desc = el => { const t = (el.textContent || '').replace(/\s+/g, ' ').trim(); return `<${el.localName}${el.getAttribute('class') ? '.' + el.getAttribute('class').split(/\s+/)[0] : ''}>${t ? ' "' + (t.length > 28 ? t.slice(0, 26) + '…' : t) + '"' : ''}`; };
  const info = C.slides();
  const anim = (el, pref) => el.getAnimations().map(a => ({ nome: a.animationName || '', at: (a.effect.getTiming().delay || 0) / 1000, du: (a.effect.getTiming().duration || 0) / 1000 })).find(a => a.nome.startsWith(pref));
  const entradas = s => {
    const out = [];
    s.querySelectorAll('[data-in],[data-type],[data-count]').forEach(el => {
      if (isChrome(el)) return;
      const d = el.dataset;
      if (d.in) { const a = anim(el, 'in-' + d.in); if (a) out.push({ el, preset: d.in, at: a.at, du: a.du }); }
      if (d.type != null) { const at = +(d.at || 0); out.push({ el, preset: 'type', at, du: +d.typeEnd - at }); }
      if (d.count != null) out.push({ el, preset: 'count', at: +(d.at || 0), du: +(d.dur || 1.5) });
    });
    return out;
  };
  const temTexto = el => [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim()) || !!el.textContent.trim();
  const entraAcima = (el, ate) => { for (let p = el; p && p !== ate; p = p.parentElement) if (p.dataset.in || p.dataset.type != null) return p; return null; };

  slides.forEach((s, si) => {
    const dur = info[si].dur, nome = `slide ${si + 1}`;

    if (etapa === 'traço') {
      s.querySelectorAll('[data-in="draw"]').forEach(el => {
        if (isChrome(el) || !(el instanceof SVGGeometryElement)) return;
        const cs = getComputedStyle(el);
        if (cs.fill === 'none' || !(+cs.fillOpacity > 0) || entraAcima(el.parentElement, s)) return;
        const a = anim(el, 'in-draw'); if (!a) return;
        op(el, { styleAdd: 'fill:none', clone: { at: n3(Math.max(piso(a.at + a.du), a.at + G)) } }, `${nome}: traço sem preenchimento + preenchimento entrando depois ${desc(el)}`);
      });
    }

    if (etapa === 'estrutura') {
      /* som no elemento errado */
      for (const [sfx, attr] of [['ticker', 'count'], ['type', 'type']]) {
        s.querySelectorAll(`[data-sfx="${sfx}"]`).forEach(el => {
          if (isChrome(el) || el.dataset[attr] != null) return;
          const alvo = [...el.querySelectorAll(`[data-${attr}]`)].filter(c => !c.dataset.sfx);
          if (alvo.length === 1) { op(el, { remove: ['data-sfx', 'data-sfx-gain'] }); op(alvo[0], { set: { 'data-sfx': sfx } }, `${nome}: som "${sfx}" passou para ${desc(alvo[0])}`); }
        });
      }
      /* entra e não sai */
      const ents = entradas(s);
      const coberto = el => { for (let p = el; p && p !== s; p = p.parentElement) if (p.dataset.out) return true; return false; };
      const soltos = new Set(ents.filter(e => !coberto(e.el)).map(e => e.el));
      const topo = new Set([...soltos].map(el => { let t = el; for (let p = el.parentElement; p && p !== s; p = p.parentElement) if (soltos.has(p)) t = p; return t; }));
      topo.forEach(el => op(el, { set: { 'data-out': 'fade' } }, `${nome}: saída (data-out="fade") em ${desc(el)}`));
      /* parado no frame 0 e some na saída */
      C.seek(si, 0);
      const NAO = new Set(['defs', 'clippath', 'mask', 'pattern', 'symbol', 'marker', 'lineargradient', 'radialgradient', 'filter']);
      const desenha = el => {
        for (let p = el; p && p !== s; p = p.parentElement) if (NAO.has(p.localName.toLowerCase())) return false;
        if (el instanceof SVGGraphicsElement && !(el instanceof SVGSVGElement) && !(el instanceof SVGGElement)) return true;
        if (/^(IMG|CANVAS|VIDEO)$/.test(el.tagName)) return true;
        if ([...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) return true;
        const cs = getComputedStyle(el);
        if (cs.backgroundImage !== 'none' || !/^(rgba\(0, 0, 0, 0\)|transparent)$/.test(cs.backgroundColor)) return true;
        return ['Top', 'Right', 'Bottom', 'Left'].some(k => parseFloat(cs['border' + k + 'Width']) > 0 && cs['border' + k + 'Style'] !== 'none');
      };
      const visivel = el => { let o = 1; for (let e = el; e && e !== s.parentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none') return false; o *= +cs.opacity; } return o > .05; };
      s.querySelectorAll('[data-out]').forEach(o => {
        if (isChrome(o) || entraAcima(o, s)) return;
        const parados = [o, ...o.querySelectorAll('*')].filter(e => !entraAcima(e, o.parentElement) && desenha(e) && visivel(e));
        if (!parados.length) return;
        const dentro = ents.filter(e => o.contains(e.el) && e.el !== o).map(e => e.at);
        const at = dentro.length ? Math.max(G, piso(Math.min(...dentro) - G)) : 0.5;
        op(o, { set: { 'data-in': 'fade', 'data-at': String(n3(at)) } }, `${nome}: ${desc(o)} passa a entrar (fade em ${n3(at)} s) em vez de já estar na tela`);
      });
      /* séries do mesmo som sem volume reduzido */
      const porPai = new Map();
      s.querySelectorAll('[data-sfx]').forEach(el => { if (isChrome(el)) return; const k = el.parentElement.parentElement && el.parentElement.children.length === 1 ? el.parentElement.parentElement : el.parentElement; const t = el.dataset.sfx; const kk = k; if (!porPai.has(kk)) porPai.set(kk, new Map()); const m = porPai.get(kk); if (!m.has(t)) m.set(t, []); m.get(t).push(el); });
      for (const m of porPai.values()) for (const [t, els] of m) if (els.length >= 3 && !['ticker', 'type'].includes(t))
        els.slice(1).forEach(el => { if (!(el.dataset.sfxGain != null && +el.dataset.sfxGain <= .6)) op(el, { set: { 'data-sfx-gain': '.5' } }); });
    }

    if (etapa === 'tipos') {
      const conta = [...s.querySelectorAll('[data-in]')].filter(el => !isChrome(el) && !(L.tiposNaoContam || []).includes(el.dataset.in));
      const novo = new Map();
      const tipos = () => new Set(conta.map(el => novo.get(el) || el.dataset.in));
      const antes = [...tipos()];
      if (antes.length > L.tiposEntrada) {
        C.seek(si, info[si].hold);
        const MOVE = ['left', 'right', 'sink', 'blur'], SEM_TRANSFORM = ['fade', 'wipe', 'wipe-up'];
        /* rise/pop mexem em transform: só onde isso não apaga um transform do próprio elemento nem briga com data-loop */
        const aceita = (el, para) => {
          if (el.dataset.loop) return false;
          if (el instanceof SVGElement && !(el instanceof SVGTextContentElement)) return false;
          if (el.hasAttribute('transform')) return false;
          if (SEM_TRANSFORM.includes(el.dataset.in) && getComputedStyle(el).transform !== 'none') return false;
          return true;
        };
        const FAMILIAS = [{ de: [...MOVE, 'wipe', 'wipe-up'], para: 'rise' }, { de: ['zoom', 'spin'], para: 'pop' }, { de: ['fade'], para: 'rise' }];
        for (const f of FAMILIAS) {
          if (tipos().size <= L.tiposEntrada) break;
          const n0 = tipos().size, prova = new Map(novo);
          conta.filter(el => f.de.includes(novo.get(el) || el.dataset.in) && aceita(el, f.para)).forEach(el => prova.set(el, f.para));
          const n1 = new Set(conta.map(el => prova.get(el) || el.dataset.in)).size;
          if (n1 < n0) prova.forEach((v, k) => novo.set(k, v));
        }
        novo.forEach((para, el) => op(el, { set: { 'data-in': para } }));
        const depois = [...tipos()];
        if (depois.length < antes.length) notas.push(`${nome}: ${antes.length} → ${depois.length} tipos de entrada (${antes.filter(x => !depois.includes(x)).join(', ')} → ${[...new Set(novo.values())].join(', ')})`);
        if (depois.length > L.tiposEntrada) notas.push(`${nome}: ainda ${depois.length} tipos (${depois.join(', ')}): decida à mão`);
      }
    }

    if (etapa === 'tempo') {
      const els = [...s.querySelectorAll('[data-at]')].filter(el => !isChrome(el));
      const novo = new Map(els.map(el => [el, gr(+el.dataset.at)]));
      /* irmãos com texto não podem passar a entrar juntos */
      const grupos = new Map();
      els.filter(el => (el.dataset.in && el.dataset.in !== 'marker' || el.dataset.type != null) && temTexto(el)).forEach(el => { const k = el.parentElement; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(el); });
      for (const g of grupos.values()) {
        g.sort((a, b) => +a.dataset.at - +b.dataset.at);
        for (let k = 1; k < g.length; k++) {
          const a0 = +g[k - 1].dataset.at, a1 = +g[k].dataset.at;
          if (a1 > a0 + EPS && novo.get(g[k]) < novo.get(g[k - 1]) + G - EPS) novo.set(g[k], novo.get(g[k - 1]) + G);
        }
      }
      els.forEach(el => { const v = n3(novo.get(el)); if (Math.abs(v - +el.dataset.at) > EPS) op(el, { set: { 'data-at': String(v) } }); });
      /* duração das entradas */
      entradas(s).forEach(e => {
        if (['type', 'count', ...L.entradaLonga].includes(e.preset)) return;
        if (e.du < L.entrada[0] - EPS) op(e.el, { set: { 'data-dur': String(L.entrada[0]) } }, `${nome}: entrada ${desc(e.el)} de ${n3(e.du)} s → ${L.entrada[0]} s`);
        else if (e.du > L.entrada[1] + EPS) op(e.el, { set: { 'data-dur': String(L.entrada[1]) } }, `${nome}: entrada ${desc(e.el)} de ${n3(e.du)} s → ${L.entrada[1]} s`);
      });
    }

    if (etapa === 'fim') {
      const lim = dur - L.folgaFinal;
      const ents = entradas(s);
      const plano = new Map(ents.map(e => [e, { at: e.at, du: e.du }]));
      const tarde = ents.filter(e => e.at + e.du > lim + EPS).sort((a, b) => b.at - a.at);
      let proximo = Infinity;
      for (const e of tarde) {
        const parente = o => o.el.contains(e.el) || e.el.contains(o.el);
        const antes = ents.filter(o => o !== e && !tarde.includes(o) && !parente(o) && o.at < e.at - EPS).map(o => o.at);
        const piso0 = antes.length ? Math.max(...antes) + G : 0;
        let du = e.du, at = Math.min(piso(lim - du), proximo - G);
        if (at < piso0 - EPS && !['type', 'count', ...L.entradaLonga].includes(e.preset) && du > L.entrada[0]) { du = L.entrada[0]; at = Math.min(piso(lim - du), proximo - G); }
        if (at < 0) { notas.push(`${nome}: não coube ${desc(e.el)} antes de ${n3(lim)} s (corrija à mão)`); continue; }
        if (at < piso0 - EPS) notas.push(`${nome}: ${desc(e.el)} ficou apertado (entra em ${n3(at)} s, junto de outro elemento): confira`);
        plano.set(e, { at, du }); proximo = at;
        const set = { 'data-at': String(n3(at)) }; if (Math.abs(du - e.du) > EPS) set['data-dur'] = String(du);
        op(e.el, { set }, `${nome}: ${desc(e.el)} entra em ${n3(at)} s (terminava em ${n3(e.at + e.du)} s, depois de ${n3(lim)} s)`);
      }
      /* frame estático: depois de tudo entrar, antes de começar a sair */
      const chromeFim = [...s.querySelectorAll('[data-in]')].filter(isChrome).map(el => { const a = anim(el, 'in-'); return a ? a.at + a.du : 0; });
      const fimTudo = Math.max(0, ...[...plano.values()].map(p => p.at + p.du), ...chromeFim);
      const saidas = [...s.querySelectorAll('[data-out]')].map(el => anim(el, 'out-')).filter(Boolean).map(a => a.at);
      const sai = saidas.length ? Math.min(...saidas) : dur - .6;
      const h = info[si].hold;
      if (h < fimTudo - EPS || h > sai + EPS) {
        const nh = Math.ceil(fimTudo * 10 - 1e-6) / 10;
        if (nh <= sai + EPS) op(s, { set: { 'data-hold': String(n3(nh)) } }, `${nome}: PNG estático em ${n3(nh)} s (era ${n3(h)} s, com algo ainda entrando)`);
        else notas.push(`${nome}: não há instante com tudo visível antes da saída (corrija à mão)`);
      }
    }

    if (etapa === 'fonte') {
      C.seek(si, info[si].hold);
      const origem = el => {
        for (let e = el; e && e !== s; e = e.parentElement) {
          if (e.style && e.style.fontSize) return { tipo: 'inline', el: e, px: parseFloat(e.style.fontSize), unid: e.style.fontSize.replace(/[\d.]/g, '') };
          let r0 = null;
          for (const sh of document.styleSheets) {
            if (!sh.ownerNode || sh.ownerNode.tagName !== 'STYLE') continue;
            for (const r of sh.cssRules) if (r.type === 1 && r.style.fontSize && e.matches(r.selectorText)) r0 = r;
          }
          if (r0) return { tipo: 'css', seletor: r0.selectorText, px: parseFloat(r0.style.fontSize), unid: r0.style.fontSize.replace(/[\d.]/g, '') };
        }
        return null;
      };
      const tw = document.createTreeWalker(s, NodeFilter.SHOW_TEXT), feitos = new Set();
      while (tw.nextNode()) {
        const el = tw.currentNode.parentElement;
        if (!el || !tw.currentNode.textContent.trim() || isChrome(el) || feitos.has(el)) continue;
        feitos.add(el);
        let fs = parseFloat(getComputedStyle(el).fontSize), esc = 1;
        if (el instanceof SVGElement && el.getScreenCTM) { const m = el.getScreenCTM(); if (m) esc = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); }
        fs *= esc;
        const min = el.closest('h1,h2,.h1,.h2') ? L.titulo : el.closest('.p') ? L.corpo : L.legenda;
        if (fs >= min - .5) continue;
        const o = origem(el);
        if (!o || o.unid !== 'px') { notas.push(`${nome}: fonte de ${Math.round(fs)} px em ${desc(el)} vem de fora do carrossel (corrija à mão)`); continue; }
        const para = Math.ceil(o.px * min / fs - 1e-6);
        if (o.tipo === 'css') css.push({ seletor: o.seletor, de: o.px, para });
        else op(o.el, { fonte: { de: o.px, para } });
      }
    }
  });
  return { assinatura: lista.map(e => e.localName.toLowerCase()), ops, css, notas };
}

/* =================== no arquivo-fonte: acha as tags e aplica =================== */
const RE_TAG = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
function tagsDoDeck(src) {
  const abre = /<div\b[^>]*class\s*=\s*["'][^"']*\bdeck\b[^"']*["'][^>]*>/.exec(src);
  if (!abre) throw new Error('não achei <div class="deck">');
  const tpl = src.search(/<template\b[^>]*id\s*=\s*["']chrome["']/);
  const fim = tpl > abre.index ? tpl : src.length;
  const tags = [];
  RE_TAG.lastIndex = abre.index + abre[0].length;
  let m;
  while ((m = RE_TAG.exec(src)) && m.index < fim) if (m[2]) tags.push({ nome: m[2].toLowerCase(), ini: m.index, fim: m.index + m[0].length });
  return tags;
}
const reAttr = n => new RegExp(`(\\s${n.replace(/-/g, '\\-')})(?=[\\s=/>])(?:\\s*=\\s*("[^"]*"|'[^']*'|[^\\s"'=<>\`/]+))?`);
function setAttr(t, n, v) { const r = reAttr(n); return r.test(t) ? t.replace(r, `$1="${v}"`) : t.replace(/(\s*\/?>)$/, ` ${n}="${v}"$1`); }
function rmAttr(t, n) { return t.replace(reAttr(n), ''); }
function getAttr(t, n) { const m = reAttr(n).exec(t); return m ? (m[2] || '').replace(/^["']|["']$/g, '') : null; }
function addStyle(t, decl) { const v = getAttr(t, 'style'); return setAttr(t, 'style', v ? v.replace(/;?\s*$/, ';') + decl : decl); }
function trocaPx(decl, de, para) {
  /* font-size: 24px  ou  font: 700 24px Inter */
  return decl.replace(/(font-size\s*:\s*)([\d.]+)px/g, (m, a, v) => (+v === de ? `${a}${para}px` : m))
    .replace(/(font\s*:[^;]*?)\b([\d.]+)px/g, (m, a, v) => (+v === de ? `${a}${para}px` : m));
}
function clonePreenchimento(tag, at) {
  let c = tag;
  for (const a of ['data-in', 'data-at', 'data-dur', 'data-ease', 'data-sfx', 'data-sfx-gain', 'data-sfx-at', 'data-sfx-out', 'data-loop', 'id']) c = rmAttr(c, a);
  c = addStyle(c, 'stroke:none');
  c = setAttr(c, 'data-in', 'fade'); c = setAttr(c, 'data-at', String(at));
  return c.replace(/\s*\/?>$/, '/>');
}
const gr = v => +(Math.round(v / LIMITES.grade + 1e-9) * LIMITES.grade).toFixed(3);

export function aplicar(src, plano, etapa) {
  const tags = tagsDoDeck(src);
  if (tags.map(t => t.nome).join() !== plano.assinatura.join())
    throw new Error(`a estrutura do HTML (${tags.length} tags) não bate com a da página (${plano.assinatura.length}); corrija à mão`);
  const porTag = new Map();
  for (const o of plano.ops) { if (o.i == null) continue; if (!porTag.has(o.i)) porTag.set(o.i, []); porTag.get(o.i).push(o); }
  const edits = [];
  for (const [i, os] of porTag) {
    const t = tags[i], orig = src.slice(t.ini, t.fim);
    let txt = orig, antes = '';
    for (const o of os) {
      if (o.clone) {
        const ini = src.lastIndexOf('\n', t.ini) + 1, recuo = (/^[ \t]*/.exec(src.slice(ini, t.ini)) || [''])[0];
        antes += clonePreenchimento(orig, o.clone.at) + '\n' + recuo;
      }
      if (o.remove) for (const a of o.remove) txt = rmAttr(txt, a);
      if (o.set) for (const [k, v] of Object.entries(o.set)) txt = setAttr(txt, k, v);
      if (o.styleAdd) txt = addStyle(txt, o.styleAdd);
      if (o.fonte) { const st = getAttr(txt, 'style'); if (st) txt = setAttr(txt, 'style', trocaPx(st, o.fonte.de, o.fonte.para)); }
    }
    if (txt !== orig || antes) edits.push({ ini: t.ini, fim: t.fim, txt: antes + txt });
  }
  edits.sort((a, b) => b.ini - a.ini).forEach(e => { src = src.slice(0, e.ini) + e.txt + src.slice(e.fim); });

  /* regras CSS do carrossel (fonte) */
  const porSel = new Map();
  for (const c of plano.css) { const k = c.seletor.replace(/\s+/g, ''); const o = porSel.get(k); if (!o || c.para > o.para) porSel.set(k, c); }
  const naoAchei = [];
  for (const [k, c] of porSel) {
    let achou = false;
    src = src.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, bloco => bloco.replace(/([^{}]+)\{([^{}]*)\}/g, (m, sel, corpo) => {
      if (sel.replace(/\s+/g, '').replace(/^.*\*\//, '') !== k) return m;
      const novo = trocaPx(corpo, c.de, c.para); if (novo !== corpo) achou = true; return sel + '{' + novo + '}';
    }));
    if (achou) plano.notas.push(`fonte: ${c.seletor} de ${c.de} px para ${c.para} px`);
    else naoAchei.push(c.seletor);
  }
  naoAchei.forEach(s => plano.notas.push(`fonte: não achei a regra "${s}" no <style> (corrija à mão)`));

  /* chrome (template): data-at também na grade */
  if (etapa === 'tempo') src = src.replace(/<template\b[^>]*id\s*=\s*["']chrome["'][^>]*>[\s\S]*?<\/template>/, b => b.replace(/(data-at\s*=\s*["'])([\d.]+)(["'])/g, (m, a, v, z) => {
    const r = gr(+v); if (r !== +v) plano.notas.push(`chrome: data-at ${v} → ${r}`); return a + r + z;
  }));
  return src;
}

/* =================== orquestra um arquivo =================== */
export async function corrigirArquivo(browser, arquivo, { gravar = true } = {}) {
  arquivo = resolve(arquivo);
  const original = readFileSync(arquivo, 'utf8');
  let src = original;
  const log = [];
  const page = await browser.newPage({ viewport: { width: LIMITES.W, height: LIMITES.H }, deviceScaleFactor: 1 });
  try {
    for (const etapa of ETAPAS) {
      writeFileSync(arquivo, src);   // a página lê do disco: grava a versão da etapa anterior
      await page.goto(pathToFileURL(arquivo).href + '?export=1');
      const plano = await page.evaluate(planejar, [LIMITES, etapa]);
      const notas = () => log.push(...plano.notas.map(n => `${etapa.padEnd(9)} ${n}`));
      if (!plano.ops.length && !plano.css.length && etapa !== 'tempo') { notas(); continue; }
      const antes = src;
      src = aplicar(src, plano, etapa);
      notas();
      if (src === antes) continue;
      const soltos = plano.ops.filter(o => o.set && o.set['data-at'] && Object.keys(o.set).length === 1).length;
      if (etapa === 'tempo' && soltos) log.push(`tempo     ${soltos} instante(s) levados para a grade de ${String(LIMITES.grade).replace('.', ',')} s`);
      else if (!plano.notas.length && plano.ops.length) log.push(`${etapa.padEnd(9)} ${plano.ops.length} ajuste(s)`);
    }
  } catch (e) {
    log.push('✗ parei: ' + e.message.split('\n')[0]);
    src = original;
  } finally {
    writeFileSync(arquivo, gravar ? src : original);
    await page.close();
  }
  return { arquivo, mudou: src !== original, log };
}

/* =================== CLI =================== */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let arquivos = args.filter(a => a.endsWith('.html'));
  if (args.includes('--todos')) arquivos = readdirSync(AQUI, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(AQUI, d.name, 'index.html'))).map(d => join(AQUI, d.name, 'index.html'));
  if (!arquivos.length) { console.error('uso: node carrossel/corrigir.mjs carrossel/<slug>/index.html [...]  |  --todos  [--ver]'); process.exit(2); }
  const gravar = !args.includes('--ver');
  const browser = await abrirNavegador();
  let erros = 0;
  for (const f of arquivos) {
    const r = await corrigirArquivo(browser, f, { gravar });
    console.log(`${r.mudou ? (gravar ? '✎' : '…') : '·'} ${relative(process.cwd(), r.arquivo)}${r.mudou ? (gravar ? ' — corrigido' : ' — mudaria (--ver: nada gravado)') : ' — nada a corrigir automaticamente'}`);
    r.log.forEach(l => console.log('    ' + l));
    if (gravar) {
      console.log('  o que sobrou para você:');
      const v = await verificarArquivo(browser, f);
      erros += v.problemas.filter(p => p.nivel === 'erro').length;
      const linhas = [];
      const orig = console.log; console.log = s => linhas.push(s); imprimir(v, { semAvisos: true }); console.log = orig;
      linhas.slice(1).forEach(l => console.log('  ' + l));
      if (linhas.length === 1) console.log('    nada: 0 erros');
    }
    console.log('');
  }
  await browser.close();
  process.exit(erros ? 1 : 0);
}
