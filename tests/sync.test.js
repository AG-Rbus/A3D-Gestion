import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStoreLocal as nuevoStore, sembrarBobina, sembrarImagen } from './helpers.js';
import { MemoryFolder } from '../src/repositories/folder.js';
import { SyncService, MODOS } from '../src/services/syncService.js';
import { cloneDefaults } from '../src/config/defaults.js';
import { newRecord } from '../src/services/records.js';
import { decideSync, ACCIONES } from '../src/domain/syncDecision.js';

const TTL = 120000;

async function pc(nombre, carpeta, reloj, opciones = {}) {
  const store = await nuevoStore();
  const ctx = { deviceId: `dev-${nombre}`, deviceName: nombre };
  const ajustes = cloneDefaults();
  if (opciones.retencion) ajustes.respaldos.retencion = opciones.retencion;
  if (opciones.intervaloMinutos) ajustes.respaldos.intervaloMinutos = opciones.intervaloMinutos;
  const sync = new SyncService({ store, ctx, getSettings: async () => ajustes, now: reloj.now, lockTtlMs: TTL, debounceMs: 3.6e6, verifyDelayMs: 0 });
  return { store, ctx, sync, nombre };
}
function crearReloj() { const r = { t: 1_800_000_000_000, now: () => r.t, avanzar(ms) { r.t += ms; } }; return r; }
async function cliente(store, ctx, nombre) { await store.transaction(['customers'], 'rw', (tx) => tx.add('customers', newRecord({ nombre }, ctx))); }
async function leerSnap(carpeta) { return JSON.parse(await carpeta.readText('datos.json')); }

test('decideSync: tabla de decisiones', () => {
  const d = (folder, local, hasLocalData = true) => decideSync({ folder, local, hasLocalData }).accion;
  const L = (datasetId, baseRevision, dirty) => ({ datasetId, baseRevision, dirty });
  assert.equal(d(null, L(null, 0, true)), ACCIONES.PUBLICAR_LOCAL);
  assert.equal(d({ datasetId: 'X', revision: 3 }, L(null, 0, false), false), ACCIONES.CARGAR_CARPETA);
  assert.equal(d({ datasetId: 'X', revision: 3 }, L(null, 0, true), true), ACCIONES.ELEGIR_ORIGEN);
  assert.equal(d({ datasetId: 'Y', revision: 3 }, L('X', 3, false)), ACCIONES.DATASETS_DISTINTOS);
  assert.equal(d({ datasetId: 'X', revision: 3 }, L('X', 3, false)), ACCIONES.AL_DIA);
  assert.equal(d({ datasetId: 'X', revision: 3 }, L('X', 3, true)), ACCIONES.PUBLICAR_PENDIENTES);
  assert.equal(d({ datasetId: 'X', revision: 5 }, L('X', 3, false)), ACCIONES.CARGAR_CARPETA);
  assert.equal(d({ datasetId: 'X', revision: 5 }, L('X', 3, true)), ACCIONES.DIVERGENCIA);
  assert.equal(d({ datasetId: 'X', revision: 2 }, L('X', 3, false)), ACCIONES.CARPETA_DESACTUALIZADA);
});

test('primera publicación: una PC con datos crea datos.json y toma el control', async () => {
  const carpeta = new MemoryFolder('OneDrive'); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj);
  await sembrarBobina(A.store, A.ctx);
  const hash = await sembrarImagen(A.store);
  const st = await A.sync.attach(carpeta);
  assert.equal(st.modo, MODOS.EDICION);
  const snap = await leerSnap(carpeta);
  assert.equal(snap.revision, 1);
  assert.equal(snap.savedByDevice, 'PC-A');
  assert.equal(snap.data.spools.length, 1);
  assert.ok(await (await carpeta.sub('images')).readBytes(hash), 'la imagen se copió a la carpeta');
  assert.ok(await carpeta.readText('lock.json'));
  await A.sync.release();
});

test('segunda PC: carga los datos, queda en solo lectura y no puede escribir', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await sembrarBobina(A.store, A.ctx); const hash = await sembrarImagen(A.store);
  await A.sync.attach(carpeta);
  const st = await B.sync.attach(carpeta);
  assert.equal(st.modo, MODOS.SOLO_LECTURA);
  assert.equal(st.holder.deviceName, 'PC-A');
  assert.equal((await B.store.getAll('spools')).length, 1, 'B cargó los datos de la carpeta');
  assert.ok(await B.store.getBlob(hash), 'B cargó también la imagen');
  assert.equal(B.sync.canEdit(), false);
  assert.throws(() => B.sync.assertCanEdit(), /solo lectura/);
  await A.sync.release();
});

test('cambio de PC: A libera, B toma el control; B ve los cambios de A y publica los suyos', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  await cliente(A.store, A.ctx, 'Beto');
  await A.sync.flush();
  assert.equal((await leerSnap(carpeta)).revision, 2);
  await A.sync.release();

  await B.sync.attach(carpeta);
  assert.equal(B.sync.status().modo, MODOS.EDICION);
  assert.equal((await B.store.getAll('customers')).length, 2);
  await cliente(B.store, B.ctx, 'Carla');
  await B.sync.flush();
  const snap = await leerSnap(carpeta);
  assert.equal(snap.revision, 3);
  assert.equal(snap.data.customers.length, 3);
  assert.equal(snap.savedByDevice, 'PC-B');
  await B.sync.release();

  await A.sync.attach(carpeta); // A vuelve y recibe lo de B sin perder nada
  assert.equal((await A.store.getAll('customers')).length, 3);
});

test('bloqueo vencido: otra PC puede tomar el control; uno vigente exige confirmación explícita', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  await B.sync.attach(carpeta);
  assert.equal(B.sync.status().modo, MODOS.SOLO_LECTURA);

  let st = await B.sync.takeControl(); // bloqueo de A aún vigente
  assert.equal(st.modo, MODOS.SOLO_LECTURA);

  reloj.avanzar(TTL + 1000); // A dejó de dar señales (PC apagada o suspendida)
  st = await B.sync.takeControl();
  assert.equal(st.modo, MODOS.EDICION);
  assert.equal(JSON.parse(await carpeta.readText('lock.json')).deviceName, 'PC-B');
  await A.sync.release(); // A ya no es dueña del bloqueo: no debe borrar el de B
  assert.ok(await carpeta.readText('lock.json'), 'el bloqueo de B sigue en pie');
  await B.sync.release();
});

test('forzar el control con bloqueo vigente requiere forzar=true', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta); await B.sync.attach(carpeta);
  const st = await B.sync.takeControl({ forzar: true });
  assert.equal(st.modo, MODOS.EDICION);
  await B.sync.release(); await A.sync.release();
});

test('divergencia: nunca se pisan cambios; se ofrece elegir y se guarda copia de lo que se descarta', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  await A.sync.release();
  await B.sync.attach(carpeta);                     // B: base revisión 1, con control
  await cliente(B.store, B.ctx, 'Cambio-de-B');       // B edita localmente (aún sin volcar)

  reloj.avanzar(TTL + 1000);                         // B parece caída: A recupera el control y publica
  await A.sync.takeControl();
  await cliente(A.store, A.ctx, 'Cambio-de-A');
  await A.sync.flush();
  const revA = (await leerSnap(carpeta)).revision;
  assert.equal(revA, 2);

  // B (que cree tener el control) intenta volcar: debe frenarse
  await assert.rejects(B.sync.flush(), /La carpeta cambió/);
  assert.equal((await leerSnap(carpeta)).revision, revA, 'la carpeta no se tocó');
  assert.equal((await leerSnap(carpeta)).data.customers.some((c) => c.nombre === 'Cambio-de-B'), false);
  assert.equal(B.sync.status().modo, MODOS.DECISION);
  assert.equal(B.sync.status().pendiente.accion, ACCIONES.DIVERGENCIA);
  assert.equal((await B.store.getAll('customers')).some((c) => c.nombre === 'Cambio-de-B'), true, 'los datos locales de B siguen intactos');

  // Opción 1: usar la carpeta -> antes se guarda un respaldo de lo local
  await B.sync.resolve('usar_carpeta');
  const respaldos = await (await carpeta.sub('respaldos')).list();
  assert.ok(respaldos.some((n) => n.startsWith('antes-de-cargar-carpeta-')), 'quedó respaldo de lo local');
  assert.equal((await B.store.getAll('customers')).some((c) => c.nombre === 'Cambio-de-A'), true);
  await A.sync.release(); await B.sync.release();
});

test('divergencia: publicar lo local guarda antes la versión de la carpeta que reemplaza', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); const B = await pc('PC-B', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta); await A.sync.release();
  await B.sync.attach(carpeta);
  await cliente(B.store, B.ctx, 'Cambio-de-B');
  reloj.avanzar(TTL + 1000);
  await A.sync.takeControl(); await cliente(A.store, A.ctx, 'Cambio-de-A'); await A.sync.flush();
  reloj.avanzar(TTL + 1000); // el bloqueo de A también venció

  await assert.rejects(B.sync.flush(), /La carpeta cambió/);
  await B.sync.resolve('publicar_local');
  const snap = await leerSnap(carpeta);
  assert.equal(snap.revision, 3);
  assert.equal(snap.data.customers.some((c) => c.nombre === 'Cambio-de-B'), true);
  const respaldos = await (await carpeta.sub('respaldos')).list();
  assert.ok(respaldos.some((n) => /^datos-\d{8}-\d{6}-rev2\.json$/.test(n)), 'la revisión 2 (con el cambio de A) quedó respaldada');
  await B.sync.release();
});

test('carpeta desactualizada (OneDrive sin terminar de sincronizar): no escribe nada', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  await cliente(A.store, A.ctx, 'Beto'); await A.sync.flush(); // rev 2
  const rev2 = await carpeta.readText('datos.json');
  await cliente(A.store, A.ctx, 'Carla'); await A.sync.flush(); // rev 3
  await A.sync.release();

  await carpeta.writeText('datos.json', rev2); // la carpeta "vuelve" a la rev 2
  const st = await A.sync.attach(carpeta);
  assert.equal(st.modo, MODOS.DECISION);
  assert.equal(st.pendiente.accion, ACCIONES.CARPETA_DESACTUALIZADA);
  assert.equal((await leerSnap(carpeta)).revision, 2, 'no se sobrescribió la carpeta');
  assert.equal((await A.store.getAll('customers')).length, 3, 'la copia local sigue completa');
  await A.sync.release();
});

test('datos.json dañado o alterado: error claro y nada modificado', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj);
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta); await A.sync.release();

  await carpeta.writeText('datos.json', '{esto no es json');
  const B = await pc('PC-B', carpeta, reloj);
  let st = await B.sync.attach(carpeta);
  assert.equal(st.modo, MODOS.ERROR);
  assert.match(st.error, /dañado/);
  assert.equal((await B.store.getAll('customers')).length, 0);

  const snap = JSON.parse(new TextDecoder().decode(await (async () => { await carpeta.writeText('datos.json', JSON.stringify({ ...(await (async () => { const A2 = await pc('X', new MemoryFolder(), reloj); await cliente(A2.store, A2.ctx, 'Ana'); const f = new MemoryFolder(); await A2.sync.attach(f); await A2.sync.release(); return JSON.parse(await f.readText('datos.json')); })()), checksum: 'trucho' })); return carpeta.readBytes('datos.json'); })()));
  assert.equal(snap.checksum, 'trucho');
  const C = await pc('PC-C', carpeta, reloj);
  st = await C.sync.attach(carpeta);
  assert.equal(st.modo, MODOS.ERROR);
  assert.match(st.error, /suma de verificación/);
});

test('conjuntos de datos distintos: se exige decidir', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta); await A.sync.release();
  const B = await pc('PC-B', carpeta, reloj); await cliente(B.store, B.ctx, 'Otro-negocio');
  const st = await B.sync.attach(carpeta); // B tiene datos propios nunca sincronizados
  assert.equal(st.modo, MODOS.DECISION);
  assert.equal(st.pendiente.accion, ACCIONES.ELEGIR_ORIGEN);
  assert.equal((await B.store.getAll('customers'))[0].nombre, 'Otro-negocio');
  assert.equal((await leerSnap(carpeta)).data.customers[0].nombre, 'Ana');
  await B.sync.release();
});

test('copias en conflicto de OneDrive se avisan y no se fusionan', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta); await A.sync.release();
  await carpeta.writeText('datos-DESKTOP-ABC.json', '{}');
  const st = await A.sync.attach(carpeta);
  assert.ok(st.advertencias.some((a) => a.includes('datos-DESKTOP-ABC.json')));
  await A.sync.release();
});

test('fallo de escritura: los datos locales quedan intactos y pendientes de volcar', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj); await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  const antes = await carpeta.readText('datos.json');
  await cliente(A.store, A.ctx, 'Beto');
  carpeta.failWrites = true;
  await assert.rejects(A.sync.flush(), /Escritura simulada/);
  carpeta.failWrites = false;
  assert.equal(await carpeta.readText('datos.json'), antes, 'datos.json intacto');
  assert.equal((await A.store.getAll('customers')).length, 2, 'lo local sigue completo');
  await A.sync.flush(); // al recuperarse, se publica sin pérdida
  assert.equal((await leerSnap(carpeta)).data.customers.length, 2);
  await A.sync.release();
});

test('rotación de copias automáticas: conserva solo las últimas N y nunca toca datos.json', async () => {
  const carpeta = new MemoryFolder(); const reloj = crearReloj();
  const A = await pc('PC-A', carpeta, reloj, { retencion: 3, intervaloMinutos: 1 });
  await cliente(A.store, A.ctx, 'Ana');
  await A.sync.attach(carpeta);
  for (let i = 0; i < 6; i++) {
    reloj.avanzar(2 * 60000);
    await cliente(A.store, A.ctx, `C${i}`);
    await A.sync.flush();
  }
  const dir = await carpeta.sub('respaldos');
  const autos = (await dir.list()).filter((n) => n.startsWith('datos-'));
  assert.equal(autos.length, 3);
  assert.ok(await carpeta.readText('datos.json'));
  await A.sync.release();
});
