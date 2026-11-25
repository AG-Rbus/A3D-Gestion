import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { MachineService } from '../src/services/machineService.js';
import { JobService } from '../src/services/jobService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { calcularPrevisto, validateCierre } from '../src/domain/jobRules.js';

const G = (g) => Math.round(g * 100);

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const svc = {
    productos: new ProductService(store, ctxA, settings), inv: new InventoryService(store, ctxA, settings), recetas: new RecipeService(store, ctxA, settings),
    maquinas: new MachineService(store, ctxA, settings), trabajos: new JobService(store, ctxA, settings)
  };
  let n = 0; const clave = () => `op-${++n}`;
  await settings.save({ ...(await settings.get()), tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 600000, mermaPct: 0 } });
  const producto = await svc.productos.crear({ nombre: 'Maceta' }, clave());
  const { version, receta } = await svc.recetas.crear(producto.id, { nombre: 'Estándar' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: G(100), gramosSoporteCg: G(10), minImpresionPlaca: 120, piezasPorPlaca: 4 }, clave());
  const { spool } = await svc.inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: G(1000), taraCg: G(250), costoCentavos: 2500000 }, clave());
  const maquina = await svc.maquinas.crear({ nombre: 'A1', potenciaW: 150, tarifaUsoHoraCentavos: 30000 }, clave());
  const errores = async () => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');
  const iniciado = async (piezas = 10) => { const j = await svc.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: piezas, machineId: maquina.id }, clave()); return svc.trabajos.iniciar(j.id); };
  return { store, settings, ...svc, clave, producto, version, receta, spool, maquina, errores, iniciado };
}
const cierre = (spoolId, gramosCg, extra = {}) => ({ resultado: 'ok', piezasBuenas: 10, minutosReales: 380, minutosManuales: 30, consumos: [{ spoolId, gramosCg }], ...extra });

test('calcularPrevisto y validateCierre', () => {
  const v = { gramosPlacaCg: G(100), gramosSoporteCg: G(10), minImpresionPlaca: 120, piezasPorPlaca: 4 };
  assert.deepEqual(calcularPrevisto(v, 10), { placas: 3, gramosPrevistosCg: G(330), minutosPrevistos: 360 });
  assert.throws(() => calcularPrevisto(v, 0), /entero/);
  assert.deepEqual(validateCierre(cierre('s', 100)), []);
  assert.ok(validateCierre({ ...cierre('s', 100), resultado: 'x' }).some((m) => /resultado/.test(m)));
  assert.ok(validateCierre({ ...cierre('s', 100), minutosReales: 0 }).some((m) => /minutos reales/.test(m)));
  assert.ok(validateCierre({ ...cierre('s', 100), resultado: 'fallido', piezasBuenas: 0 }).some((m) => /motivo/.test(m)));
  assert.ok(validateCierre({ ...cierre('s', 100), consumos: [] }).some((m) => /consumo de material/.test(m)));
  assert.deepEqual(validateCierre({ resultado: 'fallido', piezasBuenas: 0, minutosReales: 5, motivoFalla: 'Se despegó', consumos: [] }), []);
  assert.ok(validateCierre({ ...cierre('s', 100), consumos: [{ spoolId: 's', gramosCg: 1 }, { spoolId: 's', gramosCg: 1 }] }).some((m) => /dos veces/.test(m)));
});

test('planificar: numera, calcula lo previsto y no toca el stock', async () => {
  const { trabajos, inv, version, spool, maquina, clave } = await entorno();
  const j = await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 10, machineId: maquina.id }, clave());
  assert.equal(j.numero, 'T-0001');
  assert.equal(j.placas, 3);
  assert.equal(j.gramosPrevistosCg, G(330));
  assert.equal(j.estado, 'planificado');
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(1000));
  await assert.rejects(() => trabajos.planificar({ recipeVersionId: 'nope', piezasPrevistas: 1 }, clave()), /No existe/);
  const act = await trabajos.actualizar(j.id, { piezasPrevistas: 4 });
  assert.equal(act.placas, 1);
  await assert.rejects(() => trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 10 }, 'op-1'), (e) => e.codigo === 'DUPLICADA');
});

test('planificar vuelve inmutable la versión de la receta (R-09)', async () => {
  const { trabajos, recetas, receta, version, clave } = await entorno();
  await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 4 }, clave());
  assert.equal(await recetas.versionEnUso(version.id), true);
  await assert.rejects(() => recetas.actualizarVersion(version.id, { gramosPlacaCg: G(1) }), /ya se usó/);
  const v2 = await recetas.crearNuevaVersion(receta.id, null, clave());
  await recetas.actualizarVersion(v2.id, { gramosPlacaCg: G(120) });
});

test('iniciar no descuenta material; exige máquina operativa y libre', async () => {
  const { trabajos, maquinas, inv, version, spool, maquina, clave } = await entorno();
  const j1 = await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 4 }, clave());
  await assert.rejects(() => trabajos.iniciar(j1.id), /Elegí la máquina/);
  const en = await trabajos.iniciar(j1.id, maquina.id);
  assert.equal(en.estado, 'en_curso');
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(1000), 'iniciar no descuenta');
  const j2 = await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 4 }, clave());
  await assert.rejects(() => trabajos.iniciar(j2.id, maquina.id), /ya tiene en curso/);
  await trabajos.cancelar(j1.id, 'Se cortó la luz');
  await maquinas.cambiarEstado(maquina.id, 'mantenimiento');
  await assert.rejects(() => trabajos.iniciar(j2.id, maquina.id), /mantenimiento/);
});

test('cerrar: consumo real una sola vez con referencia al trabajo, piezas y horas', async () => {
  const { trabajos, inv, maquinas, spool, maquina, iniciado, clave, errores } = await entorno();
  const j = await iniciado();
  const cerrado = await trabajos.cerrar(j.id, cierre(spool.id, G(325)), 'cierre-1');
  assert.equal(cerrado.estado, 'cerrado');
  assert.equal(cerrado.piezasBuenas, 10);
  assert.equal(cerrado.cierreOperacionKey, 'cierre-1');
  const { spool: s, movimientos } = await inv.obtenerBobina(spool.id);
  assert.equal(s.saldoCache, G(675));
  const consumo = movimientos.find((m) => m.tipo === 'consumo_produccion');
  assert.equal(consumo.refTipo, 'trabajo');
  assert.equal(consumo.refId, j.id);
  const det = await trabajos.obtener(j.id);
  assert.equal(det.consumos.length, 1);
  assert.equal(det.consumos[0].gramosRealesCg, G(325));
  assert.equal(det.consumos[0].gramosPrevistosCg, G(330));
  assert.equal(det.consumos[0].movimiento.id, consumo.id);
  assert.equal((await maquinas.obtener(maquina.id)).maquina.minutosAcumulados, 380);
  // segundo cierre (doble clic o repetición) no vuelve a descontar
  await assert.rejects(() => trabajos.cerrar(j.id, cierre(spool.id, G(325)), 'cierre-1'), (e) => e.codigo === 'DUPLICADA');
  await assert.rejects(() => trabajos.cerrar(j.id, cierre(spool.id, G(325)), clave()), /ya está cerrado/);
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(675));
  assert.deepEqual(await errores(), []);
});

test('cerrar con faltante: exige ajuste y deja todo o nada en una transacción', async () => {
  const { trabajos, inv, spool, iniciado, clave, errores, store } = await entorno();
  await inv.ajustarInventario(spool.id, -G(950), 'Conteo', clave()); // quedan 50 g
  const j = await iniciado();
  await assert.rejects(() => trabajos.cerrar(j.id, cierre(spool.id, G(120)), clave()), (e) => e.codigo === 'FALTANTE' && e.detalle.faltantes[0].diferenciaCg === G(70) && e.detalle.faltantes[0].codigo === 'B-0001');
  assert.equal((await trabajos.obtener(j.id)).trabajo.estado, 'en_curso', 'sigue en curso');
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(50));
  assert.equal((await store.getAll('jobConsumptions')).length, 0);
  const c = await trabajos.cerrar(j.id, cierre(spool.id, G(120), { consumos: [{ spoolId: spool.id, gramosCg: G(120), ajusteMotivo: 'La bobina traía más' }] }), clave());
  assert.equal(c.estado, 'cerrado');
  const det = await trabajos.obtener(j.id);
  assert.ok(det.consumos[0].ajuste);
  assert.equal(det.consumos[0].ajuste.cantidad, G(70));
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, 0);
  assert.deepEqual(await errores(), []);
});

test('cerrar con dos bobinas: si una falla por faltante no se descuenta ninguna', async () => {
  const { trabajos, inv, spool, iniciado, clave } = await entorno();
  const b2 = (await inv.crearBobina({ marca: 'B', material: 'PLA', color: 'Rojo', pesoInicialCg: G(100), costoCentavos: 1000000 }, clave())).spool;
  const j = await iniciado();
  await assert.rejects(() => trabajos.cerrar(j.id, cierre(spool.id, G(200), { consumos: [{ spoolId: spool.id, gramosCg: G(200) }, { spoolId: b2.id, gramosCg: G(150) }] }), clave()), (e) => e.codigo === 'FALTANTE' && e.detalle.faltantes.length === 1 && e.detalle.faltantes[0].spoolId === b2.id);
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(1000));
  assert.equal((await inv.obtenerBobina(b2.id)).spool.saldoCache, G(100));
  await trabajos.cerrar(j.id, cierre(spool.id, 0, { consumos: [{ spoolId: spool.id, gramosCg: G(200) }, { spoolId: b2.id, gramosCg: G(100) }] }), clave());
  assert.equal((await inv.obtenerBobina(b2.id)).spool.estado, 'agotada');
});

test('trabajo fallido registra el consumo real del intento y permite reimprimir', async () => {
  const { trabajos, maquinas, inv, spool, maquina, iniciado, clave } = await entorno();
  const j = await iniciado();
  const c = await trabajos.cerrar(j.id, { resultado: 'parcial', piezasBuenas: 6, minutosReales: 200, motivoFalla: 'Se despegó la última placa', consumos: [{ spoolId: spool.id, gramosCg: G(250) }] }, clave());
  assert.equal(c.resultado, 'parcial');
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(750));
  assert.equal((await maquinas.obtener(maquina.id)).maquina.minutosAcumulados, 200, 'la máquina trabajó aunque falló');
  const r = await trabajos.reimprimir(j.id, clave());
  assert.equal(r.reimpresionDeId, j.id);
  assert.equal(r.piezasPrevistas, 4);
  assert.equal(r.estado, 'planificado');
  assert.notEqual(r.id, j.id);
  await assert.rejects(() => trabajos.reimprimir(r.id, clave()), /fallidos o parciales/);
  // fallido sin consumo (se cortó al empezar)
  const j2 = await trabajos.iniciar(r.id);
  await trabajos.cerrar(j2.id, { resultado: 'fallido', piezasBuenas: 0, minutosReales: 5, motivoFalla: 'No adhirió', consumos: [] }, clave());
});

test('cancelar exige motivo y no aplica a trabajos cerrados', async () => {
  const { trabajos, spool, iniciado, clave } = await entorno();
  const j = await iniciado();
  await assert.rejects(() => trabajos.cancelar(j.id, ' '), /motivo/);
  await trabajos.cerrar(j.id, cierre(spool.id, G(100)), clave());
  await assert.rejects(() => trabajos.cancelar(j.id, 'x'), /no se puede cancelar/);
});

test('costo real: material de los movimientos + uso de máquina + mano de obra reales', async () => {
  const { trabajos, spool, iniciado, clave } = await entorno();
  const j = await iniciado();
  await assert.rejects(() => trabajos.costoReal(j.id), /cerrado/);
  await trabajos.cerrar(j.id, cierre(spool.id, G(325)), clave());
  const c = await trabajos.costoReal(j.id);
  assert.equal(c.real, true);
  assert.equal(c.materialCentavos, 812500);       // 325 g × $25/g
  assert.equal(c.usoMaquinaCentavos, 190000);     // 380 min × $300/h
  assert.equal(c.manoObraCentavos, 300000);       // 30 min × $6.000/h
  assert.equal(c.electricidadCentavos, 14250);    // potencia × 380 min × tarifa kWh (Etapa 7+)
  assert.equal(c.totalCentavos, 1302500 + 14250);
});

test('respaldo y restauración conservan trabajos, consumos y mantenimientos', async () => {
  const { store, trabajos, maquinas, spool, maquina, iniciado, clave } = await entorno();
  const j = await iniciado();
  await trabajos.cerrar(j.id, cierre(spool.id, G(325)), clave());
  await maquinas.registrarMantenimiento(maquina.id, { tipo: 'limpieza', descripcion: 'Limpieza de boquilla', fecha: '2026-10-15' }, clave());
  const { bytes } = await createBackup(store, { dispositivo: 'PC-A' });
  const val = await validateBackup(bytes);
  assert.equal(val.ok, true, val.errores.join(' '));
  const otro = await nuevoStore();
  await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  const t2 = new JobService(otro, ctxA, new SettingsService(otro, ctxA));
  const det = await t2.obtener(j.id);
  assert.equal(det.consumos.length, 1);
  assert.equal(det.trabajo.estado, 'cerrado');
  assert.deepEqual(checkIntegrity(await otro.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});
