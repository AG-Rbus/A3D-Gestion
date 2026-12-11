// Reglas nuevas del rediseño mobile: color de bobina, Total/Pieza del slicer y columnas del tablero de pedidos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { validateSpool, bobinaVacia } from '../src/domain/inventoryRules.js';
import { parseColorHex, colorSugerido, colorDeBobina } from '../src/domain/colorRules.js';
import { desdeSlicer } from '../src/domain/slicerRules.js';
import { COLUMNAS_KANBAN, columnaDe, siguientePaso } from '../src/domain/kanban.js';
import { ESTADOS_PEDIDO, puedeTransicionar } from '../src/domain/orderRules.js';

// ---------- Color de bobina ----------
test('parseColorHex acepta #RGB y #RRGGBB (normaliza a mayúsculas) y rechaza lo demás', () => {
  assert.equal(parseColorHex('#c8102e'), '#C8102E');
  assert.equal(parseColorHex('fa0'), '#FFAA00');
  assert.equal(parseColorHex(' #FFF '), '#FFFFFF');
  assert.equal(parseColorHex('rojo'), null);
  assert.equal(parseColorHex(''), null);
  assert.equal(parseColorHex(null), null);
});

test('colorSugerido reconoce nombres en castellano e inglés, con o sin tildes', () => {
  assert.equal(colorSugerido('Black'), '#111111');
  assert.equal(colorSugerido('Negro'), '#111111');
  assert.equal(colorSugerido('White'), '#F5F5F5');
  assert.equal(colorSugerido('Rojo de Carreras'), '#C8102E');
  assert.equal(colorSugerido('Verde Oliva'), '#6B7A3A');
  assert.equal(colorSugerido('Rosa Amaranto'), '#E0457B');
  assert.equal(colorSugerido('Marble'), '#BDB8AE');
  assert.equal(colorSugerido('Azul Eléctrico'), '#1F5FD6');
  assert.equal(colorSugerido('Xyz raro'), null);
});

test('colorDeBobina usa el colorHex guardado y, si no hay, el sugerido por el nombre', () => {
  assert.equal(colorDeBobina({ color: 'Negro', colorHex: '#222222' }), '#222222');
  assert.equal(colorDeBobina({ color: 'Negro', colorHex: null }), '#111111');
  assert.equal(colorDeBobina({ color: 'Xyz' }), null);
});

test('la bobina admite colorHex opcional y rechaza uno inválido', () => {
  const ok = { ...bobinaVacia(), id: 'a', codigo: 'B-1', marca: 'X', material: 'PLA', color: 'Azul', pesoInicialCg: 100000 };
  assert.equal(bobinaVacia().colorHex, null);
  assert.deepEqual(validateSpool(ok), []);
  assert.deepEqual(validateSpool({ ...ok, colorHex: '#1F5FD6' }), []);
  assert.ok(validateSpool({ ...ok, colorHex: 'azul' }).some((m) => /color de muestra/.test(m)));
});

test('crear y editar una bobina guarda el colorHex normalizado', async () => {
  const store = await nuevoStore();
  const inv = new InventoryService(store, ctxA, new SettingsService(store, ctxA));
  const { spool } = await inv.crearBobina({ marca: 'FilAr', material: 'PLA', color: 'Rojo', colorHex: '#c8102e', pesoInicialCg: 100000 }, 'op-1');
  assert.equal(spool.colorHex, '#C8102E');
  const editada = await inv.actualizarBobina(spool.id, { colorHex: '#00aa00' });
  assert.equal(editada.colorHex, '#00AA00');
  await assert.rejects(() => inv.actualizarBobina(spool.id, { colorHex: 'verde' }), /errores/);
});

// ---------- Total y Pieza del slicer ----------
test('desdeSlicer: soportes y descarga = Total − Pieza', () => {
  assert.deepEqual(desdeSlicer({ totalCg: 3860, piezaCg: 3120 }), { piezaCg: 3120, soporteCg: 740 });
  assert.deepEqual(desdeSlicer({ totalCg: 1000, piezaCg: 1000 }), { piezaCg: 1000, soporteCg: 0 });
});

test('desdeSlicer rechaza pieza mayor que total y valores vacíos o negativos', () => {
  assert.throws(() => desdeSlicer({ totalCg: 1000, piezaCg: 1200 }), /Pieza no puede ser mayor que el Total/);
  assert.throws(() => desdeSlicer({ totalCg: 0, piezaCg: 0 }), /Total/);
  assert.throws(() => desdeSlicer({ totalCg: 1000, piezaCg: -1 }), /Pieza/);
});

// ---------- Tablero de pedidos ----------
test('cada estado vivo cae en exactamente una de las 5 columnas; cancelado no se muestra', () => {
  assert.deepEqual(COLUMNAS_KANBAN.map((c) => c.id), ['presupuestado', 'confirmado', 'produccion', 'listo', 'entregado']);
  for (const e of ESTADOS_PEDIDO) {
    const col = columnaDe(e);
    if (e === 'cancelado') assert.equal(col, null);
    else assert.ok(COLUMNAS_KANBAN.some((c) => c.id === col), `${e} sin columna`);
  }
  assert.equal(columnaDe('pendiente_materiales'), 'confirmado');
  assert.equal(columnaDe('control_calidad'), 'produccion');
  assert.equal(columnaDe('pendiente_entrega'), 'listo');
});

test('siguientePaso propone solo transiciones válidas, y la entrega pasa por registrar la entrega', () => {
  for (const e of ESTADOS_PEDIDO) {
    const p = siguientePaso(e);
    if (p?.estado) assert.ok(puedeTransicionar(e, p.estado), `${e} → ${p.estado}`);
  }
  assert.deepEqual(siguientePaso('presupuestado'), { estado: 'confirmado', etiqueta: 'Confirmar' });
  assert.deepEqual(siguientePaso('confirmado'), { accion: 'planificar', etiqueta: 'Planificar producción' });
  assert.deepEqual(siguientePaso('pendiente_materiales'), { accion: 'planificar', etiqueta: 'Planificar producción' });
  assert.equal(siguientePaso('en_produccion').estado, 'control_calidad');
  assert.equal(siguientePaso('control_calidad').estado, 'terminado');
  assert.deepEqual(siguientePaso('terminado'), { accion: 'entregar', etiqueta: 'Entregar' });
  assert.equal(siguientePaso('entregado'), null);
  assert.equal(siguientePaso('cancelado'), null);
});

// ---------- Receta simplificada de la ficha de producto ----------
import { versionDesdeFicha, fichaDesdeVersion } from '../src/domain/recipeRules.js';
import { RecipeService } from '../src/services/recipeService.js';
import { ProductService } from '../src/services/productService.js';

test('versionDesdeFicha: un color guarda gramos de pieza y soportes = Total − Pieza', () => {
  const v = versionDesdeFicha({ materialTipo: 'PLA', piezasPorPlaca: 12, minImpresionPlaca: 130, machineId: null, colores: [{ color: 'Negro', totalCg: 3860, piezaCg: 3120 }] });
  assert.equal(v.tipoImpresion, 'unico');
  assert.equal(v.gramosPlacaCg, 3120); assert.equal(v.gramosSoporteCg, 740); assert.equal(v.color, 'Negro'); assert.deepEqual(v.colores, []);
  assert.equal(v.piezasPorPlaca, 12); assert.equal(v.minImpresionPlaca, 130);
});

test('versionDesdeFicha: varios colores arma una receta multicolor con soporte por color', () => {
  const v = versionDesdeFicha({ materialTipo: 'PLA', piezasPorPlaca: 12, minImpresionPlaca: 130, colores: [{ color: '', totalCg: 3860, piezaCg: 3120 }, { color: 'Blanco', totalCg: 1420, piezaCg: 980 }] });
  assert.equal(v.tipoImpresion, 'multicolor');
  assert.deepEqual(v.colores, [{ color: '', gramosCg: 3120, soporteCg: 740 }, { color: 'Blanco', gramosCg: 980, soporteCg: 440 }]);
  assert.throws(() => versionDesdeFicha({ materialTipo: 'PLA', piezasPorPlaca: 1, minImpresionPlaca: 10, colores: [{ totalCg: 100, piezaCg: 200 }] }), /Pieza no puede ser mayor/);
});

test('fichaDesdeVersion devuelve Total y Pieza por color (ida y vuelta)', () => {
  const ficha = { materialTipo: 'PLA', piezasPorPlaca: 12, minImpresionPlaca: 130, machineId: null, colores: [{ color: 'Negro', totalCg: 3860, piezaCg: 3120 }, { color: 'Blanco', totalCg: 1420, piezaCg: 980 }] };
  assert.deepEqual(fichaDesdeVersion(versionDesdeFicha(ficha)).colores, ficha.colores);
  assert.deepEqual(fichaDesdeVersion({ gramosPlacaCg: 500, gramosSoporteCg: 0, color: '', piezasPorPlaca: 1, minImpresionPlaca: 30 }).colores, [{ color: '', totalCg: 500, piezaCg: 500 }]);
});

async function entornoRecetas() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const productos = new ProductService(store, ctxA, settings);
  const recetas = new RecipeService(store, ctxA, settings);
  const p = await productos.crear({ nombre: 'Llavero' }, 'p1');
  const { receta, version } = await recetas.crear(p.id, { nombre: 'Estándar' }, versionDesdeFicha({ materialTipo: 'PLA', piezasPorPlaca: 10, minImpresionPlaca: 60, colores: [{ totalCg: 2000, piezaCg: 1500 }] }), 'r1');
  return { store, recetas, receta, version };
}
const ficha2 = { materialTipo: 'PLA', piezasPorPlaca: 12, minImpresionPlaca: 70, colores: [{ color: 'Negro', totalCg: 2400, piezaCg: 1800 }] };
const imanes = [{ tipo: 'insumo', descripcion: 'Imán 7 mm', cantidadMilli: 2000, unidad: 'u', costoUnitarioCentavos: 24131, aplicaA: 'pieza' }];

test('guardarDesdeFicha edita la versión vigente si nunca se usó, y reemplaza sus líneas', async () => {
  const { recetas, receta, version } = await entornoRecetas();
  const r = await recetas.guardarDesdeFicha(receta.id, { cambios: versionDesdeFicha(ficha2), lineas: imanes }, 'g1');
  assert.equal(r.nueva, false); assert.equal(r.version.id, version.id);
  const det = await recetas.obtener(receta.id);
  assert.equal(det.versiones.length, 1); assert.equal(det.versiones[0].gramosPlacaCg, 1800); assert.equal(det.versiones[0].gramosSoporteCg, 600);
  assert.deepEqual(det.lineas[version.id].map((l) => l.descripcion), ['Imán 7 mm']);
  await recetas.guardarDesdeFicha(receta.id, { cambios: versionDesdeFicha(ficha2), lineas: [] }, 'g2');
  assert.equal((await recetas.obtener(receta.id)).lineas[version.id].length, 0);
});

test('guardarDesdeFicha crea una versión nueva (vigente) si la anterior ya se usó, sin tocar la usada', async () => {
  const { store, recetas, receta, version } = await entornoRecetas();
  await store.transaction(['quoteItems'], 'rw', (tx) => tx.add('quoteItems', { id: 'qi1', recipeVersionId: version.id }));
  const r = await recetas.guardarDesdeFicha(receta.id, { cambios: versionDesdeFicha(ficha2), lineas: imanes }, 'g3');
  assert.equal(r.nueva, true); assert.notEqual(r.version.id, version.id); assert.equal(r.version.numero, 2);
  const det = await recetas.obtener(receta.id);
  assert.equal(det.receta.versionVigenteId, r.version.id);
  assert.equal(det.versiones.find((v) => v.id === version.id).gramosPlacaCg, 1500);
  assert.equal(det.lineas[r.version.id].length, 1);
  await assert.rejects(() => recetas.guardarDesdeFicha(receta.id, { cambios: versionDesdeFicha(ficha2), lineas: [] }, 'g3'), /ya|duplic/i);
});

// ---------- Nombre del trabajo ----------
import { tituloTrabajo } from '../src/domain/jobRules.js';

test('tituloTrabajo: nombre propio > descripción del ítem del pedido > producto; el pedido y el cliente van aparte', () => {
  const producto = { nombre: 'Llavero Personalizado' };
  assert.deepEqual(tituloTrabajo({ producto }), { titulo: 'Llavero Personalizado', detalle: '' });
  assert.deepEqual(tituloTrabajo({ producto, pedido: { numero: 'PED-0003', descripcion: 'Llavero ICE Barber', cliente: 'ICE Barber' } }),
    { titulo: 'Llavero ICE Barber', detalle: 'PED-0003 · ICE Barber' });
  assert.deepEqual(tituloTrabajo({ nombre: '  Llaveros logo nuevo ', producto, pedido: { numero: 'PED-0003', descripcion: 'Llavero ICE', cliente: '' } }),
    { titulo: 'Llaveros logo nuevo', detalle: 'PED-0003' });
  assert.deepEqual(tituloTrabajo({ producto: null }), { titulo: 'Trabajo sin producto', detalle: '' });
});

test('el trabajo trae el pedido, el cliente y un nombre editable en cualquier estado (la reimpresión lo conserva)', async () => {
  const { JobService } = await import('../src/services/jobService.js');
  const { MachineService } = await import('../src/services/machineService.js');
  const { OrderService } = await import('../src/services/orderService.js');
  const { CustomerService } = await import('../src/services/customerService.js');
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const recetas = new RecipeService(store, ctxA, settings);
  const trabajos = new JobService(store, ctxA, settings);
  const pedidos = new OrderService(store, ctxA, settings, trabajos);
  const inv = new InventoryService(store, ctxA, settings);
  const maq = await new MachineService(store, ctxA, settings).crear({ nombre: 'A1' }, 'm1');
  const bob = (await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Negro', pesoInicialCg: 100000, costoCentavos: 100000 }, 'b1')).spool;
  const p = await new ProductService(store, ctxA, settings).crear({ nombre: 'Llavero' }, 'p1');
  await recetas.crear(p.id, { nombre: 'Std' }, versionDesdeFicha({ materialTipo: 'PLA', piezasPorPlaca: 10, minImpresionPlaca: 60, colores: [{ totalCg: 2000, piezaCg: 1500 }] }), 'r1');
  const cli = await new CustomerService(store, ctxA, settings).crear({ nombre: 'ICE Barber' }, 'c1');
  const o = await pedidos.crear({ customerId: cli.id }, 'o1');
  await pedidos.agregarItem(o.id, { descripcion: 'Llavero ICE', productId: p.id, cantidad: 10, precioUnitarioCentavos: 1000 }, 'i1');
  await pedidos.cambiarEstado(o.id, 'confirmado', {}, 'e1');
  const { creados: [j] } = await pedidos.planificarPedido(o.id, 'pl1');
  let l = (await trabajos.listar()).find((x) => x.id === j.id);
  assert.deepEqual(l.pedido, { id: o.id, numero: o.numero, descripcion: 'Llavero ICE', cliente: 'ICE Barber' });
  await trabajos.iniciar(j.id, maq.id);
  await trabajos.renombrar(j.id, 'Llaveros ICE (logo dorado)');
  await trabajos.cerrar(j.id, { resultado: 'parcial', piezasBuenas: 6, piezasMalas: 4, defecto: 'despegue', motivoFalla: 'Se despegaron 4', minutosReales: 60, minutosManuales: 0, consumos: [{ spoolId: bob.id, gramosCg: 2000 }] }, 'cerrar1');
  await trabajos.renombrar(j.id, 'Llaveros ICE · lote 1');
  l = (await trabajos.listar()).find((x) => x.id === j.id);
  assert.equal(l.nombre, 'Llaveros ICE · lote 1');
  const re = await trabajos.reimprimir(j.id, 'rei1');
  assert.equal(re.nombre, 'Llaveros ICE · lote 1 (reimpresión)');
  await trabajos.renombrar(j.id, '');
  assert.equal((await trabajos.listar()).find((x) => x.id === j.id).nombre, '', 'vacío vuelve al nombre automático');
});

// ---------- Calculadora ----------
import { costoPonderado, entradaCalculadora } from '../src/domain/calculadora.js';
import { QuoteService } from '../src/services/quoteService.js';

test('costoPonderado: costo por kg de varias bobinas según los gramos de cada una', () => {
  // 30 g a $31.200/kg + 10 g a $42.900/kg → (936 + 429) / 40 g = $34,125/g → $34.125/kg
  assert.deepEqual(costoPonderado([{ costoCentavos: 3120000, pesoInicialCg: 100000, gramosCg: 3000 }, { costoCentavos: 4290000, pesoInicialCg: 100000, gramosCg: 1000 }]), { costoCentavos: 3412500, pesoCg: 100000 });
  assert.equal(costoPonderado([{ costoCentavos: null, pesoInicialCg: 100000, gramosCg: 10 }]), null);
  assert.equal(costoPonderado([]), null);
});

test('entradaCalculadora suma pieza y torre de cada bobina por placa y arma la entrada del presupuesto', () => {
  const e = entradaCalculadora({ cantidad: 24, piezasPorPlaca: 12, minImpresionPlaca: 130, minPreparacion: 5, minManualUnidad: 1, materialTipo: 'PLA',
    bobinas: [{ totalCg: 3860, piezaCg: 3120 }, { totalCg: 1420, piezaCg: 980 }], maquina: { potenciaW: 1100, usoHoraCentavos: 45000, id: 'm1' }, lineas: [], materialRef: { costoCentavos: 3120000, pesoCg: 100000 } });
  assert.equal(e.gramosPlacaCg, 4100); assert.equal(e.gramosSoporteCg, 1180);
  assert.equal(e.cantidad, 24); assert.equal(e.piezasPorPlaca, 12); assert.equal(e.potenciaW, 1100); assert.equal(e.usoMaquinaHoraCentavos, 45000); assert.equal(e.machineId, 'm1');
  assert.throws(() => entradaCalculadora({ cantidad: 0, piezasPorPlaca: 1, minImpresionPlaca: 10, bobinas: [{ totalCg: 100, piezaCg: 100 }] }), /cantidad/i);
  assert.throws(() => entradaCalculadora({ cantidad: 1, piezasPorPlaca: 1, minImpresionPlaca: 10, bobinas: [{ totalCg: 100, piezaCg: 120 }] }), /Pieza no puede ser mayor/);
});

test('la calculadora da el mismo costo y precio que un presupuesto con los mismos datos', async () => {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const q = new QuoteService(store, ctxA, settings);
  const entrada = entradaCalculadora({ cantidad: 10, piezasPorPlaca: 5, minImpresionPlaca: 60, minPreparacion: 10, minManualUnidad: 2, materialTipo: 'PLA',
    bobinas: [{ totalCg: 2000, piezaCg: 1500 }], maquina: null, lineas: [], materialRef: { costoCentavos: 2500000, pesoCg: 100000 } });
  const precio = { metodo: 'recargo', margenPct: null, recargoPct: 100, manualCentavos: null, ajusteCentavos: 0 };
  const calc = await q.previsualizarItem({ descripcion: 'Calculadora', productId: null, entrada, precio });
  const pres = await q.crear({ clienteNombre: 'X' }, 'q1');
  const it = await q.agregarItem(pres.id, { descripcion: 'X', productId: null, entrada, precio });
  assert.equal(calc.costo.unitarioCentavos, it.calculado.costo.unitarioCentavos);
  assert.equal(calc.linea.precioEfectivoUnitarioCentavos, it.calculado.linea.precioEfectivoUnitarioCentavos);
  assert.equal(calc.linea.precioEfectivoUnitarioCentavos >= calc.costo.unitarioCentavos * 2 - 100, true, 'recargo 100 % ≈ doble del costo');
});
