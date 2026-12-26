/* Código que o robô encaixa na CÓPIA da página que ele abre para testar (a página publicada não muda).
   Roda dentro do mesmo escopo da página, por isso enxerga as histórias, a cena e o desenho. */
window.__robo = (() => {
  let LOG = null, fundo = 0; const mention0 = mention;
  mention = function(ev, T){ fundo++; let r; try{ r = mention0(ev, T); } finally { fundo--; }
    if (LOG && !fundo) LOG.push({key:ev.key, gen:GENERIC.has(ev.key), nome:!!ENT[ev.key].named, en:!!ev.en, cor:ev.color||null, mat:ev.mat||null, num:ev.num||0, plural:!!ev.plural, outro:!!ev.other, mem:!!ev.mem, T, ents:r.slice()}); return r; };
  const tela = document.createElement('canvas'), tc = tela.getContext('2d');
  // "pincel de mentira": a página calcula posições e câmera como sempre, mas não pinta (muito mais rápido); só a foto é pintada
  const medidor = document.createElement('canvas').getContext('2d'), grad0 = {addColorStop(){}}, falso = {canvas:tela};
  for (const k of Object.getOwnPropertyNames(CanvasRenderingContext2D.prototype)){ const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, k);
    if (typeof d.value === 'function') falso[k] = /Gradient|Pattern/.test(k) ? () => grad0 : () => {}; }
  falso.measureText = t => { medidor.font = falso.font || '16px sans-serif'; return medidor.measureText(t); };
  const frases = l => l[0]==='§' ? {t:l.slice(1), titulo:true} : {t:l, titulo:false};
  const rgb = h => [1,3,5].map(i => parseInt(h.slice(i,i+2),16));
  const hsl = ([r,g,b]) => { r/=255; g/=255; b/=255; const M = Math.max(r,g,b), m = Math.min(r,g,b), l = (M+m)/2, d = M-m; if (!d) return [0,0,l];
    const s = d/(1-Math.abs(2*l-1)), h = M===r ? ((g-b)/d+6)%6 : M===g ? (b-r)/d+2 : (r-g)/d+4; return [h*60, s, l]; };
  // cor que a criança vê: média dos pontos do desenho, sem o contorno escuro
  function corVista(e){ const c = document.createElement('canvas'); c.width = c.height = 120; const g = c.getContext('2d', {willReadFrequently:true});
    if (isLive(e.em)) return null; const px = PX; PX = 1; emoji(g, e.em, 60, 110, 60, e.tint); PX = px;
    const d = g.getImageData(0,0,120,120).data; let n = 0, s = [0,0,0];
    for (let i=0;i<d.length;i+=4) if (d[i+3]>200 && d[i]+d[i+1]+d[i+2] > 150){ s[0]+=d[i]; s[1]+=d[i+1]; s[2]+=d[i+2]; n++; }
    return n ? s.map(v => Math.round(v/n)) : null; }
  function corBate(pedida, vista){ if (!vista) return false; const [h1,s1,l1] = hsl(rgb(pedida)), [h2,s2,l2] = hsl(vista);
    if (s1 < .15) return l1 > .8 ? (l2 > .72) : l1 < .35 ? (l2 < .5 && s2 < .5) : s2 < .35;   // branco, preto, prateado
    const dif = Math.min(Math.abs(h1-h2), 360-Math.abs(h1-h2)); return dif <= (h1 > 90 && h1 < 150 ? 40 : 28) && s2 > .18; }
  const vis = (e, z, ox, oy, W, H) => { const b = e._box; if (!b) return null; const x0 = (b[0]-ox)*z, y0 = (b[1]-oy)*z, x1 = (b[2]-ox)*z, y1 = (b[3]-oy)*z, a = (x1-x0)*(y1-y0); if (!(a>0)) return null;
    const w = Math.max(0, Math.min(x1,W)-Math.max(x0,0)), h = Math.max(0, Math.min(y1,H)-Math.max(y0,0)); return {f:w*h/a, x0, y0, x1, y1}; };

  /* toca uma história inteira com o relógio acelerado; ms = duração de cada frase */
  function tocar({linhas, ms, seed, ingles, W, H, passo, ritmo, fotos}){
    VW = 0; newStory(true); newScene(seed); EN_MODE = !!ingles; quiet = true; hideWelcome(); PX = 1; LPX = 1; tela.width = W; tela.height = H;
    const out = []; let T = 1000; S.subs = [];
    linhas.forEach((l, k) => { const {t, titulo} = frases(l), dur = ms[k] + 300; LOG = []; const antes = {set:S.set, time:S.time, wx:S.wx, ids:new Set(S.ents.map(e=>e.id))};
      let erro = null; try{ applyText(t, T, false, titulo, ritmo !== false); }catch(err){ erro = err.message; }
      const cit = LOG; LOG = null; const alvo = new Map(); cit.forEach(c => c.ents.forEach(e => alvo.set(e, {f:0, alt:0, quando:null, coberto:1})));
      const naTela = new Map(); let maxPers = 0;
      for (let q = T + 200; q <= T + dur; q += passo){
        try{ render(falso, W, H, q); }catch(err){ erro = erro || err.message; break; }
        const {z, ox, oy} = CAM, vivos = S.ents.concat(S.ghosts.filter(g => g.gone > q)).filter(e => q - e.born > 250), cx = new Map(vivos.map(e => [e, vis(e,z,ox,oy,W,H)]));
        maxPers = Math.max(maxPers, vivos.filter(e => e.char).length);
        vivos.forEach(e => { const v = cx.get(e); if (!v) return; if (v.f > .5) naTela.set(e, Math.max(naTela.get(e)||0, v.f));
          const r = alvo.get(e); if (!r) return; if (v.f > r.f) r.f = v.f; if (v.f > .5){ if (r.quando===null) r.quando = q - T; r.alt = Math.max(r.alt, v.y1-v.y0);
            // quanto do desenho fica atrás de outro que está na frente
            const fr = prof(e,q); let c = 0; vivos.forEach(o => { if (o===e) return; const w = cx.get(o); if (!w || prof(o,q) >= fr) return;
              c = Math.max(c, Math.max(0,Math.min(v.x1,w.x1)-Math.max(v.x0,w.x0))*Math.max(0,Math.min(v.y1,w.y1)-Math.max(v.y0,w.y0))/((v.x1-v.x0)*(v.y1-v.y0))); }); r.coberto = Math.min(r.coberto, c); } }); }
      const foto = fotos && fotos.includes(k) ? (render(tc, W, H, T + Math.max(200, dur - 400)), tela.toDataURL('image/jpeg', .72)) : null;
      const mudou = []; const marca = (tipo, q) => { if (q >= T-1 && q < T+dur) mudou.push([tipo, q-T]); };
      S.ents.concat(S.ghosts).forEach(e => { marca('novo', e.born); if (e.gone) marca('saiu', e.gone); if (e.mood) marca('rosto', e.moodT); if (e.act) marca('gesto', e.actT); if (e.bub) marca('balao', e.bub.t0); marca('anda', e.x.t0); });
      if (S.set !== antes.set) marca('cenario', S.setT); if (S.time !== antes.time || S.wx !== antes.wx) marca('ceu', S.sky.t0); if (S.focus) marca('camera', S.focus.t);
      out.push({t, titulo, dur, erro, set:S.set, trocou:S.set!==antes.set ? antes.set : null, time:S.time, maxPers, mudou,
        cit:cit.map(c => ({key:c.key, gen:c.gen, nome:c.nome, cor:c.cor, mat:c.mat, num:c.num, plural:c.plural, outro:c.outro, mem:c.mem, pedido:c.T-T, itens:c.ents.map(e => ({id:e.id, l:e.label, vivo:isLive(e.em), grande:isBig(e), corOk:c.cor && c.cor !== ARCO ? corBate(c.cor, corVista(e)) : null, vista:c.cor && c.cor !== ARCO ? corVista(e) : null, ...alvo.get(e)}))})),
        tela:[...naTela.keys()].map(e => ({id:e.id, k:e.key, l:e.label, en:enName(e), corEn:e.colorEn||null, gente:isLive(e.em)||!!e.named, char:!!e.char, nome:!!e.named, nasceu:e.born})),
        rostos:S.ents.filter(e => e.mood && naTela.has(e)).map(e => ({l:e.label, m:MOODS[e.mood][1], ha:T+dur-e.moodT})),
        foto});
      T += dur; });
    return out; }

  return {
    dados: () => ({historias:STARTERS.map(s => ({emoji:s[0], titulo:s[1], linhas:storyLines(s), tipo:s[3]||'curta'})), cantigas:SONGS.map(s => ({titulo:s[1], abre:s[2], linhas:s[3]})),
      jogo:GAME_SCENES.slice(), vozes:[...VOZES], vozesFam:Object.fromEntries([...FAM.voz].map(([h,b]) => [h, b.size])), fundos:BG_FILES, en:EN, coresEn:Object.values(COLOR_EN), palco:[Math.round(cv.getBoundingClientRect().width), Math.round(cv.getBoundingClientRect().height)]}),
    codigo: t => fnv(t), le: s => { const r = analyze(s); return {tk:r.tk, usados:r.ev.filter(e=>e.i!=null).map(e=>e.i), n:r.ev.length}; },
    familia: async cod => { await famAbre(cod); for (const s of STARTERS) if (s[4]) await famVozes(s[4]); },
    fundosProntos: () => Object.keys(BG_FILES).every(k => BG[k]),
    fala: (key, cor) => { const n = EN[norm(key).trim()]; return n ? (cor ? cor+' ' : '')+n : null; },
    tocar };
})();
