/* Histórias da família: cifra textos, nomes e vozes em historias/familia/ (a fonte em texto aberto NUNCA vai para o projeto).
   node historias/robo/familia.cjs cifrar <fonte.json> "<codigo de palavras>"    grava as vozes que faltam (edge-tts) e cifra tudo
   node historias/robo/familia.cjs abrir  <saida.json> "<codigo de palavras>"    recupera a fonte a partir do que está publicado */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const [,, acao, arquivo, codigo] = process.argv, DIR = path.join(__dirname, '..', 'familia'), IND = path.join(DIR, 'indice.bin');
if (!['cifrar','abrir'].includes(acao) || !arquivo || !codigo){ console.error('uso: familia.cjs cifrar|abrir <arquivo.json> "<codigo>"'); process.exit(1); }
if (path.resolve(arquivo).startsWith(path.resolve(__dirname, '..', '..') + path.sep)){ console.error('A fonte tem nomes de crianças: guarde fora da pasta do projeto.'); process.exit(1); }
const limpa = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z]+/).filter(Boolean).join('-');
const sal = fs.existsSync(IND) ? fs.readFileSync(IND).subarray(0,16) : crypto.randomBytes(16);   // o sal não muda, para quem já abriu continuar aberto
const chave = crypto.pbkdf2Sync(limpa(codigo), sal, 600000, 32, 'sha256');
const cifra = b => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chave, iv); return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()]); };
const abre = b => { const d = crypto.createDecipheriv('aes-256-gcm', chave, b.subarray(0,12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12,-16)), d.final()]); };
if (acao === 'abrir'){ fs.writeFileSync(arquivo, JSON.stringify(JSON.parse(abre(fs.readFileSync(IND).subarray(16))), null, 1)); console.log('fonte recuperada em', arquivo); process.exit(0); }
if (fs.existsSync(IND)) try{ abre(fs.readFileSync(IND).subarray(16)); }catch(e){ console.error('Este não é o código usado antes; quem já abriu perderia o acesso. Apague historias/familia/ para começar com outro.'); process.exit(1); }
const F = JSON.parse(fs.readFileSync(arquivo, 'utf8')), CACHE = path.join(path.dirname(path.resolve(arquivo)), 'vozes'); fs.mkdirSync(CACHE, {recursive:true}); fs.mkdirSync(DIR, {recursive:true});
const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const fala = t => t.replace(/[—–]/g, ', ').replace(/:\s*,\s*/g, ': ').replace(/\s*,\s*,\s*/g, ', ').replace(/^\s*,\s*/, '').replace(/\s+/g, ' ').trim();
const sou = c => `Eu sou ${c.fem ? 'a ' : /^vovô/.test(c.nome) ? 'o ' : ''}${c.nome}!`;
const hist = F.historias.map(h => Array.isArray(h) ? {emoji:h[0], titulo:h[1], linhas:h[2]} : h);
const grupos = hist.map((h, i) => [...new Set(h.linhas.map(l => l.replace(/^§/, '')).concat(i ? [] : F.personagens.map(sou)))]);
const grava = (t, f) => new Promise(ok => { const p = spawn('edge-tts', [...(process.env.HTTPS_PROXY ? ['--proxy', process.env.HTTPS_PROXY] : []), '--voice', 'pt-BR-FranciscaNeural', '--rate=-6%', '--text', fala(t), '--write-media', f], {stdio:'ignore'}); p.on('close', c => ok(c === 0 && fs.existsSync(f) && fs.statSync(f).size > 0)); });
(async () => {
  const fila = [...new Set(grupos.flat())].filter(t => !fs.existsSync(path.join(CACHE, fnv(t)+'.mp3'))); console.log('vozes a gravar:', fila.length);
  await Promise.all(Array.from({length:6}, async () => { while (fila.length){ const t = fila.shift(), f = path.join(CACHE, fnv(t)+'.mp3'); let ok = false; for (let k = 0; k < 3 && !ok; k++) ok = await grava(t, f); if (!ok){ fs.rmSync(f, {force:true}); console.error('não gravei:', t); process.exitCode = 1; } } }));
  if (process.exitCode) return;
  for (const f of fs.readdirSync(DIR)) if (f.startsWith('v-')) fs.unlinkSync(path.join(DIR, f));
  hist.forEach((h, i) => { const cab = {}, partes = []; let de = 0; grupos[i].forEach(t => { const b = fs.readFileSync(path.join(CACHE, fnv(t)+'.mp3')); cab[fnv(t)] = [de, b.length]; partes.push(b); de += b.length; });
    const j = Buffer.from(JSON.stringify(cab)), t = Buffer.alloc(4); t.writeUInt32BE(j.length); const c = cifra(Buffer.concat([t, j, ...partes]));
    h.arquivo = 'v-' + crypto.createHash('sha256').update(c).digest('hex').slice(0,16) + '.bin'; fs.writeFileSync(path.join(DIR, h.arquivo), c); });
  fs.writeFileSync(IND, Buffer.concat([sal, cifra(Buffer.from(JSON.stringify({personagens:F.personagens, historias:hist})))]));
  console.log(hist.length, 'histórias cifradas,', (fs.readdirSync(DIR).reduce((a,f) => a + fs.statSync(path.join(DIR,f)).size, 0)/1e6).toFixed(1), 'MB'); })();
