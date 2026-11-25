import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { MachineService } from '../src/services/machineService.js';
import { JobService } from '../src/services/jobService.js';
import { QuoteService } from '../src/services/quoteService.js';
import { CustomerService } from '../src/services/customerService.js';
import { OrderService } from '../src/services/orderService.js';
import { StatsService } from '../src/services/statsService.js';
import { periodoPreset, enPeriodo, ultimosMeses } from '../src/domain/periodos.js';

const d = (y, m, dd) => new Date(y, m - 1, dd, 12);

test('períodos: presets, límites incluidos y últimos meses', () => {
  const hoy = d(2026, 10, 15);
  assert.deepEqual(periodoPreset('mes', hoy), { desde: '2026-10-01', hasta: '2026-10-31', etiqueta: 'Este mes' });
  assert.deepEqual([periodoPreset('mes_anterior', hoy).desde, periodoPreset('mes_anterior', hoy).hasta], ['2026-09-01', '2026-09-30']);
  assert.deepEqual([periodoPreset('30', hoy).desde, periodoPreset('30', hoy).hasta], ['2026-09-16', '2026-10-15']);
  assert.deepEqual([periodoPreset('todo', hoy).desde, periodoPreset('todo', hoy).hasta], [null, null]);
  assert.ok(enPeriodo('2026-10-01', { desde: '2026-10-01', hasta: '2026-10-31' }) && enPeriodo('2026-10-31', { desde: '2026-10-01', hasta: '2026-10-31' }) && !enPeriodo('2026-11-01', { desde: '2026-10-01', hasta: '2026-10-31' }) && !enPeriodo(null, {}));
  assert.deepEqual(ultimosMeses(3, null, hoy), ['2026-08', '2026-09', '2026-10']);
  assert.deepEqual(ultimosMeses(3, '2026-01-20'), ['2025-11', '2025-12', '2026-01']);
});

async function escenario() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, tarifas: { kwhCentavos: 0, manoObraHoraCentavos: 0, mermaPct: 0 } });
  let n = 0; const clave = () => `s-${++n}`;
  const recetas = new RecipeService(store, ctxA, settings);
  const trabajos = new JobService(store, ctxA, settings);
  const pedidos = new OrderService(store, ctxA, settings, trabajos);
  const presup = new QuoteService(store, ctxA, settings, recetas); presup.pedidos = pedidos;
  const clientes = new CustomerService(store, ctxA, settings);
  const stats = new StatsService(store, ctxA, settings, pedidos); stats.ahora = () => d(2026, 10, 15);
  const reloj = (f) => { pedidos.ahora = () => f; presup.ahora = () => f; };
  const ana = await clientes.crear({ nombre: 'Ana' }, clave()); const beto = await clientes.crear({ nombre: 'Beto' }, clave());
  const item = (c = {}) => ({ descripcion: 'Maceta', cantidad: 1, precioUnitarioCentavos: 100000, costoUnitarioEstimadoCentavos: 40000, ...c });
  const pedido = async (cli, items, fecha) => {
    reloj(fecha);
    const o = await pedidos.crear({ customerId: cli.id }, clave());
    for (const it of items) await pedidos.agregarItem(o.id, item(it), clave());
    await pedidos.cambiarEstado(o.id, 'confirmado', {}, clave());
    return o;
  };
  const pagar = async (o, fecha, importe, extra = {}) => { reloj(fecha); return pedidos.registrarPago(o.id, { importeCentavos: importe, medio: 'Efectivo', ...extra }, clave()); };
  return { store, settings, recetas, trabajos, pedidos, presup, clientes, stats, ana, beto, clave, reloj, pedido, pagar };
}

test('indicadores comerciales con números calculados a mano y detalle rastreable', async () => {
  const e = await escenario();
  // Septiembre: O3 de $ 2.000 (costo $ 800) sin cobros
  const o3 = await e.pedido(e.ana, [{ descripcion: 'Llavero', precioUnitarioCentavos: 200000, costoUnitarioEstimadoCentavos: 80000 }], d(2026, 9, 10));
  // Octubre: O1 = 2 × $ 5.000 (costo $ 2.500 c/u) entregado; O2 = $ 4.000 (costo $ 1.500) con cobro y reembolso
  const o1 = await e.pedido(e.ana, [{ descripcion: 'Maceta', cantidad: 2, precioUnitarioCentavos: 500000, costoUnitarioEstimadoCentavos: 250000 }], d(2026, 10, 15));
  await e.pagar(o1, d(2026, 10, 15), 300000); await e.pagar(o1, d(2026, 10, 16), 700000);
  for (const est of ['en_produccion', 'control_calidad', 'terminado']) await e.pedidos.cambiarEstado(o1.id, est, {}, e.clave());
  e.reloj(d(2026, 10, 20));
  const it1 = (await e.pedidos.obtener(o1.id)).items[0].id;
  await e.pedidos.entregar(o1.id, { items: [{ orderItemId: it1, cantidad: 2 }] }, e.clave());
  const o2 = await e.pedido(e.beto, [{ descripcion: 'Soporte', precioUnitarioCentavos: 400000, costoUnitarioEstimadoCentavos: 150000 }], d(2026, 10, 15));
  await e.pagar(o2, d(2026, 10, 17), 100000);
  await e.pagar(o2, d(2026, 10, 18), 50000, { tipo: 'reembolso', observaciones: 'Devolución parcial' });
  // Cancelado: no cuenta
  const o4 = await e.pedido(e.beto, [{ precioUnitarioCentavos: 999900 }], d(2026, 10, 12));
  await e.pedidos.cambiarEstado(o4.id, 'cancelado', { motivo: 'x' }, e.clave());

  const r = await e.stats.calcular({ desde: '2026-10-01', hasta: '2026-10-31' });
  assert.deepEqual([r.ventas.cantidad, r.ventas.netoCentavos, r.ventas.totalCentavos], [2, 1400000, 1400000]);
  assert.deepEqual([r.cobrado.cobrosCentavos, r.cobrado.reembolsosCentavos, r.cobrado.netoCentavos], [1100000, 50000, 1050000]);
  assert.equal(r.cobrado.detalle.length, 4);
  assert.deepEqual([r.saldoPendiente.cantidad, r.saldoPendiente.totalCentavos], [2, 550000], 'O2: 4.000 − 1.000 + 500 = 3.500; O3: 2.000');
  assert.deepEqual([r.ganancia.estimada.centavos, r.ganancia.realizada.centavos, r.ganancia.realizada.conCostoEstimado], [250000, 500000, 1], 'estimada solo O2 (4.000 − 1.500); realizada O1 (10.000 − 5.000)');
  assert.equal(r.ganancia.realizada.detalle[0].texto, 'costo estimado');
  assert.deepEqual(r.rankings.productos.map((p) => [p.nombre.replace(' (libre)', ''), p.unidades, p.importeCentavos]), [['Maceta', 2, 1000000], ['Soporte', 1, 400000]]);
  assert.deepEqual(r.rankings.clientes.map((c) => [c.nombre, c.pedidos, c.netoCentavos]), [['Ana', 1, 1000000], ['Beto', 1, 400000]]);
  assert.ok(r.ventas.detalle.every((x) => x.ruta.startsWith('#/pedidos/')), 'cada fila apunta a su registro fuente');
  const sep = r.serieMensual.find((m) => m.mes === '2026-09'); const oct = r.serieMensual.find((m) => m.mes === '2026-10');
  assert.deepEqual([sep.ventasNetoCentavos, oct.ventasNetoCentavos, oct.cobradoNetoCentavos], [200000, 1400000, 1050000]);
  // Septiembre aparte
  const rs = await e.stats.calcular({ desde: '2026-09-01', hasta: '2026-09-30' });
  assert.deepEqual([rs.ventas.cantidad, rs.ventas.netoCentavos, rs.cobrado.netoCentavos], [1, 200000, 0]);
  // Todo el historial
  const rt = await e.stats.calcular({});
  assert.equal(rt.ventas.cantidad, 3);
});

test('presupuestos: emitidos, aceptados, rechazados y tasa de aceptación', async () => {
  const e = await escenario();
  const productos = new ProductService(e.store, ctxA, e.settings); const inv = new InventoryService(e.store, ctxA, e.settings);
  await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, e.clave());
  const entrada = { cantidad: 1, piezasPorPlaca: 1, gramosPlacaCg: 10000, gramosSoporteCg: 0, mermaPct: 0, minImpresionPlaca: 60, minPreparacion: 0, minManualUnidad: 0, potenciaW: null, usoMaquinaHoraCentavos: null, materialRef: { costoCentavos: 2500000, pesoCg: 100000 }, lineas: [], indirectos: [] };
  e.reloj(d(2026, 10, 15));
  const ids = [];
  for (let i = 0; i < 3; i++) { const q = await e.presup.crear({ clienteNombre: `C${i}` }, e.clave()); await e.presup.agregarItem(q.id, { descripcion: 'X', entrada, precio: { metodo: 'recargo', recargoPct: 40 } }); await e.presup.emitir(q.id, {}, e.clave()); ids.push(q.id); }
  await e.presup.rechazar(ids[1], 'caro');
  await e.pedidos.crearDesdePresupuesto(ids[0], { cliente: { id: e.ana.id } }, e.clave());
  const r = await e.stats.calcular({ desde: '2026-10-01', hasta: '2026-10-31' });
  assert.deepEqual([r.presupuestos.emitidos.cantidad, r.presupuestos.aceptados.cantidad, r.presupuestos.rechazados.cantidad, r.presupuestos.tasaAceptacionBp], [3, 1, 1, 3333]);
  assert.equal(r.presupuestos.emitidos.totalCentavos, 3 * 350000);
  assert.equal(r.ventas.cantidad, 0, 'el pedido está presupuestado: todavía no es una venta confirmada');
  assert.equal((await e.stats.calcular({ desde: '2026-11-01', hasta: '2026-11-30' })).presupuestos.tasaAceptacionBp, null);
});

test('producción: consumo por material, horas por máquina, desperdicio y no mezcla unidades', async () => {
  const e = await escenario();
  const productos = new ProductService(e.store, ctxA, e.settings); const inv = new InventoryService(e.store, ctxA, e.settings);
  const m1 = await new MachineService(e.store, ctxA, e.settings).crear({ nombre: 'A1' }, e.clave());
  const b = (await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, e.clave())).spool;
  const p = await productos.crear({ nombre: 'Maceta' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Std' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 10000, minImpresionPlaca: 60, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 }, e.clave());
  const j1 = await e.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 1 }, e.clave()); await e.trabajos.iniciar(j1.id, m1.id);
  await e.trabajos.cerrar(j1.id, { resultado: 'ok', piezasBuenas: 1, minutosReales: 120, consumos: [{ spoolId: b.id, gramosCg: 10000 }] }, e.clave());
  const j2 = await e.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 1 }, e.clave()); await e.trabajos.iniciar(j2.id, m1.id);
  await e.trabajos.cerrar(j2.id, { resultado: 'fallido', piezasBuenas: 0, minutosReales: 30, motivoFalla: 'Despegue', consumos: [{ spoolId: b.id, gramosCg: 2500 }] }, e.clave());
  await inv.registrarMerma(b.id, 500, 'Hilo enredado', e.clave());
  const r = (await e.stats.calcular({})).produccion;
  assert.equal(r.trabajosCerrados, 2);
  assert.deepEqual(r.consumoFilamento.map((x) => [x.material, x.gramosCg]), [['PLA', 12500]]);
  assert.deepEqual(r.horasPorMaquina.map((x) => [x.nombre, x.minutos, x.trabajos]), [['M-01 A1', 150, 2]]);
  assert.deepEqual([r.desperdicio.gramosFallidosCg, r.desperdicio.gramosTotalesCg, r.desperdicio.pctBp, r.desperdicio.mermaCg], [2500, 12500, 2000, 500]);
  assert.equal(r.desperdicio.detalle[0].etiqueta.includes('Despegue'), true);
  const inv2 = (await e.stats.calcular({})).inventario;
  assert.equal(inv2.saldoBobinasCg, 100000 - 12500 - 500);
  assert.equal(inv2.valorBobinasCentavos, Math.round((100000 - 13000) * 2500000 / 100000));
  assert.equal(inv2.unidadesTerminadas, 1);
});

test('exportación: el Excel de estadísticas se arma con todas las hojas y los importes en pesos', async () => {
  const { crearXlsx } = await import('../src/infra/xlsx.js');
  const { hojasDeEstadisticas } = await import('../src/infra/exportStats.js');
  const e = await escenario();
  const o = await e.pedido(e.ana, [{ descripcion: 'Maceta', cantidad: 2, precioUnitarioCentavos: 500000, costoUnitarioEstimadoCentavos: 250000 }], d(2026, 10, 15));
  await e.pagar(o, d(2026, 10, 15), 300000);
  const r = await e.stats.calcular({ desde: '2026-10-01', hasta: '2026-10-31' });
  const hojas = hojasDeEstadisticas(r, { etiquetaPeriodo: 'Este mes' });
  const resumen = hojas[0].filas;
  const val = (k) => resumen.find((f) => f[0] === k)[1];
  assert.equal(val('Ventas confirmadas: neto').v, 10000); assert.equal(val('Cobrado neto').v, 3000); assert.equal(val('Ventas confirmadas').v, 1);
  assert.ok(hojas.length >= 12 && hojas.every((h) => h.filas.length >= 1 && h.filas[0].length >= 2));
  const bytes = crearXlsx(hojas);
  assert.ok(bytes.length > 1000);
});
