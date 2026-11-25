// Prueba de punta a punta del MODO NUBE en Chromium real: login, permisos, dos dispositivos compartiendo datos y fotos.
// Usa un Supabase simulado (PostgreSQL real en memoria). Requiere `npm run build` previo.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { iniciarSupabaseFalso } from './supabaseFalso.mjs';
const require = createRequire((process.env.PW_MODULES || '/home/claude/.npm-global/lib/node_modules') + '/');
const { chromium } = require('playwright');

const raiz = new URL('../../dist/', import.meta.url).pathname;
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'nube-'));
fs.cpSync(raiz, tmp, { recursive: true });

const falso = await iniciarSupabaseFalso({ usuarios: { 'duena@taller.test': 'clave-duena', 'ayuda@taller.test': 'clave-ayuda', 'mira@taller.test': 'clave-mira' } });
fs.writeFileSync(path.join(tmp, 'config.js'), `window.CONFIG_3DG = { supabaseUrl: '${falso.url}', supabaseAnonKey: 'anon-prueba' };`);
const URL_APP = 'file://' + path.join(tmp, 'index.html');

const resultados = []; const errores = [];
const ok = (n, c, d = '') => { resultados.push({ n, c: !!c }); console.log(`${c ? 'OK  ' : 'FALLA'} ${n}${d ? ' — ' + d : ''}`); };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
async function dispositivo(nombre) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errores.push(`[${nombre}] ${m.text()}`); });
  page.on('pageerror', (e) => errores.push(`[${nombre}] pageerror: ${e.message}`));
  await page.goto(URL_APP);
  return page;
}
async function entrar(page, email, clave) {
  await page.waitForSelector('#acceso-email'); await page.fill('#acceso-email', email); await page.fill('#acceso-clave', clave);
  await page.click('#acceso-entrar');
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

try {
  const A = await dispositivo('dueña');
  await entrar(A, 'duena@taller.test', 'mala');
  await A.waitForSelector('#acceso-error:not(:empty)');
  ok('Acceso: una contraseña incorrecta se rechaza con un mensaje claro', /incorrectos/.test(await A.textContent('#acceso-error')));
  await A.fill('#acceso-clave', 'clave-duena'); await A.click('#acceso-entrar');
  await A.waitForSelector('#app:not([hidden])');
  ok('Acceso: el primer usuario que entra queda como dueño', /Dueño/.test(await A.textContent('.sesion')));
  await A.waitForSelector('text=En la nube');
  ok('Inicio indica que los datos están en la nube', true);

  // La dueña da acceso a las otras dos personas.
  await A.goto(URL_APP + '#/configuracion'); await A.waitForSelector('#usuarios-nube');
  await A.fill('#usr-email', 'ayuda@taller.test'); await A.selectOption('#usr-rol', 'colaborador'); await A.click('#usuarios-nube button:has-text("Dar acceso")');
  await A.waitForSelector('#usuarios-nube td:has-text("ayuda@taller.test")');
  await A.fill('#usr-email', 'mira@taller.test'); await A.selectOption('#usr-rol', 'lectura'); await A.click('#usuarios-nube button:has-text("Dar acceso")');
  await A.waitForSelector('#usuarios-nube td:has-text("mira@taller.test")');
  ok('Usuarios: el dueño habilita a un colaborador y a una persona de solo lectura', true);

  // La dueña crea un producto con foto.
  await A.goto(URL_APP + '#/productos/nuevo'); await A.waitForSelector('#prod-nombre');
  await A.fill('#prod-nombre', 'Maceta nube'); await A.fill('#prod-precio', '5000');
  await A.click('button:has-text("Crear producto")');
  await A.waitForSelector('#subir-fotos');
  await A.setInputFiles('#subir-fotos', { name: 'foto.png', mimeType: 'image/png', buffer: PNG });
  await A.waitForSelector('img', { timeout: 15000 });
  ok('Productos: se crea un producto con foto y queda en el servidor', falso.blobs.size >= 1, `imágenes en el servidor: ${falso.blobs.size}`);

  // El colaborador, en otro dispositivo, ve lo mismo y puede cargar.
  const B = await dispositivo('colaborador');
  await entrar(B, 'ayuda@taller.test', 'clave-ayuda'); await B.waitForSelector('#app:not([hidden])');
  await B.goto(URL_APP + '#/productos'); await B.waitForSelector('table[aria-label=productos]');
  ok('Dos dispositivos: el colaborador ve el producto creado por la dueña', /Maceta nube/.test(await B.textContent('table[aria-label=productos]')));
  ok('Dos dispositivos: el colaborador ve la foto', (await B.$$('table[aria-label=productos] img')).length >= 1);
  await B.goto(URL_APP + '#/productos/nuevo'); await B.waitForSelector('#prod-nombre');
  await B.fill('#prod-nombre', 'Llavero nube'); await B.click('button:has-text("Crear producto")'); await B.waitForSelector('#subir-fotos');
  await A.goto(URL_APP + '#/productos'); await A.waitForSelector('table[aria-label=productos]');
  await A.waitForFunction(() => /Llavero nube/.test(document.querySelector('table[aria-label=productos]')?.textContent || ''), null, { timeout: 15000 });
  ok('Dos dispositivos: lo que carga el colaborador aparece en el dispositivo de la dueña', true);

  // El colaborador no administra usuarios.
  await B.goto(URL_APP + '#/configuracion'); await B.waitForSelector('text=Guardar configuración');
  ok('Permisos: el colaborador no ve la gestión de usuarios', (await B.$('#usuarios-nube')) === null);
  ok('Auditoría: los cambios quedan a nombre de cada persona', await B.evaluate(async () => (await window.__app.productos.listar()).some((p) => p.createdBy === 'ayuda@taller.test')));

  // Solo lectura.
  const C = await dispositivo('lectura');
  await entrar(C, 'mira@taller.test', 'clave-mira'); await C.waitForSelector('#app:not([hidden])');
  await C.goto(URL_APP + '#/productos'); await C.waitForSelector('table[aria-label=productos]');
  ok('Permisos: el usuario de solo lectura ve los datos', /Maceta nube/.test(await C.textContent('table[aria-label=productos]')));
  ok('Permisos: y no tiene botón para crear productos', (await C.$('a:has-text("Nuevo producto")')) === null);
  ok('Permisos: se le avisa que es de solo lectura', /solo lectura/i.test(await C.textContent('#aviso-sync')));
  const rechazo = await C.evaluate(async () => { try { await window.__app.productos.crear({ nombre: 'Intruso' }, 'clave-intruso'); return 'permitido'; } catch (e) { return e.message; } });
  const hay = await C.evaluate(async () => (await window.__app.productos.listar()).some((p) => p.nombre === 'Intruso'));
  ok('Permisos: aunque se fuerce desde la consola, el servidor no deja escribir', !hay && /permiso/i.test(rechazo), rechazo);

  // Respaldo y restauración en la nube (la pantalla no debe recargarse sola mientras se elige el archivo).
  await A.goto(URL_APP + '#/importexport'); await A.waitForSelector('text=Exportar respaldo');
  const [dl] = await Promise.all([A.waitForEvent('download'), A.click('text=Exportar respaldo')]);
  const rutaResp = path.join(tmp, 'respaldo.3dgestion'); await dl.saveAs(rutaResp);
  await A.setInputFiles('#archivo-respaldo', rutaResp); await A.waitForSelector('text=El respaldo es válido');
  await A.waitForTimeout(7000);
  ok('Respaldo: la pantalla no se recarga sola mientras se elige el archivo', await A.isVisible('text=El respaldo es válido'));
  await A.evaluate(async () => { const a = window.__app; await a.productos.crear({ nombre: 'Se perderá al restaurar' }, 'k-perder'); });
  await A.click('text=Restaurar (reemplaza todo)'); await A.click('dialog button:has-text("Restaurar")');
  await A.waitForSelector('text=Respaldo restaurado', { timeout: 20000 });
  const nombres = await A.evaluate(async () => (await window.__app.productos.listar()).map((p) => p.nombre).sort());
  ok('Respaldo: restaurar en la nube vuelve al estado del respaldo', nombres.includes('Maceta nube') && !nombres.includes('Se perderá al restaurar'), nombres.join(', '));
  ok('Respaldo: las fotos siguen en el servidor', falso.blobs.size >= 1);
  await B.reload().catch(() => {});

  // Cerrar sesión.
  await B.click('#cerrar-sesion'); await B.waitForSelector('#acceso-email');
  ok('Acceso: cerrar sesión vuelve a pedir usuario y contraseña', true);
  await B.reload(); await B.waitForSelector('#acceso-email');
  ok('Acceso: tras cerrar sesión no se entra sin credenciales', true);

  // Quitar acceso: ya no puede entrar.
  await A.goto(URL_APP + '#/configuracion'); await A.waitForSelector('#usuarios-nube td:has-text("mira@taller.test")');
  await A.evaluate(async () => { await window.__app.nube.transporte.rpc('quitar_usuario', { p_email: 'mira@taller.test' }); });
  await C.reload(); await C.waitForSelector('#acceso-error:not(:empty)', { timeout: 15000 });
  ok('Usuarios: al quitarle el acceso, el usuario ya no entra', /acceso/i.test(await C.textContent('#acceso-error')));

  ok('Sin errores en la consola de ningún dispositivo', errores.length === 0, errores.slice(0, 3).join(' | '));
} catch (e) {
  ok('La prueba terminó sin excepciones', false, e.message.split('\n')[0]);
  console.error(e);
} finally {
  await browser.close(); await falso.cerrar();
}
const fallas = resultados.filter((r) => !r.c);
console.log(`\n${resultados.length - fallas.length}/${resultados.length} verificaciones correctas`);
process.exit(fallas.length ? 1 : 0);
