// Capturas de pantalla en tamaño celular para revisar el rediseño. Uso: node tools/capturas.mjs [ruta ...]
// Sirve dist/ en un puerto local, carga datos de ejemplo en modo local (IndexedDB) y guarda PNG en capturas/.
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire('/opt/npm-tools/node_modules/');
const { chromium } = require('playwright');

const raiz = path.resolve('dist');
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((req, res) => {
  const f = path.join(raiz, decodeURIComponent(req.url.split('?')[0]) === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
}).listen(0);
const base = `http://localhost:${srv.address().port}/`;
const rutas = process.argv.slice(2).length ? process.argv.slice(2) : ['inicio', 'presupuestos', 'consumo', 'inventario', 'mas', 'productos', 'trabajos', 'maquinas', 'estadisticas'];
const ancho = Number(process.env.ANCHO || 390);
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: ancho, height: 844 }, deviceScaleFactor: 1 });
const errores = [];
page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
page.on('pageerror', (e) => errores.push(String(e)));
await page.goto(base);
await page.waitForFunction(() => window.__app, null, { timeout: 15000 });
const sembrar = fs.readFileSync(path.resolve('tools/sembrar.js'), 'utf8');
await page.evaluate(sembrar);
fs.mkdirSync('capturas', { recursive: true });
// Marcadores en las rutas: {q} último presupuesto, {p} primer producto, {o} primer pedido, {b} primera bobina, {t} último trabajo.
const ids = await page.evaluate(async () => { const a = window.__app; const ult = (l) => l.sort((x, y) => String(y.numero).localeCompare(String(x.numero)))[0]?.id;
  return { q: ult(await a.presupuestos.listar()), p: (await a.productos.listar()).find((x) => !x.sistema)?.id, o: ult(await a.pedidos.listar()), b: (await a.inventario.listarBobinas())[0]?.id, t: ult(await a.trabajos.listar()) }; });
for (const r0 of rutas) {
  const r = r0.replace(/\{(\w)\}/g, (_, k) => ids[k]);
  await page.goto(`${base}#/${r}`);
  await page.waitForTimeout(700);
  const nombre = `capturas/${r0.replace(/[\/{}]/g, '_')}${ancho > 500 ? '-pc' : ''}.png`;
  await page.screenshot({ path: nombre, fullPage: true });
  console.log('captura', nombre);
}
if (errores.length) console.log('ERRORES DE CONSOLA:\n' + errores.join('\n'));
await browser.close(); srv.close();
