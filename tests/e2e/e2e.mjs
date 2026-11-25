// Prueba de extremo a extremo en Chromium real (Playwright). Requiere `npm run build` previo.
//   Por file://   :  node tests/e2e/e2e.mjs                      (todo salvo la carpeta de OneDrive)
//   Por localhost :  (cd dist && python3 -m http.server 8765) &
//                    BASE=http://127.0.0.1:8765/index.html node tests/e2e/e2e.mjs   (incluye la carpeta simulada)
// Motivo del doble modo: Chromium no ofrece el almacenamiento privado (OPFS) bajo file://, y se usa para simular la carpeta.
// Variable PW_MODULES: ruta de node_modules donde está instalado playwright.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire((process.env.PW_MODULES || '/home/claude/.npm-global/lib/node_modules') + '/');
const { chromium } = require('playwright');

const URL = process.env.BASE || new globalThis.URL('../../dist/index.html', import.meta.url).href;
const HTTP = URL.startsWith('http');
const OUT = path.join(process.env.TMPDIR || '/tmp', '3dgestion-e2e');
fs.mkdirSync(OUT, { recursive: true });

const resultados = [];
const ok = (n, c, d = '') => { resultados.push({ n, c: !!c, d }); console.log(`${c ? 'OK  ' : 'FALLA'} ${n}${d ? ' — ' + d : ''}`); };

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errores = [];
page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
page.on('pageerror', (e) => errores.push('pageerror: ' + e.message));
// Sustituye el selector de carpeta por el almacenamiento privado del origen (misma interfaz FileSystemDirectoryHandle).
await page.addInitScript(() => {
  window.showDirectoryPicker = async () => {
    const raiz = await navigator.storage.getDirectory();
    return raiz.getDirectoryHandle('onedrive-sim', { create: true });
  };
});

await page.goto(URL);
await page.waitForSelector('#app:not([hidden])');
ok('La app abre por file:// y muestra la interfaz', true);

// 1. Navegación
const enlaces = await page.$$eval('#menu a', (a) => a.map((x) => x.textContent.replace(/E\d$/, '').trim()));
ok('Menú con 15 secciones', enlaces.length === 15, enlaces.join(' | '));
for (const href of await page.$$eval('#menu a', (a) => a.map((x) => x.getAttribute('href')))) {
  await page.goto(URL + href);
  await page.waitForTimeout(150);
  const t = await page.textContent('#titulo-pagina');
  const hayContenido = (await page.textContent('#contenido')).trim().length > 20;
  if (!t || !hayContenido) ok(`Ruta ${href}`, false);
}
ok('Todas las rutas renderizan contenido', true);
for (const href of ['#/inicio', '#/configuracion', '#/importexport', '#/productos']) {
  await page.goto(URL + href); await page.waitForTimeout(200);
  const txt = await page.textContent('#contenido');
  if (/\bnull\b|undefined|\[object/.test(txt)) ok(`Sin texto basura en ${href}`, false, txt.slice(0, 80));
}
ok('Sin "null"/"undefined" visibles en las pantallas', true);

// 2. Configuración
await page.goto(URL + '#/configuracion');
await page.fill('#cfg-negocio-nombre', 'Taller Prueba');
await page.fill('#cfg-tarifas-kwhCentavos', '150,50');
await page.fill('#cfg-tarifas-manoObraHoraCentavos', '1.234,56');
await page.fill('#cfg-precios-margenObjetivoPct', '40');
await page.click('button[type=submit]');
await page.waitForSelector('.toast.ok');
ok('Guardar configuración válida', true);
await page.reload();
await page.waitForSelector('#cfg-negocio-nombre');
ok('La configuración persiste tras recargar', (await page.inputValue('#cfg-negocio-nombre')) === 'Taller Prueba' && (await page.inputValue('#cfg-tarifas-kwhCentavos')) === '150,50' && (await page.inputValue('#cfg-tarifas-manoObraHoraCentavos')) === '1234,56',
  `${await page.inputValue('#cfg-tarifas-kwhCentavos')} / ${await page.inputValue('#cfg-tarifas-manoObraHoraCentavos')}`);
ok('El nombre del negocio llega al menú', (await page.textContent('#marca-nombre')) === 'Taller Prueba');

await page.fill('#cfg-precios-margenObjetivoPct', '100');
await page.click('button[type=submit]');
await page.waitForSelector('.lista-errores');
ok('Margen 100 % se rechaza con mensaje', (await page.textContent('.lista-errores')).includes('menor que 100'));
await page.fill('#cfg-precios-margenObjetivoPct', 'abc');
await page.click('button[type=submit]');
await page.waitForSelector('.lista-errores');
ok('Texto no numérico se rechaza', (await page.textContent('.lista-errores')).includes('no es un número'));

// 3. Respaldo: exportar, rechazar inválido, restaurar
await page.goto(URL + '#/importexport');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Exportar respaldo')]);
const rutaRespaldo = path.join(OUT, dl.suggestedFilename());
await dl.saveAs(rutaRespaldo);
ok('Exportar respaldo descarga .3dgestion', rutaRespaldo.endsWith('.3dgestion') && fs.statSync(rutaRespaldo).size > 200, `${dl.suggestedFilename()} ${fs.statSync(rutaRespaldo).size} bytes`);

fs.writeFileSync(path.join(OUT, 'basura.3dgestion'), 'esto no es un zip');
await page.setInputFiles('#archivo-respaldo', path.join(OUT, 'basura.3dgestion'));
await page.waitForSelector('text=Archivo rechazado');
ok('Archivo inválido rechazado sin tocar datos', true);

// Alterar el respaldo (cambiar un byte del contenido) -> debe detectar alteración
const buf = Buffer.from(fs.readFileSync(rutaRespaldo));
const alterado = Buffer.from(buf); alterado[Math.floor(alterado.length / 2)] ^= 0xff;
fs.writeFileSync(path.join(OUT, 'alterado.3dgestion'), alterado);
await page.setInputFiles('#archivo-respaldo', path.join(OUT, 'alterado.3dgestion'));
await page.waitForTimeout(400);
ok('Respaldo alterado rechazado', (await page.textContent('#contenido')).includes('Archivo rechazado'));

// Cambiar config, luego restaurar el respaldo bueno y comprobar que vuelve el estado anterior
await page.goto(URL + '#/configuracion');
await page.fill('#cfg-negocio-nombre', 'Nombre Cambiado');
await page.click('button[type=submit]');
await page.waitForSelector('.toast.ok');
await page.goto(URL + '#/importexport');
await page.waitForSelector('#archivo-respaldo');
await page.setInputFiles('#archivo-respaldo', rutaRespaldo);
await page.waitForSelector('text=El respaldo es válido', { timeout: 6000 }).catch(async (e) => { console.log('DUMP:', (await page.textContent('#contenido')).replace(/\s+/g, ' ').slice(0, 1200)); console.log('ERRS:', errores.join(' || ')); throw e; });
ok('Respaldo válido muestra vista previa', true);
const [dlPrevio] = await Promise.all([page.waitForEvent('download'), (async () => {
  await page.click('text=Restaurar (reemplaza todo)');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog button.peligro');
})()]);
ok('Antes de restaurar se descarga copia de seguridad previa', dlPrevio.suggestedFilename().startsWith('antes-de-restaurar-'), dlPrevio.suggestedFilename());
await page.waitForSelector('.toast.ok >> text=restaurado');
await page.goto(URL + '#/configuracion');
await page.waitForSelector('#cfg-negocio-nombre');
ok('Restaurar devuelve exactamente el estado del respaldo', (await page.inputValue('#cfg-negocio-nombre')) === 'Taller Prueba');

// 4. Integridad
await page.goto(URL + '#/importexport');
await page.click('text=Revisar ahora');
await page.waitForSelector('.lista-ok');
ok('Revisión de integridad sin inconsistencias', true);


// 4b. Etapa 3A: productos, fotos, variantes, duplicar, respaldo con fotos, logotipo
{
  const sharp = require('sharp');
  const dirImg = path.join(OUT, 'img'); fs.mkdirSync(dirImg, { recursive: true });
  const grande = path.join(dirImg, 'grande.png');
  const mediana = path.join(dirImg, 'mediana.jpg');
  const logoPng = path.join(dirImg, 'logo.png');
  const texto = path.join(dirImg, 'no-es-imagen.png');
  const textoReal = path.join(dirImg, 'notas.txt');
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 60, b: 40 } } }).png().toFile(grande);
  await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 30, g: 90, b: 200 } } }).jpeg().toFile(mediana);
  await sharp({ create: { width: 300, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(logoPng);
  fs.writeFileSync(texto, 'esto no es una imagen');
  fs.writeFileSync(textoReal, 'notas');

  await page.goto(URL + '#/productos');
  await page.waitForSelector('text=Todavía no cargaste productos');
  ok('Productos: estado vacío explica cómo empezar', true);
  await page.click('text=Crear el primer producto');
  await page.waitForSelector('#prod-nombre');
  await page.fill('#prod-nombre', 'Maceta hexagonal');
  await page.fill('#prod-categoria', 'Hogar');
  await page.fill('#prod-precio', '4.500,00');
  await page.fill('#prod-peso', '125,5');
  await page.click('button[type=submit]');
  await page.waitForSelector('text=Producto PROD-0001');
  const prod = await page.evaluate(async () => (await window.__app.store.getAll('products'))[0]);
  ok('Crear producto: código automático, precio en centavos y peso en centigramos', prod.code === 'PROD-0001' && prod.precioComercialCentavos === 450000 && prod.pesoCg === 12550, `${prod.code} ${prod.precioComercialCentavos} ${prod.pesoCg}`);

  await page.setInputFiles('#subir-fotos', [grande, mediana, texto, textoReal]);
  await page.waitForFunction(() => document.querySelectorAll('.galeria .foto-item').length === 2, null, { timeout: 15000 });
  ok('Varias fotos: se cargan las válidas', true);
  const mensajes = await page.$$eval('.toast.error', (t) => t.map((x) => x.textContent).join('|'));
  ok('Un archivo que no es imagen se rechaza con mensaje', mensajes.includes('no es una imagen compatible'), mensajes);
  ok('Un archivo dañado con extensión de imagen se rechaza con mensaje', mensajes.includes('No se pudo leer'), mensajes);
  const imgsDb = await page.evaluate(async () => (await window.__app.store.getAll('productImages')).sort((a, b) => a.orden - b.orden));
  ok('La foto grande se redujo a 1600 px y pesa menos que el original', imgsDb[0].ancho === 1600 && imgsDb[0].alto === 1067 && imgsDb[0].bytes < fs.statSync(grande).size, `${imgsDb[0].ancho}x${imgsDb[0].alto} ${imgsDb[0].bytes} B (original ${fs.statSync(grande).size} B) ${imgsDb[0].mime}`);
  ok('La foto chica no se agranda', imgsDb[1].ancho === 500 && imgsDb[1].alto === 400, `${imgsDb[1].ancho}x${imgsDb[1].alto}`);
  const decodifican = await page.$$eval('.foto-grande', (els) => Promise.all(els.map((e) => (e.complete ? Promise.resolve(e.naturalWidth > 0) : new Promise((r) => { e.onload = () => r(e.naturalWidth > 0); e.onerror = () => r(false); })))));
  ok('Las fotos se ven (el navegador las decodifica)', decodifican.length === 2 && decodifican.every(Boolean));

  await page.click('button[aria-label="Mover foto 1 hacia atrás"]');
  await page.waitForFunction(() => document.querySelector('.foto-item .estado.ok') !== null);
  const orden2 = await page.evaluate(async () => (await window.__app.store.getAll('productImages')).sort((a, b) => a.orden - b.orden).map((i) => i.ancho));
  ok('Reordenar fotos cambia la principal', orden2[0] === 500 && orden2[1] === 1600, JSON.stringify(orden2));

  await page.fill('#var-color', 'Rojo'); await page.fill('#var-tamano', 'Grande');
  await page.click('button:has-text("Agregar variante")');
  await page.waitForSelector('table[aria-label=variantes] >> text=Rojo · Grande');
  await page.fill('#var-color', 'rojo'); await page.fill('#var-tamano', 'GRANDE');
  await page.click('button:has-text("Agregar variante")');
  await page.waitForSelector('#variantes .lista-errores');
  ok('Variantes: alta y rechazo de repetidas', (await page.textContent('#variantes .lista-errores')).includes('Ya existe una variante'));

  await page.click('button:has-text("Duplicar producto")');
  await page.waitForFunction(() => document.querySelector('#prod-nombre') && document.querySelector('#prod-nombre').value.includes('(copia)'));
  const copia = await page.evaluate(async () => {
    const a = window.__app; const ps = await a.store.getAll('products'); const c = ps.find((p) => p.nombre.includes('(copia)'));
    return { code: c.code, estado: c.estado, vars: (await a.store.getAll('productVariants')).filter((v) => v.productId === c.id).length, imgs: (await a.store.getAll('productImages')).filter((i) => i.productId === c.id).length, blobs: (await a.store.listBlobHashes()).length };
  });
  ok('Duplicar: copia inactiva con código nuevo, variantes y fotos (sin duplicar archivos)', copia.code === 'PROD-0002' && copia.estado === 'inactivo' && copia.vars === 1 && copia.imgs === 2 && copia.blobs === 2, JSON.stringify(copia));

  await page.goto(URL + '#/productos');
  await page.waitForSelector('table[aria-label=productos]');
  ok('Lista: 2 productos', (await page.$$('table[aria-label=productos] tbody tr')).length === 2);
  await page.fill('input[aria-label="Buscar en productos"]', 'copia');
  ok('Lista: la búsqueda filtra', (await page.$$('table[aria-label=productos] tbody tr')).length === 1);
  await page.fill('input[aria-label="Buscar en productos"]', '');
  await page.selectOption('select[aria-label="Estado"]', 'activo');
  ok('Lista: el filtro por estado funciona', (await page.$$('table[aria-label=productos] tbody tr')).length === 1);
  await page.click('button.orden:has-text("Código")'); await page.click('button.orden:has-text("Código")');
  ok('Lista: ordenar por columna marca aria-sort', (await page.getAttribute('th:has(button.orden:has-text("Código"))', 'aria-sort')) === 'descending');

  // Respaldo con fotos: exportar, borrar el duplicado, restaurar y comprobar que vuelve todo
  await page.goto(URL + '#/importexport');
  const [dlFotos] = await Promise.all([page.waitForEvent('download'), page.click('text=Exportar respaldo')]);
  const rutaFotos = path.join(OUT, 'con-fotos.3dgestion'); await dlFotos.saveAs(rutaFotos);
  await page.evaluate(async () => { const a = window.__app; const c = (await a.store.getAll('products')).find((p) => p.nombre.includes('(copia)')); await a.productos.eliminar(c.id); });
  await page.evaluate(async () => { const a = window.__app; for (const h of await a.store.listBlobHashes()) await a.store.removeBlob(h); });
  const antes = await page.evaluate(async () => ({ prods: (await window.__app.productos.listar()).length, blobs: (await window.__app.store.listBlobHashes()).length }));
  ok('Estado previo a restaurar: 1 producto y sin archivos de foto', antes.prods === 1 && antes.blobs === 0, JSON.stringify(antes));
  await page.waitForSelector('#archivo-respaldo');
  await page.setInputFiles('#archivo-respaldo', rutaFotos);
  await page.waitForSelector('text=El respaldo es válido');
  ok('La vista previa del respaldo indica las fotos incluidas', (await page.textContent('#contenido')).includes('Fotos incluidas: 2'));
  await Promise.all([page.waitForEvent('download'), (async () => { await page.click('text=Restaurar (reemplaza todo)'); await page.waitForSelector('dialog[open]'); await page.click('dialog button.peligro'); })()]);
  await page.waitForSelector('.toast.ok >> text=restaurado');
  await page.waitForFunction(async () => (await window.__app.productos.listar()).length === 2 && (await window.__app.store.listBlobHashes()).length === 2, null, { timeout: 8000 }).catch(() => {});
  const despues = await page.evaluate(async () => ({ prods: (await window.__app.productos.listar()).length, blobs: (await window.__app.store.listBlobHashes()).length }));
  ok('Restaurar recupera productos y los archivos de las fotos', despues.prods === 2 && despues.blobs === 2, JSON.stringify(despues));
  await page.goto(URL + '#/productos'); await page.waitForSelector('table[aria-label=productos]');
  await page.click('table[aria-label=productos] a:has-text("Maceta hexagonal")');
  await page.waitForSelector('.foto-grande');
  const vistas = await page.$$eval('.foto-grande', (els) => Promise.all(els.map((e) => (e.complete && e.naturalWidth > 0 ? true : new Promise((r) => { e.onload = () => r(e.naturalWidth > 0); e.onerror = () => r(false); })))));
  ok('Tras restaurar, las fotos se siguen viendo', vistas.length === 2 && vistas.every(Boolean));

  // Eliminar la copia (sin historial)
  await page.evaluate(() => { location.hash = '#/productos'; });
  await page.waitForSelector('table[aria-label=productos]');
  await page.click('table[aria-label=productos] a:has-text("(copia)")');
  await page.waitForSelector('button:has-text("Eliminar producto")');
  await page.click('button:has-text("Eliminar producto")');
  await page.waitForSelector('dialog[open]'); await page.click('dialog button.peligro');
  await page.waitForSelector('table[aria-label=productos]');
  ok('Eliminar un producto sin historial lo quita de la lista', (await page.$$('table[aria-label=productos] tbody tr')).length === 1);

  // Logotipo
  await page.goto(URL + '#/configuracion');
  await page.waitForSelector('#subir-logo');
  await page.setInputFiles('#subir-logo', logoPng);
  await page.waitForSelector('img.logo-vista');
  const logo = await page.evaluate(async () => { const c = await window.__app.settings.get(); const b = await window.__app.store.getBlob(c.negocio.logoHash); return { hash: c.negocio.logoHash, tipo: b && b.type }; });
  ok('Logotipo guardado como archivo (la configuración guarda solo la huella)', !!logo.hash && logo.hash.length === 64 && logo.tipo === 'image/webp', JSON.stringify(logo));
}

// 4c. Etapa 3C: inventario (bobinas, consumo, faltante con ajuste, reversión)
{
  await page.goto(URL + '#/inventario');
  await page.waitForSelector('text=Todavía no cargaste bobinas');
  ok('Inventario: estado vacío explica cómo empezar', true);
  await page.click('text=Cargar la primera bobina');
  await page.waitForSelector('#bob-marca');
  await page.click('button:has-text("Cargar bobina")');
  await page.waitForSelector('.lista-errores');
  ok('Inventario: marca, material, color y peso son obligatorios', /marca/i.test(await page.textContent('.lista-errores')));
  await page.fill('#bob-marca', 'Grilon3'); await page.fill('#bob-material', 'PLA'); await page.fill('#bob-color', 'Rojo');
  await page.fill('#bob-peso', '1000'); await page.fill('#bob-tara', '250'); await page.fill('#bob-costo', '25000');
  await page.click('button:has-text("Cargar bobina")');
  await page.waitForSelector('.saldo-grande');
  ok('Inventario: bobina creada con saldo inicial', (await page.textContent('.saldo-grande')).includes('1.000,00 g'), await page.textContent('.saldo-grande'));

  const consumir = async (gramos) => { await page.click('button:has-text("Registrar consumo")'); await page.waitForSelector('dialog[open]'); await page.fill('#dlg-g', gramos); await page.click('dialog button.primario'); };
  await consumir('300');
  await page.waitForFunction(() => document.querySelector('.saldo-grande')?.textContent.includes('700,00'));
  ok('Inventario: el consumo descuenta del saldo', true);

  await consumir('800');
  await page.waitForSelector('dialog[open] textarea');
  ok('Inventario: consumo mayor al saldo no se bloquea, pide ajuste con motivo', /Falta material/.test(await page.textContent('dialog[open]')));
  await page.click('dialog button.primario');
  ok('Inventario: el ajuste exige motivo', /Completá/.test(await page.textContent('dialog[open]')));
  await page.fill('dialog textarea', 'La bobina traía más material');
  await page.click('dialog button.primario');
  await page.waitForFunction(() => document.querySelector('.saldo-grande')?.textContent.trim().startsWith('0,00'));
  const estado = await page.textContent('section.tarjeta .estado');
  ok('Inventario: queda en cero y agotada, nunca negativa', /Agotada/.test(estado), estado);
  const filas = await page.$$('table[aria-label="movimientos de la bobina"] tbody tr');
  ok('Inventario: el libro muestra compra, consumo, ajuste y consumo', filas.length === 4, String(filas.length));

  await page.click('table[aria-label="movimientos de la bobina"] tbody tr:first-child button:has-text("Revertir")');
  await page.waitForSelector('dialog[open]'); await page.fill('#dlg-motivo', 'Impresión cancelada'); await page.click('dialog button.primario');
  await page.waitForFunction(() => document.querySelector('.saldo-grande')?.textContent.trim().startsWith('800,00'));
  ok('Inventario: la reversión devuelve el material y deja rastro', (await page.$$('table[aria-label="movimientos de la bobina"] tbody tr')).length === 5);

  const errs = await page.evaluate(async () => {
    const a = window.__app; const mv = await a.store.getAll('stockMovements'); const sp = await a.store.getAll('spools');
    const suma = mv.reduce((x, m) => x + m.cantidad, 0);
    return { suma, cache: sp[0].saldoCache, negativos: mv.filter((m) => m.saldoResultante < 0).length };
  });
  ok('Inventario: saldo = suma de movimientos, sin saldos negativos', errs.suma === errs.cache && errs.negativos === 0, JSON.stringify(errs));

  await page.goto(URL + '#/inventario');
  await page.waitForSelector('table[aria-label=bobinas]');
  ok('Inventario: la lista muestra la bobina y el resumen', (await page.$$('table[aria-label=bobinas] tbody tr')).length === 1 && /Valor del material/.test(await page.textContent('#contenido')));
}

// 4d. Etapa 3D: recetas versionadas y costo estimado
{
  await page.goto(URL + '#/recetas');
  await page.waitForSelector('text=Todavía no cargaste recetas');
  ok('Recetas: estado vacío explica cómo empezar', true);
  await page.click('text=Crear la primera receta');
  await page.waitForSelector('#ver-gramos');
  await page.click('button:has-text("Crear receta")');
  await page.waitForSelector('.lista-errores');
  ok('Recetas: exige gramos y tiempo de impresión', /gramos|impresión/i.test(await page.textContent('.lista-errores')));
  await page.fill('#ver-materialTipo', 'PLA'); await page.fill('#ver-color', 'Rojo');
  await page.fill('#ver-gramos', '100'); await page.fill('#ver-piezas', '4'); await page.fill('#ver-tImp', '120');
  await page.fill('#ver-tPrep', '15'); await page.fill('#ver-tMan', '3');
  await page.click('button:has-text("Crear receta")');
  await page.waitForSelector('#est-cantidad');
  ok('Recetas: se crea la receta con su versión 1', /Versión 1/.test(await page.textContent('#contenido')));

  await page.click('button:has-text("Agregar línea")');
  await page.waitForSelector('dialog[open]');
  await page.fill('#dlg-descripcion', 'Imán'); await page.fill('#dlg-cantidad', '2'); await page.fill('#dlg-costo', '50');
  await page.click('dialog button.primario');
  await page.waitForSelector('table[aria-label="líneas de costo"]');
  ok('Recetas: la línea de insumo se agrega', /Imán/.test(await page.textContent('table[aria-label="líneas de costo"]')));
  // Insumo del inventario: se elige en la línea, completa los datos y queda marcado como "descuenta stock"
  await page.evaluate(async () => { const a = window.__app; const i = await a.stock.crearInsumo({ nombre: 'Argolla e2e', unidad: 'u', costoUnitarioCentavos: 5000 }, crypto.randomUUID()); });
  await page.click('button:has-text("Agregar línea")'); await page.waitForSelector('dialog[open]');
  await page.selectOption('#dlg-supplyId', { label: 'Argolla e2e · stock 0 u' });
  ok('Receta: al elegir un insumo se completan descripción, unidad y costo', (await page.inputValue('#dlg-descripcion')) === 'Argolla e2e' && (await page.inputValue('#dlg-unidad')) === 'u' && /50/.test(await page.inputValue('#dlg-costo')), await page.inputValue('#dlg-costo'));
  await page.click('dialog button.primario');
  await page.waitForFunction(() => /descuenta stock/.test(document.querySelector('table[aria-label="líneas de costo"]')?.textContent || ''));
  ok('Receta: la línea vinculada a un insumo indica que descuenta stock', true);
  const fila = page.locator('table[aria-label="líneas de costo"] tr', { hasText: 'Argolla e2e' });
  await fila.locator('button:has-text("Quitar")').click(); await page.waitForSelector('dialog[open] button.peligro'); await page.click('dialog[open] button.peligro');
  await page.waitForFunction(() => !/Argolla e2e/.test(document.querySelector('table[aria-label="líneas de costo"]')?.textContent || ''));
  await page.evaluate(async () => { const a = window.__app; for (const i of await a.stock.listarInsumos()) if (i.nombre === 'Argolla e2e') await a.stock.eliminarInsumo(i.id); });

  await page.fill('#est-cantidad', '4');
  await page.click('button:has-text("Calcular")');
  await page.waitForSelector('#est-unitario');
  // 100 g × $25/g = $2.500 + imanes 2 × $50 × 4 = $400 + mano de obra (15 + 4×3 = 27 min a la tarifa de la prueba) = $3.455,55 → $863,89 c/u
  const unit = await page.textContent('#est-unitario');
  const avisos = await page.textContent('.lista-avisos');
  ok('Recetas: costo estimado con filamento de las bobinas e insumos', /863,89/.test(unit), unit);
  ok('Recetas: la estimación avisa lo que falta configurar', /Sin potencia|mano de obra/.test(avisos), avisos.slice(0, 80));

  // Una vez usada, la versión es inmutable
  const rid = await page.evaluate(async () => { const a = window.__app; const r = (await a.recetas.listar())[0]; await a.store.transaction(['productionJobs'], 'rw', (tx) => tx.add('productionJobs', { id: 'job-e2e', numero: 'T-E2E', recipeVersionId: r.versionVigenteId, estado: 'planificado', piezasPrevistas: 1, placas: 1, gramosPrevistosCg: 0, minutosPrevistos: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })); return r.id; });
  await page.goto(URL + '#/recetas/' + rid); await page.reload(); await page.waitForSelector('#est-cantidad');
  ok('Recetas: versión usada muestra el aviso y no se puede editar', /ya se usó/.test(await page.textContent('#contenido')) && (await page.$('#ver-gramos:disabled')) !== null && (await page.$('button:has-text("Guardar versión")')) === null);
  await page.click('button:has-text("Nueva versión a partir de la 1")');
  await page.waitForFunction(() => /Versión 2/.test(document.querySelector('#rec-version')?.selectedOptions[0]?.textContent || ''));
  await page.fill('#ver-gramos', '150');
  await page.click('button:has-text("Guardar versión")');
  await page.waitForFunction(() => document.querySelector('#ver-gramos')?.value === '150,00');
  const v1g = await page.evaluate(async () => (await window.__app.recetas.obtener((await window.__app.recetas.listar())[0].id)).versiones.map((v) => v.gramosPlacaCg));
  ok('Recetas: la versión nueva cambia y la usada conserva sus datos', v1g[0] === 10000 && v1g[1] === 15000, JSON.stringify(v1g));
  await page.goto(URL + '#/recetas'); await page.waitForSelector('table[aria-label=recetas]');
  ok('Recetas: la lista muestra la versión vigente', /v2 de 2/.test(await page.textContent('table[aria-label=recetas]')));
  ok('Recetas: la lista muestra el costo estimado por unidad', /Costo estimado por unidad/.test(await page.textContent('table[aria-label=recetas]')) && /\$\s?[\d.]+,\d{2}/.test(await page.textContent('table[aria-label=recetas] tbody')));
  const pidReceta = await page.evaluate(async () => (await window.__app.recetas.listar())[0].producto.id);
  await page.goto(URL + '#/productos/' + pidReceta); await page.waitForSelector('#prod-auto'); await page.click('summary:has-text("Ver el cálculo")'); await page.waitForSelector('#op-sugerido');
  ok('Productos: la ficha muestra costo y precio sugerido según la receta', /\d/.test(await page.textContent('#op-costo')) && /\d/.test(await page.textContent('#op-sugerido')));
  await page.goto(URL + '#/productos'); await page.waitForSelector('table[aria-label=productos]');
  ok('Productos: la lista ya no cuenta variantes y ofrece el desplegable de opciones', !/Variantes/.test(await page.textContent('table[aria-label=productos] thead')) && (await page.$('table[aria-label=productos] select.sel-opcion')) !== null);
}

// 4e. Etapa 3E: máquinas, mantenimiento y trabajos de impresión
{
  await page.goto(URL + '#/maquinas');
  await page.waitForSelector('text=Todavía no cargaste máquinas');
  ok('Máquinas: estado vacío explica cómo empezar', true);
  await page.click('text=Cargar la primera máquina');
  await page.waitForSelector('#maq-nombre');
  await page.fill('#maq-nombre', 'A1'); await page.fill('#maq-marca', 'Bambu Lab'); await page.fill('#maq-potencia', '150'); await page.fill('#maq-tarifa', '300');
  await page.click('button:has-text("Crear máquina")');
  await page.waitForSelector('button:has-text("Registrar mantenimiento")');
  ok('Máquinas: se crea con código automático y queda operativa', /M-01/.test(await page.textContent('#contenido')) && /Operativa/.test(await page.textContent('#contenido')));
  await page.click('button:has-text("Registrar mantenimiento")');
  await page.waitForSelector('dialog[open]');
  await page.fill('#dlg-descripcion', 'Lubricación de ejes'); await page.click('dialog button.primario');
  await page.waitForSelector('table[aria-label=mantenimientos]');
  ok('Máquinas: el mantenimiento queda registrado', /Lubricación/.test(await page.textContent('table[aria-label=mantenimientos]')));

  await page.goto(URL + '#/trabajos');
  await page.waitForSelector('#tablero-trabajos');
  ok('Trabajos: abre en el tablero por estado', /Planificados/.test(await page.textContent('#tablero-trabajos')));
  await page.click('button[data-vista=maquinas]'); await page.waitForSelector('table[aria-label="trabajos por máquina"]');
  ok('Trabajos: la vista por máquina lista las máquinas', /Libre|Ahora/.test(await page.textContent('table[aria-label="trabajos por máquina"]')));
  await page.click('button[data-vista=lista]'); await page.waitForSelector('table[aria-label=trabajos]');
  ok('Trabajos: la lista aparece (con el trabajo simulado de la prueba de recetas)', /T-E2E/.test(await page.textContent('table[aria-label=trabajos]')));
  await page.click('a:has-text("Planificar trabajo")');
  await page.waitForSelector('#trab-piezas');
  await page.fill('#trab-piezas', '8');
  await page.selectOption('#trab-maquina', { index: 1 });
  ok('Trabajos: muestra lo previsto antes de planificar', /2 placas.*300,00 g/.test(await page.textContent('#contenido')), (await page.textContent('#contenido')).slice(-140));
  await page.click('button:has-text("Planificar")');
  await page.waitForSelector('button:has-text("Iniciar")');
  ok('Trabajos: queda planificado con número', /T-0001/.test(await page.textContent('#contenido')));
  const saldo = () => page.evaluate(async () => (await window.__app.store.getAll('spools'))[0].saldoCache);
  const antes = await saldo();
  await page.click('button:has-text("Iniciar")');
  await page.waitForSelector('button:has-text("Cerrar trabajo")');
  ok('Trabajos: iniciar NO descuenta material', (await saldo()) === antes, `${antes}`);

  await page.click('button:has-text("Cerrar trabajo")');
  await page.waitForSelector('dialog[open] #dlg-min');
  await page.fill('#dlg-min', '240');
  await page.click('dialog button.primario');
  await page.waitForSelector('table[aria-label="consumos del trabajo"]');
  ok('Trabajos: cerrar descuenta el consumo real de la bobina', (await saldo()) === antes - 30000, `${antes} → ${await saldo()}`);
  ok('Trabajos: el cierre muestra consumo y costo real', /8\.790,30/.test(await page.textContent('#costo-real-total')), await page.textContent('#costo-real-total'));

  // Segundo trabajo con faltante (saldo 500 g, consumo 600 g): exige ajuste y no bloquea
  await page.goto(URL + '#/trabajos/nuevo'); await page.waitForSelector('#trab-piezas');
  await page.fill('#trab-piezas', '8'); await page.selectOption('#trab-maquina', { index: 1 });
  await page.click('button:has-text("Planificar")'); await page.waitForSelector('button:has-text("Iniciar")');
  await page.click('button:has-text("Iniciar")'); await page.waitForSelector('button:has-text("Cerrar trabajo")');
  await page.click('button:has-text("Cerrar trabajo")'); await page.waitForSelector('dialog[open] #dlg-g1');
  await page.fill('#dlg-g1', '600'); await page.fill('#dlg-min', '240');
  await page.click('dialog button.primario');
  await page.waitForSelector('dialog[open] textarea');
  ok('Trabajos: consumo mayor al saldo pide ajuste con motivo (no se bloquea)', /Falta material/.test(await page.textContent('dialog[open]')) && /faltan 100,00 g/.test(await page.textContent('dialog[open]')));
  ok('Trabajos: nada se descontó mientras falta el ajuste', (await saldo()) === antes - 30000);
  await page.fill('dialog textarea', 'La bobina traía más material');
  await page.click('dialog button.primario');
  await page.waitForSelector('table[aria-label="consumos del trabajo"]');
  ok('Trabajos: con el ajuste se cierra y la bobina queda en cero', (await saldo()) === 0 && /La bobina traía más material/.test(await page.textContent('table[aria-label="consumos del trabajo"]')), `${await saldo()}`);
  const cons = await page.evaluate(async () => { const a = window.__app; const mv = await a.store.getAll('stockMovements'); return { neg: mv.filter((m) => m.saldoResultante < 0).length, refs: mv.filter((m) => m.refTipo === 'trabajo' && m.itemTipo === 'bobina').length }; });
  ok('Trabajos: los movimientos del cierre referencian el trabajo y no hay saldos negativos', cons.neg === 0 && cons.refs === 3, JSON.stringify(cons));

  await page.goto(URL + '#/maquinas'); await page.waitForSelector('table[aria-label="máquinas"]');
  ok('Máquinas: el uso acumulado sale de los trabajos cerrados', /8 h 00 min/.test(await page.textContent('table[aria-label="máquinas"]')), await page.textContent('table[aria-label="máquinas"]'));
}

// 4f. Etapa 4: cotizador, equivalentes, escalas, emisión, bajo costo, PDF
{
  await page.goto(URL + '#/presupuestos');
  await page.waitForSelector('text=Crear el primer presupuesto');
  ok('Presupuestos: estado vacío explica cómo empezar', true);
  await page.click('text=Crear el primer presupuesto');
  await page.waitForSelector('#pre-cliente');
  ok('Presupuestos: se crea un borrador numerado P-0001', /P-0001/.test(await page.textContent('#contenido')));
  await page.fill('#pre-cliente', 'Ana Pérez'); await page.fill('#pre-plazo', '7 días hábiles');
  await page.click('button:has-text("Guardar datos")'); await page.waitForTimeout(300);
  await page.click('text=Agregar ítem');
  await page.waitForSelector('#it-descripcion');
  ok('Cotizador: hay selector de bobina y de impresora', (await page.$('#it-bobina')) !== null && (await page.$('#it-maquina')) !== null);
  if ((await page.$$('#it-maquina option')).length > 1) {
    await page.selectOption('#it-maquina', { index: 1 });
    ok('Cotizador: elegir impresora copia sus datos y lo avisa', /Tomado de /.test(await page.textContent('#it-maq-ayuda')), await page.textContent('#it-maq-ayuda'));
  }
  await page.fill('#it-descripcion', 'Maceta grande'); await page.fill('#it-cantidad', '1');
  await page.fill('#it-kg', '25000'); await page.fill('#it-gramos', '100'); await page.fill('#it-piezas', '1'); await page.fill('#it-tImp', '60');
  await page.fill('#it-potencia', '0'); await page.fill('#it-tPrep', '0'); await page.fill('#it-tMan', '0'); await page.fill('#it-usoHora', '0');
  await page.fill('#it-margen', '40');
  await page.waitForTimeout(700);
  const vp = await page.textContent('#vista-previa');
  ok('Cotizador: la vista previa muestra margen y recargo equivalentes', /40,00 %/.test(await page.textContent('#equivalentes')) && /66,67 %/.test(await page.textContent('#equivalentes')), await page.textContent('#equivalentes'));
  ok('Cotizador: precio = costo ÷ (1 − margen)', /4\.166,67/.test(vp), vp.slice(0, 200));
  ok('Cotizador: aparece la tarjeta de disponibilidad con un estado', /Alcanza|Falta|Sin datos/.test(await page.textContent('#disponibilidad-item')), await page.textContent('#disponibilidad-item'));
  await page.selectOption('#it-metodo', 'recargo'); await page.fill('#it-recargo', '40'); await page.waitForTimeout(700);
  ok('Cotizador: con recargo 40 % el precio es costo × 1,4', /3\.500,00/.test(await page.textContent('#vista-previa')));
  await page.selectOption('#it-metodo', 'manual'); await page.fill('#it-manual', '1000'); await page.waitForTimeout(700);
  ok('Cotizador: precio bajo el costo muestra advertencia', await page.isVisible('#aviso-bajo-costo'));
  await page.click('button:has-text("Guardar ítem")');
  await page.waitForSelector('#total-presupuesto');
  ok('Presupuesto: el total del borrador refleja el ítem', /1\.000,00/.test(await page.textContent('#total-presupuesto')), await page.textContent('#total-presupuesto'));
  ok('Presupuesto: muestra la disponibilidad de materiales y la columna Stock', (await page.$('#disponibilidad-presupuesto')) !== null && /Stock/.test(await page.textContent('#contenido table')));
  // Emitir con bajo costo exige confirmación explícita
  await page.click('#contenido button:has-text("Emitir presupuesto")');
  await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button:has-text("Emitir presupuesto")');
  await page.waitForSelector('dialog[open] button:has-text("Emitir con pérdida")');
  ok('Emitir bajo costo: pide confirmación explícita', /por debajo del costo/i.test(await page.textContent('dialog[open]')));
  await page.click('dialog[open] button:has-text("Emitir con pérdida")');
  await page.waitForSelector('button:has-text("Descargar comprobante PDF")');
  const em = await page.evaluate(async () => { const a = window.__app; const q = (await a.store.getAll('quotes'))[0]; const s = await a.store.getAll('settingsSnapshots'); return { estado: q.estado, snap: s.length, valida: q.validaHasta, conf: s[0]?.confirmoBajoCosto }; });
  ok('Emitir: queda enviado, con instantánea y vigencia', em.estado === 'enviado' && em.snap === 1 && !!em.valida && em.conf === true, JSON.stringify(em));
  ok('Emitido: ya no se puede editar (campos deshabilitados)', await page.isDisabled('#pre-cliente'));
  const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Descargar comprobante PDF")')]);
  const ruta = path.join(OUT, 'P-0001.pdf'); await descarga.saveAs(ruta);
  const cab = fs.readFileSync(ruta).subarray(0, 4).toString();
  ok('PDF: se descarga el comprobante P-0001.pdf', cab === '%PDF' && descarga.suggestedFilename() === 'P-0001.pdf', descarga.suggestedFilename());
  // Escalas
  await page.goto(URL + '#/presupuestos'); await page.waitForSelector('summary:has-text("Escalas por cantidad")');
  await page.click('summary:has-text("Escalas por cantidad")');
  await page.click('button:has-text("Agregar escala")'); await page.waitForSelector('dialog[open]');
  const campos = await page.$$eval('dialog[open] input, dialog[open] select', (e) => e.map((x) => x.id));
  ok('Escalas: el formulario se abre con sus campos', campos.length >= 2, campos.join(','));
  await page.keyboard.press('Escape');
  // Duplicar
  await page.click('table a:has-text("P-0001")'); await page.waitForSelector('button:has-text("Duplicar")');
  await page.click('button:has-text("Duplicar")');
  await page.waitForFunction(() => /P-0002/.test(document.querySelector('#contenido')?.textContent || ''));
  ok('Duplicar: crea el borrador P-0002', true);
}

// 4g. Etapa 5: insumos, productos terminados, clientes, conversión a pedido, pagos, entrega y rentabilidad
{
  // Insumos
  await page.goto(URL + '#/inventario/insumos');
  await page.waitForSelector('text=Todavía no cargaste insumos');
  ok('Insumos: estado vacío explica qué son', true);
  await page.click('text=Cargar el primer insumo'); await page.waitForSelector('#dlg-nombre');
  await page.fill('#dlg-nombre', 'Imán 6mm'); await page.fill('#dlg-costo', '50'); await page.fill('#dlg-minimo', '5');
  await page.click('dialog[open] button.primario'); await page.waitForSelector('table[aria-label=insumos]');
  await page.click('table[aria-label=insumos] button:has-text("Compra")'); await page.waitForSelector('#dlg-cant');
  await page.fill('#dlg-cant', '10'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /10/.test(document.querySelector('table[aria-label=insumos] tbody')?.textContent || ''));
  await page.click('table[aria-label=insumos] button:has-text("Consumo")'); await page.waitForSelector('#dlg-cant');
  await page.fill('#dlg-cant', '12'); await page.click('dialog[open] button.primario');
  await page.waitForSelector('text=Falta stock registrado');
  ok('Insumos: consumir más del saldo pide un ajuste con motivo', true);
  await page.fill('#dlg-motivo', 'Había más en el taller'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Bajo/.test(document.querySelector('table[aria-label=insumos] tbody')?.textContent || ''));
  const movIns = await page.evaluate(async () => { const a = window.__app; const s = (await a.store.getAll('supplies'))[0]; const m = (await a.store.getAll('stockMovements')).filter((x) => x.itemTipo === 'insumo'); return { saldo: s.stockMilli, tipos: m.map((x) => x.tipo).sort() }; });
  ok('Insumos: ajuste + consumo en el libro y saldo en 0', movIns.saldo === 0 && movIns.tipos.join() === 'ajuste_inventario,compra,consumo_produccion', JSON.stringify(movIns));

  // Terminados (los trabajos cerrados de la Etapa 3 ya ingresaron piezas)
  await page.goto(URL + '#/inventario/terminados');
  await page.waitForSelector('table[aria-label="productos terminados"]');
  ok('Terminados: las piezas buenas de los trabajos cerrados ingresaron al stock', /\d/.test(await page.textContent('table[aria-label="productos terminados"] tbody')), (await page.textContent('table[aria-label="productos terminados"] tbody')).slice(0, 120));

  // Clientes
  await page.goto(URL + '#/clientes'); await page.waitForSelector('text=Todavía no cargaste clientes');
  await page.click('text=Cargar el primer cliente'); await page.waitForSelector('#cli-nombre');
  await page.fill('#cli-nombre', 'Ana Pérez'); await page.fill('#cli-telefono', '11 5555-1234');
  await page.click('button:has-text("Crear cliente")'); await page.waitForSelector('text=C-0001');
  ok('Clientes: se crea con código C-0001', true);

  // Presupuesto → pedido
  await page.goto(URL + '#/presupuestos'); await page.click('table a:has-text("P-0001")');
  await page.waitForSelector('#convertir-pedido');
  await page.click('#convertir-pedido'); await page.waitForSelector('#dlg-cliente');
  ok('Convertir: preselecciona el cliente existente parecido', /Ana/.test(await page.$eval('#dlg-cliente', (s) => s.options[s.selectedIndex].textContent)));
  await page.click('dialog[open] button.primario');
  await page.waitForSelector('#total-pedido');
  ok('Pedido: nace "Presupuestado" con el total congelado del presupuesto', /Presupuestado/.test(await page.textContent('#contenido')) && /1\.000,00/.test(await page.textContent('#total-pedido')));
  const pedUrl = page.url();
  await page.goto(URL + '#/presupuestos'); await page.click('table a:has-text("P-0001")'); await page.waitForSelector('text=Ver el pedido');
  ok('Presupuesto: queda Aceptado y enlaza al pedido', /Aceptado/.test(await page.textContent('#contenido')) && !(await page.$('#convertir-pedido')));
  await page.goto(pedUrl); await page.reload(); await page.waitForSelector('#total-pedido');

  // Confirmar y cobrar
  await page.click('button:has-text("→ Confirmado")'); await page.waitForSelector('text=Registrar cobro');
  await page.click('#registrar-cobro'); await page.waitForSelector('#dlg-importe');
  await page.fill('#dlg-importe', '300'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Saldo pendiente: \$ 700,00/.test(document.querySelector('#saldo-pedido')?.textContent || '')).catch(async (e) => { console.log('ERRS:', errores.join(' || ')); console.log((await page.textContent('#contenido')).replace(/\s+/g, ' ').slice(0, 600)); throw e; });
  ok('Pagos: cobro parcial deja saldo $ 700,00', true);
  await page.click('#registrar-cobro'); await page.waitForSelector('#dlg-importe');
  await page.fill('#dlg-importe', '2000'); await page.click('dialog[open] button.primario');
  await page.waitForSelector('text=El cobro supera el saldo');
  ok('Pagos: cobrar de más pide confirmación explícita', true);
  await page.click('dialog[open] button:has-text("Registrar igualmente")');
  await page.waitForFunction(() => /Saldo pendiente: -\$ 1\.300,00/.test(document.querySelector('#saldo-pedido')?.textContent || ''));
  await page.click('button:has-text("Registrar reembolso")'); await page.waitForSelector('#dlg-importe');
  await page.fill('#dlg-importe', '1300'); await page.fill('#dlg-obs', 'Devolución del sobrepago'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Saldo pendiente: \$ 0,00/.test(document.querySelector('#saldo-pedido')?.textContent || ''));
  ok('Pagos: el reembolso deja el saldo en cero y queda trazado', (await page.$$('table[aria-label=pagos] tbody tr')).length === 3);
  const pagoOriginal = await page.evaluate(async () => (await window.__app.store.getAll('payments')).map((p) => `${p.tipo}:${p.importeCentavos}`).sort().join());
  ok('Pagos: los registros son inmutables y separados', pagoOriginal === 'cobro:200000,cobro:30000,reembolso:130000', pagoOriginal);

  // Estados y entrega
  for (const e of ['En producción', 'Control de calidad', 'Terminado']) { await page.click(`button:has-text("→ ${e}")`); await page.waitForFunction((t) => new RegExp(`estado[^>]*>${t}`).test(document.querySelector('#contenido').innerHTML), e); }
  ok('Pedido: recorre los estados en orden válido', true);
  await page.click('button:has-text("Registrar entrega")'); await page.waitForSelector('dialog[open]');
  await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Entregado/.test(document.querySelector('#contenido')?.textContent || '') && !document.querySelector('button.peligro'));
  ok('Entrega: el pedido queda Entregado y ya no se puede cancelar', true);
  { // Etapa 7+: recibo PDF y devolución
    const [dr] = await Promise.all([page.waitForEvent('download'), page.click('button[aria-label^="Recibo PDF de R-"]')]);
    const rutaR = path.join(OUT, 'recibo.pdf'); await dr.saveAs(rutaR);
    ok('Recibo: descarga un PDF numerado', fs.readFileSync(rutaR).subarray(0, 4).toString() === '%PDF' && /^R-\d{4}\.pdf$/.test(dr.suggestedFilename()), dr.suggestedFilename());
    await page.click('#registrar-devolucion'); await page.waitForSelector('dialog[open] input[id^="dlg-d_"]');
    await page.fill('dialog[open] input[id^="dlg-d_"]', '1'); await page.fill('dialog[open] textarea', 'Color distinto al pedido');
    await page.click('dialog[open] button.primario');
    await page.waitForFunction(() => /DEVOLUCIÓN/.test(document.querySelector('#contenido')?.textContent || ''));
    ok('Devolución: queda registrada en las entregas del pedido', true);
  }
  ok('Rentabilidad: sin trabajos cerrados se rotula como estimada', /Ganancia estimada \(faltan costos reales\)/.test(await page.textContent('#etiqueta-ganancia')), await page.textContent('#etiqueta-ganancia'));

  await page.screenshot({ path: path.join(OUT, 'pedido.png'), fullPage: true });
  // Pedido manual con producto: reserva de stock
  await page.goto(URL + '#/pedidos/nuevo'); await page.waitForSelector('#ped-cliente');
  await page.selectOption('#ped-cliente', { index: 1 }); await page.click('button:has-text("Crear pedido")');
  await page.waitForSelector('#agregar-item'); await page.click('#agregar-item'); await page.waitForSelector('#dlg-producto');
  await page.selectOption('#dlg-producto', { index: 1 }); await page.fill('#dlg-descripcion', 'Pieza de stock'); await page.fill('#dlg-cantidad', '1'); await page.fill('#dlg-precio', '100');
  await page.click('dialog[open] button.primario'); await page.waitForSelector('table[aria-label="ítems del pedido"]');
  await page.click('button:has-text("→ Confirmado")'); await page.waitForSelector('button:has-text("Reservar stock disponible")');
  const reservas = await page.evaluate(async () => (await window.__app.store.getAll('reservations')).filter((r) => r.estado === 'activa').length);
  ok('Pedido manual: al confirmar reserva el stock de terminados', reservas >= 1, `reservas activas=${reservas}`);
  await page.click('button:has-text("Cancelar pedido")'); await page.waitForSelector('#dlg-motivo');
  await page.fill('#dlg-motivo', 'Prueba'); await page.click('dialog[open] button[type=submit]');
  await page.waitForFunction(() => /Cancelado: Prueba/.test(document.querySelector('#contenido')?.textContent || ''));
  const libres = await page.evaluate(async () => (await window.__app.store.getAll('reservations')).filter((r) => r.estado === 'activa').length);
  ok('Pedido cancelado: las reservas se liberan', libres === 0, `reservas activas=${libres}`);
}

// 4h. Etapa 6: catálogo en PDF y estadísticas
{
  await page.goto(URL + '#/catalogo'); await page.waitForSelector('#nuevo-catalogo');
  await page.click('#nuevo-catalogo'); await page.waitForSelector('#descargar-catalogo');
  await page.fill('#cat-titulo', 'Catálogo Primavera'); await page.fill('#cat-subtitulo', 'Colección 2026');
  await page.waitForSelector('#resumen-catalogo');
  const resumen = await page.textContent('#resumen-catalogo');
  const nProd = await page.evaluate(async () => (await window.__app.productos.listar()).filter((p) => p.estado === 'activo').length);
  ok('Catálogo: la vista previa cuenta los productos activos', new RegExp(`^${nProd} productos`).test(resumen), `${resumen} / activos=${nProd}`);
  const [pdfCat] = await Promise.all([page.waitForEvent('download'), page.click('#descargar-catalogo')]);
  const rutaCat = path.join(OUT, 'catalogo.pdf'); await pdfCat.saveAs(rutaCat);
  ok('Catálogo: descarga un PDF válido', fs.readFileSync(rutaCat).subarray(0, 4).toString() === '%PDF' && /\.pdf$/.test(pdfCat.suggestedFilename()), pdfCat.suggestedFilename());
  await page.click('#cat-o-mostrarPrecios'); await page.waitForTimeout(300);
  ok('Catálogo: ocultar precios se refleja en la vista previa', !/\$ \d/.test(await page.textContent('#vista-catalogo')));
  await page.click('#guardar-catalogo'); await page.waitForFunction(() => /#\/catalogo\/[0-9a-f-]{8,}/.test(location.hash));
  await page.goto(URL + '#/catalogo'); await page.reload(); await page.waitForSelector('a:has-text("Catálogo general")');
  ok('Catálogo: la configuración queda guardada', true);

  await page.goto(URL + '#/estadisticas'); await page.waitForSelector('#ind-ventas');
  await page.selectOption('#est-periodo', 'todo'); await page.waitForTimeout(400);
  const ventasTxt = await page.textContent('#ind-ventas');
  ok('Estadísticas: ventas confirmadas del historial', /\$ 1\.000,00/.test(ventasTxt) && /1 pedido/.test(ventasTxt), ventasTxt);
  const cobradoTxt = await page.textContent('#ind-cobrado');
  ok('Estadísticas: cobrado neto separado de ventas (cobro − reembolso)', /\$ 1\.000,00/.test(cobradoTxt) && /reembolsos \$ 1\.300,00/.test(cobradoTxt), cobradoTxt);
  await page.click('#ind-ventas button.enlace'); await page.waitForSelector('#detalle-indicador');
  ok('Estadísticas: el detalle enlaza al pedido de origen', (await page.getAttribute('#detalle-indicador a', 'href')).startsWith('#/pedidos/'));
  const [xl] = await Promise.all([page.waitForEvent('download'), page.click('#exportar-excel')]);
  const rutaXl = path.join(OUT, 'estadisticas.xlsx'); await xl.saveAs(rutaXl);
  ok('Estadísticas: exporta un .xlsx (ZIP) con las hojas', fs.readFileSync(rutaXl).subarray(0, 2).toString() === 'PK' && /\.xlsx$/.test(xl.suggestedFilename()), xl.suggestedFilename());
  await page.screenshot({ path: path.join(OUT, 'estadisticas.png'), fullPage: true });
}

// 4j. Importar / exportar tablas e imágenes sin uso
{
  await page.goto(URL + '#/importexport'); await page.reload(); await page.waitForSelector('#imp-archivo');
  await page.selectOption('#imp-modulo', 'clientes');
  await page.setInputFiles('#imp-archivo', { name: 'clientes.csv', mimeType: 'text/csv', buffer: Buffer.from('Nombre;Teléfono\nLuis Gómez;11 4444-0000\nAna Pérez;\n;1\n', 'utf8') });
  await page.click('#imp-revisar'); await page.waitForSelector('#imp-confirmar');
  const txt = await page.textContent('#tarjeta-importar');
  ok('Importar: la vista previa cuenta nuevos, existentes y errores', /3 filas/.test(txt) && /1 nuevas, 1 ya existentes, 1 con errores/.test(txt), txt.slice(0, 200));
  await page.click('#imp-confirmar'); await page.waitForSelector('dialog[open]'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Importación terminada/.test(document.querySelector('#tarjeta-importar')?.textContent || ''));
  const cl = await page.evaluate(async () => (await window.__app.clientes.listar()).map((c) => c.nombre));
  ok('Importar: se creó el cliente nuevo y se omitió el existente', cl.includes('Luis Gómez') && cl.filter((n) => /Ana/.test(n)).length === 1, cl.join());
  await page.selectOption('#imp-modulo', 'bobinas');
  await page.setInputFiles('#imp-archivo', { name: 'bobinas.csv', mimeType: 'text/csv', buffer: Buffer.from('Marca;Material;Color;Peso neto inicial (g);Costo de compra ($);Saldo actual (g) (solo altas)\nGrilon3;PLA;Rojo Importado;1000;22000;400\n', 'utf8') });
  await page.click('#imp-revisar'); await page.waitForSelector('#imp-confirmar');
  await page.click('#imp-confirmar'); await page.waitForSelector('dialog[open]'); await page.click('dialog[open] button.primario');
  await page.waitForFunction(() => /Importación terminada/.test(document.querySelector('#tarjeta-importar')?.textContent || ''));
  const bob = await page.evaluate(async () => (await window.__app.store.getAll('spools')).find((b) => b.color === 'Rojo Importado'));
  ok('Importar bobinas: se crea con el saldo indicado', !!bob && bob.pesoInicialCg === 100000 && bob.saldoCache === 40000, JSON.stringify(bob && [bob.pesoInicialCg, bob.saldoCache]));
  const [dp] = await Promise.all([page.waitForEvent('download'), page.click('button[aria-label="Plantilla de Productos"]')]);
  const rutaP = path.join(OUT, 'plantilla_productos.xlsx'); await dp.saveAs(rutaP);
  ok('Exportar: la plantilla de productos es un .xlsx', fs.readFileSync(rutaP).subarray(0, 2).toString() === 'PK', dp.suggestedFilename());
  ok('Imágenes sin uso: la tarjeta informa el estado', /im[aá]genes? sin uso|archivos? sin uso/i.test(await page.textContent('#imagenes-huerfanas')), await page.textContent('#imagenes-huerfanas'));
}

// 4j2. Simulador del circuito de venta: corre todo en una base temporal y no toca los datos reales
{
  const cuentas = () => page.evaluate(async () => { const a = window.__app; const o = {}; for (const c of ['products', 'orders', 'quotes', 'spools', 'stockMovements', 'payments', 'productionJobs', 'customers', 'supplies', 'auditLog']) o[c] = (await a.store.getAll(c)).length; return o; });
  const antes = await cuentas();
  await page.goto(URL + '#/simulador'); await page.waitForSelector('#sim-empezar');
  ok('Simulador: avisa que no se guarda nada', /no se guarda nada/i.test(await page.textContent('#sim-aviso')));
  await page.fill('#sim-cantidad', '12'); await page.click('#sim-empezar'); await page.waitForSelector('#sim-ejecutar');
  for (let i = 0; i < 10; i++) { await page.click('#sim-ejecutar'); await page.waitForFunction((n) => document.querySelectorAll('.sim-hecho').length === n, i + 1); }
  await page.waitForSelector('#sim-fin');
  const est = await page.textContent('#sim-estado');
  ok('Simulador: recorre los 10 pasos y termina con el pedido entregado y cobrado', /entregado/.test(est) && /Saldo por cobrar\s*\$?\s*0,00/.test(est), est.replace(/\s+/g, ' ').slice(0, 400));
  ok('Simulador: el indicador de disponibilidad aparece en el paso del presupuesto', /Alcanza/.test(await page.textContent('.sim-disp')));
  const despues = await cuentas();
  ok('Simulador: no modificó ningún dato real', JSON.stringify(antes) === JSON.stringify(despues), JSON.stringify([antes, despues]));
  await page.click('#sim-reiniciar'); await page.waitForSelector('#sim-empezar');
  await page.fill('#sim-cantidad', '20'); await page.fill('#sim-precio', '900'); await page.click('#sim-empezar'); await page.waitForSelector('#sim-ejecutar');
  ok('Simulador: indica el precio pactado en el encabezado', /900 c\/u \(precio pactado\)/.test(await page.textContent('#sim-progreso')), await page.textContent('#sim-progreso'));
  for (let i = 0; i < 10; i++) { await page.click('#sim-ejecutar'); await page.waitForFunction((n) => document.querySelectorAll('.sim-hecho').length === n, i + 1); }
  ok('Simulador: con precio pactado el pedido vale 20 × 900', /18\.000,00/.test(await page.textContent('#sim-estado')) , (await page.textContent('#sim-estado')).slice(0, 300));
  ok('Simulador: sigue sin modificar datos reales', JSON.stringify(antes) === JSON.stringify(await cuentas()));
  await page.click('#sim-reiniciar'); await page.waitForSelector('#sim-empezar');
}

// 4j3. Registrar consumo (atajo que crea y cierra un trabajo) y botón "+" del celular
{
  let spoolId = null;
  const estado = () => page.evaluate(async (sid) => { const a = window.__app; const todas = await a.inventario.listarBobinas({ incluirDescartadas: false }); const b = todas.find((x) => x.id === sid) || todas.find((x) => (x.saldoCache ?? 0) > 1250) || todas[0]; const m = (await a.maquinas.listar())[0]; const t = await a.trabajos.listar(); return { saldo: b.saldoCache, minutos: m.minutosAcumulados ?? null, trabajos: t.length, productos: (await a.productos.listar()).length, id: b.id }; }, spoolId);
  const antes = await estado(); spoolId = antes.id;
  await page.goto(URL + '#/consumo'); await page.waitForSelector('#con-origen');
  await page.selectOption('#con-origen', 'sin');
  ok('Consumo: sin producto solo permite falla o prueba', JSON.stringify(await page.$$eval('#con-resultado option', (o) => o.map((x) => x.value))) === '["falla","prueba"]');
  await page.selectOption('#con-resultado', 'prueba');
  await page.selectOption('#con-maquina', { index: 1 });
  await page.fill('#con-minutos', '45');
  await page.selectOption('#con-b1-spool', spoolId); await page.fill('#con-b1-pieza', '10'); await page.fill('#con-b1-soporte', '2,5');
  await page.waitForTimeout(150);
  ok('Consumo: muestra el material total y el costo aproximado', /Material: 12,50 g/.test(await page.textContent('#con-resumen')), await page.textContent('#con-resumen'));
  await page.click('#con-registrar'); await page.waitForSelector('#con-ok');
  const despues = await estado();
  ok('Consumo: descontó la bobina, creó un trabajo cerrado y no agregó productos visibles', despues.saldo === antes.saldo - 1250 && despues.trabajos === antes.trabajos + 1 && despues.productos === antes.productos, JSON.stringify([antes, despues]));
  ok('Consumo: informa que queda como pérdida', /pérdida/.test(await page.textContent('#con-ok')));
  // Producto existente: se autocompleta desde la receta
  await page.click('#con-otro'); await page.waitForSelector('#con-origen');
  const hayProd = await page.$$eval('#con-producto option', (o) => o.filter((x) => x.value && !/sin receta/.test(x.textContent)).map((x) => x.value));
  if (hayProd.length) {
    await page.selectOption('#con-producto', hayProd[0]); await page.waitForTimeout(400);
    ok('Consumo: al elegir un producto con receta se sugieren impresora, tiempo y gramos', (await page.inputValue('#con-minutos')) !== '' && (await page.inputValue('#con-maquina')) !== '' && /Sugerido según la receta/.test(await page.textContent('#con-aviso')), await page.textContent('#con-aviso'));
  }
  // Botón flotante "+" en el celular
  await page.setViewportSize({ width: 390, height: 800 }); await page.goto(URL + '#/inicio'); await page.waitForSelector('#fab-boton');
  ok('Celular: se ve el botón "+" y abre las 4 acciones', await page.isVisible('#fab-boton'));
  await page.click('#fab-boton'); await page.waitForSelector('#fab-menu a');
  ok('Celular: el menú rápido ofrece Registrar consumo, Agregar producto, Trabajos e Inventario', JSON.stringify(await page.$$eval('#fab-menu a', (a) => a.map((x) => x.textContent))) === '["Registrar consumo","Agregar producto","Trabajos","Inventario"]');
  await page.click('#fab-menu a:has-text("Registrar consumo")'); await page.waitForSelector('#con-origen');
  ok('Celular: el menú se cierra al elegir y abre la pantalla', !(await page.isVisible('#fab-menu')) && /consumo/.test(page.url()));
  const desborde = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok('Celular: Registrar consumo no desborda horizontalmente', !desborde);
  await page.setViewportSize({ width: 1280, height: 900 });
  ok('Escritorio: el botón "+" no se muestra', !(await page.isVisible('#fab-boton')));
}

// 4j4. Costo/precio automáticos, pérdidas en Estadísticas, Configuración de producción y modo básico/avanzado
{
  const pid = await page.evaluate(async () => {
    const a = window.__app; const k = () => crypto.randomUUID();
    const todas = await a.recetas.listar(); const r = todas.find((x) => x.vigente && x.estado !== 'descontinuada');
    return r ? r.producto.id : null;
  });
  if (pid) {
    await page.goto(URL + '#/productos/' + pid); await page.waitForSelector('#prod-auto');
    ok('Productos: el costo se muestra solo desde la receta vigente', /\$/.test(await page.textContent('#prod-costo-auto')), await page.textContent('#prod-auto'));
    ok('Productos: el precio se muestra solo y se puede fijar a mano', /\$/.test(await page.textContent('#prod-precio-auto')));
    await page.fill('#prod-precio', '123456'); await page.waitForTimeout(100);
    ok('Productos: fijar el precio a mano lo refleja y ofrece volver al automático', /123\.456/.test(await page.textContent('#prod-precio-auto')) && await page.isVisible('#prod-precio-volver'));
    await page.click('#prod-precio-volver');
    ok('Productos: volver al automático restituye el precio sugerido', /automático, según/.test(await page.textContent('#prod-auto')));
  }
  await page.goto(URL + '#/estadisticas'); await page.waitForSelector('#ind-perdidas');
  ok('Estadísticas: muestra la tarjeta de pérdidas del período', /Pérdidas/.test(await page.textContent('#ind-perdidas')));
  await page.goto(URL + '#/configuracion'); await page.waitForSelector('#cfg-produccion-purgaPorColorG');
  ok('Configuración: tiene impresora predeterminada y purga estándar', await page.isVisible('#cfg-produccion-maquinaPredeterminadaId'));
  await page.selectOption('#modo-uso', 'basico');
  await page.goto(URL + '#/productos/nuevo'); await page.waitForSelector('#prod-nombre');
  ok('Modo básico: oculta medidas, stock y observaciones del producto', !(await page.isVisible('#prod-largoMm')) && !(await page.isVisible('#prod-stockMin')));
  await page.selectOption('#modo-uso', 'avanzado');
  ok('Modo avanzado: vuelve a mostrar todo', await page.isVisible('#prod-largoMm'));
}

// 4k. Recetas multicolor: tipo de impresión, gramos por color y una bobina por color al cerrar
{
  const ids = await page.evaluate(async () => {
    const a = window.__app; const k = () => crypto.randomUUID();
    const prod = await a.productos.crear({ nombre: 'Soporte Celular' }, k());
    const b1 = (await a.inventario.crearBobina({ marca: 'X', material: 'PLA', color: 'Negro', pesoInicialCg: 100000, costoCentavos: 2500000 }, k())).spool;
    const b2 = (await a.inventario.crearBobina({ marca: 'X', material: 'PLA', color: 'Blanco', pesoInicialCg: 100000, costoCentavos: 2500000 }, k())).spool;
    return { prod: prod.id, b1: b1.id, b2: b2.id };
  });
  await page.goto(URL + '#/recetas/nueva'); await page.waitForSelector('#ver-tipoImpresion');
  await page.selectOption('#rec-producto', ids.prod);
  await page.selectOption('#ver-tipoImpresion', 'multicolor');
  ok('Multicolor: aparecen la cantidad de colores y se oculta el gramaje único', await page.isVisible('#ver-cantColores') && !(await page.isVisible('#ver-gramos')));
  await page.fill('#ver-color-1-gramos', '12'); await page.fill('#ver-color-1-nombre', 'Negro'); await page.fill('#ver-color-2-gramos', '23'); await page.fill('#ver-color-2-nombre', 'Blanco');
  ok('Multicolor: cada color tiene su campo de soportes y purga y se oculta el soporte global', (await page.isVisible('#ver-color-2-soporte')) && !(await page.isVisible('#ver-soporte')));
  await page.fill('#ver-color-2-soporte', '2'); await page.waitForTimeout(100);
  ok('Multicolor: el total suma pieza + soportes', /35,00 g de pieza \+ 2,00 g de soportes y purga = 37,00 g/.test(await page.textContent('#ver-total-colores')), await page.textContent('#ver-total-colores'));
  await page.fill('#ver-color-2-soporte', '');
  ok('Multicolor: muestra el total por placa (12 g + 23 g)', /35,00 g/.test(await page.textContent('#ver-total-colores')), await page.textContent('#ver-total-colores'));
  await page.selectOption('#ver-cantColores', '3');
  ok('Multicolor: con 3 colores aparece el tercer campo de gramos', await page.isVisible('#ver-color-3-gramos'));
  await page.selectOption('#ver-cantColores', '2');
  await page.fill('#ver-materialTipo', 'PLA'); await page.fill('#ver-piezas', '1'); await page.fill('#ver-tImp', '90');
  await page.click('button:has-text("Crear receta")'); await page.waitForSelector('#est-cantidad');
  ok('Multicolor: la receta se guarda con 2 colores y 35 g por placa', await page.evaluate(async (pid) => { const a = window.__app; const rs = (await a.store.getAll('recipes')).filter((r) => r.productId === pid); const v = await a.store.get('recipeVersions', rs[0].versionVigenteId); return v.tipoImpresion === 'multicolor' && v.colores.length === 2 && v.gramosPlacaCg === 3500; }, ids.prod));
  await page.goto(URL + '#/trabajos/nuevo'); await page.waitForSelector('#trab-piezas');
  const opt = await page.evaluate(() => [...document.querySelectorAll('#trab-receta option')].find((o) => /Soporte Celular/.test(o.textContent)).value);
  await page.selectOption('#trab-receta', opt); await page.fill('#trab-piezas', '1'); await page.selectOption('#trab-maquina', { index: 1 });
  ok('Trabajo multicolor: el previsto se detalla por color', /Color 1 \(Negro\) 12,00 g.*Color 2 \(Blanco\) 23,00 g/.test(await page.textContent('#contenido')), (await page.textContent('#contenido')).slice(0, 300));
  await page.click('button:has-text("Planificar")'); await page.waitForSelector('button:has-text("Iniciar")');
  await page.click('button:has-text("Iniciar")'); await page.waitForSelector('button:has-text("Cerrar trabajo")');
  await page.click('button:has-text("Cerrar trabajo")'); await page.waitForSelector('dialog[open] #dlg-g2');
  const sel = await page.evaluate(() => ({ s1: document.querySelector('#dlg-s1').selectedOptions[0].textContent, s2: document.querySelector('#dlg-s2').selectedOptions[0].textContent, g1: document.querySelector('#dlg-g1').value, g2: document.querySelector('#dlg-g2').value }));
  ok('Cierre multicolor: sugiere una bobina por color con los gramos previstos', /Negro/.test(sel.s1) && /Blanco/.test(sel.s2) && sel.g1 === '12' && sel.g2 === '23', JSON.stringify(sel));
  await page.fill('#dlg-min', '90'); await page.click('dialog button.primario');
  await page.waitForSelector('table[aria-label="consumos del trabajo"]');
  const sal = await page.evaluate(async (i) => { const a = window.__app; return [(await a.store.get('spools', i.b1)).saldoCache, (await a.store.get('spools', i.b2)).saldoCache]; }, ids);
  ok('Cierre multicolor: cada bobina descontó los gramos de su color', sal[0] === 100000 - 1200 && sal[1] === 100000 - 2300, sal.join());
  // Eliminar una versión creada por error y descontinuar la receta con historial
  const rid = await page.evaluate(async (pid) => (await window.__app.store.getAll('recipes')).find((r) => r.productId === pid).id, ids.prod);
  await page.goto(URL + '#/recetas/' + rid); await page.waitForSelector('button:has-text("Nueva versión a partir de la")');
  await page.click('button:has-text("Nueva versión a partir de la")'); await page.waitForSelector('#eliminar-version');
  ok('Versiones: la versión usada no ofrece eliminarse y la nueva sí', /Eliminar versión 2/.test(await page.textContent('#eliminar-version')));
  await page.click('#eliminar-version'); await page.waitForSelector('dialog[open]'); await page.click('dialog[open] button.peligro, dialog[open] button.primario');
  await page.waitForFunction(async () => !document.querySelector('#eliminar-version'));
  const nv = await page.evaluate(async (r) => (await window.__app.store.getAll('recipeVersions')).filter((v) => v.recipeId === r && !v.deletedAt).length, rid);
  ok('Versiones: la versión creada por error se eliminó y queda la 1', nv === 1, String(nv));
  await page.click('#descontinuar-receta'); await page.waitForSelector('dialog[open]'); await page.click('dialog[open] button.primario');
  await page.waitForSelector('#aviso-descontinuada');
  await page.goto(URL + '#/trabajos/nuevo'); await page.waitForSelector('#trab-piezas');
  ok('Descontinuada: ya no se ofrece para producir', !(await page.evaluate(() => [...document.querySelectorAll('#trab-receta option')].some((o) => /Soporte Celular/.test(o.textContent)))));
  await page.goto(URL + '#/recetas'); await page.waitForSelector('#ver-descontinuadas');
  ok('Descontinuada: sale de la lista y se puede mostrar con el filtro', !/Soporte Celular/.test(await page.textContent('#contenido')));
  await page.check('#ver-descontinuadas'); await page.waitForSelector('text=Descontinuada');
  ok('Descontinuada: el historial se conserva (trabajo cerrado sigue)', await page.evaluate(async () => (await window.__app.trabajos.listar()).some((j) => j.estado === 'cerrado' && j.producto?.nombre === 'Soporte Celular')));
}

// 4k2. Presupuesto: colores del lote (multicolor y surtido) y planificación por combinación
{
  const r = await page.evaluate(async () => {
    const a = window.__app; const k = () => crypto.randomUUID();
    const q = await a.presupuestos.crear({ clienteNombre: 'Cliente surtido' }, k());
    const prod = await a.productos.crear({ nombre: 'Llavero surtido' }, k());
    const { version } = await a.recetas.crear(prod.id, { nombre: 'Fondo + letras' }, { materialTipo: 'PLA', tipoImpresion: 'multicolor', gramosPlacaCg: 1, minImpresionPlaca: 60, piezasPorPlaca: 20, minPreparacion: 0, minManualUnidad: 0, colores: [{ color: '', gramosCg: 1000, soporteCg: 0 }, { color: '', gramosCg: 400, soporteCg: 0 }] }, k());
    const rec = { vigente: version };
    return { q: q.id, rec: rec?.vigente.id };
  });
  if (r.rec) {
    await page.goto(URL + `#/presupuestos/${r.q}/item/nuevo`); await page.waitForSelector('#it-receta');
    await page.selectOption('#it-receta', r.rec); await page.waitForTimeout(500);
    await page.fill('#it-cantidad', '600'); await page.waitForTimeout(100);
    ok('Presupuesto: receta multicolor pide un color por filamento', await page.isVisible('#it-rep-0-color0') && await page.isVisible('#it-rep-0-color1'));
    ok('Presupuesto: ofrece elegir la cantidad de colores (parte de los de la receta)', (await page.inputValue('#it-ncolores')) === '2');
    await page.selectOption('#it-ncolores', '3'); await page.waitForTimeout(150);
    ok('Presupuesto: con 3 colores aparecen los gramos de cada uno y un campo de color extra', await page.isVisible('#it-cd-2-gramos') && await page.isVisible('#it-rep-0-color2'));
    await page.fill('#it-cd-2-gramos', '2'); await page.waitForTimeout(100);
    ok('Presupuesto: el total por placa suma los 3 colores', (await page.inputValue('#it-gramos')) === '16,00', await page.inputValue('#it-gramos'));
    await page.check('#it-surtido');
    ok('Presupuesto: el surtido reparte las 600 unidades', /Repartido: 600 de 600/.test(await page.textContent('#it-rep-resumen')));
    await page.fill('#it-rep-0-unidades', '400'); await page.dispatchEvent('#it-rep-0-unidades', 'change');
    await page.fill('#it-rep-0-color0', 'Rojo'); await page.fill('#it-rep-0-color1', 'Blanco');
    await page.click('#it-rep-agregar');
    ok('Presupuesto: la nueva combinación toma lo que falta (200)', (await page.inputValue('#it-rep-1-unidades')) === '200');
    await page.fill('#it-rep-0-color2', 'Negro'); await page.fill('#it-rep-1-color0', 'Azul'); await page.fill('#it-rep-1-color1', 'Blanco'); await page.fill('#it-rep-1-color2', 'Negro');
    await page.fill('#it-cantidad', '300'); await page.waitForTimeout(150);
    ok('Presupuesto: al cambiar la cantidad el reparto se ajusta en proporción', (await page.inputValue('#it-rep-0-unidades')) === '200' && (await page.inputValue('#it-rep-1-unidades')) === '100');
    await page.fill('#it-cantidad', '600'); await page.waitForTimeout(150);
    await page.fill('#it-metodo', '').catch(() => {});
    await page.click('button:has-text("Guardar ítem")'); await page.waitForTimeout(700);
    const guardado = await page.evaluate(async (qid) => { const a = window.__app; const its = (await a.store.getAll('quoteItems')).filter((i) => i.quoteId === qid && !i.deletedAt); return its[0]?.entrada?.reparto || null; }, r.q);
    ok('Presupuesto: el ítem guarda el reparto por color', Array.isArray(guardado) && guardado.length === 2 && guardado[0].colores.join() === 'Rojo,Blanco,Negro' && guardado[0].unidades + guardado[1].unidades === 600, JSON.stringify(guardado));
  }
}

// 4l. Foto del filamento en Inventario
{
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
  await page.goto(URL + '#/inventario/nueva'); await page.waitForSelector('#bob-foto');
  await page.fill('#bob-marca', 'Foto'); await page.fill('#bob-material', 'PETG'); await page.fill('#bob-color', 'Verde'); await page.fill('#bob-peso', '1000');
  await page.setInputFiles('#bob-foto', { name: 'filamento.png', mimeType: 'image/png', buffer: PNG });
  await page.click('button:has-text("Cargar bobina")'); await page.waitForSelector('#bob-foto-elegir');
  await page.waitForSelector('img.foto-bobina');
  const h1 = await page.evaluate(async () => (await window.__app.store.getAll('spools')).find((s) => s.marca === 'Foto')?.fotoHash);
  ok('Foto de bobina: se adjunta al crear y se ve en la ficha', /^[0-9a-f]{64}$/.test(h1 || ''), String(h1));
  await page.waitForFunction(() => document.querySelector('img.foto-bobina')?.naturalWidth > 0);
  ok('Foto de bobina: la imagen carga desde la base local', true);
  await page.goto(URL + '#/inventario'); await page.waitForSelector('table[aria-label="bobinas"] img.miniatura');
  ok('Foto de bobina: aparece la miniatura en la lista', true);
  const sid = await page.evaluate(async () => (await window.__app.store.getAll('spools')).find((s) => s.marca === 'Foto').id);
  await page.goto(URL + '#/inventario/' + sid); await page.waitForSelector('#bob-foto-quitar'); await page.click('#bob-foto-quitar');
  await page.waitForSelector('text=Todavía no hay foto de esta bobina');
  ok('Foto de bobina: se puede quitar', (await page.evaluate(async (i) => (await window.__app.store.get('spools', i)).fotoHash, sid)) === null);
}

// 4i. Etapa 7: integridad con todos los módulos usados, accesibilidad básica en todas las pantallas y volumen en el navegador
{
  await page.goto(URL + '#/importexport'); await page.reload(); await page.waitForSelector('text=Revisar ahora');
  await page.click('text=Revisar ahora');
  await page.waitForFunction(() => document.querySelector('.lista-ok') || /Errores:/.test(document.querySelector('#contenido')?.textContent || ''));
  const integ = await page.evaluate(() => (document.querySelector('.lista-ok') ? 'ok' : document.querySelector('#contenido').textContent.match(/Errores: \d+ · Avisos: \d+/)?.[0] + ' ' + [...document.querySelectorAll('.tabla tbody tr')].slice(0, 3).map((r) => r.textContent).join(' | ')));
  ok('Integridad: sin errores tras usar todos los módulos', integ === 'ok' || /Errores: 0/.test(integ), integ);

  const ids = await page.evaluate(async () => { const a = window.__app; const g = async (c) => (await a.store.getAll(c)).filter((x) => !x.deletedAt)[0]?.id; return { ped: await g('orders'), pre: await g('quotes'), cli: await g('customers'), prod: await g('products'), rec: await g('recipes'), job: await g('productionJobs'), cat: await g('savedCatalogs'), spool: await g('spools') }; });
  const rutas = ['#/inicio', '#/productos', `#/productos/${ids.prod}`, '#/recetas', `#/recetas/${ids.rec}`, '#/presupuestos', `#/presupuestos/${ids.pre}`, `#/presupuestos/${ids.pre}/item/nuevo`, '#/simulador', '#/pedidos', '#/pedidos/nuevo', `#/pedidos/${ids.ped}`, '#/clientes', '#/clientes/nuevo', `#/clientes/${ids.cli}`,
    '#/inventario', `#/inventario/${ids.spool}`, '#/inventario/insumos', '#/inventario/terminados', '#/maquinas', '#/trabajos', `#/trabajos/${ids.job}`, '#/catalogo', '#/catalogo/nuevo', `#/catalogo/${ids.cat}`, '#/estadisticas', '#/importexport', '#/configuracion'];
  const problemas = [];
  for (const r of rutas) {
    await page.goto(URL + r); await page.reload(); await page.waitForSelector('#app:not([hidden])'); await page.waitForTimeout(350);
    const p = await page.evaluate(() => {
      const out = [];
      const nombre = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
      for (const el of document.querySelectorAll('#contenido input:not([type=hidden]), #contenido select, #contenido textarea')) {
        const tieneLabel = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label');
        if (!tieneLabel) out.push(`campo sin etiqueta: ${el.tagName.toLowerCase()}#${el.id || '?'}`);
      }
      for (const el of document.querySelectorAll('#contenido button, #contenido a[href]')) if (!nombre(el)) out.push(`${el.tagName.toLowerCase()} sin texto accesible`);
      for (const el of document.querySelectorAll('#contenido img')) if (!el.hasAttribute('alt')) out.push('imagen sin alt');
      for (const el of document.querySelectorAll('#contenido table')) if (!el.getAttribute('aria-label') && !el.querySelector('caption')) out.push('tabla sin nombre accesible');
      const vistos = new Set(); for (const el of document.querySelectorAll('[id]')) { if (vistos.has(el.id)) out.push(`id repetido: ${el.id}`); vistos.add(el.id); }
      if (!document.documentElement.lang) out.push('html sin lang');
      if (!document.querySelector('#titulo-pagina')?.textContent.trim()) out.push('sin título de página');
      if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push('desborde horizontal');
      return out;
    });
    for (const x of p) problemas.push(`${r}: ${x}`);
  }
  ok('Accesibilidad: etiquetas, nombres, ids únicos y sin desborde en 27 pantallas', problemas.length === 0, problemas.slice(0, 8).join(' || '));
  await page.setViewportSize({ width: 390, height: 800 });
  const desbordes = [];
  for (const r of ['#/pedidos', `#/pedidos/${ids.ped}`, '#/presupuestos', `#/presupuestos/${ids.pre}`, '#/estadisticas', '#/catalogo/nuevo', '#/inventario/insumos', '#/clientes']) {
    await page.goto(URL + r); await page.reload(); await page.waitForSelector('#app:not([hidden])'); await page.waitForTimeout(300);
    if (!(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))) desbordes.push(r);
  }
  ok('Móvil: sin desborde horizontal en las pantallas principales', desbordes.length === 0, desbordes.join(', '));
  await page.setViewportSize({ width: 1280, height: 900 });
}

if (HTTP) {
// 5. Carpeta (simulada con OPFS; mismo contrato FileSystemDirectoryHandle)
await page.goto(URL + '#/importexport');
await page.click('text=Elegir carpeta');
await page.waitForSelector('text=Edición habilitada', { timeout: 8000 });
ok('Conectar carpeta deja la app en edición', true);
const archivos = await page.evaluate(async () => {
  const raiz = await navigator.storage.getDirectory();
  const d = await raiz.getDirectoryHandle('onedrive-sim');
  const nombres = []; for await (const [n] of d.entries()) nombres.push(n);
  const f = await (await d.getFileHandle('datos.json')).getFile();
  const snap = JSON.parse(await f.text());
  return { nombres, revision: snap.revision, formato: snap.formato, nombre: snap.data.settings[0]?.negocio?.nombre };
});
ok('Se escribió datos.json con revisión y datos', archivos.nombres.includes('datos.json') && archivos.nombres.includes('lock.json') && archivos.revision >= 1 && archivos.nombre === 'Taller Prueba', JSON.stringify(archivos));

const imgsCarpeta = await page.evaluate(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('onedrive-sim');
  const sub = await d.getDirectoryHandle('images'); const nombres = []; for await (const [n] of sub.entries()) nombres.push(n);
  const locales = await window.__app.store.listBlobHashes();
  return { enCarpeta: nombres.sort(), locales: [...locales].sort() };
});
ok('Las fotos y el logotipo viajan a la carpeta images/ con su huella como nombre', imgsCarpeta.locales.length >= 3 && JSON.stringify(imgsCarpeta.enCarpeta) === JSON.stringify(imgsCarpeta.locales), `${imgsCarpeta.enCarpeta.length} archivos`);

// Editar -> volcado automático con revisión mayor
await page.goto(URL + '#/configuracion');
await page.fill('#cfg-negocio-nombre', 'Taller Sincronizado');
await page.click('button[type=submit]');
await page.waitForSelector('.toast.ok');
await page.waitForTimeout(2500);
const rev2 = await page.evaluate(async () => {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('onedrive-sim');
  const snap = JSON.parse(await (await (await d.getFileHandle('datos.json')).getFile()).text());
  return { revision: snap.revision, nombre: snap.data.settings[0].negocio.nombre };
});
ok('Un cambio se vuelca solo a la carpeta (revisión sube)', rev2.revision > archivos.revision && rev2.nombre === 'Taller Sincronizado', JSON.stringify(rev2));

// Recordar carpeta tras recargar
await page.goto(URL + '#/importexport');
await page.reload();
await page.waitForSelector('#app:not([hidden])');
await page.waitForTimeout(800);
const textoCarpeta = await page.textContent('#contenido');
ok('Tras recargar, la carpeta recordada se reabre sola', textoCarpeta.includes('Edición habilitada') || textoCarpeta.includes('Reconectar carpeta'), textoCarpeta.includes('Edición habilitada') ? 'reabierta sin pedir permiso' : 'pide reautorizar (esperable en Chrome real)');

}

// 6. Responsive: menú móvil
await page.setViewportSize({ width: 390, height: 800 });
await page.goto(URL + '#/inicio');
const visibleAntes = await page.isVisible('#lateral');
await page.click('#btn-menu');
await page.waitForTimeout(250);
const caja = await page.$eval('#lateral', (e) => e.getBoundingClientRect().left);
ok('Menú móvil se abre con el botón', caja >= 0, `left=${caja}`);
const scrollH = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
ok('Sin desborde horizontal en pantalla chica', scrollH);
await page.screenshot({ path: path.join(OUT, 'movil.png') });
await page.setViewportSize({ width: 1280, height: 900 });
await page.goto(URL + '#/configuracion');
await page.screenshot({ path: path.join(OUT, 'config.png'), fullPage: false });
if (HTTP) {
  await page.goto(URL + '#/productos'); await page.waitForSelector('table[aria-label=productos]'); await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'productos.png') });
  await page.click('table[aria-label=productos] a'); await page.waitForSelector('.galeria'); await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'ficha.png'), fullPage: true });
}

// Volumen en el navegador (IndexedDB real): 2.500 pedidos con ítems y pagos, 1.000 productos y 600 clientes
{
  const t0 = Date.now();
  await page.evaluate(async () => {
    const a = window.__app; const { store, ctx } = a; const ahora = new Date().toISOString();
    const base = (extra) => ({ id: crypto.randomUUID(), createdAt: ahora, updatedAt: ahora, createdBy: ctx.deviceName, schemaVersion: 1, ...extra });
    const prods = Array.from({ length: 1000 }, (_, i) => base({ code: `VOL-${i}`, nombre: `Volumen ${i}`, categoria: `Cat ${i % 15}`, estado: 'activo', modoVenta: 'ambos', descripcion: '', precioComercialCentavos: 100000 }));
    const clis = Array.from({ length: 600 }, (_, i) => base({ codigo: `CV-${i}`, nombre: `Cliente volumen ${i}`, telefono: '', email: '', activo: true }));
    await store.transaction(['products', 'customers', 'orders', 'orderItems', 'payments'], 'rw', async (tx) => {
      for (const p of prods) await tx.add('products', p);
      for (const c of clis) await tx.add('customers', c);
      for (let i = 0; i < 2500; i++) {
        const f = `2026-${String((i % 12) + 1).padStart(2, '0')}-10`;
        const o = base({ numero: `PEDV-${i}`, customerId: clis[i % 600].id, quoteId: null, estado: 'confirmado', fecha: f, fechaConfirmacion: f, totales: { subtotalCentavos: 200000, descuentoGlobalCentavos: 0, netoCentavos: 200000, ivaCentavos: 0, totalCentavos: 200000, costoTotalCentavos: 80000 }, ivaActivo: false });
        await tx.add('orders', o);
        for (let k = 0; k < 2; k++) await tx.add('orderItems', base({ orderId: o.id, orden: k, descripcion: 'v', productId: prods[(i * 2 + k) % 1000].id, cantidad: 1, precioUnitarioCentavos: 100000, subtotalCentavos: 100000, costoTotalEstimadoCentavos: 40000, cantidadEntregada: 0 }));
        if (i % 2 === 0) await tx.add('payments', base({ orderId: o.id, tipo: 'cobro', importeCentavos: 100000, medio: 'Efectivo', fecha: f, referencia: '', observaciones: '' }));
      }
    });
  });
  const tCarga = Date.now() - t0;
  const medidas = {};
  for (const r of ['#/pedidos', '#/clientes', '#/productos', '#/estadisticas', '#/catalogo/nuevo']) {
    const t = Date.now(); await page.goto(URL + r); await page.reload(); await page.waitForSelector('#app:not([hidden])');
    await page.waitForFunction(() => document.querySelector('#contenido table, #contenido .tarjeta') && !/Cargando/.test(document.querySelector('#contenido').textContent), null, { timeout: 30000 });
    medidas[r] = Date.now() - t;
  }
  console.log(`   (volumen navegador: carga ${tCarga} ms; pantallas ${JSON.stringify(medidas)})`);
  ok('Volumen: con 2.500 pedidos todas las pantallas abren en menos de 6 s', Object.values(medidas).every((v) => v < 6000), JSON.stringify(medidas));
  await page.goto(URL + '#/importexport'); await page.reload(); await page.waitForSelector('text=Revisar ahora'); await page.click('text=Revisar ahora');
  await page.waitForFunction(() => document.querySelector('.lista-ok') || /Errores:/.test(document.querySelector('#contenido')?.textContent || ''), null, { timeout: 30000 });
  ok('Volumen: la revisión de integridad sigue limpia', !!(await page.$('.lista-ok')) || /Errores: 0/.test(await page.textContent('#contenido')));
}

ok('Sin errores en la consola', errores.length === 0, errores.join(' || '));
await browser.close();
const fallas = resultados.filter((r) => !r.c);
console.log(`\n${resultados.length - fallas.length}/${resultados.length} verificaciones correctas`);
process.exit(fallas.length ? 1 : 0);
