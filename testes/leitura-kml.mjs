#!/usr/bin/env node
/* ==========================================================================
   leitura-kml.mjs — confere a leitura de KML do Glebas → KML e do Coordenadas.

   uso:  node testes/leitura-kml.mjs                 (glebas.html e coordenadas.html)
         node testes/leitura-kml.mjs ../gerador-kml/coordenadas.html   (outra cópia)

   Monta KMLs de verdade (o do Matrículas → KML, o Consolidado do próprio Glebas,
   Google Earth com prefixo kml:, linha, só pontos, latin1, "&" solto...) e
   joga cada um no addFiles da página, como se o usuário arrastasse o arquivo.
   Também confere que o bloco "LEITURA KML" é igual em todas as cópias, que os
   links do index existem e que a cópia em ../gerador-kml (se houver) é igual.
   Nada sai do computador: a página roda de file:// e as bibliotecas da CDN
   são trocadas por stubs.
   ========================================================================== */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extras = process.argv.slice(2).filter(a => a.endsWith('.html')).map(a => resolve(a));
const paginas = [join(RAIZ, 'glebas.html'), join(RAIZ, 'coordenadas.html'), ...extras];

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { try { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); } catch { console.error('playwright não encontrado: npm i -D playwright'); process.exit(2); } }

let falhas = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? '✓' : '✗'} ${msg}`); if (!cond) falhas++; };

/* 0. links do index e cópias no gerador-kml (pasta irmã, se existir) */
const GERADOR = resolve(RAIZ, '..', 'gerador-kml');
const PAGINAS = ['index.html', 'matriculas.html', 'glebas.html', 'coordenadas.html'];
console.log('links e cópias');
for (const raiz of [RAIZ, ...(existsSync(GERADOR) ? [GERADOR] : [])]) {
  const idx = readFileSync(join(raiz, 'index.html'), 'utf8');
  const locais = [...idx.matchAll(/href="([^"#:]+)"/g)].map(m => m[1]);
  for (const h of locais) ok(existsSync(join(raiz, h)), `${relative(process.cwd(), join(raiz, 'index.html'))} → ${h} existe`);
}
if (existsSync(GERADOR)) for (const f of PAGINAS)
  ok(existsSync(join(GERADOR, f)) && readFileSync(join(GERADOR, f), 'utf8') === readFileSync(join(RAIZ, f), 'utf8'), `gerador-kml/${f} igual à daqui`);

/* 1. o bloco compartilhado é igual em todas as cópias */
const bloco = f => { const s = readFileSync(f, 'utf8'); const m = /\/\* -+ LEITURA KML[\s\S]*?fim da LEITURA KML -+ \*\//.exec(s); return m ? m[0] : null; };
console.log('bloco LEITURA KML');
const ref = bloco(paginas[0]);
ok(!!ref, `${relative(process.cwd(), paginas[0])} tem o bloco`);
for (const p of paginas.slice(1)) ok(bloco(p) === ref, `${relative(process.cwd(), p)} tem o mesmo bloco`);

/* 2. KMLs de teste */
const POLI = [[-17.8000, -50.9000], [-17.8010, -50.8905], [-17.8072, -50.8890], [-17.8110, -50.8950], [-17.8095, -50.9020], [-17.8050, -50.9045], [-17.8020, -50.9030]];
const browser = await chromium.launch();
const stub = async page => {
  await page.route(/^https?:/, r => {
    const u = r.request().url();
    if (/pdf(\.min)?\.js/.test(u) && !/worker/.test(u)) return r.fulfill({ contentType: 'text/javascript', body: 'window.pdfjsLib={GlobalWorkerOptions:{},getDocument(){throw new Error("sem PDF no teste")}};' });
    if (/\.js(\?|$)/.test(u)) return r.fulfill({ contentType: 'text/javascript', body: '' });
    return r.abort();
  });
};

/* o KML que o Matrículas → KML gera (função de verdade, da própria página) */
const pm = await browser.newPage(); await stub(pm);
await pm.goto(pathToFileURL(join(RAIZ, 'matriculas.html')).href);
const kmlMatriculas = await pm.evaluate(P => buildKml('Fazenda Boa Vista', P.map(([lat, lon], i) => ({ lat, lon, nome: 'V-' + (i + 1) })), 'Matrícula 1234'), POLI);
await pm.close();

for (const pagina of paginas) {
  console.log(`\n${relative(process.cwd(), pagina)}`);
  const page = await browser.newPage(); await stub(page);
  const erros = []; page.on('pageerror', e => erros.push(e.message));
  await page.goto(pathToFileURL(pagina).href);
  ok(!erros.length, 'a página carrega sem erro de script' + (erros.length ? ': ' + erros[0] : ''));

  const r = await page.evaluate(async ([POLI, kmlMatriculas]) => {
    const areaHa = C => {   // independente da página: projeção local no elipsoide
      const la0 = C.reduce((s, p) => s + p[0], 0) / C.length * Math.PI / 180;
      const mLa = 111132.92 - 559.82 * Math.cos(2 * la0), mLo = 111412.84 * Math.cos(la0) - 93.5 * Math.cos(3 * la0);
      let s = 0; C.forEach(([a1, o1], i) => { const [a2, o2] = C[(i + 1) % C.length]; s += o1 * mLo * a2 * mLa - o2 * mLo * a1 * mLa; });
      return Math.abs(s) / 2e4;
    };
    const ha = v => v.toFixed(2).replace('.', ',');
    const AREA = ha(areaHa(POLI));
    const cs = (P, fecha = true) => (fecha ? [...P, P[0]] : P).map(([la, lo]) => `${lo},${la},0`).join(' ');
    const desloca = (P, d) => P.map(([la, lo]) => [la - d, lo + d]);
    const doc = corpo => `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${corpo}</Document></kml>`;
    const poly = (nome, P, extra = '') => `<Placemark><name>${nome}</name>${extra}<Polygon><outerBoundaryIs><LinearRing><coordinates>${cs(P)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
    const P2 = desloca(POLI, .02), P3 = desloca(POLI, .04).slice(0, 5);
    const latin1 = s => new Uint8Array([...s].map(c => c.charCodeAt(0)));
    const casos = [
      { id: 'matriculas', titulo: 'KML do Matrículas (um ponto por vértice antes do polígono)', nome: `Fazenda Boa Vista_${AREA} ha.kml`, kml: kmlMatriculas, n: 1, pts: 7, area: AREA },
      { id: 'prefixo', titulo: 'Google Earth com prefixo kml:, Folder e MultiGeometry', nome: `Gleba Sede_${AREA} ha.kml`,
        kml: `<?xml version="1.0"?><kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Document><kml:Folder><kml:Placemark><kml:name>Sede</kml:name><kml:MultiGeometry><kml:Point><kml:coordinates>-50.9,-17.8,0</kml:coordinates></kml:Point><kml:Polygon><kml:outerBoundaryIs><kml:LinearRing><kml:coordinates>\n  ${cs(POLI).replace(/ /g, '\n  ')}\n</kml:coordinates></kml:LinearRing></kml:outerBoundaryIs></kml:Polygon></kml:MultiGeometry></kml:Placemark></kml:Folder></kml:Document></kml:kml>`, n: 1, pts: 7 },
      { id: 'consolidado', titulo: 'Consolidado com 3 glebas (KML do próprio Glebas → KML)', nome: 'Consolidado - 300,00 ha.kml',
        kml: doc(poly(`Gleba 1 - ${AREA} ha`, POLI, '<description><![CDATA[Identificador: 1234567-7654321<br/>Área capturada/financiável: ' + AREA + ' ha]]></description>')
          + poly(`Gleba 2 - ${ha(areaHa(P2))} ha`, P2) + poly(`Gleba 3 - ${ha(areaHa(P3))} ha`, P3)),
        n: 3, nomes: ['Gleba 1', 'Gleba 2', 'Gleba 3'], areas: [AREA, ha(areaHa(P2)), ha(areaHa(P3))] },
      { id: 'linha', titulo: 'contorno desenhado como linha', nome: 'Gleba Linha.kml', kml: doc(`<Placemark><LineString><coordinates>${cs(POLI, false)}</coordinates></LineString></Placemark>`), n: 1, pts: 7, aviso: /linha/ },
      { id: 'pontos', titulo: 'só pontos (vértices soltos)', nome: 'Gleba Pontos.kml', kml: doc(POLI.map(([la, lo], i) => `<Placemark><name>V${i + 1}</name><Point><coordinates>${lo},${la},0</coordinates></Point></Placemark>`).join('')), n: 1, pts: 7, aviso: /só tem pontos/ },
      { id: 'trocado', titulo: 'latitude e longitude trocadas', nome: 'Gleba Trocada.kml', kml: doc(`<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>${[...POLI, POLI[0]].map(([la, lo]) => `${la},${lo},0`).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`), n: 1, pts: 7, aviso: /trocadas/, lat0: -17.8 },
      { id: 'amp', titulo: '"&" solto no nome (XML quebrado comum)', nome: 'Gleba A e B.kml', kml: doc(`<name>Faz. A & B</name>${poly('A & B', POLI)}`), n: 1, pts: 7 },
      { id: 'latin1', titulo: 'arquivo em ISO-8859-1 com acento no nome', nome: 'Glebas latin1.kml', bytes: latin1(`<?xml version="1.0" encoding="ISO-8859-1"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>${poly('Gleba São João - ' + AREA + ' ha', POLI)}${poly('Gleba Conceição - ' + ha(areaHa(P2)) + ' ha', P2)}</Document></kml>`), n: 2, nomeTem: /São João/ },
      { id: 'area', titulo: 'área do nome do arquivo não bate com o desenho', nome: `Gleba Errada_${ha(areaHa(POLI) * 1.3)} ha.kml`, kml: kmlMatriculas, n: 1, pts: 7, aviso: /área informada/ },
      { id: 'cruza', titulo: 'contorno que se cruza (ordem dos pontos errada)', nome: 'Gleba Cruzada.kml', kml: doc(poly('X', [POLI[0], POLI[2], POLI[1], ...POLI.slice(3)])), n: 1, aviso: /se cruza/ },
      { id: 'quebrado', titulo: 'arquivo que não é KML', nome: 'Gleba Quebrada.kml', kml: '<kml><Document><Placemark><Polygon>', n: 0, aviso: /não é um KML válido/ },
    ];
    const out = [];
    for (const c of casos) {
      glebas = [];
      const f = new File([c.bytes || c.kml], c.nome);
      await addFiles([f]);
      const lido = [].concat(await lerKML(f).catch(() => [])).map(x => x.coords.length);
      const msg = document.getElementById('log').textContent;
      out.push({ ...c, kml: undefined, bytes: undefined, aviso: c.aviso && String(c.aviso),
        obtido: { n: glebas.length, nomes: glebas.map(g => g.nome), areas: glebas.map(g => g.area), idents: glebas.map(g => g.ident),
          lat0: glebas[0] && (glebas[0].coords ? glebas[0].coords[0][0] : null), pts: lido, log: msg } });
    }
    return out;
  }, [POLI, kmlMatriculas]);

  for (const c of r) {
    const o = c.obtido, av = c.aviso ? new RegExp(c.aviso.slice(1, -1)) : null;
    const certos = [o.n === c.n ? null : `${o.n} gleba(s), esperava ${c.n}`];
    if (c.pts) certos.push(o.pts[0] === c.pts ? null : `${o.pts[0]} pontos lidos, esperava ${c.pts}`);
    if (c.nomes) certos.push(c.nomes.every(n => o.nomes.some(x => x.toUpperCase().startsWith(n.toUpperCase()))) ? null : `nomes ${JSON.stringify(o.nomes)}`);
    if (c.areas) certos.push(JSON.stringify([...o.areas].sort()) === JSON.stringify([...c.areas].sort()) ? null : `áreas ${JSON.stringify(o.areas)}`);
    if (c.area) certos.push(o.areas[0] === c.area ? null : `área ${o.areas[0]}, esperava ${c.area}`);
    if (c.nomeTem) certos.push(o.nomes.some(n => new RegExp(c.nomeTem.source, 'i').test(n)) ? null : `acento perdido: ${JSON.stringify(o.nomes)}`);
    if (c.lat0 != null && o.lat0 != null) certos.push(Math.abs(o.lat0 - c.lat0) < 1e-6 ? null : `latitude ${o.lat0}`);
    if (c.id === 'consolidado' && /glebas\.html$/.test(pagina)) certos.push(o.idents.includes('1234567-7654321') ? null : 'identificador perdido');
    certos.push(av ? (av.test(o.log) ? null : `faltou o aviso ${c.aviso}`) : (o.log.trim() ? `aviso inesperado: ${o.log.trim().split('\n')[0]}` : null));
    const prob = certos.filter(Boolean);
    ok(!prob.length, c.titulo + (prob.length ? ' — ' + prob.join('; ') : ''));
  }
  await page.close();
}
await browser.close();
console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
