import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { MachineService } from '../src/services/machineService.js';
import { QuoteService, BajoCostoError } from '../src/services/quoteService.js';
import { TierService } from '../src/services/tierService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { sumarDias, estadoEfectivo, validateCabecera } from '../src/domain/quoteRules.js';

const G = (g) => Math.round(g * 100);

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 600000, mermaPct: 0 }, precios: { ...s.precios, metodoPredeterminado: 'margen', margenObjetivoPct: 40 } });
  const productos = new ProductService(store, ctxA, settings);
  const inv = new InventoryService(store, ctxA, settings);
  const recetas = new RecipeService(store, ctxA, settings);
  const maquinas = new MachineService(store, ctxA, settings);
  const presup = new QuoteService(store, ctxA, settings, recetas);
  const escalas = new TierService(store, ctxA);
  presup.ahora = () => new Date(2026, 9, 15, 12, 0, 0); // 15/10/2026
  let n = 0; const clave = () => `op-${++n}`;
  await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: G(1000), costoCentavos: 2500000 }, clave());
  const producto = await productos.crear({ nombre: 'Maceta' }, clave());
  const { version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: G(100), minImpresionPlaca: 120, piezasPorPlaca: 4, minPreparacion: 0, minManualUnidad: 0 }, clave());
  const entrada = (x = {}) => ({ cantidad: 1, piezasPorPlaca: 1, gramosPlacaCg: G(100), gramosSoporteCg: 0, mermaPct: 0, minImpresionPlaca: 60, minPreparacion: 0, minManualUnidad: 0, potenciaW: null, usoMaquinaHoraCentavos: null, materialRef: { costoCentavos: 2500000, pesoCg: G(1000) }, lineas: [], indirectos: [], ...x });
  const errores = async () => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');
  return { store, settings, presup, escalas, inv, recetas, maquinas, productos, producto, version, clave, entrada, errores };
}

test('reglas de fechas y estados', () => {
  assert.equal(sumarDias('2026-10-15', 15), '2026-10-30');
  assert.equal(sumarDias('2026-12-20', 15), '2027-01-04');
  assert.equal(sumarDias('2028-02-20', 10), '2028-03-01');
  assert.equal(estadoEfectivo({ estado: 'enviado', validaHasta: '2026-10-30' }, '2026-10-30'), 'enviado');
  assert.equal(estadoEfectivo({ estado: 'enviado', validaHasta: '2026-10-30' }, '2026-10-31'), 'vencido');
  assert.equal(estadoEfectivo({ estado: 'rechazado', validaHasta: '2026-10-30' }, '2027-01-01'), 'rechazado');
  assert.equal(estadoEfectivo({ estado: 'borrador', validaHasta: null }, '2027-01-01'), 'borrador');
  assert.ok(validateCabecera({ vigenciaDias: 0 }).length && validateCabecera({ vigenciaDias: 15, ivaActivo: true, ivaPct: 0 }).length);
});

test('crear: borrador numerado con los valores por defecto de Configuración (IVA desactivado)', async () => {
  const { presup, clave } = await entorno();
  const q = await presup.crear({ clienteNombre: 'Ana' }, clave());
  assert.equal(q.numero, 'P-0001');
  assert.equal(q.estado, 'borrador');
  assert.equal(q.vigenciaDias, 15);
  assert.equal(q.ivaActivo, false);
  assert.equal(q.fecha, '2026-10-15');
  assert.equal((await presup.crear({}, clave())).numero, 'P-0002');
  await assert.rejects(() => presup.crear({ vigenciaDias: 0 }, clave()), (e) => e.detalle.some((d) => /vigencia/.test(d)));
  await assert.rejects(() => presup.crear({}, 'op-1'), (e) => e.codigo === 'DUPLICADA');
});

test('agregar ítems: cálculo de costo y precio con la configuración, totales del presupuesto', async () => {
  const { presup, clave, entrada, errores } = await entorno();
  const q = await presup.crear({}, clave());
  const it = await presup.agregarItem(q.id, { descripcion: 'Pieza A', entrada: entrada() });
  assert.equal(it.calculado.costo.unitarioCentavos, 250000);
  assert.equal(it.calculado.linea.precioUnitarioCentavos, 416667);
  const it2 = await presup.agregarItem(q.id, { descripcion: 'Pieza B', entrada: entrada({ cantidad: 2, piezasPorPlaca: 2 }), precio: { metodo: 'recargo', recargoPct: 40 } });
  assert.equal(it2.calculado.linea.precioUnitarioCentavos, 175000);   // 2 piezas en 1 placa: costo unitario $1.250 × 1,40
  assert.equal(it2.calculado.linea.subtotalCentavos, 350000);
  const { cotizacion } = await presup.obtener(q.id);
  assert.equal(cotizacion.totales.subtotalCentavos, 416667 + 350000);
  assert.equal(cotizacion.totales.totalCentavos, 766667);
  assert.equal(cotizacion.totales.ivaCentavos, 0);
  await assert.rejects(() => presup.agregarItem(q.id, { descripcion: '', entrada: entrada() }), (e) => e.detalle.some((d) => /descripción/.test(d)));
  await assert.rejects(() => presup.agregarItem(q.id, { descripcion: 'x', entrada: entrada({ gramosPlacaCg: 0 }) }), (e) => e.detalle.some((d) => /gramos/.test(d)));
  assert.deepEqual(await errores(), []);
});

test('un presupuesto no mueve stock (R-01) y no es una venta', async () => {
  const { presup, store, inv, clave, entrada } = await entorno();
  const antes = (await store.getAll('stockMovements')).length;
  const q = await presup.crear({}, clave());
  await presup.agregarItem(q.id, { descripcion: 'A', entrada: entrada() });
  await presup.emitir(q.id, {}, clave());
  assert.equal((await store.getAll('stockMovements')).length, antes);
  assert.equal((await store.getAll('orders')).length, 0);
  assert.equal((await inv.listarBobinas())[0].saldoCache, G(1000));
});

test('editar ítem y cabecera recalcula; IVA una sola vez sobre el neto con descuento global', async () => {
  const { presup, clave, entrada } = await entorno();
  const q = await presup.crear({}, clave());
  const it = await presup.agregarItem(q.id, { descripcion: 'A', entrada: entrada(), precio: { metodo: 'manual', manualCentavos: 1000000 } });
  await presup.actualizarCabecera(q.id, { ivaActivo: true, ivaPct: 21, descuentoGlobal: { tipo: 'pct', valor: 10 } });
  let t = (await presup.obtener(q.id)).cotizacion.totales;
  assert.deepEqual([t.subtotalCentavos, t.descuentoGlobalCentavos, t.netoCentavos, t.ivaCentavos, t.totalCentavos], [1000000, 100000, 900000, 189000, 1089000]);
  await presup.actualizarItem(it.id, { entrada: entrada({ cantidad: 2, piezasPorPlaca: 2 }) });
  t = (await presup.obtener(q.id)).cotizacion.totales;
  assert.equal(t.subtotalCentavos, 2000000);
  assert.equal(t.totalCentavos, 2178000);
  await presup.eliminarItem(it.id);
  assert.equal((await presup.obtener(q.id)).cotizacion.totales.totalCentavos, 0);
  await assert.rejects(() => presup.actualizarCabecera(q.id, { ivaActivo: true, ivaPct: 0 }), /errores/);
});

test('escalas por cantidad: entran al cálculo y arrancan vacías', async () => {
  const { presup, escalas, clave, entrada, producto } = await entorno();
  assert.equal((await escalas.listar()).length, 0);
  const q = await presup.crear({}, clave());
  const sin = await presup.agregarItem(q.id, { descripcion: 'x10', entrada: entrada({ cantidad: 10, piezasPorPlaca: 10 }) });
  assert.equal(sin.calculado.linea.escala, null);
  assert.equal(sin.calculado.linea.precioUnitarioCentavos, 41667);
  const t = await escalas.crear({ desdeCantidad: 10, modo: 'unitario', tipo: 'pct', valor: 10 }, clave());
  await assert.rejects(() => escalas.crear({ desdeCantidad: 10, modo: 'subtotal', tipo: 'pct', valor: 5 }, clave()), (e) => e.detalle.some((d) => /Ya hay una escala/.test(d)));
  await assert.rejects(() => escalas.crear({ desdeCantidad: 1, modo: 'unitario', tipo: 'pct', valor: 5 }, clave()), /errores/);
  const con = await presup.actualizarItem(sin.id, { descripcion: 'x10' });
  assert.equal(con.calculado.linea.escala.valor, 10);
  assert.equal(con.calculado.linea.precioUnitarioCentavos, 37500);
  // una escala propia del producto reemplaza a las globales
  await escalas.crear({ productId: producto.id, desdeCantidad: 5, modo: 'unitario', tipo: 'pct', valor: 50 }, clave());
  const prod = await presup.agregarItem(q.id, { descripcion: 'del producto', productId: producto.id, entrada: entrada({ cantidad: 10, piezasPorPlaca: 10 }) });
  assert.equal(prod.calculado.linea.escala.valor, 50);
  await escalas.actualizar(t.id, { valor: 20 });
  await escalas.eliminar(t.id);
  assert.equal((await escalas.listar()).length, 1);
});

test('emitir exige ítems y congela; el emitido no se edita (se duplica)', async () => {
  const { presup, clave, entrada, store } = await entorno();
  const q = await presup.crear({ clienteNombre: 'Ana', clienteContacto: 'ana@mail.com' }, clave());
  await assert.rejects(() => presup.emitir(q.id, {}, clave()), /al menos un ítem/);
  const it = await presup.agregarItem(q.id, { descripcion: 'A', entrada: entrada() });
  const e = await presup.emitir(q.id, {}, clave());
  assert.equal(e.estado, 'enviado');
  assert.equal(e.fechaEmision, '2026-10-15');
  assert.equal(e.validaHasta, '2026-10-30');
  assert.ok(e.settingsSnapshotId);
  assert.equal((await store.getAll('settingsSnapshots')).length, 1);
  assert.equal((await presup.obtener(q.id)).items[0].congelado, true);
  await assert.rejects(() => presup.agregarItem(q.id, { descripcion: 'B', entrada: entrada() }), /ya fue emitido/);
  await assert.rejects(() => presup.actualizarItem(it.id, { descripcion: 'otro' }), /ya fue emitido/);
  await assert.rejects(() => presup.eliminarItem(it.id), /ya fue emitido/);
  await assert.rejects(() => presup.actualizarCabecera(q.id, { clienteNombre: 'Otra' }), /ya fue emitido/);
  await assert.rejects(() => presup.eliminar(q.id), /ya fue emitido/);
  await assert.rejects(() => presup.emitir(q.id, {}, clave()), /ya fue emitido/);
  await assert.rejects(() => store.transaction(['settingsSnapshots'], 'rw', (tx) => tx.put('settingsSnapshots', { ...e, id: e.settingsSnapshotId })), /inmutable|immutable|No se puede/i);
});

test('J7 · un cambio posterior de tarifas, escalas o recetas no altera el presupuesto emitido', async () => {
  const { presup, settings, escalas, recetas, producto, version, clave, entrada } = await entorno();
  const q = await presup.crear({}, clave());
  await presup.agregarItem(q.id, { descripcion: 'Maceta', productId: producto.id, recipeVersionId: version.id, entrada: await presup.entradaDesdeReceta(version.id, 4) });
  await presup.emitir(q.id, {}, clave());
  const antes = await presup.obtener(q.id);
  const s = await settings.get();
  await settings.save({ ...s, tarifas: { ...s.tarifas, manoObraHoraCentavos: 9000000, kwhCentavos: 99999 }, precios: { ...s.precios, margenObjetivoPct: 80 }, redondeo: { modo: 'arriba', pasoCentavos: 10000 } });
  await escalas.crear({ desdeCantidad: 2, modo: 'unitario', tipo: 'pct', valor: 90 }, clave());
  await assert.rejects(() => recetas.actualizarVersion(version.id, { gramosPlacaCg: G(999) }), /ya se usó/, 'la versión usada en un presupuesto es inmutable');
  const despues = await presup.obtener(q.id);
  assert.deepEqual(despues.cotizacion.totales, antes.cotizacion.totales);
  assert.deepEqual(despues.items[0].calculado, antes.items[0].calculado);
  assert.equal(despues.snapshot.tarifas.manoObraHoraCentavos, 600000, 'el snapshot conserva las tarifas con las que se emitió');
  assert.equal(despues.snapshot.escalas.length, 0);
  // un duplicado SÍ toma los valores actuales
  const dup = await presup.duplicar(q.id, clave());
  const d = await presup.obtener(dup.id);
  assert.equal(d.cotizacion.estado, 'borrador');
  assert.notEqual(d.cotizacion.totales.totalCentavos, antes.cotizacion.totales.totalCentavos);
  assert.equal(d.items[0].calculado.linea.escala.valor, 90);
});

test('bajo costo: advierte y exige confirmación explícita para emitir', async () => {
  const { presup, clave, entrada } = await entorno();
  const q = await presup.crear({}, clave());
  await presup.agregarItem(q.id, { descripcion: 'Regalo', entrada: entrada(), precio: { metodo: 'manual', manualCentavos: 100000 } });
  assert.equal((await presup.obtener(q.id)).items[0].calculado.linea.bajoCosto, true);
  assert.equal((await presup.obtener(q.id)).cotizacion.totales.bajoCosto, true);
  await assert.rejects(() => presup.emitir(q.id, {}, clave()), (e) => e instanceof BajoCostoError && e.codigo === 'BAJO_COSTO' && e.detalle.items[0] === 'Regalo');
  assert.equal((await presup.obtener(q.id)).cotizacion.estado, 'borrador');
  const e = await presup.emitir(q.id, { confirmaBajoCosto: true }, clave());
  assert.equal(e.estado, 'enviado');
  assert.equal((await presup.obtener(q.id)).snapshot.confirmoBajoCosto, true);
});

test('vencimiento calculado por fecha, rechazo y listado', async () => {
  const { presup, clave, entrada } = await entorno();
  const q = await presup.crear({ vigenciaDias: 5 }, clave());
  await presup.agregarItem(q.id, { descripcion: 'A', entrada: entrada() });
  await assert.rejects(() => presup.rechazar(q.id, 'x'), /enviados/);
  await presup.emitir(q.id, {}, clave());
  assert.equal((await presup.listar())[0].estadoEfectivo, 'enviado');
  presup.ahora = () => new Date(2026, 9, 21, 9, 0, 0);
  assert.equal((await presup.listar())[0].estadoEfectivo, 'vencido');
  assert.equal((await presup.listar())[0].estado, 'enviado', 'vencido no se guarda');
  const r = await presup.rechazar(q.id, 'Muy caro');
  assert.equal(r.estado, 'rechazado');
  assert.equal((await presup.listar())[0].estadoEfectivo, 'rechazado');
});

test('eliminar borrador; el borrador con ítems de receta fija la versión (R-09)', async () => {
  const { presup, recetas, producto, version, clave } = await entorno();
  const q = await presup.crear({}, clave());
  await presup.agregarItem(q.id, { descripcion: 'M', productId: producto.id, recipeVersionId: version.id, entrada: await presup.entradaDesdeReceta(version.id, 4) });
  assert.equal(await recetas.versionEnUso(version.id), true);
  await presup.eliminar(q.id);
  assert.equal((await presup.listar()).length, 0);
});

test('entradaDesdeReceta: toma el costo de las bobinas, la máquina y las líneas de la versión', async () => {
  const { presup, recetas, maquinas, version, clave } = await entorno();
  const maq = await maquinas.crear({ nombre: 'A1', potenciaW: 200, tarifaUsoHoraCentavos: 30000 }, clave());
  const { version: v2 } = await recetas.crear((await recetas.obtener(version.recipeId)).producto.id, { nombre: 'Con máquina' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: G(100), minImpresionPlaca: 120, piezasPorPlaca: 4, machineId: maq.id }, clave());
  await recetas.agregarLinea(v2.id, { descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000 });
  const en = await presup.entradaDesdeReceta(v2.id, 8);
  assert.deepEqual(en.materialRef, { costoCentavos: 2500000, pesoCg: G(1000) });
  assert.equal(en.potenciaW, 200);
  assert.equal(en.usoMaquinaHoraCentavos, 30000);
  assert.equal(en.lineas.length, 1);
  assert.equal(en.cantidad, 8);
  const r = await presup.previsualizarItem({ descripcion: 'x', entrada: en, precio: { metodo: 'margen', margenPct: 40 } });
  assert.equal(r.costo.placas, 2);
  assert.equal(r.costo.desglose.usoMaquina, 120000);        // 4 h × $300
  assert.equal(r.costo.desglose.insumos, 80000);            // 2 × $50 × 8
  const ref = await presup.referenciaPorTexto('pla', 'rojo');
  assert.equal(ref.costoCentavos, 2500000);
  assert.equal(await presup.referenciaPorTexto('PETG', ''), null);
});

test('respaldo y restauración conservan presupuestos, ítems, snapshots y escalas', async () => {
  const { store, presup, escalas, clave, entrada, errores } = await entorno();
  await escalas.crear({ desdeCantidad: 10, modo: 'unitario', tipo: 'pct', valor: 10 }, clave());
  const q = await presup.crear({ clienteNombre: 'Ana' }, clave());
  await presup.agregarItem(q.id, { descripcion: 'A', entrada: entrada({ cantidad: 10, piezasPorPlaca: 10 }) });
  await presup.emitir(q.id, {}, clave());
  assert.deepEqual(await errores(), []);
  const { bytes } = await createBackup(store, { dispositivo: 'PC-A' });
  const val = await validateBackup(bytes);
  assert.equal(val.ok, true, val.errores.join(' '));
  const otro = await nuevoStore();
  await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  const p2 = new QuoteService(otro, ctxA, new SettingsService(otro, ctxA), null);
  const d = await p2.obtener(q.id);
  assert.equal(d.items.length, 1);
  assert.equal(d.snapshot.escalas.length, 1);
  assert.equal(d.cotizacion.totales.totalCentavos, 375000);
  assert.deepEqual(checkIntegrity(await otro.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});
