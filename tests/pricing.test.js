// Casos de cálculo documentados en documentacion/03, sección J. Cada caso: entradas, resultado esperado (calculado a mano) y verificación.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularCosto, precioBase, equivalentes, elegirEscala, validateEscala, calcularLinea, calcularTotales, validateIndirectos } from '../src/domain/pricing.js';

const G = (g) => Math.round(g * 100);
const TARIFAS0 = { kwhCentavos: 0, manoObraHoraCentavos: 0, mermaPct: 0 };
const PRECIOS0 = { ultimaPlacaCompleta: true, provisionFallasActiva: false, provisionFallasPct: 0 };
const REF = { costoCentavos: 2500000, pesoCg: G(1000) };      // bobina de $25.000 por 1.000 g → $25 por gramo
// Pieza base: 100 g por placa, 1 pieza por placa, sin otros costos → costo unitario = $2.500,00 (250.000 centavos)
const entrada = (x = {}) => ({ cantidad: 1, piezasPorPlaca: 1, gramosPlacaCg: G(100), gramosSoporteCg: 0, mermaPct: 0, minImpresionPlaca: 60, minPreparacion: 0, minManualUnidad: 0, potenciaW: null, usoMaquinaHoraCentavos: null, materialRef: REF, lineas: [], indirectos: [], ...x });
const costo = (x, t = TARIFAS0, p = PRECIOS0) => calcularCosto(entrada(x), { tarifas: t, precios: p });

test('J1 · pieza única con margen 40 %, sin descuentos', () => {
  const c = costo();
  assert.equal(c.unitarioCentavos, 250000);
  const l = calcularLinea({ costo: c, precio: { metodo: 'margen', margenPct: 40 } });
  assert.equal(l.sugeridoCentavos, 416667);               // 250.000 / 0,60 = 416.666,67
  assert.equal(l.precioUnitarioCentavos, 416667);
  assert.equal(l.subtotalCentavos, 416667);
  assert.equal(l.margenEquivalenteBp, 4000);              // el margen pedido
  assert.equal(l.recargoEquivalenteBp, 6667);             // equivale a recargo 66,67 %
  assert.equal(l.gananciaCentavos, 166667);
  assert.equal(l.bajoCosto, false);
});

test('J2 · misma pieza con recargo 40 %: difiere del margen y los equivalentes son correctos', () => {
  const c = costo();
  const l = calcularLinea({ costo: c, precio: { metodo: 'recargo', recargoPct: 40 } });
  assert.equal(l.sugeridoCentavos, 350000);               // 250.000 × 1,40
  assert.notEqual(l.sugeridoCentavos, 416667);
  assert.equal(l.recargoEquivalenteBp, 4000);
  assert.equal(l.margenEquivalenteBp, 2857);              // 100.000 / 350.000 = 28,57 %
  assert.equal(equivalentes(350000, 250000).margenBp, 2857);
});

test('método manual con ajuste registrado, y validaciones de margen/recargo/manual', () => {
  const p = precioBase(250000, { metodo: 'margen', margenPct: 40, ajusteCentavos: -17 });
  assert.deepEqual(p, { sugeridoCentavos: 416667, ajusteCentavos: -17, unitarioCentavos: 416650 });
  assert.equal(precioBase(250000, { metodo: 'manual', manualCentavos: 500000 }).unitarioCentavos, 500000);
  assert.throws(() => precioBase(1, { metodo: 'margen', margenPct: 100 }), /entre 0 %/);
  assert.throws(() => precioBase(1, { metodo: 'margen', margenPct: -1 }), /entre 0 %/);
  assert.throws(() => precioBase(1, { metodo: 'recargo', recargoPct: -5 }), /negativo/);
  assert.throws(() => precioBase(1, { metodo: 'manual', manualCentavos: -1 }), /precio manual/);
  assert.throws(() => precioBase(1, { metodo: 'otro' }), /método/);
  assert.throws(() => precioBase(100, { metodo: 'manual', manualCentavos: 100, ajusteCentavos: -101 }), /negativo/);
  assert.equal(equivalentes(100, 0).recargoBp, null);
});

test('J3 · Q = 7, N = 3: tres placas; la última se costea completa o proporcional según Configuración', () => {
  const completa = costo({ cantidad: 7, piezasPorPlaca: 3 });
  assert.equal(completa.placas, 3);
  assert.equal(completa.desglose.filamento, 750000);       // 3 placas × 100 g × $25
  assert.equal(completa.unitarioCentavos, 107143);         // 750.000 / 7 = 107.142,86
  const prop = costo({ cantidad: 7, piezasPorPlaca: 3 }, TARIFAS0, { ...PRECIOS0, ultimaPlacaCompleta: false });
  assert.equal(prop.desglose.filamento, 583325);           // 7/3 de placa = 233,33 g × $25
  assert.ok(prop.totalCentavos < completa.totalCentavos);
});

test('J4 · escala por cantidad: modo unitario vs subtotal vs componente (se aplica una sola vez)', () => {
  const c = costo({ cantidad: 10, piezasPorPlaca: 10 });  // 1 placa: costo total $2.500, unitario $250
  const precio = { metodo: 'margen', margenPct: 40 };      // U = 41.667
  const unitario = calcularLinea({ costo: c, precio, escala: { modo: 'unitario', tipo: 'pct', valor: 10, desdeCantidad: 10 } });
  assert.equal(unitario.precioUnitarioCentavos, 37500);    // 41.667 − 4.167
  assert.equal(unitario.subtotalCentavos, 375000);
  const subtotal = calcularLinea({ costo: c, precio, escala: { modo: 'subtotal', tipo: 'pct', valor: 10, desdeCantidad: 10 } });
  assert.equal(subtotal.precioUnitarioCentavos, 41667);
  assert.equal(subtotal.subtotalCentavos, 375003);         // 416.670 − 41.667 (descuento sobre el subtotal)
  assert.equal(subtotal.descuentoCentavos, 41667);
  const comp = calcularLinea({ costo: c, precio, escala: { modo: 'componente', tipo: 'pct', valor: 50, desdeCantidad: 10 } });
  assert.equal(comp.precioUnitarioCentavos, 33333);        // descuenta 50 % de la ganancia (41.667 − 25.000 = 16.667 → 8.334): 41.667 − 8.334
  assert.equal(comp.bajoCosto, false);
  const monto = calcularLinea({ costo: c, precio, escala: { modo: 'unitario', tipo: 'monto', valor: 1000, desdeCantidad: 10 } });
  assert.equal(monto.precioUnitarioCentavos, 40667);
});

test('elegirEscala: la de mayor "desde" que corresponde; propias del producto reemplazan a las globales; tabla vacía = sin descuento', () => {
  const t = (desde, extra = {}) => ({ id: `t${desde}${extra.productId || ''}`, desdeCantidad: desde, modo: 'unitario', tipo: 'pct', valor: 5, ...extra });
  assert.equal(elegirEscala([], 'p1', 100), null);
  const global = [t(10), t(50)];
  assert.equal(elegirEscala(global, 'p1', 9), null);
  assert.equal(elegirEscala(global, 'p1', 10).desdeCantidad, 10);
  assert.equal(elegirEscala(global, 'p1', 49).desdeCantidad, 10);
  assert.equal(elegirEscala(global, 'p1', 500).desdeCantidad, 50);
  const mixto = [...global, t(5, { productId: 'p1' })];
  assert.equal(elegirEscala(mixto, 'p1', 60).desdeCantidad, 5, 'el producto con escalas propias ignora las globales');
  assert.equal(elegirEscala(mixto, 'p2', 60).desdeCantidad, 50);
  assert.equal(elegirEscala([{ ...t(10), deletedAt: 'x' }], null, 20), null);
  assert.deepEqual(validateEscala(t(10)), []);
  assert.ok(validateEscala({ ...t(1) }).length && validateEscala({ ...t(10), modo: 'x' }).length && validateEscala({ ...t(10), valor: 100 }).length && validateEscala({ ...t(10), tipo: 'monto', valor: 0.5 }).length);
});

test('J5 · un descuento que lleva el precio bajo el costo advierte', () => {
  const c = costo({ cantidad: 10, piezasPorPlaca: 10 });
  const l = calcularLinea({ costo: c, precio: { metodo: 'margen', margenPct: 40 }, escala: { modo: 'unitario', tipo: 'pct', valor: 70, desdeCantidad: 10 } });
  assert.equal(l.bajoCosto, true);
  assert.ok(l.avisos.some((a) => /por debajo del costo/.test(a)));
  assert.ok(l.gananciaCentavos < 0);
  const t = calcularTotales([l], {});
  assert.equal(t.bajoCosto, true);
  assert.ok(t.avisos.length);
  // precio manual exactamente igual al costo no es "bajo costo"
  assert.equal(calcularLinea({ costo: c, precio: { metodo: 'manual', manualCentavos: 25000 } }).bajoCosto, false);
  assert.equal(calcularLinea({ costo: c, precio: { metodo: 'manual', manualCentavos: 24999 } }).bajoCosto, true);
});

test('J6 · IVA activado: se aplica una sola vez sobre el neto ya descontado; desactivado no suma nada', () => {
  const c = costo({ cantidad: 1 });
  const l = calcularLinea({ costo: c, precio: { metodo: 'manual', manualCentavos: 1000000 } });
  const sin = calcularTotales([l], {});
  assert.equal(sin.ivaCentavos, 0);
  assert.equal(sin.totalCentavos, 1000000);
  const con = calcularTotales([l], { ivaActivo: true, ivaPct: 21 });
  assert.equal(con.netoCentavos, 1000000);
  assert.equal(con.ivaCentavos, 210000);
  assert.equal(con.totalCentavos, 1210000);
  const desc = calcularTotales([l], { ivaActivo: true, ivaPct: 21, descuentoGlobal: { tipo: 'pct', valor: 10 } });
  assert.equal(desc.descuentoGlobalCentavos, 100000);
  assert.equal(desc.netoCentavos, 900000);
  assert.equal(desc.ivaCentavos, 189000);                  // 21 % de 900.000, no de 1.000.000
  assert.equal(desc.totalCentavos, 1089000);
  assert.throws(() => calcularTotales([l], { ivaActivo: true, ivaPct: 0 }), /mayor que 0/);
  assert.equal(calcularTotales([l], { descuentoGlobal: { tipo: 'monto', valor: 5000000 } }).netoCentavos, 0, 'el descuento nunca supera el subtotal');
});

test('redondeo único: precio unitario final y subtotal de cada línea; el total es la suma de subtotales redondeados', () => {
  const c = costo({ cantidad: 3, piezasPorPlaca: 3 });
  const redondeo = { modo: 'arriba', pasoCentavos: 10000 }; // hacia arriba, al múltiplo de $100
  const a = calcularLinea({ costo: c, precio: { metodo: 'margen', margenPct: 40 }, redondeo });
  assert.equal(a.precioUnitarioCentavos % 10000, 0);
  assert.equal(a.subtotalCentavos, a.precioUnitarioCentavos * 3);
  const b = calcularLinea({ costo: costo({ cantidad: 1 }), precio: { metodo: 'manual', manualCentavos: 123456 }, redondeo });
  assert.equal(b.subtotalCentavos, 130000);
  const t = calcularTotales([a, b], { redondeo });
  assert.equal(t.subtotalCentavos, a.subtotalCentavos + b.subtotalCentavos);
  assert.equal(t.totalCentavos % 10000, 0);
});

test('costo completo: merma, electricidad, uso de máquina, mano de obra, preparación, insumos, postprocesado, fallas e indirectos', () => {
  const tarifas = { kwhCentavos: 15000, manoObraHoraCentavos: 600000, mermaPct: 0 };
  const lineas = [
    { id: 'a', tipo: 'insumo', descripcion: 'Imán', cantidadMilli: 2000, costoUnitarioCentavos: 5000, aplicaA: 'pieza' },
    { id: 'b', tipo: 'postprocesado', descripcion: 'Pintura', cantidadMilli: 1000, costoUnitarioCentavos: 20000, aplicaA: 'trabajo' }
  ];
  const e = { cantidad: 10, piezasPorPlaca: 4, gramosSoporteCg: G(10), mermaPct: 5, minImpresionPlaca: 120, minPreparacion: 15, minManualUnidad: 3, potenciaW: 200, lineas };
  const c = costo(e, tarifas, { ...PRECIOS0, provisionFallasActiva: true, provisionFallasPct: 10 });
  const d = c.desglose;
  assert.equal(d.filamento, 750000); assert.equal(d.soportes, 75000); assert.equal(d.merma, 41250);
  assert.equal(d.electricidad, 18000); assert.equal(d.preparacion, 150000); assert.equal(d.manoObra, 300000);
  assert.equal(d.insumos, 100000); assert.equal(d.postprocesado, 20000);
  assert.equal(d.fallas, 75000);                            // 10 % del filamento (no de soportes)
  assert.equal(c.totalCentavos, 750000 + 75000 + 41250 + 18000 + 150000 + 300000 + 100000 + 20000 + 75000);
  // indirectos explícitos: monto fijo y % sobre una base declarada
  const ind = costo({ ...e, indirectos: [{ descripcion: 'Embalaje', tipo: 'monto', valor: 30000 }, { descripcion: 'Overhead', tipo: 'pct', valor: 10, base: 'costo_directo' }, { descripcion: 'Regalía', tipo: 'pct', valor: 2, base: 'filamento' }] }, tarifas, PRECIOS0);
  const directos = ind.totalCentavos - ind.desglose.indirectos;
  assert.equal(ind.indirectosDetalle[0].importe, 30000);
  assert.equal(ind.indirectosDetalle[1].importe, Math.round(directos * 0.1));
  assert.equal(ind.indirectosDetalle[2].importe, 15000);
  assert.equal(ind.desglose.indirectos, ind.indirectosDetalle.reduce((a, i) => a + i.importe, 0));
  // sin indirectos ni fallas configurados no aparece ningún porcentaje oculto
  const limpio = costo(e, tarifas, PRECIOS0);
  assert.equal(limpio.desglose.fallas, 0); assert.equal(limpio.desglose.indirectos, 0);
  assert.ok(validateIndirectos([{ descripcion: '', tipo: 'pct', valor: 5 }]).length >= 2);
  assert.throws(() => costo({ indirectos: [{ descripcion: 'x', tipo: 'pct', valor: 5 }] }), (e) => e.detalle.some((d) => /base/.test(d)));
});
