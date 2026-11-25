// Pruebas del almacenamiento remoto contra un PostgreSQL real (PGlite) con el esquema generado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nuevoServidor } from './servidorPrueba.js';
import { newRecord } from '../src/services/records.js';
import { ctxA } from './helpers.js';

/** Cada "dispositivo" es un ApiStore con su propia caché sobre la misma base de datos. */
async function servidor() { const s = await nuevoServidor(); return { db: s.db, dispositivo: s.dispositivo }; }

const prod = (nombre) => newRecord({ nombre, code: nombre }, ctxA);

test('remoto: escribe, lee y otro dispositivo ve los cambios al actualizar', async () => {
  const s = await servidor(); const a = await s.dispositivo(); const b = await s.dispositivo();
  const p = prod('Maceta');
  await a.transaction(['products'], 'rw', async (tx) => { await tx.add('products', p); });
  assert.equal((await a.get('products', p.id)).nombre, 'Maceta');
  assert.equal(await b.get('products', p.id), undefined);
  await b.actualizar();
  assert.equal((await b.get('products', p.id)).nombre, 'Maceta');
});

test('remoto: conflicto entre dispositivos → reintenta con datos frescos y no pisa nada', async () => {
  const s = await servidor(); const a = await s.dispositivo(); const b = await s.dispositivo();
  const p = prod('Contador'); p.n = 0;
  await a.transaction(['products'], 'rw', async (tx) => { await tx.add('products', p); });
  await b.actualizar();
  const incrementar = (st) => st.transaction(['products'], 'rw', async (tx) => { const x = await tx.get('products', p.id); await tx.put('products', { ...x, n: x.n + 1 }); });
  // B incrementa sin saber que A ya lo hizo: debe detectar el conflicto, refrescar y volver a calcular.
  await incrementar(a);
  await incrementar(b);
  await a.actualizar();
  assert.equal((await a.get('products', p.id)).n, 2, 'los dos incrementos se suman');
});

test('remoto: incrementos concurrentes de varios dispositivos nunca se pierden', async () => {
  const s = await servidor(); const ds = [await s.dispositivo(), await s.dispositivo(), await s.dispositivo()];
  const p = prod('Contador'); p.n = 0;
  await ds[0].transaction(['products'], 'rw', async (tx) => { await tx.add('products', p); });
  for (const d of ds) await d.actualizar();
  await Promise.all(ds.flatMap((d) => [1, 2, 3].map(() => d.transaction(['products'], 'rw', async (tx) => { const x = await tx.get('products', p.id); await tx.put('products', { ...x, n: x.n + 1 }); }))));
  await ds[0].actualizar();
  assert.equal((await ds[0].get('products', p.id)).n, 9);
});

test('remoto: los registros inmutables y los duplicados se rechazan en el servidor', async () => {
  const s = await servidor(); const a = await s.dispositivo(); const b = await s.dispositivo();
  const mov = newRecord({ itemId: 'x', cantidad: 1 }, ctxA);
  await a.transaction(['stockMovements'], 'rw', async (tx) => { await tx.add('stockMovements', mov); });
  // B todavía no lo ve: intenta crearlo con el mismo id → el servidor lo rechaza.
  await assert.rejects(() => b.transaction(['stockMovements'], 'rw', async (tx) => { await tx.add('stockMovements', mov); }), /Ya existe/);
  await assert.rejects(() => a.transaction(['stockMovements'], 'rw', async (tx) => { await tx.put('stockMovements', { ...mov, cantidad: 9 }); }), /inmutables/);
});

test('remoto: una transacción que falla no deja nada a medias', async () => {
  const s = await servidor(); const a = await s.dispositivo();
  const p = prod('A'); const q = prod('B');
  await assert.rejects(() => a.transaction(['products'], 'rw', async (tx) => { await tx.add('products', p); await tx.add('products', q); throw new Error('falló'); }), /falló/);
  assert.deepEqual(await a.getAll('products'), []);
  await a.actualizar(); assert.deepEqual(await a.getAll('products'), []);
});

test('remoto: restaurar un respaldo completo reemplaza todo y los demás dispositivos recargan', async () => {
  const s = await servidor(); const a = await s.dispositivo(); const b = await s.dispositivo();
  const viejo = prod('Viejo');
  await a.transaction(['products'], 'rw', async (tx) => { await tx.add('products', viejo); });
  await b.actualizar();
  const nuevo = prod('Nuevo');
  await a.replaceAll({ products: [nuevo] });
  await b.actualizar();
  assert.deepEqual((await b.getAll('products')).map((x) => x.nombre), ['Nuevo']);
  assert.equal(await b.get('products', viejo.id), undefined);
});

// ---------------------------------------------------------------- Accesos y permisos
const UID2 = '00000000-0000-0000-0000-000000000002'; const UID3 = '00000000-0000-0000-0000-000000000003';

test('accesos: sin perfil no entra; el dueño asigna roles; lectura no escribe; colaborador no restaura ni gestiona usuarios', async () => {
  const s = await nuevoServidor();
  await s.db.query("insert into auth.users values ($1, 'ayuda@taller.test'), ($2, 'extra@taller.test')", [UID2, UID3]);
  const rpc = s.transporte.rpc;
  // Un usuario sin perfil no puede leer ni escribir.
  await s.iniciarSesion('ayuda@taller.test');
  await assert.rejects(() => rpc('docs_desde', { p_desde: 0, p_epoca: null }), /SIN_ACCESO/);
  await assert.rejects(() => rpc('confirmar_tx', { p_lecturas: [], p_cols: [], p_escrituras: [] }), /SIN_ACCESO/);
  // No puede reclamar la propiedad: ya hay dueño.
  await assert.rejects(() => rpc('reclamar_dueno', {}), /YA_HAY_DUENO/);
  // El dueño le da acceso de lectura y luego de colaborador.
  await s.iniciarSesion('duena@taller.test');
  await rpc('asignar_rol', { p_email: 'ayuda@taller.test', p_rol: 'lectura' });
  await assert.rejects(() => rpc('asignar_rol', { p_email: 'nadie@taller.test', p_rol: 'lectura' }), /USUARIO_INEXISTENTE/);
  await s.iniciarSesion('ayuda@taller.test');
  await rpc('docs_desde', { p_desde: 0, p_epoca: null });
  await assert.rejects(() => rpc('confirmar_tx', { p_lecturas: [], p_cols: [], p_escrituras: [{ op: 'add', col: 'products', id: 'x', data: { id: 'x' } }] }), /SIN_PERMISO/);
  await assert.rejects(() => rpc('listar_usuarios', {}), /SIN_PERMISO/);
  await s.iniciarSesion('duena@taller.test');
  await rpc('asignar_rol', { p_email: 'ayuda@taller.test', p_rol: 'colaborador' });
  await s.iniciarSesion('ayuda@taller.test');
  await rpc('confirmar_tx', { p_lecturas: [], p_cols: [], p_escrituras: [{ op: 'add', col: 'products', id: 'x', data: { id: 'x' } }] });
  await assert.rejects(() => rpc('reemplazar_todo', { p_datos: {} }), /SIN_PERMISO/);
  await assert.rejects(() => rpc('asignar_rol', { p_email: 'extra@taller.test', p_rol: 'lectura' }), /SIN_PERMISO/);
  // Nunca puede quedar el sistema sin dueño.
  await s.iniciarSesion('duena@taller.test');
  await assert.rejects(() => rpc('asignar_rol', { p_email: 'duena@taller.test', p_rol: 'lectura' }), /ULTIMO_DUENO/);
  await assert.rejects(() => rpc('quitar_usuario', { p_email: 'duena@taller.test' }), /ULTIMO_DUENO/);
  assert.equal((await rpc('listar_usuarios', {})).length, 2);
  await rpc('quitar_usuario', { p_email: 'ayuda@taller.test' });
  await s.iniciarSesion('ayuda@taller.test');
  await assert.rejects(() => rpc('docs_desde', { p_desde: 0, p_epoca: null }), /SIN_ACCESO/);
});

test('accesos: en una base nueva el primero que entra se convierte en dueño', async () => {
  const s = await nuevoServidor();
  await s.db.exec("delete from public.perfiles");
  await s.db.query("insert into auth.users values ($1, 'nuevo@taller.test')", [UID2]);
  await s.iniciarSesion('nuevo@taller.test');
  assert.equal(await s.transporte.rpc('mi_perfil', {}), null);
  assert.equal((await s.transporte.rpc('reclamar_dueno', {})).rol, 'dueno');
  assert.equal((await s.transporte.rpc('mi_perfil', {})).email, 'nuevo@taller.test');
});

// ---------------------------------------------------------------- Migración desde el sistema local
import { MemoryStore } from '../src/repositories/local/memoryStore.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { ProductService } from '../src/services/productService.js';
import { SettingsService } from '../src/services/settingsService.js';
import { sembrarBobina, sembrarImagen } from './helpers.js';

test('migración: un respaldo del sistema local se restaura en la nube con datos, imágenes y números intactos', async () => {
  const local = await new MemoryStore().init();
  const prods = new ProductService(local, ctxA, new SettingsService(local, ctxA));
  const p = await prods.crear({ nombre: 'Maceta migrada', precioComercialCentavos: 123456 }, 'k-mig');
  await sembrarBobina(local); const hash = await sembrarImagen(local, 'foto-real');
  const respaldo = await createBackup(local, { dispositivo: 'PC' });
  const validado = await validateBackup(respaldo.bytes);
  assert.equal(validado.ok, true);

  const s = await nuevoServidor(); const nube = await s.dispositivo();
  await restoreBackup(nube, validado, { guardarCopiaSeguridad: async () => {}, dispositivo: 'nube' });
  assert.equal((await nube.get('products', p.producto?.id ?? p.id)).precioComercialCentavos, 123456);
  assert.equal((await nube.getAll('spools')).length, 1);
  assert.equal((await nube.getAll('stockMovements')).length, 1);
  assert.ok(await nube.getBlob(hash), 'la imagen se subió al servidor');
  // Otro dispositivo ve todo.
  const otro = await s.dispositivo();
  assert.equal((await otro.getAll('products')).length, 1);
  // Y el respaldo de la nube vuelve a ser idéntico en datos.
  const otra = await createBackup(nube, { dispositivo: 'nube' });
  assert.equal((await validateBackup(otra.bytes)).ok, true);
});

test('remoto: con la base vacía o sin cambios, la actualización periódica no avisa cambios (no recarga pantallas)', async () => {
  const s = await servidor(); const a = await s.dispositivo();
  let avisos = 0; a.onChange(() => { avisos++; });
  await a.actualizar(); await a.actualizar(); await a.actualizar();
  assert.equal(avisos, 0, 'base vacía');
  const p = prod('X'); await a.transaction(['products'], 'rw', async (tx) => { await tx.add('products', p); });
  const tras = avisos; // el propio cambio avisa una vez
  await a.actualizar(); await a.actualizar(); // trae lo propio una vez (idempotente) y luego nada
  await a.actualizar(); const despues = avisos; await a.actualizar(); await a.actualizar();
  assert.equal(avisos, despues, 'sin cambios nuevos no hay más avisos');
  assert.ok(tras >= 1);
});

test('esquema SQL: ningún DELETE/UPDATE sin WHERE (Supabase los bloquea con pg_safeupdate)', () => {
  const sql = readFileSync(new URL('../supabase/01-esquema.sql', import.meta.url), 'utf8');
  for (const m of sql.matchAll(/^\s*(delete from [^;]*|update [^;]*);/gim)) assert.match(m[1], /\bwhere\b/i, `sin WHERE: ${m[1]}`);
});
