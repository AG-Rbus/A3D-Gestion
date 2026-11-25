import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { StockService, reservarEnTx } from '../src/services/stockService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { MachineService } from '../src/services/machineService.js';
import { JobService } from '../src/services/jobService.js';
import { checkIntegrity } from '../src/domain/integrity.js';

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  await settings.save(await settings.get());
  let n = 0; const clave = () => `s-${++n}`;
  const stock = new StockService(store, ctxA, settings);
  const productos = new ProductService(store, ctxA, settings);
  const producto = await productos.crear({ nombre: 'Maceta' }, clave());
  const errores = async () => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error' && h.tipo !== 'referencia_inexistente');
  return { store, settings, stock, productos, producto, clave, errores };
}

test('insumos: compra, consumo, faltante exige ajuste con motivo y el saldo nunca es negativo', async () => {
  const { stock, clave, errores } = await entorno();
  const i = await stock.crearInsumo({ nombre: 'Imán 6mm', unidad: 'u', costoUnitarioCentavos: 5000, stockMinimoMilli: 2000 }, clave());
  await assert.rejects(() => stock.crearInsumo({ nombre: 'imán 6MM' }, clave()), (e) => e.detalle.some((d) => /Ya existe/.test(d)));
  await stock.comprarInsumo(i.id, { cantidadMilli: 10000, costoUnitarioCentavos: 6000 }, clave());
  let [s] = await stock.listarInsumos();
  assert.equal(s.stockMilli, 10000); assert.equal(s.costoUnitarioCentavos, 6000);
  await stock.consumirInsumo(i.id, 4000, {}, clave());
  await assert.rejects(() => stock.consumirInsumo(i.id, 8000, {}, clave()), (e) => e.codigo === 'FALTANTE');
  assert.equal((await stock.listarInsumos())[0].stockMilli, 6000, 'el rechazo no modificó nada');
  await assert.rejects(() => stock.consumirInsumo(i.id, 8000, { ajuste: { motivo: '' } }, clave()), (e) => /motivo/.test(e.message));
  const r = await stock.consumirInsumo(i.id, 8000, { ajuste: { motivo: 'Había más en el taller' } }, clave());
  assert.equal(r.movimientos.length, 2); assert.equal(r.item.stockMilli, 0);
  assert.equal((await stock.resumenInsumos()).bajos.length, 1);
  assert.deepEqual(await errores(), []);
  await assert.rejects(() => stock.eliminarInsumo(i.id), (e) => /historial/.test(e.message));
});

test('insumos: la misma clave no duplica la compra (anti doble clic) y el ajuste por recuento deja rastro', async () => {
  const { stock, clave } = await entorno();
  const i = await stock.crearInsumo({ nombre: 'Tornillo', unidad: 'u' }, clave());
  await stock.comprarInsumo(i.id, { cantidadMilli: 5000 }, 'dup');
  await assert.rejects(() => stock.comprarInsumo(i.id, { cantidadMilli: 5000 }, 'dup'), (e) => e.codigo === 'DUPLICADA');
  await stock.ajustarInsumo(i.id, 3000, 'Recuento', clave());
  const movs = await stock.movimientosInsumo(i.id);
  assert.deepEqual(movs.map((m) => m.tipo), ['ajuste_inventario', 'compra']);
  assert.equal(movs[0].cantidad, -2000);
});

test('terminados: ingreso manual, ajuste por recuento y reserva que no deja disponible negativo', async () => {
  const { stock, store, producto, clave, errores } = await entorno();
  await stock.ingresarTerminados({ productId: producto.id, cantidad: 10, motivo: 'Stock inicial' }, clave());
  await assert.rejects(() => stock.ingresarTerminados({ productId: producto.id, cantidad: 0, motivo: 'x' }, clave()));
  await assert.rejects(() => stock.ingresarTerminados({ productId: producto.id, cantidad: 1, motivo: '' }, clave()), (e) => /motivo/.test(e.message));
  const res = await store.transaction(['finishedStock', 'reservations'], 'rw', (tx) => reservarEnTx(tx, ctxA, { productId: producto.id, cantidad: 25, orderId: 'o', orderItemId: 'oi' }));
  assert.equal(res, 10, 'reserva solo lo disponible');
  let [f] = await stock.listarTerminados();
  assert.equal(f.enMano, 10); assert.equal(f.reservado, 10); assert.equal(f.disponible, 0);
  await assert.rejects(() => stock.ajustarTerminados({ productId: producto.id, contado: 4, motivo: 'Recuento' }, clave()), (e) => /reservadas/.test(e.message));
  await stock.ajustarTerminados({ productId: producto.id, contado: 12, motivo: 'Recuento' }, clave());
  [f] = await stock.listarTerminados();
  assert.equal(f.disponible, 2);
  assert.deepEqual(await stock.stockDeProducto(producto.id), { enMano: 12, reservado: 10, disponible: 2 });
  assert.deepEqual(await errores(), []);
  await assert.rejects(() => new ProductService(store, ctxA, null).eliminar(producto.id), (e) => /stock/.test(e.message));
});

test('cerrar un trabajo ingresa las piezas buenas a terminados con referencia al trabajo', async () => {
  const { store, settings, stock, producto, clave, errores } = await entorno();
  const inv = new InventoryService(store, ctxA, settings);
  const recetas = new RecipeService(store, ctxA, settings);
  const trabajos = new JobService(store, ctxA, settings);
  const maq = await new MachineService(store, ctxA, settings).crear({ nombre: 'A1' }, clave());
  const b = (await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, clave())).spool;
  const { version } = await recetas.crear(producto.id, { nombre: 'Std' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 5000, minImpresionPlaca: 60, piezasPorPlaca: 4, minPreparacion: 0, minManualUnidad: 0 }, clave());
  const j = await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 8 }, clave());
  await trabajos.iniciar(j.id, maq.id);
  await trabajos.cerrar(j.id, { resultado: 'ok', piezasBuenas: 7, minutosReales: 120, consumos: [{ spoolId: b.id, gramosCg: 10000 }] }, clave());
  const [f] = await stock.listarTerminados();
  assert.equal(f.enMano, 7);
  const mov = (await stock.movimientosTerminado(producto.id))[0];
  assert.equal(mov.tipo, 'ingreso_terminado'); assert.equal(mov.refTipo, 'trabajo'); assert.equal(mov.refId, j.id);
  assert.deepEqual(await errores(), []);
  // un trabajo fallido sin piezas buenas no ingresa nada
  const j2 = await trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 4 }, clave());
  await trabajos.iniciar(j2.id, maq.id);
  await trabajos.cerrar(j2.id, { resultado: 'fallido', piezasBuenas: 0, minutosReales: 30, motivoFalla: 'Despegue', consumos: [{ spoolId: b.id, gramosCg: 500 }] }, clave());
  assert.equal((await stock.listarTerminados())[0].enMano, 7);
});

test('integridad detecta caché de terminados o reservas alteradas', async () => {
  const { store, stock, producto, clave } = await entorno();
  await stock.ingresarTerminados({ productId: producto.id, cantidad: 5, motivo: 'Inicial' }, clave());
  const data = await store.exportAll();
  data.finishedStock[0].enMano = 9; data.finishedStock[0].reservado = 2;
  const cods = checkIntegrity(data).hallazgos.map((h) => h.tipo);
  assert.ok(cods.includes('cache_desactualizada') && cods.includes('reserva_inconsistente'), cods.join());
});
