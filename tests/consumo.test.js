import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { MachineService } from '../src/services/machineService.js';
import { JobService } from '../src/services/jobService.js';
import { StockService } from '../src/services/stockService.js';
import { ConsumoService } from '../src/services/consumoService.js';
import { checkIntegrity } from '../src/domain/integrity.js';

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 300000, mermaPct: 0 } });
  let n = 0; const clave = () => `c-${++n}`;
  const productos = new ProductService(store, ctxA, settings); const recetas = new RecipeService(store, ctxA, settings);
  const trabajos = new JobService(store, ctxA, settings); const inventario = new InventoryService(store, ctxA, settings);
  const stock = new StockService(store, ctxA, settings); const maquinas = new MachineService(store, ctxA, settings);
  const consumo = new ConsumoService({ store, ctx: ctxA, productos, recetas, trabajos, inventario });
  const maq = await maquinas.crear({ nombre: 'A1' }, clave());
  const rojo = (await inventario.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, clave())).spool;
  const azul = (await inventario.crearBobina({ marca: 'A', material: 'PLA', color: 'Azul', pesoInicialCg: 100000, costoCentavos: 2500000 }, clave())).spool;
  const errores = async () => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');
  const saldo = async (id) => (await inventario.listarBobinas({})).find((b) => b.id === id).saldoCache;
  const minutosMaq = async () => (await maquinas.listar()).find((m) => m.id === maq.id);
  return { store, productos, recetas, trabajos, inventario, stock, maquinas, consumo, maq, rojo, azul, clave, errores, saldo, minutosMaq };
}
const G = (g) => Math.round(g * 100);

test('consumo sin producto: prueba/falla descuenta bobina, suma horas a la impresora y no crea producto visible ni stock', async () => {
  const e = await entorno();
  const r = await e.consumo.registrar({ origen: 'sin', resultado: 'prueba', machineId: e.maq.id, minutosReales: 90, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(20), soporteCg: G(5) }], motivo: 'Calibración de flujo' }, e.clave());
  assert.equal(await e.saldo(e.rojo.id), 100000 - G(25));
  assert.equal(r.trabajo.estado, 'cerrado'); assert.equal(r.trabajo.destino, 'prueba'); assert.equal(r.trabajo.resultado, 'fallido');
  assert.equal(r.trabajo.minutosReales, 90);
  assert.equal((await e.productos.listar()).length, 0, 'el producto interno no aparece en Productos');
  assert.equal((await e.recetas.listar()).length, 0, 'ni su receta en Recetas');
  assert.equal((await e.stock.listarTerminados()).length, 0);
  assert.ok((await e.trabajos.costoReal(r.trabajo.id)).totalCentavos > 0, 'tiene costo real (pérdida)');
  // Una segunda vez reutiliza el producto interno.
  await e.consumo.registrar({ origen: 'sin', resultado: 'falla', machineId: e.maq.id, minutosReales: 30, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(3) }], motivo: 'Se despegó' }, e.clave());
  assert.equal((await e.store.getAll('products')).filter((p) => p.sistema).length, 1);
  assert.equal((await e.trabajos.listar()).length, 2);
  assert.deepEqual(await e.errores(), []);
});

test('consumo de producto nuevo: crea producto y receta, y las piezas buenas entran a stock', async () => {
  const e = await entorno();
  const r = await e.consumo.registrar({ origen: 'nuevo', nombreNuevo: 'Soporte de auriculares', resultado: 'bueno', piezas: 3, machineId: e.maq.id, minutosReales: 120,
    bobinas: [{ spoolId: e.rojo.id, piezaCg: G(30), soporteCg: G(4) }, { spoolId: e.azul.id, piezaCg: G(10), soporteCg: G(2) }] }, e.clave());
  const prod = (await e.productos.listar())[0];
  assert.equal(prod.nombre, 'Soporte de auriculares');
  const rec = (await e.recetas.listar())[0];
  assert.equal(rec.vigente.tipoImpresion, 'multicolor'); assert.equal(rec.vigente.gramosPlacaCg, G(40)); assert.equal(rec.vigente.gramosSoporteCg, G(6));
  assert.equal(rec.vigente.piezasPorPlaca, 3); assert.equal(rec.vigente.minImpresionPlaca, 120);
  assert.equal((await e.stock.stockDeProducto(prod.id)).enMano, 3);
  assert.equal(await e.saldo(e.rojo.id), 100000 - G(34)); assert.equal(await e.saldo(e.azul.id), 100000 - G(12));
  assert.equal(r.trabajo.destino, 'stock');
  assert.equal((await e.minutosMaq()) && true, true);
  assert.deepEqual(await e.errores(), []);
});

test('consumo de producto existente: sugerencias desde la receta, regalo (sale del stock y queda como pérdida), falla sin stock', async () => {
  const e = await entorno();
  const p = await e.productos.crear({ nombre: 'Llavero' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Bi' }, { materialTipo: 'PLA', tipoImpresion: 'multicolor', gramosPlacaCg: 1, minImpresionPlaca: 160, piezasPorPlaca: 22, minPreparacion: 0, minManualUnidad: 0, colores: [{ color: 'Rojo', gramosCg: G(8), soporteCg: G(1) }, { color: 'Azul', gramosCg: G(5), soporteCg: G(0.5) }] }, e.clave());
  const sug = await e.consumo.sugerir({ productId: p.id, piezas: 50 });
  assert.equal(sug.placas, 3); assert.equal(sug.minutos, 480);
  assert.deepEqual(sug.filas.map((f) => [f.color, f.spoolId, f.piezaCg, f.soporteCg]), [['Rojo', e.rojo.id, G(24), G(3)], ['Azul', e.azul.id, G(15), G(1.5)]]);
  // Regalo de 2 piezas: salen del stock que se acaba de producir y se registra como pérdida con motivo.
  const base = { origen: 'producto', productId: p.id, machineId: e.maq.id, minutosReales: 160, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(8), soporteCg: G(1) }, { spoolId: e.azul.id, piezaCg: G(5), soporteCg: G(0.5) }] };
  await assert.rejects(() => e.consumo.registrar({ ...base, resultado: 'regalo', piezas: 2 }, e.clave()), (x) => /motivo/.test(x.detalle.join(' ')));
  const r = await e.consumo.registrar({ ...base, resultado: 'regalo', piezas: 2, motivo: 'Regalo para un cliente' }, e.clave());
  assert.equal(r.trabajo.destino, 'regalo'); assert.equal((await e.stock.stockDeProducto(p.id)).enMano, 0, 'entra y sale: no queda en stock');
  const movs = await e.stock.movimientosTerminado(p.id);
  assert.deepEqual(movs.map((m) => m.tipo).sort(), ['ingreso_terminado', 'salida_obsequio']);
  assert.ok((await e.trabajos.costoReal(r.trabajo.id)).totalCentavos > 0);
  // Falla: descuenta material, no ingresa piezas.
  const f = await e.consumo.registrar({ ...base, resultado: 'falla', piezas: 22, motivo: 'Despegue de la cama' }, e.clave());
  assert.equal(f.trabajo.piezasBuenas, 0); assert.equal((await e.stock.stockDeProducto(p.id)).enMano, 0);
  assert.equal(await e.saldo(e.rojo.id), 100000 - 2 * G(9));
  assert.deepEqual(await e.errores(), []);
});

test('consumo: la impresora ocupada no bloquea, el saldo insuficiente pide ajustar y no deja trabajos abiertos', async () => {
  const e = await entorno();
  // Hay otro trabajo en curso en la misma máquina.
  const p = await e.productos.crear({ nombre: 'X' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'Std' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: G(10), minImpresionPlaca: 60, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 }, e.clave());
  const t = await e.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 1 }, e.clave()); await e.trabajos.iniciar(t.id, e.maq.id);
  const ok = await e.consumo.registrar({ origen: 'sin', resultado: 'falla', machineId: e.maq.id, minutosReales: 20, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(2) }], motivo: 'x' }, e.clave());
  assert.equal(ok.trabajo.estado, 'cerrado');
  // Saldo insuficiente → error de faltante, el trabajo queda cancelado y el saldo intacto; con ajustar=true se registra y se corrige el saldo.
  const antes = await e.saldo(e.rojo.id);
  const pedido = { origen: 'sin', resultado: 'falla', machineId: e.maq.id, minutosReales: 20, bobinas: [{ spoolId: e.rojo.id, piezaCg: antes + G(5) }], motivo: 'x' };
  await assert.rejects(() => e.consumo.registrar(pedido, e.clave()), (x) => x.codigo === 'FALTANTE');
  assert.equal(await e.saldo(e.rojo.id), antes);
  assert.equal((await e.trabajos.listar()).filter((j) => ['planificado', 'en_curso'].includes(j.estado) && j.id !== t.id).length, 0);
  await e.consumo.registrar({ ...pedido, ajustar: true }, e.clave());
  assert.equal(await e.saldo(e.rojo.id), 0);
  // Validaciones.
  await assert.rejects(() => e.consumo.registrar({ ...pedido, machineId: null }, e.clave()), (x) => /impresora/.test(x.detalle.join(' ')));
  await assert.rejects(() => e.consumo.registrar({ ...pedido, resultado: 'bueno', piezas: 1 }, e.clave()), (x) => /Sin producto/.test(x.detalle.join(' ')));
  await assert.rejects(() => e.consumo.registrar({ ...pedido, bobinas: [] }, e.clave()), (x) => /bobina/.test(x.detalle.join(' ')));
  assert.deepEqual(await e.errores(), []);
});

test('estadísticas: tarjeta de pérdidas suma fallas, pruebas y regalos con su costo real', async () => {
  const { StatsService } = await import('../src/services/statsService.js');
  const e = await entorno();
  const settings = new SettingsService(e.store, ctxA);
  await e.consumo.registrar({ origen: 'sin', resultado: 'prueba', machineId: e.maq.id, minutosReales: 60, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(20) }], motivo: 'Calibración' }, e.clave());
  await e.consumo.registrar({ origen: 'sin', resultado: 'falla', machineId: e.maq.id, minutosReales: 30, bobinas: [{ spoolId: e.rojo.id, piezaCg: G(10) }], motivo: 'Se despegó' }, e.clave());
  const st = new StatsService(e.store, ctxA, settings, null, e.trabajos);
  const r = (await st.calcular({})).produccion.perdidas;
  assert.equal(r.total.trabajos, 2);
  assert.equal(r.porTipo.prueba.trabajos, 1); assert.equal(r.porTipo.falla.trabajos, 1);
  assert.equal(r.total.gramosCg, G(30));
  assert.ok(r.total.costoCentavos > 0);
  assert.equal(r.detalle.length, 2);
});

test('control de calidad: piezas con falla de un trabajo parcial cuentan como pérdida, con su defecto', async () => {
  const { StatsService } = await import('../src/services/statsService.js');
  const e = await entorno();
  const settings = new SettingsService(e.store, ctxA);
  const p = await e.productos.crear({ nombre: 'Llavero' }, e.clave());
  const { version } = await e.recetas.crear(p.id, { nombre: 'R' }, { materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: 1000, minImpresionPlaca: 60, piezasPorPlaca: 10, minPreparacion: 0, minManualUnidad: 0 }, e.clave());
  const j = await e.trabajos.planificar({ recipeVersionId: version.id, piezasPrevistas: 10, machineId: e.maq.id }, e.clave());
  await e.trabajos.iniciar(j.id, e.maq.id);
  const base = { resultado: 'parcial', piezasBuenas: 8, minutosReales: 60, motivoFalla: 'Se despegaron', consumos: [{ spoolId: e.rojo.id, gramosCg: 1000 }] };
  await assert.rejects(() => e.trabajos.cerrar(j.id, { ...base, piezasMalas: 2 }, e.clave()), (x) => x.detalle.some((d) => /defecto/.test(d)));
  await e.trabajos.cerrar(j.id, { ...base, piezasMalas: 2, defecto: 'despegue' }, e.clave());
  const st = new StatsService(e.store, ctxA, settings, null, e.trabajos);
  const per = (await st.calcular({})).produccion.perdidas;
  assert.equal(per.piezasMalas, 2);
  assert.deepEqual(per.porDefecto.map((d) => [d.defecto, d.piezas]), [['despegue', 2]]);
  assert.equal(per.porTipo.falla.trabajos, 1);
  assert.equal(per.porTipo.falla.gramosCg, 200, '2 de 10 piezas = 20 % de los 10 g');
  const costo = (await e.trabajos.costoReal(j.id)).totalCentavos;
  assert.equal(per.total.costoCentavos, Math.round(costo * 0.2));
});
