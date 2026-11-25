// Prueba de volumen: un taller con varios años de actividad. Mide tiempos y verifica que nada se degrade ni se rompa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { newRecord } from '../src/services/records.js';
import { SettingsService } from '../src/services/settingsService.js';
import { StatsService } from '../src/services/statsService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';

const N_PROD = 1500; const N_CLI = 800; const N_PED = 4000; const ITEMS = 3; const N_PAGOS = 6000;

test(`volumen: ${N_PED} pedidos, ${N_PROD} productos, ${N_CLI} clientes (estadísticas, integridad y respaldo en tiempos razonables)`, async () => {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA); await settings.save(await settings.get());
  const prods = Array.from({ length: N_PROD }, (_, i) => ({ ...newRecord({ code: `P-${i}`, nombre: `Producto ${i}`, categoria: `Cat ${i % 20}`, estado: 'activo', modoVenta: 'ambos' }, ctxA) }));
  const clis = Array.from({ length: N_CLI }, (_, i) => newRecord({ codigo: `C-${i}`, nombre: `Cliente ${i}`, telefono: '', email: '', activo: true }, ctxA));
  const ords = []; const its = []; const pays = [];
  for (let i = 0; i < N_PED; i++) {
    const mes = String((i % 12) + 1).padStart(2, '0'); const fecha = `2026-${mes}-10`;
    const o = newRecord({ numero: `PED-${i}`, customerId: clis[i % N_CLI].id, quoteId: null, estado: i % 5 === 0 ? 'entregado' : (i % 7 === 0 ? 'cancelado' : 'confirmado'), fecha, fechaConfirmacion: fecha, fechaEntrega: i % 5 === 0 ? fecha : null,
      totales: { subtotalCentavos: 300000, descuentoGlobalCentavos: 0, netoCentavos: 300000, ivaCentavos: 0, totalCentavos: 300000, costoTotalCentavos: 120000 }, ivaActivo: false }, ctxA);
    ords.push(o);
    for (let k = 0; k < ITEMS; k++) its.push(newRecord({ orderId: o.id, orden: k, descripcion: 'x', productId: prods[(i * 3 + k) % N_PROD].id, cantidad: 1, precioUnitarioCentavos: 100000, subtotalCentavos: 100000, costoTotalEstimadoCentavos: 40000, cantidadEntregada: 0 }, ctxA));
  }
  for (let i = 0; i < N_PAGOS; i++) pays.push(newRecord({ orderId: ords[i % N_PED].id, tipo: 'cobro', importeCentavos: 100000, medio: 'Efectivo', fecha: `2026-${String((i % 12) + 1).padStart(2, '0')}-12`, referencia: '', observaciones: '' }, ctxA));
  const t0 = Date.now();
  await store.transaction(['products', 'customers', 'orders', 'orderItems', 'payments'], 'rw', async (tx) => {
    for (const [c, l] of [['products', prods], ['customers', clis], ['orders', ords], ['orderItems', its], ['payments', pays]]) for (const r of l) await tx.add(c, r);
  });
  const tCarga = Date.now() - t0;

  const stats = new StatsService(store, ctxA, settings, null); stats.ahora = () => new Date(2026, 11, 31);
  let t = Date.now(); const r = await stats.calcular({ desde: '2026-01-01', hasta: '2026-12-31' }); const tStats = Date.now() - t;
  assert.ok(r.ventas.cantidad > 3000);
  t = Date.now(); const integ = checkIntegrity(await store.exportAll()); const tInteg = Date.now() - t;
  assert.equal(integ.resumen.errores, 0, JSON.stringify(integ.hallazgos.slice(0, 3)));
  t = Date.now(); const { bytes } = await createBackup(store, { dispositivo: 'PC-A' }); const tResp = Date.now() - t;
  t = Date.now(); const val = await validateBackup(bytes); const otro = await nuevoStore(); await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' }); const tRest = Date.now() - t;
  assert.equal((await otro.getAll('orders')).length, N_PED);
  console.log(`# volumen: carga ${tCarga} ms · estadísticas ${tStats} ms · integridad ${tInteg} ms · respaldo ${tResp} ms (${(bytes.length / 1024 / 1024).toFixed(1)} MB) · restauración ${tRest} ms`);
  assert.ok(tStats < 4000, `estadísticas lentas: ${tStats} ms`);
  assert.ok(tInteg < 4000, `integridad lenta: ${tInteg} ms`);
  assert.ok(tResp < 6000 && tRest < 10000, `respaldo/restauración lentos: ${tResp}/${tRest} ms`);
});
