// Uso: pip install edge-tts; node historias/robo/gravar-vozes.cjs   (precisa de internet e do ffmpeg)
// Grava a voz de estúdio de tudo que falta: frases das histórias (português; inglês com voz americana) e falas curtas.
// Depois apaga áudios que não são mais usados e atualiza a lista VOZES no index.html.
const fs = require('fs'), vm = require('vm'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const PAGE = path.join(__dirname, '..', 'index.html'), VOZ = path.join(__dirname, '..', 'vozes') + path.sep;
let src = fs.readFileSync(PAGE, 'utf8');
const grab = (start, open='[') => { const i = src.indexOf(start); let d = 0, j = src.indexOf(open, i), cl = open==='[' ? ']' : '}';
  for (let k = j; k < src.length; k++){ const ch = src[k]; if (ch === "'" || ch === '"' || ch === '`'){ const q = ch; k++; while (src[k] !== q){ if (src[k] === '\\') k++; k++; } continue; }
    if (ch === '/' && src[k+1] === '*'){ k = src.indexOf('*/', k) + 1; continue; }
    if (ch === open) d++; else if (ch === cl){ d--; if (!d) return src.slice(j, k+1); } } };
const ST = vm.runInNewContext(grab('const STARTERS = [')), LEX = vm.runInNewContext(grab('const LEX = [')), SOUNDS = vm.runInNewContext('(' + grab('const SOUNDS = {', '{') + ')');
const EN = vm.runInNewContext('(' + grab('const EN = {', '{') + ')'), FEM = new Set(vm.runInNewContext(src.match(/const FEM = new Set\((\[[^\]]*\])\)/)[1]));
const split = t => (t.replace(/\s+/g,' ').match(/[^.!?…]+(?:[.!?…]+["”»’]?|$)/g) || []).map(x=>x.trim()).filter(x=>x.length>1);
const storyLines = st => typeof st[2]==='string' ? split(st[2]) : st[2];
const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const art = l => { if (FEM.has(l)) return 'a'; if (/^(panda|Boitatá|Saci|Curupira|Pedro|João|pai|vovô|dia)$/.test(l)) return 'o'; return /a$/.test(norm(l).trim()) ? 'a' : 'o'; };
const clean = t => t.replace(/[—–]/g, ', ').replace(/:\s*,\s*/g, ': ').replace(/\s*,\s*,\s*/g, ', ').replace(/^\s*,\s*/, '').replace(/\s+/g, ' ').trim();
const ENW = 'good job|very good|thank you|bye bye|the end|good morning|good night|ice cream|play-dough|hello|please|one|two|three|four|five|red|blue|yellow|green|orange|purple|pink|white|black|brown|gold|silver|circle|square|triangle|star|heart|ball|snake|frog|cat|pig|dog|fish|turtle|bird|rabbit|lion|ladybug|cow|horse|chicken|duck|sheep|monkey|elephant|giraffe|tiger|bear|penguin|bye|roar|bee|butterfly|snail|owl|flower|tree|house|table|box|daddy|mommy|sun|moon|cake|apple|corn|chick|rainbow|strawberry|strawberries|cookie|cookies|grape|grapes|car|paint|light';
const RX = new RegExp(`(?<![\\wÀ-ú])(${ENW}|Zebra(?=!)|(?<=chama )zebra)(?![\\wÀ-ú])`, 'gi');
function segs(t){ const out = []; let pos = 0, m; RX.lastIndex = 0;
  while ((m = RX.exec(t))){ if (m.index > pos) out.push(['pt', t.slice(pos, m.index)]); out.push(['en', m[0]]); pos = m.index + m[0].length; }
  if (pos < t.length) out.push(['pt', t.slice(pos)]);
  const mg = []; for (const s of out){ const last = mg[mg.length-1];
    if (last && s[0]==='en' && last[0]==='en') last[1] += ' ' + s[1];
    else if (last && s[0]==='pt' && !/[A-Za-zÀ-ú]/.test(s[1]) && last[0]==='en') last[1] += s[1];
    else mg.push([s[0], s[1]]); }
  for (let i = 1; i < mg.length; i++) if (mg[i][0]==='pt' && mg[i-1][0]==='en'){ const p = mg[i][1].match(/^[!?.]+/); if (p){ mg[i-1][1] += p[0]; mg[i][1] = mg[i][1].slice(p[0].length); } }
  return mg.map(([a,b]) => [a, b.replace(/\s+/g,' ')]).filter(([,b]) => /[A-Za-zÀ-ú]/.test(b)); }
// lista do que precisa existir
const items = new Map();
for (const st of ST) for (const l of storyLines(st)){ const raw = l.replace(/^§/, ''); items.set(fnv(raw), clean(raw)); }
const cap = w => w.charAt(0).toUpperCase() + w.slice(1);
const shortPT = new Set(['Muito bem!','Oi!','Bom dia!','Boa noite!']);
Object.values(SOUNDS).forEach(v => (v.match(/[^.!?]+[.!?]*/g) || []).forEach(x => { x = x.trim(); if (/[A-Za-zÀ-ú]/.test(x)) shortPT.add(x); }));
LEX.filter(e => e[3].includes('c')).forEach(([l]) => { const a = art(l); [`Cadê ${a} ${l}?`, `Achou ${a} ${l}`, `Esse é ${a} ${l}.`, `Eu sou ${a} ${l}!`].forEach(x => shortPT.add(x)); });
shortPT.forEach(t => items.set(fnv(t), t));
const COLORS = ['red','blue','yellow','green','orange','purple','pink','white','black','brown'];
Object.values(EN).forEach(w => { items.set(fnv(cap(w)+'!'), cap(w)+'!'); if (!/^(Maria|daddy|mommy)$/.test(w)) COLORS.forEach(c => { const t = cap(c+' '+w)+'!'; items.set(fnv(t), t); }); });
// gravação
const run = (cmd, args) => new Promise(res => { const p = spawn(cmd, args, {stdio:'ignore'}); p.on('close', c => res(c===0)); });
async function tts(voice, rate, text, out){ for (let i = 0; i < 3; i++){ if (await run('edge-tts', [...(process.env.HTTPS_PROXY ? ['--proxy', process.env.HTTPS_PROXY] : []), '--voice', voice, '--rate='+rate, '--text', text, '--write-media', out]) && fs.existsSync(out) && fs.statSync(out).size > 0) return true; } return false; }
async function make(h, text){
  const out = VOZ + h + '.mp3'; if (fs.existsSync(out) && fs.statSync(out).size > 0) return 'já';
  const sg = segs(text);
  if (!sg.some(s => s[0]==='en')) return await tts('pt-BR-FranciscaNeural', '-6%', text, out) ? 'pt' : 'falhou';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v')), files = [];
  for (let i = 0; i < sg.length; i++){ const f = `${dir}/${i}.mp3`; const [lang, tx] = sg[i];
    const ok = lang==='en' ? await tts('en-US-JennyNeural', '-15%', tx.trim(), f) : await tts('pt-BR-FranciscaNeural', '-6%', tx.trim().replace(/^[,\s]+|[,\s]+$/g,''), f);
    if (!ok) return 'falhou'; files.push(f); }
  if (files.length === 1){ fs.copyFileSync(files[0], out); return 'en'; }
  const args = ['-y','-loglevel','error']; files.forEach(f => args.push('-i', f));
  args.push('-filter_complex', files.map((_,i)=>`[${i}:a]`).join('') + `concat=n=${files.length}:v=0:a=1`, '-ar','24000','-ac','1','-b:a','48k', out);
  return await run('ffmpeg', args) ? 'misto' : 'falhou'; }
(async () => {
  const todo = [...items].filter(([h]) => !(fs.existsSync(VOZ+h+'.mp3'))), stats = {};
  console.log('faltando', todo.length, 'de', items.size);
  const q = todo.slice(); await Promise.all(Array.from({length: 6}, async () => { while (q.length){ const [h, t] = q.shift(); const r = await make(h, t); stats[r] = (stats[r]||0)+1; if (r==='falhou') console.log('FALHOU', t); } }));
  console.log(stats);
  let rm = 0; for (const f of fs.readdirSync(VOZ)) if (!items.has(f.replace(/\.mp3$/, ''))){ fs.unlinkSync(VOZ+f); rm++; }
  const hs = fs.readdirSync(VOZ).map(f => f.replace(/\.mp3$/, '')).sort();
  src = fs.readFileSync(PAGE, 'utf8').replace(/const VOZES = new Set\('[^']*'\.split\(' '\)\);/, `const VOZES = new Set('${hs.join(' ')}'.split(' '));`);
  fs.writeFileSync(PAGE, src); console.log('removidos', rm, '| arquivos', hs.length, '| sem áudio', [...items.keys()].filter(h => !hs.includes(h)).length);
})();
