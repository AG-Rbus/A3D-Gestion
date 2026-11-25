import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA, sembrarBobina } from './helpers.js';
import { runOnce, newRecord, nextNumber } from '../src/services/records.js';
import { SettingsService } from '../src/services/settingsService.js';
import { cloneDefaults } from '../src/config/defaults.js';
import { validateSettings, missingRates } from '../src/domain/settingsRules.js';
import { checkIntegrity } from '../src/domain/integrity.js';

test('transacción: si algo falla, no se aplica nada', async () => {
  const store = await nuevoStore();
  await assert.rejects(store.transaction(['customers'], 'rw', async (tx) => {
    await tx.add('customers', newRecord({ nombre: 'Ana' }, ctxA));
    throw new Error('falla a mitad de camino');
  }), /falla a mitad/);
  assert.equal((await store.getAll('customers')).length, 0);
});

test('registros inmutables: no se pueden modificar (R-11)', async () => {
  const store = await nuevoStore();
  const { mov } = await sembrarBobina(store);
  await assert.rejects(store.transaction(['stockMovements'], 'rw', (tx) => tx.put('stockMovements', { ...mov, cantidad: 1 })), /inmutables/);
  const [guardado] = await store.getAll('stockMovements');
  assert.equal(guardado.cantidad, 100000);
});

test('runOnce: la misma clave no se ejecuta dos veces (R-12, doble clic)', async () => {
  const store = await nuevoStore();
  const hacer = () => runOnce(store, ['customers'], 'op-123', ctxA, (tx) => tx.add('customers', newRecord({ nombre: 'Ana' }, ctxA)));
  await hacer();
  await assert.rejects(hacer(), /ya fue registrada/);
  assert.equal((await store.getAll('customers')).length, 1);
});

test('runOnce: dos disparos simultáneos con la misma clave crean un solo registro', async () => {
  const store = await nuevoStore();
  const hacer = () => runOnce(store, ['customers'], 'op-doble', ctxA, (tx) => tx.add('customers', newRecord({ nombre: 'Luis' }, ctxA)));
  const resultados = await Promise.allSettled([hacer(), hacer()]);
  assert.equal(resultados.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await store.getAll('customers')).length, 1);
});

test('numeración correlativa con prefijo y dígitos configurados', async () => {
  const store = await nuevoStore();
  const settings = cloneDefaults();
  const numeros = [];
  for (let i = 0; i < 3; i++) numeros.push(await store.transaction(['counters'], 'rw', (tx) => nextNumber(tx, 'presupuesto', settings, ctxA)));
  assert.deepEqual(numeros, ['P-0001', 'P-0002', 'P-0003']);
  settings.numeracion.pedido = { prefijo: 'PED-', digitos: 6 };
  assert.equal(await store.transaction(['counters'], 'rw', (tx) => nextNumber(tx, 'pedido', settings, ctxA)), 'PED-000001');
});

test('configuración: valores iniciales, validación y guardado', async () => {
  const store = await nuevoStore();
  const svc = new SettingsService(store, ctxA);
  const inicial = await svc.get();
  assert.equal(inicial.impuestos.ivaActivo, false);          // IVA desactivado por defecto (P2)
  assert.equal(inicial.tarifas.kwhCentavos, 0);               // sin tarifas inventadas
  assert.deepEqual(missingRates(inicial), ['Tarifa por kWh', 'Tarifa de mano de obra por hora', 'Margen objetivo']);
  assert.equal(await svc.isConfigured(), false);              // leer no escribe nada
  assert.equal((await store.getAll('settings')).length, 0);

  const cambios = cloneDefaults();
  cambios.negocio.nombre = 'Taller 3D';
  cambios.tarifas.kwhCentavos = 12345;
  cambios.precios.margenObjetivoPct = 40;
  const guardada = await svc.save(cambios);
  assert.equal(guardada.negocio.nombre, 'Taller 3D');
  const releida = await svc.get();
  assert.equal(releida.tarifas.kwhCentavos, 12345);
  assert.equal((await store.getAll('auditLog')).length, 1);   // el cambio queda auditado
});

test('configuración: rechaza valores inválidos', async () => {
  const s = cloneDefaults();
  s.precios.margenObjetivoPct = 100;
  s.impuestos.ivaActivo = true; // activo con 0 % -> inválido
  s.redondeo.pasoCentavos = 0;
  s.mediosPago = ['Efectivo', 'efectivo'];
  s.presupuestos.vigenciaDias = 0;
  const problemas = validateSettings(s);
  assert.equal(problemas.length, 5);
  const store = await nuevoStore();
  await assert.rejects(new SettingsService(store, ctxA).save(s), /errores/);
  assert.equal((await store.getAll('settings')).length, 0);
});

test('integridad: detecta referencias inexistentes, saldos y presupuesto convertido dos veces', async () => {
  const store = await nuevoStore();
  const { spool } = await sembrarBobina(store);
  assert.equal(checkIntegrity(await store.exportAll()).resumen.errores, 0);

  await store.transaction(['orders', 'payments', 'spools'], 'rw', async (tx) => {
    await tx.add('orders', newRecord({ numero: 'PED-1', quoteId: 'q1' }, ctxA));
    await tx.add('orders', newRecord({ numero: 'PED-2', quoteId: 'q1' }, ctxA));
    await tx.add('payments', newRecord({ orderId: 'no-existe', tipo: 'cobro', importe: 100 }, ctxA));
    await tx.put('spools', { ...spool, saldoCache: 5 });
  });
  const { hallazgos } = checkIntegrity(await store.exportAll());
  const tipos = hallazgos.map((h) => h.tipo).sort();
  assert.ok(tipos.includes('referencia_inexistente'));
  assert.ok(tipos.includes('presupuesto_duplicado'));
  assert.ok(tipos.includes('cache_desactualizada'));
});
