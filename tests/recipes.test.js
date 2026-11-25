import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { newRecord } from '../src/services/records.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { validateVersion, validateLine, versionVacia, estimarCosto, costoLinea, referenciaDeBobinas } from '../src/domain/recipeRules.js';

const G = (g) => Math.round(g * 100);

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const productos = new ProductService(store, ctxA, settings);
  const inv = new InventoryService(store, ctxA, settings);
  const recetas = new RecipeService(store, ctxA, settings);
  let n = 0;
  const clave = () => `op-${++n}`;
  const producto = await productos.crear({ nombre: 'Maceta' }, clave());
  const v1 = (extra = {}) => ({ materialTipo: 'PLA', color: 'Rojo', gramosPlacaCg: G(100), minImpresionPlaca: 120, piezasPorPlaca: 4, ...extra });
  return { store, settings, productos, inv, recetas, clave, producto, v1 };
}
const errores = async (store) => checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error');
const usar = (store, versionId) => store.transaction(['productionJobs'], 'rw', (tx) => tx.add('productionJobs', newRecord({ recipeVersionId: versionId, estado: 'planificado' }, ctxA)));

// ---------- Dominio ----------
test('validateVersion y validateLine', () => {
  const ok = { ...versionVacia(), gramosPlacaCg: 1000, minImpresionPlaca: 60 };
  assert.deepEqual(validateVersion(ok), []);
  assert.ok(validateVersion({ ...ok, gramosPlacaCg: 0 }).some((m) => /gramos de filamento/.test(m)));
  assert.ok(validateVersion({ ...ok, minImpresionPlaca: null }).some((m) => /impresión/.test(m)));
  assert.ok(validateVersion({ ...ok, piezasPorPlaca: 0 }).some((m) => /piezas por placa/.test(m)));
  assert.ok(validateVersion({ ...ok, mermaPct: 100 }).some((m) => /merma/.test(m)));
  assert.ok(validateVersion({ ...ok, potenciaW: -1 }).some((m) => /potencia/.test(m)));
  const l = { tipo: 'insumo', descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000, aplicaA: 'pieza' };
  assert.deepEqual(validateLine(l), []);
  assert.ok(validateLine({ ...l, descripcion: ' ' }).some((m) => /descripción/.test(m)));
  assert.ok(validateLine({ ...l, cantidadMilli: 0 }).some((m) => /cantidad/.test(m)));
  assert.ok(validateLine({ ...l, aplicaA: 'x' }).some((m) => /pieza o por trabajo/.test(m)));
  assert.equal(costoLinea(l, 3), 30000); // 2 u × $50 × 3 piezas
  assert.equal(costoLinea({ ...l, aplicaA: 'trabajo' }, 3), 10000);
});

test('estimarCosto: placas, filamento, soportes, merma, electricidad, mano de obra e insumos', () => {
  const version = { ...versionVacia(), gramosPlacaCg: G(100), gramosSoporteCg: G(10), mermaPct: 5, minImpresionPlaca: 120, piezasPorPlaca: 4, minPreparacion: 15, minManualUnidad: 3, potenciaW: 200 };
  const tarifas = { kwhCentavos: 15000, manoObraHoraCentavos: 600000, mermaPct: 0 };
  const ref = { costoCentavos: 2500000, pesoCg: G(1000) }; // $25.000 por kg
  const lineas = [{ id: 'l1', tipo: 'insumo', descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000, aplicaA: 'pieza' }];
  const r = estimarCosto({ version, lineas, cantidad: 10, tarifas, refMaterial: ref });
  assert.equal(r.placas, 3);                         // ⌈10/4⌉
  assert.equal(r.desglose.filamento, 750000);        // 300 g × $25/g
  assert.equal(r.desglose.soportes, 75000);          // 30 g
  assert.equal(r.desglose.merma, 41250);             // 5 % de 825.000
  assert.equal(r.desglose.electricidad, 18000);      // 0,2 kW × 6 h = 1,2 kWh × $150
  assert.equal(r.desglose.preparacion, 150000);      // 15 min × $6.000/h, una vez por trabajo
  assert.equal(r.desglose.manoObra, 300000);         // 10 × 3 min = 30 min × $6.000/h
  assert.equal(r.desglose.insumos, 100000);          // 2 imanes × $50 × 10 piezas
  assert.equal(r.totalCentavos, 1434250);
  assert.equal(r.unitarioCentavos, 143425);
  assert.equal(r.estimado, true);
  assert.equal(r.gramosTotalesCg, G(330));
  // Última placa proporcional: 10/4 = 2,5 placas
  const p2 = estimarCosto({ version, lineas, cantidad: 10, tarifas, refMaterial: ref, ultimaPlacaCompleta: false });
  assert.equal(p2.desglose.filamento, 625000);
  assert.equal(p2.minutosImpresion, 300);
  // Sin referencia de material ni potencia: avisa en lugar de inventar valores
  const sin = estimarCosto({ version: { ...version, potenciaW: null }, cantidad: 1, tarifas, refMaterial: null });
  assert.equal(sin.desglose.filamento, 0);
  assert.ok(sin.avisos.some((a) => /costo de referencia/.test(a)) && sin.avisos.some((a) => /potencia/.test(a)));
  assert.throws(() => estimarCosto({ version, cantidad: 0, tarifas, refMaterial: ref }), /entero/);
  // Merma de la versión vs. la de Configuración
  const conDefault = estimarCosto({ version: { ...version, mermaPct: null }, cantidad: 4, tarifas: { ...tarifas, mermaPct: 10 }, refMaterial: ref });
  assert.equal(conDefault.desglose.merma, 27500);    // 10 % de 100+10 g × $25 = 275.000
});

test('referenciaDeBobinas: promedio ponderado, ignora descartadas y sin costo', () => {
  const r = referenciaDeBobinas([
    { costoCentavos: 2000000, pesoInicialCg: G(1000), estado: 'disponible' },
    { costoCentavos: 3000000, pesoInicialCg: G(1000), estado: 'en_uso' },
    { costoCentavos: 9000000, pesoInicialCg: G(1000), estado: 'descartada' },
    { costoCentavos: null, pesoInicialCg: G(1000), estado: 'disponible' }
  ]);
  assert.deepEqual(r, { costoCentavos: 5000000, pesoCg: G(2000), bobinas: 2 });
  assert.equal(referenciaDeBobinas([]), null);
});

// ---------- Servicio ----------
test('crear receta: versión 1 vigente, nombre único por producto', async () => {
  const { recetas, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  assert.equal(version.numero, 1);
  assert.equal(receta.versionVigenteId, version.id);
  await assert.rejects(() => recetas.crear(producto.id, { nombre: 'estándar' }, v1(), clave()), (e) => e.detalle.some((d) => /ya tiene una receta/.test(d)));
  await assert.rejects(() => recetas.crear(producto.id, { nombre: 'Otra' }, v1({ gramosPlacaCg: 0 }), clave()), (e) => e.detalle.some((d) => /gramos/.test(d)));
  await assert.rejects(() => recetas.crear('no-existe', { nombre: 'X' }, v1(), clave()), /No existe/);
  assert.equal((await recetas.listar()).length, 1);
  assert.equal((await recetas.listarPorProducto(producto.id))[0].vigente.id, version.id);
});

test('doble clic no duplica la receta', async () => {
  const { recetas, store, producto, v1 } = await entorno();
  await recetas.crear(producto.id, { nombre: 'A' }, v1(), 'k1');
  await assert.rejects(() => recetas.crear(producto.id, { nombre: 'A' }, v1(), 'k1'), (e) => e.codigo === 'DUPLICADA');
  assert.equal((await store.getAll('recipes')).length, 1);
  assert.equal((await store.getAll('recipeVersions')).length, 1);
});

test('versión sin uso se edita; una vez usada es inmutable (versión y líneas)', async () => {
  const { recetas, store, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  const l = await recetas.agregarLinea(version.id, { descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000 });
  const editada = await recetas.actualizarVersion(version.id, { gramosPlacaCg: G(120) });
  assert.equal(editada.gramosPlacaCg, G(120));
  await usar(store, version.id);
  assert.equal(await recetas.versionEnUso(version.id), true);
  await assert.rejects(() => recetas.actualizarVersion(version.id, { gramosPlacaCg: G(130) }), /ya se usó/);
  await assert.rejects(() => recetas.agregarLinea(version.id, { descripcion: 'Otra', cantidadMilli: 1000, costoUnitarioCentavos: 1 }), /ya se usó/);
  await assert.rejects(() => recetas.actualizarLinea(l.id, { cantidadMilli: 5000 }), /ya se usó/);
  await assert.rejects(() => recetas.eliminarLinea(l.id), /ya se usó/);
  await assert.rejects(() => recetas.eliminar(receta.id), /ya se usó/);
  assert.equal((await recetas.obtener(receta.id)).versiones[0].usada, true);
});

test('nueva versión: copia datos y líneas, queda vigente y la usada no cambia (R-09)', async () => {
  const { recetas, store, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  await recetas.agregarLinea(version.id, { descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000 });
  await usar(store, version.id);
  const v2 = await recetas.crearNuevaVersion(receta.id, null, clave());
  assert.equal(v2.numero, 2);
  assert.equal(v2.gramosPlacaCg, G(100));
  const det = await recetas.obtener(receta.id);
  assert.equal(det.receta.versionVigenteId, v2.id);
  assert.equal(det.lineas[v2.id].length, 1);
  assert.notEqual(det.lineas[v2.id][0].id, det.lineas[version.id][0].id);
  await recetas.actualizarVersion(v2.id, { gramosPlacaCg: G(150) });
  await recetas.actualizarLinea(det.lineas[v2.id][0].id, { cantidadMilli: 4000 });
  const despues = await recetas.obtener(receta.id);
  assert.equal(despues.versiones[0].gramosPlacaCg, G(100), 'la versión usada conserva sus datos');
  assert.equal(despues.lineas[version.id][0].cantidadMilli, 2000);
  assert.equal(despues.versiones[1].gramosPlacaCg, G(150));
  // volver a la 1 como vigente
  await recetas.establecerVigente(receta.id, version.id);
  assert.equal((await recetas.obtener(receta.id)).receta.versionVigenteId, version.id);
  const v3 = await recetas.crearNuevaVersion(receta.id, v2.id, clave());
  assert.equal(v3.numero, 3);
  assert.equal(v3.gramosPlacaCg, G(150), 'copia la versión pedida');
});

test('eliminar receta sin uso borra versiones y líneas (borrado lógico)', async () => {
  const { recetas, store, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  await recetas.agregarLinea(version.id, { descripcion: 'Imán', cantidadMilli: 1000, costoUnitarioCentavos: 1 });
  await recetas.eliminar(receta.id);
  assert.equal((await recetas.listar()).length, 0);
  assert.ok((await store.getAll('recipeVersions')).every((v) => v.deletedAt));
  assert.ok((await store.getAll('recipeLines')).every((v) => v.deletedAt));
  assert.deepEqual(await errores(store), []);
});

test('el producto con receta no se puede eliminar; duplicar producto copia la receta vigente', async () => {
  const { recetas, productos, store, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  await recetas.agregarLinea(version.id, { descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000 });
  await recetas.crearNuevaVersion(receta.id, null, clave());
  await assert.rejects(() => productos.eliminar(producto.id), /recetas/);
  const copia = await productos.duplicar(producto.id, clave());
  const rc = await recetas.listarPorProducto(copia.id);
  assert.equal(rc.length, 1);
  assert.equal(rc[0].nVersiones, 1, 'la copia arranca con una sola versión (la vigente)');
  assert.equal(rc[0].vigente.numero, 1);
  const det = await recetas.obtener(rc[0].id);
  assert.equal(det.lineas[rc[0].vigente.id].length, 1);
  assert.equal(det.lineas[rc[0].vigente.id][0].descripcion, 'Imán');
  assert.equal((await recetas.listarPorProducto(producto.id)).length, 1, 'el original no cambia');
  assert.deepEqual(await errores(store), []);
});

test('duplicar receta (mismo producto) evita nombres repetidos', async () => {
  const { recetas, producto, clave, v1 } = await entorno();
  const { receta } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  const a = await recetas.duplicar(receta.id, clave());
  const b = await recetas.duplicar(receta.id, clave());
  assert.equal(a.receta.nombre, 'Estándar (copia)');
  assert.equal(b.receta.nombre, 'Estándar (copia 2)');
});

test('estimarCosto del servicio: usa las bobinas del material y las tarifas de Configuración', async () => {
  const { recetas, inv, settings, producto, clave, v1 } = await entorno();
  await settings.save({ ...(await settings.get()), tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 600000, mermaPct: 0 } });
  await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: G(1000), costoCentavos: 2500000 }, clave());
  await inv.crearBobina({ marca: 'B', material: 'PLA', color: 'Azul', pesoInicialCg: G(1000), costoCentavos: 9900000 }, clave());
  const { version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1({ minPreparacion: 15, minManualUnidad: 3 }), clave());
  const r = await recetas.estimarCosto(version.id, 4);
  assert.equal(r.placas, 1);
  assert.equal(r.desglose.filamento, 250000);   // 100 g × $25/g (solo la bobina roja)
  assert.equal(r.desglose.manoObra + r.desglose.preparacion, 270000);    // (15 + 4×3) = 27 min × $6.000/h
  assert.equal(r.unitarioCentavos, 130000);
  // si cambia la tarifa, el nuevo cálculo cambia pero no se guarda nada: es estimación
  await settings.save({ ...(await settings.get()), tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 1200000, mermaPct: 0 } });
  { const d = (await recetas.estimarCosto(version.id, 4)).desglose; assert.equal(d.manoObra + d.preparacion, 540000); }
});

test('estimarCosto con impresora asignada: toma potencia y costo por hora de la máquina', async () => {
  const { recetas, inv, store, settings, producto, clave, v1 } = await entorno();
  await settings.save({ ...(await settings.get()), tarifas: { kwhCentavos: 15000, manoObraHoraCentavos: 0, mermaPct: 0 } });
  await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: G(1000), costoCentavos: 2500000 }, clave());
  const { MachineService } = await import('../src/services/machineService.js');
  const maq = await new MachineService(store, ctxA, settings).crear({ nombre: 'A1', potenciaW: 200, tarifaUsoHoraCentavos: 30000 }, clave());
  const { version } = await recetas.crear(producto.id, { nombre: 'Con máquina' }, v1({ machineId: maq.id }), clave());
  const r = await recetas.estimarCosto(version.id, 4); // 1 placa, 2 h
  assert.equal(r.desglose.electricidad, 6000);   // 0,2 kW × 2 h × $150
  assert.equal(r.desglose.usoMaquina, 60000);    // 2 h × $300
  await recetas.actualizarVersion(version.id, { usoMaquinaHoraCentavos: 10000 });
  assert.equal((await recetas.estimarCosto(version.id, 4)).desglose.usoMaquina, 20000, 'lo fijado en la versión manda');
});

test('respaldo y restauración conservan recetas, versiones y líneas', async () => {
  const { recetas, store, producto, clave, v1 } = await entorno();
  const { receta, version } = await recetas.crear(producto.id, { nombre: 'Estándar' }, v1(), clave());
  await recetas.agregarLinea(version.id, { descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000 });
  await recetas.crearNuevaVersion(receta.id, null, clave());
  const { bytes } = await createBackup(store, { dispositivo: 'PC-A' });
  const val = await validateBackup(bytes);
  assert.equal(val.ok, true, val.errores.join(' '));
  const otro = await nuevoStore();
  await restoreBackup(otro, val, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  const r2 = new RecipeService(otro, ctxA, new SettingsService(otro, ctxA));
  const det = await r2.obtener(receta.id);
  assert.equal(det.versiones.length, 2);
  assert.equal(Object.values(det.lineas).flat().length, 2);
  assert.deepEqual(await errores(otro), []);
});

import { parseDuracionAMin, mostrarDuracion, formatoDuracion } from '../src/domain/duracion.js';
test('duración: acepta minutos, horas decimales y h:mm; se guarda en minutos', () => {
  assert.equal(parseDuracionAMin('90'), 90);
  assert.equal(parseDuracionAMin('1,5', 'h'), 90);
  assert.equal(parseDuracionAMin('1:30'), 90);
  assert.equal(parseDuracionAMin('  '), null);
  assert.throws(() => parseDuracionAMin('abc'));
  assert.throws(() => parseDuracionAMin('-3'));
  assert.deepEqual(mostrarDuracion(90), { texto: '1,5', unidad: 'h' });
  assert.deepEqual(mostrarDuracion(45), { texto: '45', unidad: 'min' });
  assert.equal(formatoDuracion(150), '2 h 30 min');
});
