// Prueba de extremo a extremo del rediseño mobile en Chromium real (390 px). Requiere `npm run build` previo.
// Uso: npm run e2e   (PW_MODULES = carpeta node_modules donde está playwright, si no es la global)
// Sirve dist/ en un puerto local, en modo local (IndexedDB), con los datos de ejemplo de tools/sembrar.js.
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire((process.env.PW_MODULES || '/opt/npm-tools/node_modules') + '/');
const { chromium } = require('playwright');

const raiz = path.resolve('dist');
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const srv = http.createServer((req, res) => {
  const ruta = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(raiz, ruta === '/' ? 'index.html' : ruta);
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
}).listen(0);
const BASE = `http://localhost:${srv.address().port}/`;

const resultados = [];
const ok = (n, c, d = '') => { resultados.push({ n, c: !!c }); console.log(`${c ? 'OK  ' : 'FALLA'} ${n}${d ? ' — ' + d : ''}`); };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errores = [];
page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text())) errores.push(m.text()); });
page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
const ir = async (h) => { await page.goto(`${BASE}#/${h}`); await page.waitForTimeout(500); };
const app = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(BASE);
  await page.waitForFunction(() => window.__app, null, { timeout: 15000 });
  await app(fs.readFileSync('tools/sembrar.js', 'utf8'));
  await page.waitForFunction(async () => (await window.__app.trabajos.listar()).length >= 2, null, { timeout: 20000 });

  // 1. Navegación del celular
  await ir('inicio');
  const nav = await page.$$eval('#nav-inferior a', (a) => a.map((x) => x.getAttribute('aria-label') || x.textContent.trim()));
  ok('Barra inferior: Pedidos · Presupuestos · + · Inventario · Más', nav.join('|') === 'Pedidos|Presupuestos|Registrar consumo|Inventario|Más', nav.join(' | '));
  ok('El menú lateral no se ve en el celular', !(await page.isVisible('#lateral')));
  await page.click('#nav-inferior a.mas-central'); await page.waitForTimeout(400);
  ok('El + central abre Registrar consumo', await page.isVisible('#con-registrar'));

  // 2. Sin desborde horizontal a 390 px
  const anchas = [];
  for (const r of ['inicio', 'presupuestos', 'consumo', 'inventario', 'mas', 'productos', 'trabajos', 'maquinas', 'estadisticas', 'clientes', 'catalogo', 'configuracion', 'importexport']) {
    await ir(r);
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    if (w > 392) anchas.push(`${r}:${w}`);
  }
  ok('Ninguna pantalla desborda a lo ancho en 390 px', !anchas.length, anchas.join(', '));

  // 3. Tablero de pedidos
  await ir('inicio');
  ok('El tablero tiene 5 columnas', (await page.locator('.kanban-col').count()) === 5);
  ok('Aviso de trabajo con falla en Inicio', await page.locator('.aviso-linea.error').count() === 1);
  const enPres = await page.locator('#col-presupuestado .pedido-tarjeta').count();
  await page.locator('#col-presupuestado .pedido-tarjeta button.primario').first().click(); await page.waitForTimeout(800);
  ok('«Confirmar →» mueve el pedido a Confirmado', (await page.locator('#col-presupuestado .pedido-tarjeta').count()) === enPres - 1 && (await page.locator('#col-confirmado .pedido-tarjeta').count()) >= 2);
  const conf = page.locator('#col-confirmado .pedido-tarjeta', { hasText: 'Martín' });
  ok('Un pedido confirmado ofrece «Planificar producción» y avisa qué falta', /Planificar producción/.test(await conf.locator('button.primario').textContent()) && /Sin planificar/.test((await conf.locator('.insignia').allTextContents()).join(' ')));
  const jobsAntes = await app(async () => (await window.__app.trabajos.listar()).length);
  await conf.locator('button.primario').click(); await page.waitForTimeout(900);
  ok('«Planificar producción» crea el trabajo y pasa el pedido a En producción', (await app(async () => (await window.__app.trabajos.listar()).length)) === jobsAntes + 1 && (await page.locator('#col-produccion .pedido-tarjeta', { hasText: 'Martín' }).count()) === 1);

  // 4. Registrar consumo con Total y Pieza
  await ir('consumo');
  const llavero = await page.evaluate(() => [...document.querySelectorAll('#con-producto option')].find((o) => o.textContent.startsWith('Llavero')).value);
  await page.selectOption('#con-producto', llavero); await page.waitForTimeout(700);
  ok('La receta sugiere una tarjeta por bobina', (await page.locator('#con-bobinas > .tarjeta').count()) === 2);
  await page.fill('#con-b1-total', '40,5'); await page.fill('#con-b1-pieza', '31,2');
  ok('Torre + descargado = Total − Pieza', (await page.textContent('#con-b1-resto')).trim() === '9,30 g');
  await page.fill('#con-b1-pieza', '50');
  ok('Pieza mayor que Total avisa', /mayor que el Total/.test(await page.textContent('#con-b1-resto')));
  await page.fill('#con-b1-pieza', '31,2');
  const saldoAntes = await app(async () => (await window.__app.inventario.listarBobinas()).reduce((a, b) => a + (b.saldoCache ?? 0), 0));
  await page.click('#con-registrar'); await page.waitForTimeout(900);
  if (await page.locator('dialog[open]').count()) { await page.click('dialog[open] button.primario'); await page.waitForTimeout(900); }
  const saldoDespues = await app(async () => (await window.__app.inventario.listarBobinas()).reduce((a, b) => a + (b.saldoCache ?? 0), 0));
  ok('Guardar consumo descuenta Total de cada bobina (40,50 g + 14,20 g)', await page.isVisible('#con-ok') && saldoAntes - saldoDespues === 5470, `${(saldoAntes - saldoDespues) / 100} g`);

  // 5. Inventario: bobina con muestra de color
  await ir('inventario/nueva');
  await page.fill('#bob-marca', 'Grilon3'); await page.fill('#bob-material', 'PLA'); await page.fill('#bob-color', 'Azul Francia'); await page.fill('#bob-peso', '1000');
  ok('El color se sugiere solo según el nombre', /Automático/.test(await page.textContent('.campo.ancho .chico.suave')));
  await page.click('.muestra-boton[aria-label="violeta"]');
  await page.click('form button.primario'); await page.waitForTimeout(800);
  const hex = await app(async () => (await window.__app.inventario.listarBobinas()).find((b) => b.color === 'Azul Francia')?.colorHex);
  ok('La bobina guarda la muestra elegida', hex === '#7B4FC9', hex);
  await ir('inventario');
  ok('La lista de bobinas muestra muestras de color', (await page.locator('#inv-lista .item-tarjeta .muestra:not(.sin-color)').count()) >= 6);

  // 6. Presupuesto: ítem con 2 bobinas, Total/Pieza y precio pactado
  const qid = await app(async () => (await window.__app.presupuestos.listar()).find((x) => x.estado === 'borrador').id);
  {
    // Ítem ya cargado a mano: elegir el producto no pisa bobina, color ni gramos.
    await ir(`presupuestos/${qid}/item/nuevo`);
    const opsB = await page.evaluate(() => [...document.querySelectorAll('#it-cd-0-bobina option')].map((o) => [o.value, o.textContent]));
    await page.selectOption('#it-cd-0-bobina', opsB.find((x) => x[1].includes('White'))[0]);
    await page.fill('#it-cd-0-total', '52'); await page.fill('#it-cd-0-gramos', '46'); await page.waitForTimeout(400);
    const antes = [await page.inputValue('#it-cd-0-bobina'), await page.inputValue('#it-color'), await page.inputValue('#it-gramos')].join('|');
    const pl0 = await page.evaluate(() => [...document.querySelectorAll('#it-producto option')].find((o) => o.textContent.includes('Llavero')).value);
    await page.selectOption('#it-producto', pl0); await page.waitForTimeout(900);
    const despues = [await page.inputValue('#it-cd-0-bobina'), await page.inputValue('#it-color'), await page.inputValue('#it-gramos')].join('|');
    ok('Elegir el producto no pisa bobina, color ni gramos ya cargados', antes === despues && await page.isVisible('#it-aviso-mantener'), despues);
    await ir('presupuestos');
  }
  await ir(`presupuestos/${qid}/item/nuevo`);
  const pl = await page.evaluate(() => [...document.querySelectorAll('#it-producto option')].find((o) => o.textContent.includes('Llavero')).value);
  await page.selectOption('#it-producto', pl); await page.waitForTimeout(900);
  ok('Al elegir el producto se aplica su receta (2 bobinas)', (await page.locator('#it-nbobinas [aria-pressed=true]').textContent()) === '2');
  const ops = await page.evaluate(() => [...document.querySelectorAll('#it-cd-0-bobina option')].map((o) => [o.value, o.textContent]));
  await page.selectOption('#it-cd-0-bobina', ops.find((x) => x[1].includes('Black'))[0]);
  await page.selectOption('#it-cd-1-bobina', ops.find((x) => x[1].includes('White'))[0]);
  await page.fill('#it-cantidad', '50');
  await page.locator('section').filter({ hasText: '3 · Precio' }).getByRole('button', { name: 'Precio pactado' }).click();
  await page.fill('#it-manual', '900'); await page.waitForTimeout(800);
  ok('El costo y el margen no se ven sin abrir «Ver detalle»', !(await page.isVisible('#vista-previa')));
  ok('Precio pactado: $900 × 50 = $45.000', /45\.000,00/.test(await page.textContent('#it-precio')));
  await page.click('#it-guardar'); await page.waitForTimeout(900);
  const item = await app(async (q) => (await window.__app.presupuestos.obtener(q)).items.find((i) => i.descripcion.includes('Llavero')), qid);
  ok('El ítem guarda bobina por color y el reparto de colores', item?.entrada.coloresDef.every((c) => c.spoolId) && item.entrada.reparto?.[0]?.colores.join('+') === 'Black+White');
  ok('En el presupuesto los costos quedan plegados', (await page.locator('details.detalle:not([open])').count()) >= 2);

  // 7. Ficha de producto: receta en 3 pasos, versión nueva si ya se usó
  const sop = await app(async () => (await window.__app.productos.listar()).find((x) => x.nombre.startsWith('Soporte')).id);
  await ir(`productos/${sop}`);
  ok('La ficha abre en la pestaña Receta', (await page.textContent('nav.segmentado a[aria-current=page]')) === 'Receta');
  await page.click('#rf-agregar-color'); await page.fill('#rf-c1', 'Blanco'); await page.fill('#rf-t1', '10'); await page.fill('#rf-p1', '8'); await page.waitForTimeout(500);
  await page.click('#rf-guardar'); await page.waitForTimeout(900);
  const rec = await app(async (id) => { const r = (await window.__app.recetas.listarPorProducto(id))[0]; return { n: r.nVersiones, tipo: r.vigente.tipoImpresion, c2: r.vigente.colores[1] }; }, sop);
  ok('Guardar una receta usada crea la versión 2 multicolor', rec.n === 2 && rec.tipo === 'multicolor' && rec.c2.gramosCg === 800 && rec.c2.soporteCg === 200, JSON.stringify(rec));
  for (const t of ['datos', 'colores', 'stock']) { await ir(`productos/${sop}/${t}`); ok(`Pestaña ${t} abre`, (await page.textContent('nav.segmentado a[aria-current=page]')).toLowerCase() === t); }
  await ir('productos');
  ok('Productos muestra Costo, Manual y Sugerido', (await page.locator('#prod-tarjetas .cifras').count()) === 3);

  // 8. Trabajos: fallas a la vista y reimpresión
  await ir('trabajos');
  ok('Trabajos muestra la sección «Con falla»', await page.isVisible('#trabajos-falla'));
  const antes = await app(async () => (await window.__app.trabajos.listar()).length);
  await page.locator('#trabajos-falla button.primario').first().click(); await page.waitForTimeout(900);
  ok('Reimprimir planifica un trabajo nuevo', (await app(async () => (await window.__app.trabajos.listar()).length)) === antes + 1);

  // 9. Estadísticas simples
  await ir('estadisticas');
  ok('Estadísticas: 4 números', (await page.locator('.kpis .kpi').count()) === 4);
  await page.click('#est-completo'); await page.waitForTimeout(600);
  ok('«Ver todo el detalle» abre la vista completa', await page.isVisible('#est-simple'));

  // 9b. Calculadora: mismo cálculo que el presupuesto, sin registrar nada
  const docsAntes = await app(async () => (await window.__app.presupuestos.listar()).length);
  await ir('mas'); await page.click('#mas-calculadora'); await page.waitForTimeout(600);
  ok('Más › Calculadora abre', await page.isVisible('#calc-resultado'));
  await page.fill('#calc-cantidad', '24'); await page.fill('#calc-ppp', '12'); await page.fill('#calc-min', '2:10');
  await page.fill('#calc-b0-total', '38,6'); await page.fill('#calc-b0-pieza', '31,2'); await page.waitForTimeout(700);
  ok('Calcula torre y descargado (Total − Pieza)', (await page.textContent('#calc-b0-resto')).includes('7,4'));
  const costo1 = await page.textContent('#calc-costo');
  ok('Muestra costo, precio y total', /\$/.test(costo1) && /\$/.test(await page.textContent('#calc-precio')) && /\$/.test(await page.textContent('#calc-total')), costo1);
  await page.click('#calc-metodo button:nth-child(2)'); await page.fill('#calc-pct', '200'); await page.waitForTimeout(600);
  const pr = (t) => Number(t.replace(/[^0-9,]/g, '').replace(',', '.'));
  ok('Recargo 200 % ≈ triple del costo', Math.abs(pr(await page.textContent('#calc-precio')) - 3 * pr(await page.textContent('#calc-costo'))) <= 2);
  await page.fill('#calc-probar', '1'); await page.waitForTimeout(500);
  ok('Probar un precio bajo avisa pérdida', (await page.textContent('#calc-probar-res')).startsWith('Perdés'));
  await page.click('#calc-nbobinas button:nth-child(2)'); await page.waitForTimeout(300);
  ok('Se pueden cargar 2 bobinas', await page.isVisible('#calc-b1-total'));
  ok('No hay botón para crear presupuesto', (await page.getByText('Crear presupuesto').count()) === 0);
  ok('La calculadora no guarda presupuestos', (await app(async () => (await window.__app.presupuestos.listar()).length)) === docsAntes);
  await page.click('#calc-limpiar'); await page.waitForTimeout(500);
  ok('Limpiar vuelve a empezar', (await page.inputValue('#calc-cantidad')) === '1');

  // 10. PC: menú lateral agrupado, sin barra inferior
  await page.setViewportSize({ width: 1280, height: 900 }); await ir('productos');
  ok('En la PC se ve el menú lateral y no la barra inferior', await page.isVisible('#lateral') && !(await page.isVisible('#nav-inferior')));
  ok('En la PC Productos es una tabla', await page.isVisible('.solo-pc table'));
} catch (e) {
  ok('La prueba terminó sin excepciones', false, e.message);
}
ok('Sin errores en la consola', !errores.length, errores.slice(0, 3).join(' | '));
const fallas = resultados.filter((r) => !r.c).length;
console.log(`\n${resultados.length - fallas}/${resultados.length} verificaciones OK`);
await browser.close(); srv.close();
process.exit(fallas ? 1 : 0);
