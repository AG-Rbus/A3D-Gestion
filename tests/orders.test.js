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
import { StockService } from '../src/services/stockService.js';
import { CustomerService } from '../src/services/customerService.js';
import { OrderService } from '../src/services/orderService.js';
import { AvailabilityService } from '../src/services/availabilityService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { similares, saldoPedido, puedeTransicionar } from '../src/domain/orderRules.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, tarifas: { kwhCentavos: 0, manoObraHoraCentavos: 0, mermaPct: 0 }, precios: { ...s.precios, metodoPredeterminado: 'recargo', recargoPct: 40 } });
  let n = 0; const clave = () => `o-${++n}`;
  const recetas = new RecipeService(store, ctxA, settings);
  const trabajos = new JobService(store, ctxA, settings);
  const presup = new QuoteService(store, ctxA, settings, recetas);
  presup.ahora = () => new Date(2026, 9, 15, 12);
  const stock = new StockService(store, ctxA, settings);
  const clientes = new CustomerService(store, ctxA, settings);
  const pedidos = new OrderService(store, ctxA, settings, trabajos);
  pedidos.ahora = () => new Date(2026, 9, 15, 12);
  const productos = new ProductService(store, ctxA, settings);
  const inv = new InventoryService(store, ctxA, settings);
  const maq = await new MachineService(store, ctxA, settings).crear({ nombre: 'A1' }, clave());
  const bobina = (await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, clave())).spool;
  const producto = await productos.crear({ nombre: 'Maceta' }, clave());
  const { version } = await recetas.crear(producto.id, { nombre: 'Std' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 10000, minImpresionPlaca: 60, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 }, clave());
  const cliente = await clientes.crear({ nombre: 'Ana Pérez', telefono: '11 5555-1234' }, clave());
  const errores = async () => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');
  return { store, settings, recetas, trabajos, presup, stock, clientes, pedidos, productos, inv, maq, bobina, producto, version, cliente, clave, errores };
}
const itemManual = (e, x = {}) => ({ descripcion: 'Maceta', productId: e.producto.id, cantidad: 2, precioUnitarioCentavos: 500000, costoUnitarioEstimadoCentavos: 250000, ...x });

test('clientes: ficha numerada, aviso de duplicados y archivado si hay historial', async () => {
  const e = await entorno();
  assert.equal(e.cliente.codigo, 'C-0001');
  await assert.rejects(() => e.clientes.crear({ nombre: '' }, e.clave()), (x) => x.detalle.some((d) => /nombre/.test(d)));
  assert.equal((await e.clientes.buscarSimilares({ nombre: 'ana perez' })).length, 1, 'mismo nombre sin tildes/mayúsculas');
  assert.equal((await e.clientes.buscarSimilares({ nombre: 'Otra', telefono: '(11) 5555 1234' })).length, 1, 'mismo teléfono');
  assert.equal(similares({ nombre: 'x', telefono: '123' }, [{ nombre: 'y', telefono: '123' }]).length, 0, 'teléfono corto no cuenta');
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await assert.rejects(() => e.clientes.eliminar(e.cliente.id), (x) => /Archivalo/.test(x.message));
  await e.clientes.archivar(e.cliente.id);
  assert.equal((await e.clientes.listar()).length, 0);
  assert.equal((await e.clientes.listar({ incluirArchivados: true })).length, 1);
  assert.equal(p.estado, 'borrador');
});

test('máquina de estados: transiciones válidas e inválidas, con historial', async () => {
  assert.ok(puedeTransicionar('confirmado', 'en_produccion') && !puedeTransicionar('entregado', 'cancelado') && !puedeTransicionar('borrador', 'terminado'));
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave()), (x) => /al menos un ítem/.test(x.message));
  await e.pedidos.agregarItem(p.id, itemManual(e), e.clave());
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'terminado', {}, e.clave()), (x) => /no puede pasar a terminado/.test(x.message));
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'entregado', {}, e.clave()), (x) => /registrá la entrega/.test(x.message));
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'cancelado', {}, e.clave()), (x) => /motivo/.test(x.message));
  await e.pedidos.cambiarEstado(p.id, 'cancelado', { motivo: 'El cliente se arrepintió' }, e.clave());
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave()), (x) => /estado final/.test(x.message));
  const d = await e.pedidos.obtener(p.id);
  assert.deepEqual(d.historial.map((h) => h.hacia), ['confirmado', 'cancelado']);
  assert.equal(d.pedido.motivoCancelacion, 'El cliente se arrepintió');
});

test('J-pedido: totales manuales con IVA una sola vez; los ítems se bloquean al confirmar', async () => {
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id, ivaActivo: true, ivaPct: 21 }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e), e.clave()); // 2 × 5.000 = 10.000
  let o = (await e.pedidos.obtener(p.id)).pedido;
  assert.deepEqual([o.totales.netoCentavos, o.totales.ivaCentavos, o.totales.totalCentavos, o.totales.costoTotalCentavos], [1000000, 210000, 1210000, 500000]);
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  await assert.rejects(() => e.pedidos.agregarItem(p.id, itemManual(e), e.clave()), (x) => /ya no se pueden modificar/.test(x.message));
});

test('presupuesto → pedido: congela importes, marca aceptado, un solo pedido, cliente nuevo en la misma operación', async () => {
  const e = await entorno();
  const q = await e.presup.crear({ clienteNombre: 'Ana' }, e.clave());
  const entrada = await e.presup.entradaDesdeReceta(e.version.id, 3);
  await e.presup.agregarItem(q.id, { descripcion: 'Maceta', productId: e.producto.id, recipeVersionId: e.version.id, entrada, precio: { metodo: 'recargo', recargoPct: 40 } });
  await assert.rejects(() => e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave()), (x) => /borrador/.test(x.message));
  await e.presup.emitir(q.id, {}, e.clave());
  const emitido = (await e.presup.obtener(q.id));
  await assert.rejects(() => e.pedidos.crearDesdePresupuesto(q.id, {}, e.clave()), (x) => /Elegí el cliente/.test(x.message));
  const o = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { nuevo: { nombre: 'Cliente Nuevo' } } }, e.clave());
  assert.equal(o.estado, 'presupuestado'); assert.equal(o.quoteId, q.id);
  assert.deepEqual(o.totales, emitido.cotizacion.totales);
  const d = await e.pedidos.obtener(o.id);
  assert.equal(d.items.length, 1); assert.equal(d.items[0].cantidad, 3); assert.equal(d.items[0].subtotalCentavos, emitido.items[0].calculado.linea.subtotalCentavos);
  assert.equal(d.cliente.nombre, 'Cliente Nuevo');
  const q2 = (await e.presup.obtener(q.id)).cotizacion;
  assert.equal(q2.estado, 'aceptado'); assert.equal(q2.orderId, o.id);
  await assert.rejects(() => e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave()), (x) => /ya fue convertido/.test(x.message));
  await assert.rejects(() => e.pedidos.agregarItem(o.id, itemManual(e), e.clave()), (x) => /congelados/.test(x.message));
  assert.deepEqual(await e.errores(), []);
  // un presupuesto vencido exige confirmación
  const q3 = await e.presup.crear({ clienteNombre: 'B', vigenciaDias: 1 }, e.clave());
  await e.presup.agregarItem(q3.id, { descripcion: 'X', entrada: await e.presup.entradaDesdeReceta(e.version.id, 1) });
  await e.presup.emitir(q3.id, {}, e.clave());
  e.pedidos.ahora = () => new Date(2026, 9, 20);
  await assert.rejects(() => e.pedidos.crearDesdePresupuesto(q3.id, { cliente: { id: e.cliente.id } }, e.clave()), (x) => x.codigo === 'VENCIDO');
  assert.ok(await e.pedidos.crearDesdePresupuesto(q3.id, { cliente: { id: e.cliente.id }, confirmaVencido: true }, e.clave()));
});

test('J9: pagos parciales, sobrepago con confirmación, reembolso y corrección trazable', async () => {
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e), e.clave()); // total 10.000
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { importeCentavos: 100000, medio: 'Efectivo' }, e.clave()), (x) => /Pasá el pedido/.test(x.message));
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  await e.pedidos.registrarPago(p.id, { importeCentavos: 300000, medio: 'Transferencia' }, e.clave());
  const p2 = await e.pedidos.registrarPago(p.id, { importeCentavos: 200000, medio: 'Efectivo' }, e.clave());
  let d = await e.pedidos.obtener(p.id);
  assert.deepEqual([d.cobrosCentavos, d.saldoCentavos], [500000, 500000]);
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { importeCentavos: 600000, medio: 'Efectivo' }, e.clave()), (x) => x.codigo === 'SOBREPAGO');
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { importeCentavos: 0, medio: 'Efectivo' }, e.clave()), (x) => x.detalle.some((m) => /mayor que cero/.test(m)));
  await e.pedidos.registrarPago(p.id, { importeCentavos: 600000, medio: 'Efectivo', confirmaSobrepago: true }, e.clave());
  assert.equal((await e.pedidos.obtener(p.id)).saldoCentavos, -100000, 'sobrepago visible como saldo a favor');
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { tipo: 'reembolso', importeCentavos: 100000, medio: 'Efectivo' }, e.clave()), (x) => x.detalle.some((m) => /motivo/.test(m)));
  await e.pedidos.registrarPago(p.id, { tipo: 'reembolso', importeCentavos: 100000, medio: 'Efectivo', observaciones: 'Devolución del sobrepago' }, e.clave());
  d = await e.pedidos.obtener(p.id);
  assert.deepEqual([d.cobrosCentavos, d.reembolsosCentavos, d.saldoCentavos], [1100000, 100000, 0]);
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { tipo: 'reembolso', importeCentavos: 5000000, medio: 'Efectivo', observaciones: 'x' }, e.clave()), (x) => /cobrado neto/.test(x.message));
  // corrección: crea un movimiento inverso, no edita el original, y no se corrige dos veces
  await assert.rejects(() => e.pedidos.revertirPago(p2.id, '', e.clave()), (x) => /motivo/.test(x.message));
  const corr = await e.pedidos.revertirPago(p2.id, 'Cargado dos veces', e.clave());
  assert.equal(corr.tipo, 'reembolso'); assert.equal(corr.reversaDeId, p2.id);
  await assert.rejects(() => e.pedidos.revertirPago(p2.id, 'otra', e.clave()), (x) => /ya fue corregido/.test(x.message));
  await assert.rejects(() => e.pedidos.revertirPago(corr.id, 'otra', e.clave()), (x) => /ya es una corrección/.test(x.message));
  d = await e.pedidos.obtener(p.id);
  assert.equal(d.pagos.find((x) => x.id === p2.id).importeCentavos, 200000, 'el original no cambió');
  assert.equal(d.saldoCentavos, 200000);
  // doble clic no duplica
  await e.pedidos.registrarPago(p.id, { importeCentavos: 1000, medio: 'Efectivo' }, 'unico');
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { importeCentavos: 1000, medio: 'Efectivo' }, 'unico'), (x) => x.codigo === 'DUPLICADA');
  assert.deepEqual(saldoPedido(1000, []), { cobrosCentavos: 0, reembolsosCentavos: 0, cobradoNetoCentavos: 0, saldoCentavos: 1000 });
});

test('J10: cancelar con reservas activas libera las reservas, no toca el stock en mano y admite reembolso', async () => {
  const e = await entorno();
  await e.stock.ingresarTerminados({ productId: e.producto.id, cantidad: 5, motivo: 'Inicial' }, e.clave());
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e, { cantidad: 3 }), e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  assert.deepEqual(await e.stock.stockDeProducto(e.producto.id), { enMano: 5, reservado: 3, disponible: 2 });
  await e.pedidos.registrarPago(p.id, { importeCentavos: 500000, medio: 'Efectivo' }, e.clave());
  await e.pedidos.cambiarEstado(p.id, 'cancelado', { motivo: 'Desistió' }, e.clave());
  assert.deepEqual(await e.stock.stockDeProducto(e.producto.id), { enMano: 5, reservado: 0, disponible: 5 });
  await assert.rejects(() => e.pedidos.registrarPago(p.id, { importeCentavos: 1000, medio: 'Efectivo' }, e.clave()), (x) => /cancelado/.test(x.message));
  await e.pedidos.registrarPago(p.id, { tipo: 'reembolso', importeCentavos: 500000, medio: 'Efectivo', observaciones: 'Cancelación' }, e.clave());
  assert.equal((await e.pedidos.obtener(p.id)).cobradoNetoCentavos, 0);
  assert.deepEqual(await e.errores(), []);
});

test('producción para un pedido: el trabajo cerrado ingresa piezas, se reservan solas y la entrega descuenta stock', async () => {
  const e = await entorno();
  await e.stock.ingresarTerminados({ productId: e.producto.id, cantidad: 1, motivo: 'Inicial' }, e.clave());
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e, { cantidad: 3 }), e.clave());
  const item0 = (await e.pedidos.obtener(p.id)).items[0].id;
  await assert.rejects(() => e.pedidos.planificarTrabajo(item0, e.clave()), (x) => /Confirmá el pedido/.test(x.message));
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  let d = await e.pedidos.obtener(p.id);
  assert.equal(d.items[0].reservado, 1); assert.equal(d.items[0].faltaFabricar, 2);
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'pendiente_entrega', {}, e.clave()), (x) => /Falta stock/.test(x.message));
  const cola = await e.pedidos.colaProduccion();
  assert.equal(cola.length, 1); assert.equal(cola[0].faltan, 2); assert.equal(cola[0].tieneReceta, true);
  const job = await e.pedidos.planificarTrabajo(d.items[0].id, e.clave());
  assert.equal(job.piezasPrevistas, 2); assert.equal(job.orderItemId, d.items[0].id);
  assert.deepEqual(await e.pedidos.colaProduccion(), [], 'con el trabajo planificado ya no queda nada en la cola');
  await assert.rejects(() => e.pedidos.planificarTrabajo(d.items[0].id, e.clave()), (x) => /No falta fabricar/.test(x.message));
  await e.pedidos.cambiarEstado(p.id, 'en_produccion', {}, e.clave());
  await e.trabajos.iniciar(job.id, e.maq.id);
  await e.trabajos.cerrar(job.id, { resultado: 'ok', piezasBuenas: 2, minutosReales: 120, minutosManuales: 0, consumos: [{ spoolId: e.bobina.id, gramosCg: 20000 }] }, e.clave());
  d = await e.pedidos.obtener(p.id);
  assert.equal(d.items[0].reservado, 3, 'las piezas nuevas se reservaron para el pedido');
  assert.deepEqual(await e.stock.stockDeProducto(e.producto.id), { enMano: 3, reservado: 3, disponible: 0 });
  await assert.rejects(() => e.pedidos.entregar(p.id, { items: [{ orderItemId: d.items[0].id, cantidad: 3 }] }, e.clave()), (x) => /terminado o pendiente/.test(x.message));
  for (const est of ['control_calidad', 'terminado']) await e.pedidos.cambiarEstado(p.id, est, {}, e.clave());
  await assert.rejects(() => e.pedidos.entregar(p.id, { items: [{ orderItemId: d.items[0].id, cantidad: 4 }] }, e.clave()), (x) => /quedan 3/.test(x.message));
  const r1 = await e.pedidos.entregar(p.id, { items: [{ orderItemId: d.items[0].id, cantidad: 1 }] }, e.clave());
  assert.equal(r1.completo, false);
  const r2 = await e.pedidos.entregar(p.id, { items: [{ orderItemId: d.items[0].id, cantidad: 2 }] }, e.clave());
  assert.equal(r2.completo, true);
  d = await e.pedidos.obtener(p.id);
  assert.equal(d.pedido.estado, 'entregado'); assert.equal(d.entregas.length, 2);
  assert.deepEqual(await e.stock.stockDeProducto(e.producto.id), { enMano: 0, reservado: 0, disponible: 0 });
  assert.deepEqual(await e.errores(), []);
  await assert.rejects(() => e.pedidos.cambiarEstado(p.id, 'cancelado', { motivo: 'x' }, e.clave()), (x) => /estado final/.test(x.message));
  // rentabilidad: costo real disponible → ganancia realizada
  const r = await e.pedidos.rentabilidad(p.id);
  assert.equal(r.vendidoCentavos, 1500000); assert.equal(r.costoEstimadoCentavos, 750000); assert.equal(r.gananciaEstimadaCentavos, 750000);
  assert.equal(r.coberturaCostoReal, '1/1'); assert.equal(r.realizada, true); assert.equal(r.etiqueta, 'Ganancia realizada');
  assert.equal(r.costoRealCentavos, 500000, '200 g × $ 25/g = $ 500; sin tarifas de máquina ni mano de obra');
  assert.equal(r.gananciaConCostosRealesCentavos, 1000000);
});

test('entregar no toma stock reservado para otro pedido y falta de stock exige ajuste o producción', async () => {
  const e = await entorno();
  await e.stock.ingresarTerminados({ productId: e.producto.id, cantidad: 2, motivo: 'Inicial' }, e.clave());
  const a = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(a.id, itemManual(e, { cantidad: 2 }), e.clave());
  await e.pedidos.cambiarEstado(a.id, 'confirmado', {}, e.clave()); // reserva las 2
  const b = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(b.id, itemManual(e, { cantidad: 1 }), e.clave());
  await e.pedidos.cambiarEstado(b.id, 'confirmado', {}, e.clave()); // nada para reservar
  for (const est of ['en_produccion', 'control_calidad', 'terminado']) await e.pedidos.cambiarEstado(b.id, est, {}, e.clave());
  const ib = (await e.pedidos.obtener(b.id)).items[0].id;
  await assert.rejects(() => e.pedidos.entregar(b.id, { items: [{ orderItemId: ib, cantidad: 1 }] }, e.clave()), (x) => x.codigo === 'FALTANTE');
  assert.deepEqual(await e.stock.stockDeProducto(e.producto.id), { enMano: 2, reservado: 2, disponible: 0 });
  assert.deepEqual(await e.errores(), []);
});

test('respaldo y restauración conservan pedidos, pagos y entregas', async () => {
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e), e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  await e.pedidos.registrarPago(p.id, { importeCentavos: 100000, medio: 'Efectivo' }, e.clave());
  const { bytes } = await createBackup(e.store, { dispositivo: 'PC-A' });
  const val = await validateBackup(bytes);
  const otro = await nuevoStore();
  await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  const pedidos2 = new OrderService(otro, ctxA, e.settings);
  const d = await pedidos2.obtener(p.id);
  assert.equal(d.pagos.length, 1); assert.equal(d.saldoCentavos, 900000);
});

test('actualización desde una versión anterior: configuración guardada sin numeración de clientes ni medios nuevos sigue funcionando', async () => {
  const e = await entorno();
  const crudo = await e.store.get('settings', 'main');
  delete crudo.numeracion.cliente; crudo.mediosPago = ['Efectivo', 'Transferencia'];
  await e.store.transaction(['settings'], 'rw', (tx) => tx.put('settings', crudo));
  const c = await e.clientes.crear({ nombre: 'Nuevo' }, e.clave());
  assert.equal(c.codigo, 'C-0002');
  const s = await e.settings.get();
  assert.equal(s.numeracion.cliente.prefijo, 'C-'); assert.deepEqual(s.mediosPago, ['Efectivo', 'Transferencia']);
});

test('cierre de trabajo: descuenta insumos de la receta (por pieza y por trabajo), exige ajuste ante faltante y suma electricidad real', async () => {
  const e = await entorno();
  const ins = await e.stock.crearInsumo({ nombre: 'Imán', unidad: 'u', costoUnitarioCentavos: 1000 }, e.clave());
  const caja = await e.stock.crearInsumo({ nombre: 'Caja', unidad: 'u', costoUnitarioCentavos: 5000 }, e.clave());
  await e.stock.comprarInsumo(ins.id, { cantidadMilli: 3000 }, e.clave());
  await e.stock.comprarInsumo(caja.id, { cantidadMilli: 5000 }, e.clave());
  await e.recetas.agregarLinea(e.version.id, { tipo: 'insumo', descripcion: 'Imán', supplyId: ins.id, cantidadMilli: 1000, unidad: 'u', costoUnitarioCentavos: 1000, aplicaA: 'pieza' });
  await e.recetas.agregarLinea(e.version.id, { tipo: 'insumo', descripcion: 'Caja', supplyId: caja.id, cantidadMilli: 1000, unidad: 'u', costoUnitarioCentavos: 5000, aplicaA: 'trabajo' });
  const t = await e.trabajos.planificar({ recipeVersionId: e.version.id, piezasPrevistas: 5 }, e.clave());
  await e.trabajos.iniciar(t.id, e.maq.id);
  const previo = await e.trabajos.insumosDelCierre(t.id, 5);
  assert.equal(previo.find((x) => x.supplyId === ins.id).cantidadMilli, 5000);
  const datos = { resultado: 'ok', piezasBuenas: 5, minutosReales: 300, consumos: [{ spoolId: e.bobina.id, gramosCg: 5000 }] };
  await assert.rejects(() => e.trabajos.cerrar(t.id, datos, e.clave()), (x) => x.codigo === 'FALTANTE' && x.detalle.faltantesInsumos.length === 1);
  assert.equal((await e.trabajos.listar()).find((j) => j.id === t.id).estado, 'en_curso', 'no se guardó nada');
  await e.trabajos.cerrar(t.id, { ...datos, insumos: [{ supplyId: ins.id, ajusteMotivo: 'Había más en el cajón' }] }, e.clave());
  const l = await e.stock.listarInsumos();
  assert.equal(l.find((x) => x.id === ins.id).stockMilli, 0);
  assert.equal(l.find((x) => x.id === caja.id).stockMilli, 4000);
  assert.deepEqual(await e.errores(), []);
  const s = await e.settings.get();
  await e.settings.save({ ...s, tarifas: { ...s.tarifas, kwhCentavos: 10000 } });
  const c = await e.trabajos.costoReal(t.id);
  assert.equal(typeof c.electricidadCentavos, 'number');
});

test('materiales faltantes del pedido y recibo numerado de cada pago', async () => {
  const e = await entorno();
  const ped = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(ped.id, itemManual(e, { cantidad: 15 }), e.clave()); // 15 × 100 g = 1,5 kg > 1 kg de bobina
  await e.pedidos.cambiarEstado(ped.id, 'confirmado', {}, e.clave());
  const f = await e.pedidos.faltantesMateriales(ped.id);
  assert.equal(f.hayFaltantes, true);
  assert.equal(f.filamentos[0].necesarioCg, 150000);
  assert.equal(f.filamentos[0].faltaCg, 50000);
  const p1 = await e.pedidos.registrarPago(ped.id, { importeCentavos: 100000, medio: 'Efectivo' }, e.clave());
  const p2 = await e.pedidos.registrarPago(ped.id, { importeCentavos: 50000, medio: 'Transferencia' }, e.clave());
  assert.equal(p1.numero, 'R-0001'); assert.equal(p2.numero, 'R-0002');
  const { generarRecibo } = await import('../src/infra/pdf/recibo.js');
  const d = await e.pedidos.obtener(ped.id);
  const bytes = generarRecibo({ pago: p1, pedido: d.pedido, cliente: d.cliente, negocio: { nombre: 'Taller' }, saldoCentavos: d.saldoCentavos, cobradoNetoCentavos: d.cobradoNetoCentavos });
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
});

test('devolución posterior a la entrega: reingresa al stock, reembolsa y mantiene la integridad', async () => {
  const e = await entorno();
  const ped = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  const it = await e.pedidos.agregarItem(ped.id, itemManual(e, { cantidad: 2 }), e.clave());
  await e.stock.ingresarTerminados({ productId: e.producto.id, cantidad: 2, motivo: 'Inicial' }, e.clave());
  await e.pedidos.cambiarEstado(ped.id, 'confirmado', {}, e.clave());
  await e.pedidos.reservarDisponible(ped.id, e.clave());
  await e.pedidos.registrarPago(ped.id, { importeCentavos: 1000000, medio: 'Efectivo' }, e.clave());
  for (const est of ['en_produccion', 'control_calidad', 'terminado']) await e.pedidos.cambiarEstado(ped.id, est, {}, e.clave());
  await e.pedidos.entregar(ped.id, { items: [{ orderItemId: it.id, cantidad: 2 }] }, e.clave());
  assert.equal((await e.stock.stockDeProducto(e.producto.id)).enMano, 0);
  await assert.rejects(() => e.pedidos.registrarDevolucion(ped.id, { items: [{ orderItemId: it.id, cantidad: 1 }], motivo: '' }, e.clave()), /motivo/);
  await assert.rejects(() => e.pedidos.registrarDevolucion(ped.id, { items: [{ orderItemId: it.id, cantidad: 3 }], motivo: 'x' }, e.clave()), /no devuelto/);
  await e.pedidos.registrarDevolucion(ped.id, { items: [{ orderItemId: it.id, cantidad: 1 }], motivo: 'No era el color', reembolsoCentavos: 500000, medio: 'Efectivo' }, e.clave());
  assert.equal((await e.stock.stockDeProducto(e.producto.id)).enMano, 1);
  const d = await e.pedidos.obtener(ped.id);
  assert.equal(d.items[0].devuelto, 1);
  assert.equal(d.cobradoNetoCentavos, 500000);
  await e.pedidos.registrarDevolucion(ped.id, { items: [{ orderItemId: it.id, cantidad: 1 }], motivo: 'Rota', reingresaStock: false }, e.clave());
  assert.equal((await e.stock.stockDeProducto(e.producto.id)).enMano, 1, 'no reingresa');
  assert.deepEqual(await e.errores(), []);
});

test('receta multicolor: validación, total por placa, previsto por color, cierre con una bobina por color y faltantes por color', async () => {
  const e = await entorno();
  const p2 = await e.productos.crear({ nombre: 'Soporte Celular' }, e.clave());
  const base = { materialTipo: 'PLA', gramosSoporteCg: 0, minImpresionPlaca: 90, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 };
  await assert.rejects(() => e.recetas.crear(p2.id, { nombre: 'X' }, { ...base, tipoImpresion: 'multicolor', colores: [{ color: 'Negro', gramosCg: 1200 }] }, e.clave()), (x) => /entre 2 y 8/.test(x.detalle.join(' ')));
  await assert.rejects(() => e.recetas.crear(p2.id, { nombre: 'X' }, { ...base, tipoImpresion: 'multicolor', colores: [{ gramosCg: 1200 }, { gramosCg: 0 }] }, e.clave()), (x) => /color 2/.test(x.detalle.join(' ')));
  const { version } = await e.recetas.crear(p2.id, { nombre: 'Std' }, { ...base, tipoImpresion: 'multicolor', gramosPlacaCg: 1, colores: [{ color: 'Negro', gramosCg: 1200 }, { color: '', gramosCg: 2300 }] }, e.clave());
  assert.equal(version.gramosPlacaCg, 3500, 'el total por placa es la suma de los colores (12 g + 23 g = 35 g)');
  assert.equal(version.colores.length, 2);
  const { previstoPorColor } = await import('../src/domain/jobRules.js');
  assert.deepEqual(previstoPorColor(version, 3).map((c) => c.gramosPrevistosCg), [3600, 6900]);
  // compatibilidad: una versión vieja (sin los campos nuevos) se lee como un solo color
  assert.equal(previstoPorColor({ gramosPlacaCg: 5000, piezasPorPlaca: 1, color: 'Rojo' }, 2)[0].gramosPrevistosCg, 10000);
  // dos bobinas de colores distintos
  const negro = (await e.inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Negro', pesoInicialCg: 100000, costoCentavos: 2500000 }, e.clave())).spool;
  const t = await e.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 2 }, e.clave());
  assert.equal(t.gramosPrevistosCg, 7000);
  await e.trabajos.iniciar(t.id, e.maq.id);
  await e.trabajos.cerrar(t.id, { resultado: 'ok', piezasBuenas: 2, minutosReales: 180, consumos: [{ spoolId: negro.id, gramosCg: 2400 }, { spoolId: e.bobina.id, gramosCg: 4600 }] }, e.clave());
  const det = await e.trabajos.obtener(t.id);
  assert.equal(det.consumos.length, 2);
  assert.equal((await e.inv.listarBobinas({})).find((s) => s.id === negro.id).saldoCache, 100000 - 2400);
  assert.deepEqual(await e.errores(), []);
  // faltantes por color en un pedido: 2 colores → 2 necesidades (las 2 piezas del trabajo cerrado ya están en stock)
  const ped = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(ped.id, { descripcion: 'Soporte', productId: p2.id, cantidad: 4, precioUnitarioCentavos: 100000, costoUnitarioEstimadoCentavos: 50000 }, e.clave());
  await e.pedidos.cambiarEstado(ped.id, 'confirmado', {}, e.clave());
  const f = await e.pedidos.faltantesMateriales(ped.id);
  assert.deepEqual(f.filamentos.map((x) => [x.color, x.necesarioCg]).sort(), [['', 4600], ['Negro', 2400]]); // 4 pedidas − 2 ya en stock (reservadas) = 2 por fabricar
});

test('recetas: eliminar versión sin uso, eliminar receta de prueba, descontinuar la que tiene historial', async () => {
  const e = await entorno();
  const p = await e.productos.crear({ nombre: 'Prueba' }, e.clave());
  const datos = { materialTipo: 'PLA', gramosPlacaCg: 1000, minImpresionPlaca: 30, piezasPorPlaca: 1 };
  const { receta, version: v1 } = await e.recetas.crear(p.id, { nombre: 'R' }, datos, e.clave());
  await assert.rejects(() => e.recetas.eliminarVersion(v1.id), /única versión/);
  const v2 = await e.recetas.crearNuevaVersion(receta.id, null, e.clave());
  const v3 = await e.recetas.crearNuevaVersion(receta.id, null, e.clave());
  assert.equal((await e.recetas.obtener(receta.id)).receta.versionVigenteId, v3.id);
  await e.recetas.eliminarVersion(v3.id);
  let d = await e.recetas.obtener(receta.id);
  assert.deepEqual(d.versiones.map((v) => v.numero), [1, 2]);
  assert.equal(d.receta.versionVigenteId, v2.id, 'la vigente pasa a la última que queda');
  // una versión usada no se elimina
  await e.trabajos.planificar({ recipeVersionId: v1.id, piezasPrevistas: 1 }, e.clave());
  await assert.rejects(() => e.recetas.eliminarVersion(v1.id), /ya se usó/);
  await assert.rejects(() => e.recetas.eliminar(receta.id), /Descontinuar/);
  // descontinuar: se conserva todo, deja de ofrecerse y no permite planificar
  await e.recetas.descontinuar(receta.id, 'Reemplazada');
  assert.equal((await e.recetas.listar()).find((r) => r.id === receta.id).estado, 'descontinuada');
  await assert.rejects(() => e.trabajos.planificar({ recipeVersionId: v1.id, piezasPrevistas: 1 }, e.clave()), /descontinuada/);
  assert.equal((await e.trabajos.listar()).length, 1, 'el trabajo histórico sigue');
  await e.recetas.reactivar(receta.id);
  await e.trabajos.planificar({ recipeVersionId: v1.id, piezasPrevistas: 1 }, e.clave());
  // una receta de prueba sin uso se elimina completa
  const { receta: r2 } = await e.recetas.crear(p.id, { nombre: 'Otra' }, datos, e.clave());
  await e.recetas.eliminar(r2.id);
  assert.equal((await e.recetas.listar()).some((r) => r.id === r2.id), false);
  assert.deepEqual(await e.errores(), []);
});

test('disponibilidad: filamento, bobina elegida, stock terminado y lo comprometido por otros pedidos', async () => {
  const e = await entorno();
  const disp = new AvailabilityService({ store: e.store, settings: e.settings, stock: e.stock, pedidos: e.pedidos });
  const item = async (cantidad, extra = {}) => ({ id: 'i1', entrada: { ...(await e.presup.entradaDesdeReceta(e.version.id, cantidad)), ...extra }, productId: e.producto.id, recipeVersionId: e.version.id });
  // La bobina tiene 1.000 g y cada pieza usa 100 g.
  let r = await disp.evaluar([await item(5)]);
  assert.equal(r.estado, 'ok'); assert.equal(r.lineas[0].necesita, 50000); assert.equal(r.lineas[0].hay, 100000);
  r = await disp.evaluar([await item(12)]);
  assert.equal(r.estado, 'falta'); assert.equal(r.lineas[0].faltante, 20000);
  // Dos ítems del mismo material se suman.
  r = await disp.evaluar([{ ...(await item(6)), id: 'a' }, { ...(await item(6)), id: 'b' }]);
  assert.equal(r.lineas.length, 1); assert.equal(r.lineas[0].necesita, 120000); assert.equal(r.porItem.a.estado, 'falta'); assert.equal(r.porItem.b.estado, 'falta');
  // Bobina elegida: se compara con esa bobina.
  r = await disp.evaluar([await item(5, { spoolId: e.bobina.id })]);
  assert.match(r.lineas[0].etiqueta, /Bobina/); assert.equal(r.estado, 'ok');
  // Material sin indicar → sin datos.
  r = await disp.evaluar([await item(2, { materialTipo: '', color: '' })]);
  assert.equal(r.estado, 'sin_datos');
  // Otro pedido confirmado necesita 800 g (no hay terminados): quedan 200 libres → 3 piezas (300 g) alcanzan "justo".
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e, { cantidad: 8 }), e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  const d = await e.pedidos.demandaPendiente();
  assert.equal(Object.values(d.filamento).reduce((a, v) => a + v, 0), 80000);
  r = await disp.evaluar([await item(3)]);
  assert.equal(r.estado, 'justo'); assert.equal(r.lineas[0].libre, 20000);
  // Con trabajo planificado la demanda no se cuenta dos veces.
  await e.pedidos.planificarTrabajo((await e.pedidos.obtener(p.id)).items[0].id, e.clave());
  assert.equal(Object.values((await e.pedidos.demandaPendiente()).filamento).reduce((a, v) => a + v, 0), 80000);
  // Producto terminado disponible: solo se fabrica lo que falta.
  await e.stock.ingresarTerminados({ productId: e.producto.id, cantidad: 2, motivo: 'Inicial' }, e.clave());
  r = await disp.evaluar([await item(3)]);
  assert.equal(r.porItem.i1.terminado.hay >= 0, true);
  assert.equal(r.porItem.i1.aFabricar, 3 - r.porItem.i1.terminado.hay);
});

test('disponibilidad: receta multicolor usa los gramos del ítem (si se editaron) repartidos como la receta', async () => {
  const e = await entorno();
  const disp = new AvailabilityService({ store: e.store, settings: e.settings, stock: e.stock, pedidos: e.pedidos });
  const p = await e.productos.crear({ nombre: 'Bi-Color' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Bi' }, { materialTipo: 'PLA', color: '', tipoImpresion: 'multicolor', gramosPlacaCg: 1, gramosSoporteCg: 150, minImpresionPlaca: 160, piezasPorPlaca: 22, minPreparacion: 0, minManualUnidad: 0, colores: [{ color: 'Rojo', gramosCg: 800 }, { color: 'Azul', gramosCg: 500 }] }, e.clave());
  const base = await e.presup.entradaDesdeReceta(version.id, 50);
  const total = (r) => r.lineas.reduce((a, l) => a + l.necesita, 0);
  // Tal como la receta: 3 placas × 13 g + soporte 3 × 1,5 g.
  let r = await disp.evaluar([{ id: 'x', entrada: base, productId: p.id, recipeVersionId: version.id }]);
  assert.equal(total(r), 3 * 1300 + 3 * 150);
  // El usuario cambió los gramos por placa a 72,44 g: manda el ítem (3 × 72,44 + 3 × 1,5 = 221,82 g).
  r = await disp.evaluar([{ id: 'x', entrada: { ...base, gramosPlacaCg: 7244 }, productId: p.id, recipeVersionId: version.id }]);
  assert.ok(Math.abs(total(r) - 22182) <= 2, String(total(r)));
});

test('producción desde pedido: el trabajo respeta la receta y los parámetros cotizados, no la receta vigente del producto', async () => {
  const e = await entorno();
  const p = await e.productos.crear({ nombre: 'Llavero' }, e.clave());
  // Otra receta del mismo producto, creada primero, con 1 pieza por placa (la que antes se elegía por error).
  await e.recetas.crear(p.id, { nombre: 'Individual' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 10000, minImpresionPlaca: 60, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Placa de 22' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 1000, gramosSoporteCg: 150, minImpresionPlaca: 160, piezasPorPlaca: 22, minPreparacion: 0, minManualUnidad: 0 }, e.clave());
  const q = await e.presup.crear({ clienteNombre: 'Ana' }, e.clave());
  const entrada = { ...(await e.presup.entradaDesdeReceta(version.id, 50)), gramosPlacaCg: 7244 }; // se cotizó con 72,44 g por placa
  await e.presup.agregarItem(q.id, { descripcion: 'Llavero', productId: p.id, recipeVersionId: version.id, entrada, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await e.presup.emitir(q.id, { confirmaBajoCosto: true }, e.clave());
  const o = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave());
  await e.pedidos.cambiarEstado(o.id, 'confirmado', {}, e.clave());
  const item = (await e.pedidos.obtener(o.id)).items[0];
  const dem = Object.values((await e.pedidos.demandaPendiente()).filamento).reduce((a, v) => a + v, 0);
  assert.equal(dem, 3 * (7244 + 150), 'lo comprometido usa lo cotizado: 3 placas × (72,44 + 1,5 g)');
  const job = await e.pedidos.planificarTrabajo(item.id, e.clave());
  assert.equal(job.recipeVersionId, version.id);
  assert.equal(job.placas, 3); assert.equal(job.gramosPrevistosCg, 3 * (7244 + 150)); assert.equal(job.minutosPrevistos, 3 * 160);
  const f = await e.pedidos.faltantesMateriales(o.id);
  assert.equal(f.filamentos.length, 0, 'ya está planificado: no queda nada pendiente');
  // Cambiar las piezas del trabajo mantiene los parámetros cotizados.
  const j2 = await e.trabajos.actualizar(job.id, { piezasPrevistas: 23 });
  assert.equal(j2.placas, 2); assert.equal(j2.gramosPrevistosCg, 2 * (7244 + 150));
});

test('regalo (precio 0) y trabajo fallido: el material se descuenta y la pérdida queda registrada', async () => {
  const e = await entorno();
  // Regalo: pedido a precio 0 fabricado desde el pedido → ganancia negativa = costo real.
  const p = await e.pedidos.crear({ customerId: e.cliente.id, notas: 'Regalo' }, e.clave());
  await e.pedidos.agregarItem(p.id, { descripcion: 'Maceta', productId: e.producto.id, cantidad: 2, precioUnitarioCentavos: 0 }, e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  const item = (await e.pedidos.obtener(p.id)).items[0];
  const job = await e.pedidos.planificarTrabajo(item.id, e.clave());
  await e.pedidos.cambiarEstado(p.id, 'en_produccion', {}, e.clave());
  await e.trabajos.iniciar(job.id, e.maq.id);
  await e.trabajos.cerrar(job.id, { resultado: 'ok', piezasBuenas: 2, minutosReales: 120, minutosManuales: 0, consumos: [{ spoolId: e.bobina.id, gramosCg: 20000 }] }, e.clave());
  for (const est of ['control_calidad', 'terminado']) await e.pedidos.cambiarEstado(p.id, est, {}, e.clave());
  await e.pedidos.entregar(p.id, { items: [{ orderItemId: item.id, cantidad: 2 }] }, e.clave());
  const r = await e.pedidos.rentabilidad(p.id);
  assert.equal(r.vendidoCentavos, 0);
  assert.ok(r.costoRealCentavos > 0 && r.gananciaConCostosRealesCentavos === -r.costoRealCentavos, JSON.stringify(r));
  assert.equal((await e.pedidos.obtener(p.id)).pedido.estado, 'entregado');
  // Trabajo fallido: consume material, no ingresa piezas y se ve en las estadísticas de fallas.
  const t = await e.trabajos.planificar({ recipeVersionId: e.version.id, piezasPrevistas: 3 }, e.clave());
  await e.trabajos.iniciar(t.id, e.maq.id);
  const antes = (await e.inv.listarBobinas({})).find((b) => b.id === e.bobina.id).saldoCache;
  await e.trabajos.cerrar(t.id, { resultado: 'fallido', motivoFalla: 'Despegue de la cama', piezasBuenas: 0, minutosReales: 40, minutosManuales: 0, consumos: [{ spoolId: e.bobina.id, gramosCg: 1800 }] }, e.clave());
  assert.equal((await e.inv.listarBobinas({})).find((b) => b.id === e.bobina.id).saldoCache, antes - 1800);
  assert.equal((await e.stock.stockDeProducto(e.producto.id)).enMano, 0);
  assert.ok((await e.trabajos.costoReal(t.id)).totalCentavos > 0);
  assert.deepEqual(await e.errores(), []);
});

test('multicolor: soportes y purga propios por cada color (y recetas anteriores con un total heredado al primer color)', async () => {
  const e = await entorno();
  const { coloresDeVersion } = await import('../src/domain/recipeRules.js');
  const { previstoPorColor, versionEfectiva } = await import('../src/domain/jobRules.js');
  const p = await e.productos.crear({ nombre: 'Bi' }, e.clave());
  const base = { materialTipo: 'PLA', tipoImpresion: 'multicolor', gramosPlacaCg: 1, minImpresionPlaca: 60, piezasPorPlaca: 10, minPreparacion: 0, minManualUnidad: 0 };
  const { version } = await e.recetas.crear(p.id, { nombre: 'Soporte por color' }, { ...base, colores: [{ color: 'Rojo', gramosCg: 800, soporteCg: 100 }, { color: 'Azul', gramosCg: 500, soporteCg: 300 }] }, e.clave());
  assert.equal(version.gramosPlacaCg, 1300); assert.equal(version.gramosSoporteCg, 400, 'el soporte total es la suma de los colores');
  assert.deepEqual(coloresDeVersion(version).map((c) => c.totalCg), [900, 800]);
  assert.deepEqual(previstoPorColor(version, 25).map((c) => c.gramosPrevistosCg), [3 * 900, 3 * 800]);
  // Receta anterior: un solo total de soportes (sin soporte por color) → va al primer color, como antes.
  const p2 = await e.productos.crear({ nombre: 'Vieja' }, e.clave());
  const { version: vieja } = await e.recetas.crear(p2.id, { nombre: 'Heredada' }, { ...base, gramosSoporteCg: 150, colores: [{ color: 'Rojo', gramosCg: 800 }, { color: 'Azul', gramosCg: 500 }] }, e.clave());
  assert.deepEqual(coloresDeVersion(vieja).map((c) => c.soporteCg), [150, 0]);
  // Lo cotizado manda: si en el ítem se cambió el soporte total, se reparte en la proporción de la receta.
  const ef = versionEfectiva(version, { piezasPorPlaca: 10, gramosPlacaCg: 1300, gramosSoporteCg: 800, minImpresionPlaca: 60 });
  assert.deepEqual(coloresDeVersion(ef).map((c) => c.soporteCg), [200, 600]);
  await assert.rejects(() => e.recetas.crear(p.id, { nombre: 'Mala' }, { ...base, colores: [{ color: 'A', gramosCg: 800, soporteCg: -5 }, { color: 'B', gramosCg: 500 }] }, e.clave()), (x) => /soportes/.test(x.detalle.join(' ')));
});

test('surtido: el presupuesto reparte los colores y el pedido planifica un trabajo por combinación, con material por color', async () => {
  const e = await entorno();
  const disp = new AvailabilityService({ store: e.store, settings: e.settings, stock: e.stock, pedidos: e.pedidos });
  const { coloresDeVersion } = await import('../src/domain/recipeRules.js');
  const { escalarReparto } = await import('../src/domain/jobRules.js');
  assert.deepEqual(escalarReparto([{ unidades: 1, colores: ['a'] }, { unidades: 1, colores: ['b'] }, { unidades: 1, colores: ['c'] }], 10).map((x) => x.unidades), [4, 3, 3]);
  const p = await e.productos.crear({ nombre: 'Llavero personalizado' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Fondo + letras' }, { materialTipo: 'PLA', tipoImpresion: 'multicolor', gramosPlacaCg: 1, minImpresionPlaca: 60, piezasPorPlaca: 20, minPreparacion: 0, minManualUnidad: 0,
    colores: [{ color: '', gramosCg: 1000, soporteCg: 0 }, { color: '', gramosCg: 400, soporteCg: 0 }] }, e.clave());
  const reparto = [{ unidades: 300, colores: ['Rojo', 'Blanco'] }, { unidades: 200, colores: ['Azul', 'Blanco'] }, { unidades: 100, colores: ['Negro', 'Amarillo'] }];
  const entrada = { ...(await e.presup.entradaDesdeReceta(version.id, 600)), reparto };
  // Disponibilidad: una necesidad por color (fondo y letras), no un "cualquier color".
  const r = await disp.evaluar([{ id: 'x', entrada, productId: p.id, recipeVersionId: version.id }]);
  const por = Object.fromEntries(r.lineas.map((l) => [l.etiqueta, l.necesita]));
  assert.equal(por['PLA Rojo'], 15 * 1000, '300 u. = 15 placas × 10 g de fondo');
  assert.equal(por['PLA Blanco'], (15 + 10) * 400, 'el blanco aparece en dos combinaciones');
  assert.equal(por['PLA Azul'], 10 * 1000); assert.equal(por['PLA Negro'], 5 * 1000); assert.equal(por['PLA Amarillo'], 5 * 400);
  assert.ok(!Object.keys(por).some((k) => /cualquier/.test(k)));
  const q = await e.presup.crear({ clienteNombre: 'Cliente' }, e.clave());
  await assert.rejects(() => e.presup.agregarItem(q.id, { descripcion: 'x', productId: p.id, recipeVersionId: version.id, entrada: { ...entrada, reparto: [{ unidades: 0, colores: ['a', 'b'] }] }, precio: { metodo: 'manual', manualCentavos: 90000 } }), (x) => x.detalle.some((d) => /reparto/i.test(d)));
  await e.presup.agregarItem(q.id, { descripcion: 'Llavero', productId: p.id, recipeVersionId: version.id, entrada, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await e.presup.emitir(q.id, { confirmaBajoCosto: true }, e.clave());
  const o = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave());
  await e.pedidos.cambiarEstado(o.id, 'confirmado', {}, e.clave());
  const item = (await e.pedidos.obtener(o.id)).items[0];
  const dem = (await e.pedidos.demandaPendiente()).filamento;
  assert.equal(dem['pla|rojo'], 15000); assert.equal(dem['pla|blanco'], 10000);
  const falt = await e.pedidos.faltantesMateriales(o.id);
  assert.ok(falt.filamentos.find((f) => f.color === 'Rojo' && f.necesarioCg === 15000));
  const job = await e.pedidos.planificarTrabajo(item.id, e.clave());
  assert.equal(job.creados.length, 3, 'un trabajo por combinación');
  const jobs = await e.trabajos.listar();
  assert.deepEqual(jobs.map((j) => j.piezasPrevistas).sort((a, b) => a - b), [100, 200, 300]);
  const j300 = jobs.find((j) => j.piezasPrevistas === 300);
  const { versionEfectiva, previstoPorColor } = await import('../src/domain/jobRules.js');
  assert.deepEqual(coloresDeVersion(versionEfectiva(version, j300.ajustes)).map((c) => c.color), ['Rojo', 'Blanco']);
  assert.deepEqual(previstoPorColor(versionEfectiva(version, j300.ajustes), 300).map((c) => c.gramosPrevistosCg), [15000, 6000]);
  assert.equal((await e.pedidos.faltantesMateriales(o.id)).filamentos.length, 0, 'todo planificado');
  await assert.rejects(() => e.pedidos.planificarTrabajo(item.id, e.clave()), /No falta fabricar/);
  assert.deepEqual(await e.errores(), []);
});

test('cantidad de colores propia del presupuesto: 3 colores sobre una receta de 2, con gramos por color', async () => {
  const e = await entorno();
  const disp = new AvailabilityService({ store: e.store, settings: e.settings, stock: e.stock, pedidos: e.pedidos });
  const { coloresDeVersion } = await import('../src/domain/recipeRules.js');
  const { versionEfectiva, previstoPorColor, ajustesDeEntrada } = await import('../src/domain/jobRules.js');
  const p = await e.productos.crear({ nombre: 'Llavero 3 colores' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Base 2 colores' }, { materialTipo: 'PLA', tipoImpresion: 'multicolor', gramosPlacaCg: 1, minImpresionPlaca: 60, piezasPorPlaca: 20, minPreparacion: 0, minManualUnidad: 0,
    colores: [{ color: '', gramosCg: 1000, soporteCg: 0 }, { color: '', gramosCg: 400, soporteCg: 0 }] }, e.clave());
  const coloresDef = [{ gramosCg: 1000, soporteCg: 0 }, { gramosCg: 400, soporteCg: 50 }, { gramosCg: 200, soporteCg: 0 }];
  const entrada = { ...(await e.presup.entradaDesdeReceta(version.id, 40)), coloresDef, gramosPlacaCg: 1600, gramosSoporteCg: 50, reparto: [{ unidades: 40, colores: ['Rojo', 'Blanco', 'Negro'] }] };
  const vef = versionEfectiva(version, ajustesDeEntrada(entrada));
  assert.equal(coloresDeVersion(vef).length, 3);
  assert.deepEqual(previstoPorColor(versionEfectiva(version, { ...ajustesDeEntrada(entrada), colores: ['Rojo', 'Blanco', 'Negro'] }), 40).map((c) => [c.color, c.gramosPrevistosCg]), [['Rojo', 2000], ['Blanco', 900], ['Negro', 400]]);
  const r = await disp.evaluar([{ id: 'x', entrada, productId: p.id, recipeVersionId: version.id }]);
  const por = Object.fromEntries(r.lineas.map((l) => [l.etiqueta, l.necesita]));
  assert.deepEqual(por, { 'PLA Rojo': 2000, 'PLA Blanco': 900, 'PLA Negro': 400 });
  const q = await e.presup.crear({ clienteNombre: 'Cliente' }, e.clave());
  await e.presup.agregarItem(q.id, { descripcion: 'Llavero', productId: p.id, recipeVersionId: version.id, entrada, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await e.presup.emitir(q.id, { confirmaBajoCosto: true }, e.clave());
  const o = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave());
  await e.pedidos.cambiarEstado(o.id, 'confirmado', {}, e.clave());
  const job = await e.pedidos.planificarTrabajo((await e.pedidos.obtener(o.id)).items[0].id, e.clave());
  assert.equal(job.gramosPrevistosCg, 2 * (1600 + 50));
  assert.deepEqual(await e.errores(), []);
});

// ---------- Rediseño: planificar desde el tablero y asociar producto a un ítem libre ----------
test('asociarProducto: un ítem libre (sin producto) de un pedido desde presupuesto recibe producto y ya se puede planificar', async () => {
  const e = await entorno();
  const q = await e.presup.crear({ customerId: e.cliente.id }, e.clave());
  const entrada = await e.presup.entradaDesdeReceta(e.version.id, 25);
  await e.presup.agregarItem(q.id, { descripcion: 'Pieza libre', productId: null, recipeVersionId: null, entrada, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await e.presup.emitir(q.id, { confirmaBajoCosto: true }, e.clave());
  const ped = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave());
  await e.pedidos.cambiarEstado(ped.id, 'confirmado', {}, e.clave());
  let d = await e.pedidos.obtener(ped.id);
  const it = d.items[0];
  assert.equal(it.productId, null);
  const totalAntes = d.pedido.totales.totalCentavos;
  await assert.rejects(() => e.pedidos.planificarTrabajo(it.id, e.clave()), /no tiene producto asociado/);
  const r = await e.pedidos.asociarProducto(it.id, e.producto.id, e.clave());
  assert.equal(r.productId, e.producto.id);
  d = await e.pedidos.obtener(ped.id);
  assert.equal(d.pedido.totales.totalCentavos, totalAntes, 'asociar el producto no cambia importes');
  assert.equal((await e.pedidos.colaProduccion()).length, 1);
  const job = await e.pedidos.planificarTrabajo(it.id, e.clave());
  assert.equal(job.piezasPrevistas, 25);
  await assert.rejects(() => e.pedidos.asociarProducto(it.id, e.producto.id, e.clave()), /ya tiene producto/);
  assert.deepEqual(await e.errores(), []);
});

test('asociar producto a un ítem libre: el trabajo usa la bobina, el color y los gramos del presupuesto, no los de la receta', async () => {
  const e = await entorno();
  const { versionEfectiva } = await import('../src/domain/jobRules.js');
  const blanca = (await e.inv.crearBobina({ marca: 'B', material: 'PETG', color: 'Blanco', pesoInicialCg: 100000, costoCentavos: 3000000 }, e.clave())).spool;
  const q = await e.presup.crear({ customerId: e.cliente.id }, e.clave());
  // Receta: PLA Rojo 100 g por placa, 1 pieza. Presupuesto: PETG Blanco (bobina elegida), 4 por placa, 52 g + 6 g de torre.
  const entrada = { cantidad: 8, piezasPorPlaca: 4, gramosPlacaCg: 5200, gramosSoporteCg: 600, mermaPct: 0, minImpresionPlaca: 90, minPreparacion: 0, minManualUnidad: 0,
    materialTipo: 'PETG', color: 'Blanco', spoolId: blanca.id, machineId: null, lineas: [], indirectos: [] };
  await e.presup.agregarItem(q.id, { descripcion: 'Soporte blanco', productId: null, recipeVersionId: null, entrada, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await e.presup.emitir(q.id, { confirmaBajoCosto: true }, e.clave());
  const ped = await e.pedidos.crearDesdePresupuesto(q.id, { cliente: { id: e.cliente.id } }, e.clave());
  await e.pedidos.cambiarEstado(ped.id, 'confirmado', {}, e.clave());
  const it = (await e.pedidos.obtener(ped.id)).items[0];
  await e.pedidos.asociarProducto(it.id, e.producto.id, e.clave());
  const job = await e.pedidos.planificarTrabajo(it.id, e.clave());
  const [j] = (await e.trabajos.listar()).filter((x) => x.id === job.id);
  const ef = versionEfectiva(j.version, j.ajustes);
  assert.equal(ef.materialTipo, 'PETG'); assert.equal(ef.color, 'Blanco');
  assert.equal(ef.gramosPlacaCg, 5200); assert.equal(ef.gramosSoporteCg, 600); assert.equal(ef.piezasPorPlaca, 4);
  assert.deepEqual(j.ajustes.spoolIds, [blanca.id], 'la bobina elegida en el presupuesto queda en el trabajo');
  assert.equal(j.gramosPrevistosCg, 2 * 5800, '2 placas de 58 g');
  const dem = await e.pedidos.demandaPendiente();
  assert.ok(Object.keys(dem.filamento).some((k) => k === 'petg|blanco'), 'el stock comprometido es el PETG blanco');
  assert.ok(!Object.keys(dem.filamento).some((k) => k === 'pla|rojo'), 'no compromete el PLA rojo de la receta');
});

test('una sola bobina en el presupuesto y receta de 2 colores: el trabajo es de un color con los gramos cotizados', async () => {
  const { ajustesDeEntrada, versionEfectiva, previstoPorColor } = await import('../src/domain/jobRules.js');
  const receta = { materialTipo: 'PLA', color: '', tipoImpresion: 'multicolor', colores: [{ color: 'Negro', gramosCg: 3000, soporteCg: 200 }, { color: 'Dorado', gramosCg: 1000, soporteCg: 100 }],
    piezasPorPlaca: 4, gramosPlacaCg: 4000, gramosSoporteCg: 300, minImpresionPlaca: 60 };
  const aj = ajustesDeEntrada({ piezasPorPlaca: 3, gramosPlacaCg: 4600, gramosSoporteCg: 600, minImpresionPlaca: 60, materialTipo: 'PLA', color: 'White', spoolId: 'w' }, [{ id: 'w', material: 'PLA', color: 'White' }]);
  const ef = versionEfectiva(receta, aj);
  assert.equal(ef.tipoImpresion, 'unico'); assert.equal(ef.color, 'White');
  assert.equal(ef.gramosPlacaCg, 4600); assert.equal(ef.gramosSoporteCg, 600);
  assert.equal(previstoPorColor(ef, 6).length, 1);
});

test('ajustesDeEntrada toma color y material de cada bobina elegida en un presupuesto de varios colores', async () => {
  const { ajustesDeEntrada, versionEfectiva } = await import('../src/domain/jobRules.js');
  const spools = [{ id: 's1', material: 'PLA', color: 'Negro' }, { id: 's2', material: 'PLA', color: 'Dorado' }];
  const aj = ajustesDeEntrada({ piezasPorPlaca: 2, gramosPlacaCg: 3000, gramosSoporteCg: 500, minImpresionPlaca: 60, materialTipo: '', color: '', spoolId: 's1',
    coloresDef: [{ gramosCg: 2000, soporteCg: 300, spoolId: 's1' }, { gramosCg: 1000, soporteCg: 200, spoolId: 's2' }] }, spools);
  assert.deepEqual(aj.spoolIds, ['s1', 's2']); assert.deepEqual(aj.colores, ['Negro', 'Dorado']); assert.equal(aj.materialTipo, 'PLA');
  const ef = versionEfectiva({ materialTipo: 'PETG', color: 'Rojo', tipoImpresion: 'unico', colores: [], piezasPorPlaca: 1, gramosPlacaCg: 1, gramosSoporteCg: 0, minImpresionPlaca: 1 }, aj);
  assert.deepEqual(ef.colores.map((c) => c.color), ['Negro', 'Dorado']); assert.equal(ef.materialTipo, 'PLA');
  // Sin bobinas ni color en el presupuesto no se inventa nada: queda lo de la receta.
  const sin = ajustesDeEntrada({ piezasPorPlaca: 2, gramosPlacaCg: 3000, minImpresionPlaca: 60, materialTipo: '', color: '' }, spools);
  assert.equal(sin.spoolIds, undefined); assert.equal(sin.colores, undefined); assert.equal(sin.materialTipo, undefined);
});

test('planificarPedido: planifica todo lo pendiente, pasa el pedido a En producción e informa los ítems sin producto', async () => {
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, itemManual(e, { cantidad: 3 }), e.clave());
  await e.pedidos.agregarItem(p.id, { descripcion: 'Libre', cantidad: 1, precioUnitarioCentavos: 1000 }, e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  const r = await e.pedidos.planificarPedido(p.id, 'pp-1');
  assert.equal(r.creados.length, 1); assert.equal(r.creados[0].piezasPrevistas, 3);
  assert.deepEqual(r.sinProducto.map((i) => i.descripcion), ['Libre']);
  assert.equal((await e.pedidos.obtener(p.id)).pedido.estado, 'en_produccion');
  const otra = await e.pedidos.planificarPedido(p.id, 'pp-1');
  assert.equal(otra.creados.length, 0, 'repetir no duplica trabajos');
  assert.equal((await e.trabajos.listar()).length, 1);
});

test('planificarPedido sin ítems con producto no cambia el estado y lo avisa', async () => {
  const e = await entorno();
  const p = await e.pedidos.crear({ customerId: e.cliente.id }, e.clave());
  await e.pedidos.agregarItem(p.id, { descripcion: 'Libre', cantidad: 1, precioUnitarioCentavos: 1000 }, e.clave());
  await e.pedidos.cambiarEstado(p.id, 'confirmado', {}, e.clave());
  const r = await e.pedidos.planificarPedido(p.id, 'pp-2');
  assert.equal(r.creados.length, 0); assert.equal(r.sinProducto.length, 1);
  assert.equal((await e.pedidos.obtener(p.id)).pedido.estado, 'confirmado');
});
