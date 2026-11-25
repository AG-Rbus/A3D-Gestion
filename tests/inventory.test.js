import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { InventoryService, FaltanteError } from '../src/services/inventoryService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import {
  validateSpool, bobinaVacia, pesoNetoDesdeBruto, calcularConsumo, valorMaterial, nivelAlerta, estadoTrasSaldo
} from '../src/domain/inventoryRules.js';

const G = (g) => Math.round(g * 100); // gramos -> cg

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const inv = new InventoryService(store, ctxA, settings);
  let n = 0;
  const clave = () => `op-${++n}`;
  const datos = (extra = {}) => ({ marca: 'Grilon3', material: 'PLA', color: 'Rojo', pesoInicialCg: G(1000), taraCg: G(250), costoCentavos: 2500000, ...extra });
  return { store, settings, inv, clave, datos };
}
const errores = async (store) => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');

// ---------- Reglas puras ----------
test('validateSpool exige código, marca, material, color y peso positivo', () => {
  const ok = { ...bobinaVacia(), id: 'a', codigo: 'B-1', marca: 'X', material: 'PLA', color: 'Azul', pesoInicialCg: 100000 };
  assert.deepEqual(validateSpool(ok), []);
  assert.ok(validateSpool({ ...ok, marca: '' }).some((m) => /marca/.test(m)));
  assert.ok(validateSpool({ ...ok, material: '' }).some((m) => /material/.test(m)));
  assert.ok(validateSpool({ ...ok, color: ' ' }).some((m) => /color/.test(m)));
  assert.ok(validateSpool({ ...ok, pesoInicialCg: 0 }).some((m) => /peso neto/.test(m)));
  assert.ok(validateSpool({ ...ok, costoCentavos: -5 }).some((m) => /costo/.test(m)));
  assert.ok(validateSpool({ ...ok, codigo: 'b-1' }, [{ id: 'z', codigo: 'B-1' }]).some((m) => /Ya existe/.test(m)));
});

test('pesaje, consumo, valor y alertas', () => {
  assert.equal(pesoNetoDesdeBruto(G(700), G(250)), G(450));
  assert.throws(() => pesoNetoDesdeBruto(G(100), G(250)), /menor que la tara/);
  assert.throws(() => pesoNetoDesdeBruto(G(100), null), /tara/);
  assert.deepEqual(calcularConsumo(G(50), G(30)), { faltanteCg: 0, requiereAjuste: false });
  assert.deepEqual(calcularConsumo(G(50), G(80)), { faltanteCg: G(30), requiereAjuste: true });
  assert.throws(() => calcularConsumo(G(50), 0), /mayor que cero/);
  // 1000 g a $25.000,00 -> 100 g valen $2.500,00
  assert.equal(valorMaterial(G(100), { costoCentavos: 2500000, pesoInicialCg: G(1000) }), 250000);
  assert.equal(nivelAlerta({ estado: 'en_uso', saldoCache: G(40) }, 50), 'casi_vacia');
  assert.equal(nivelAlerta({ estado: 'en_uso', saldoCache: G(40) }, 0), 'ok');
  assert.equal(nivelAlerta({ estado: 'en_uso', saldoCache: 0 }, 50), 'agotada');
  assert.equal(estadoTrasSaldo('en_uso', 0), 'agotada');
  assert.equal(estadoTrasSaldo('agotada', 500), 'en_uso');
});

// ---------- Servicio ----------
test('crearBobina: código automático, compra inicial y saldo = suma de movimientos', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool, movimiento } = await inv.crearBobina(datos(), clave());
  assert.equal(spool.codigo, 'B-0001');
  assert.equal(spool.saldoCache, G(1000));
  assert.equal(movimiento.tipo, 'compra');
  assert.equal(movimiento.saldoResultante, G(1000));
  assert.equal(movimiento.valorCentavos, 2500000);
  const b = await inv.crearBobina(datos({ color: 'Negro' }), clave());
  assert.equal(b.spool.codigo, 'B-0002');
  await assert.rejects(() => inv.crearBobina(datos({ marca: '' }), clave()), (e) => e.detalle.some((d) => /marca/.test(d)));
});

test('doble clic: la misma clave no duplica la bobina ni el movimiento', async () => {
  const { inv, store, datos } = await entorno();
  await inv.crearBobina(datos(), 'k1');
  await assert.rejects(() => inv.crearBobina(datos(), 'k1'), (e) => e.codigo === 'DUPLICADA');
  assert.equal((await store.getAll('spools')).length, 1);
  assert.equal((await store.getAll('stockMovements')).length, 1);
});

test('consumo normal descuenta, marca en uso y valora por la bobina', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos(), clave());
  const r = await inv.registrarConsumo(spool.id, G(120), { refTipo: 'trabajo', refId: 'T1' }, clave());
  assert.equal(r.spool.saldoCache, G(880));
  assert.equal(r.spool.estado, 'en_uso');
  assert.equal(r.movimientos.length, 1);
  assert.equal(r.movimientos[0].valorCentavos, -300000);
});

test('consumo mayor al saldo: no se bloquea el trabajo pero exige ajuste trazable (misma transacción, saldo nunca negativo)', async () => {
  const { inv, store, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos({ pesoInicialCg: G(100) }), clave());
  await inv.registrarConsumo(spool.id, G(80), {}, clave()); // quedan 20 g
  await assert.rejects(() => inv.registrarConsumo(spool.id, G(50), {}, clave()), (e) => e instanceof FaltanteError && e.codigo === 'FALTANTE' && e.detalle.diferenciaCg === G(30));
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache, G(20), 'el rechazo no cambia nada');
  await assert.rejects(() => inv.registrarConsumo(spool.id, G(50), { ajuste: { motivo: ' ' } }, clave()), /motivo/);
  assert.equal((await inv.obtenerBobina(spool.id)).movimientos.length, 2, 'tampoco quedó un ajuste a medias');
  const r = await inv.registrarConsumo(spool.id, G(50), { ajuste: { motivo: 'La bobina traía más material' } }, clave());
  assert.deepEqual(r.movimientos.map((m) => m.tipo), ['ajuste_inventario', 'consumo_produccion']);
  assert.equal(r.movimientos[0].cantidad, G(30));
  assert.match(r.movimientos[0].motivo, /traía más material/);
  assert.equal(r.spool.saldoCache, 0);
  assert.equal(r.spool.estado, 'agotada');
  assert.ok(r.movimientos.every((m) => m.saldoResultante >= 0));
  assert.deepEqual(await errores(store), []);
});

test('bobina agotada o descartada no admite consumos', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos({ pesoInicialCg: G(10) }), clave());
  await inv.registrarConsumo(spool.id, G(10), {}, clave());
  await assert.rejects(() => inv.registrarConsumo(spool.id, G(1), {}, clave()), /agotada/);
  const b = (await inv.crearBobina(datos({ color: 'Verde' }), clave())).spool;
  await inv.descartar(b.id, 'Húmeda', clave());
  await assert.rejects(() => inv.registrarConsumo(b.id, G(1), {}, clave()), /descartada/);
  await assert.rejects(() => inv.ajustarInventario(b.id, G(1), 'x', clave()), /descartada/);
});

test('ajuste por pesaje: neto = bruto − tara y deja movimiento; sin diferencia solo guarda la medida', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos(), clave());
  const r = await inv.ajustarPorPesaje(spool.id, G(700), {}, clave()); // neto 450 vs saldo 1000
  assert.equal(r.netoCg, G(450));
  assert.equal(r.diferenciaCg, -G(550));
  assert.equal(r.spool.saldoCache, G(450));
  assert.equal(r.movimiento.tipo, 'ajuste_pesaje');
  const s = await inv.ajustarPorPesaje(spool.id, G(700), {}, clave());
  assert.equal(s.movimiento, null);
  assert.equal((await inv.movimientos(spool.id)).length, 2);
  await assert.rejects(() => inv.ajustarPorPesaje(spool.id, G(100), {}, clave()), /tara/);
  const sinTara = (await inv.crearBobina(datos({ taraCg: null, color: 'Gris' }), clave())).spool;
  await assert.rejects(() => inv.ajustarPorPesaje(sinTara.id, G(500), {}, clave()), /tara/);
});

test('ajuste de inventario: motivo obligatorio y nunca deja saldo negativo', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos({ pesoInicialCg: G(100) }), clave());
  await assert.rejects(() => inv.ajustarInventario(spool.id, G(5), '', clave()), /motivo/);
  await assert.rejects(() => inv.ajustarInventario(spool.id, 0, 'x', clave()), /distinto de cero/);
  await assert.rejects(() => inv.ajustarInventario(spool.id, -G(101), 'Conteo', clave()), /negativo/);
  const r = await inv.ajustarInventario(spool.id, -G(40), 'Conteo físico', clave());
  assert.equal(r.spool.saldoCache, G(60));
});

test('merma, devolución, descarte y cambio de ubicación', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos(), clave());
  await assert.rejects(() => inv.registrarMerma(spool.id, G(5), '', clave()), /motivo/);
  await inv.registrarMerma(spool.id, G(5), 'Purga', clave());
  await inv.devolverAProveedor(spool.id, G(10), 'Defectuosa', clave());
  const u = await inv.cambiarUbicacion(spool.id, 'Estante 2', clave());
  assert.equal(u.movimiento.cantidad, 0);
  assert.equal(u.spool.ubicacion, 'Estante 2');
  await assert.rejects(() => inv.cambiarUbicacion(spool.id, 'Estante 2', clave()), /misma/);
  const d = await inv.descartar(spool.id, 'Húmeda', clave());
  assert.equal(d.spool.estado, 'descartada');
  assert.equal(d.spool.saldoCache, 0);
  assert.equal(d.movimiento.tipo, 'baja_descarte');
  assert.equal(d.movimiento.cantidad, -G(985));
});

test('reversión: movimiento inverso trazable, una sola vez, y respeta saldo ≥ 0', async () => {
  const { inv, store, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos({ pesoInicialCg: G(100) }), clave());
  const c = await inv.registrarConsumo(spool.id, G(30), {}, clave());
  const mc = c.movimientos[0];
  await assert.rejects(() => inv.revertirMovimiento(mc.id, '', clave()), /motivo/);
  const r = await inv.revertirMovimiento(mc.id, 'Impresión cancelada', clave());
  assert.equal(r.movimiento.reversaDeId, mc.id);
  assert.equal(r.movimiento.cantidad, G(30));
  assert.equal(r.spool.saldoCache, G(100));
  await assert.rejects(() => inv.revertirMovimiento(mc.id, 'otra vez', clave()), /ya fue revertido/);
  await assert.rejects(() => inv.revertirMovimiento(r.movimiento.id, 'x', clave()), /reversión no se puede/);
  // revertir la compra con consumos posteriores dejaría saldo negativo
  await inv.registrarConsumo(spool.id, G(10), {}, clave());
  const compra = (await inv.movimientos(spool.id)).find((m) => m.tipo === 'compra');
  await assert.rejects(() => inv.revertirMovimiento(compra.id, 'error de carga', clave()), /negativo/);
  assert.equal((await inv.idsRevertidos(spool.id)).has(mc.id), true);
  assert.deepEqual(await errores(store), []);
});

test('un agotamiento revertido vuelve a estar en uso', async () => {
  const { inv, clave, datos } = await entorno();
  const { spool } = await inv.crearBobina(datos({ pesoInicialCg: G(10) }), clave());
  const c = await inv.registrarConsumo(spool.id, G(10), {}, clave());
  assert.equal(c.spool.estado, 'agotada');
  const r = await inv.revertirMovimiento(c.movimientos[0].id, 'Error', clave());
  assert.equal(r.spool.estado, 'en_uso');
});

test('integridad tras una secuencia mixta y viaje de ida y vuelta por respaldo', async () => {
  const { inv, store, settings, clave, datos } = await entorno();
  const a = (await inv.crearBobina(datos(), clave())).spool;
  const b = (await inv.crearBobina(datos({ color: 'Negro' }), clave())).spool;
  await inv.registrarConsumo(a.id, G(300), {}, clave());
  await inv.ajustarPorPesaje(a.id, G(900), {}, clave());
  await inv.registrarConsumo(b.id, G(1200), { ajuste: { motivo: 'Peso real mayor' } }, clave());
  await inv.registrarMerma(a.id, G(10), 'Purga', clave());
  assert.deepEqual(await errores(store), []);
  const r = await inv.resumen();
  assert.equal(r.bobinas, 1, 'la bobina b quedó agotada');
  assert.equal(r.saldoTotalCg, G(640));
  assert.equal(r.valorCentavos, 1600000);

  const { bytes } = await createBackup(store, { dispositivo: 'PC-A' });
  const val = await validateBackup(bytes);
  assert.equal(val.ok, true, val.errores.join(' '));
  const otro = await nuevoStore();
  await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  assert.deepEqual(await errores(otro), []);
  const inv2 = new InventoryService(otro, ctxA, new SettingsService(otro, ctxA));
  assert.equal((await inv2.obtenerBobina(a.id)).spool.saldoCache, G(640));
  assert.equal((await inv2.movimientos(a.id)).length, (await inv.movimientos(a.id)).length);
});

test('materiales: duplicado, uso y eliminación', async () => {
  const { inv, clave } = await entorno();
  const m = await inv.crearMaterial({ marca: 'Grilon3', tipo: 'PLA', color: 'Rojo', diametroMm: 1.75 }, clave());
  await assert.rejects(() => inv.crearMaterial({ marca: 'grilon3', tipo: 'pla', color: 'rojo', diametroMm: 1.75 }, clave()), (e) => e.detalle.some((d) => /Ya existe/.test(d)));
  await assert.rejects(() => inv.crearMaterial({ marca: '', tipo: 'PLA', color: 'Rojo' }, clave()), (e) => e.detalle.some((d) => /obligatorio/.test(d)));
  const { spool } = await inv.crearBobina({ materialId: m.id, pesoInicialCg: G(1000), taraCg: G(200) }, clave());
  assert.equal(spool.marca, 'Grilon3');
  assert.equal(spool.material, 'PLA');
  assert.equal(spool.color, 'Rojo');
  await assert.rejects(() => inv.eliminarMaterial(m.id), /bobinas asociadas/);
});
