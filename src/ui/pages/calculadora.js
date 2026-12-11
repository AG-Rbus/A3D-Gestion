// Calculadora: cuánto cuesta y a cuánto vender una impresión, sin registrar nada. Usa el mismo cálculo que el presupuesto
// (filamento, torre y descargado, merma, electricidad, uso de máquina, mano de obra, insumos y escalas por cantidad).
// No guarda: al salir de la pantalla o con «Limpiar» vuelve a empezar.

import { h, poner } from '../dom.js';
import { campoDuracion } from '../componentes/duracion.js';
import { listaExtras } from '../componentes/extras.js';
import { muestraBobina } from './consumo.js';
import { formatARS, formatGrams, parseGramsToCg, parseAmountToCents } from '../../domain/money.js';
import { desdeSlicer } from '../../domain/slicerRules.js';
import { fichaDesdeVersion } from '../../domain/recipeRules.js';
import { costoPonderado, entradaCalculadora } from '../../domain/calculadora.js';
import { TIPOS_MATERIAL } from '../../domain/inventoryRules.js';

const MAX_BOBINAS = 4;
const gramos = (cg) => (cg ? String(Math.round(cg) / 100).replace('.', ',') : '');
const leerG = (t) => (String(t).trim() ? parseGramsToCg(t) : null);
const pct = (bp) => `${String(Math.round(bp / 10) / 10).replace('.', ',')} %`;

export default async function calculadora(app, cont) {
  const [settings, bobinasTodas, maquinas, insumos, productos, recetas] = await Promise.all([app.settings.get(), app.inventario.listarBobinas({ incluirDescartadas: false }),
    app.maquinas.listar(), app.stock.listarInsumos(), app.productos.listar(), app.recetas.listar()]);
  const bobinas = bobinasTodas.filter((b) => b.estado !== 'descartada');
  const conReceta = recetas.filter((r) => r.vigente && r.estado !== 'descontinuada');
  const usables = maquinas.filter((m) => m.estado !== 'fuera_de_servicio');
  const pred = usables.find((m) => m.id === settings.produccion?.maquinaPredeterminadaId) || usables[0] || null;
  const estado = { filas: [], lineas: [], metodo: settings.precios.metodoPredeterminado === 'recargo' ? 'recargo' : 'margen' };

  const campo = (id, et, el, ayuda) => h('div', { class: 'campo' }, h('label', { for: id }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  const num = (id, valor) => h('input', { id, type: 'text', inputmode: 'decimal', value: valor ?? '' });

  // ---- Resultado (siempre arriba) ----
  const resultado = h('section', { id: 'calc-resultado', 'aria-live': 'polite', class: 'tarjeta', style: 'background:var(--primario-suave);border-color:#5A3210;position:sticky;top:0;z-index:5' });

  // ---- Partir de un producto ----
  const selProd = h('select', { id: 'calc-producto' }, h('option', { value: '' }, '— pieza suelta —'),
    conReceta.map((r) => h('option', { value: r.vigente.id }, `${r.producto.nombre} · ${r.nombre}`)));

  // ---- 1 · Cantidad y placa ----
  const cantidad = num('calc-cantidad', '1');
  const piezas = num('calc-ppp', '1');
  const tiempo = campoDuracion({ id: 'calc-min', valorMin: null });
  const infoPlacas = h('p', { class: 'chico suave', id: 'calc-placas', style: 'margin:6px 0 0' });

  // ---- 2 · Filamento ----
  const material = h('input', { id: 'calc-material', type: 'text', list: 'calc-materiales', value: 'PLA' });
  const segBobinas = h('div', { class: 'segmentado', role: 'group', 'aria-label': '¿Cuántas bobinas usa?', id: 'calc-nbobinas' });
  const contFilas = h('div', { class: 'lista-tarjetas', id: 'calc-bobinas' });
  const opcionesBobina = [['', '— promedio del material —'], ...bobinas.map((b) => [b.id, `${b.codigo} · ${b.material} ${b.color}${b.costoCentavos != null && b.pesoInicialCg ? ` · ${formatARS(Math.round(b.costoCentavos * 100000 / b.pesoInicialCg))}/kg` : ''}`])];
  function fila(datos = {}) {
    const i = estado.filas.length;
    const f = {
      spool: h('select', { id: `calc-b${i}-bobina`, 'aria-label': `Bobina ${i + 1}` }, opcionesBobina.map(([v, t]) => h('option', { value: v, selected: v === (datos.spoolId || '') }, t))),
      total: num(`calc-b${i}-total`, gramos(datos.totalCg)), pieza: num(`calc-b${i}-pieza`, gramos(datos.piezaCg)),
      resto: h('b', { id: `calc-b${i}-resto` }, '—'), muestra: h('span')
    };
    for (const el of [f.spool, f.total, f.pieza]) { el.addEventListener('input', programar); el.addEventListener('change', programar); }
    f.el = h('div', { class: 'tarjeta', style: 'margin:0;display:flex;flex-direction:column;gap:10px' },
      h('div', { class: 'fila' }, f.muestra, h('div', { style: 'flex:1;min-width:0' }, f.spool)),
      h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' }, campo(f.total.id, 'Total (g)', f.total), campo(f.pieza.id, 'Pieza (g)', f.pieza)),
      h('div', { class: 'calculado' }, h('span', { class: 'suave' }, 'Torre + descargado'), f.resto));
    return f;
  }
  function ponerBobinas(n, datos = []) {
    while (estado.filas.length < n) estado.filas.push(fila(datos[estado.filas.length]));
    estado.filas.length = n;
    datos.forEach((d, i) => { const f = estado.filas[i]; if (!f) return; f.spool.value = d.spoolId || ''; f.total.value = gramos(d.totalCg); f.pieza.value = gramos(d.piezaCg); });
    poner(segBobinas, Array.from({ length: MAX_BOBINAS }, (_, k) => h('button', { type: 'button', 'aria-pressed': String(n === k + 1), onclick: () => { ponerBobinas(k + 1); programar(); } }, String(k + 1))));
    poner(contFilas, estado.filas.map((f) => f.el));
  }

  // ---- 3 · Máquina y mano de obra ----
  const selMaq = h('select', { id: 'calc-maquina' }, h('option', { value: '' }, '— sin impresora (sin luz ni desgaste) —'),
    usables.map((m) => h('option', { value: m.id, selected: m.id === pred?.id }, `${m.nombre || m.codigo}${m.potenciaW ? ` · ${m.potenciaW} W` : ''}`)));
  const prep = campoDuracion({ id: 'calc-prep', valorMin: 0 });
  const manual = campoDuracion({ id: 'calc-manual', valorMin: 0 });
  const contExtras = h('div', { id: 'calc-extras' });

  // ---- 4 · Precio: margen o recargo (a elección) y un precio para probar ----
  const segMetodo = h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Cómo calcular el precio', id: 'calc-metodo' });
  const valorMetodo = num('calc-pct', '');
  const etMetodo = h('label', { for: 'calc-pct' });
  const probar = num('calc-probar', '');
  const resProbar = h('p', { id: 'calc-probar-res', 'aria-live': 'polite', class: 'chico', style: 'margin:6px 0 0' });
  function pintarMetodo() {
    poner(segMetodo, [['margen', 'Margen'], ['recargo', 'Recargo']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(estado.metodo === k), onclick: () => { estado.metodo = k; pintarMetodo(); programar(); } }, t)));
    etMetodo.textContent = estado.metodo === 'margen' ? 'Margen sobre el precio (%)' : 'Recargo sobre el costo (%)';
    valorMetodo.placeholder = `${estado.metodo === 'margen' ? settings.precios.margenObjetivoPct : settings.precios.recargoPct} (Configuración)`;
    valorMetodo.value = '';
  }
  const desglose = h('div', { id: 'calc-desglose' });
  const errores = h('div', { 'aria-live': 'polite', id: 'calc-errores' });

  for (const el of [cantidad, piezas, tiempo, material, selMaq, prep, manual, valorMetodo, probar]) { el.addEventListener('input', programar); el.addEventListener('change', programar); }

  // Partir de una receta: copia cantidad por placa, tiempo, material, impresora, gramos por color e insumos. Después se puede cambiar todo.
  selProd.addEventListener('change', async () => {
    const r = conReceta.find((x) => x.vigente.id === selProd.value);
    if (!r) return;
    const f = fichaDesdeVersion(r.vigente);
    piezas.value = String(f.piezasPorPlaca); tiempo.value = f.minImpresionPlaca == null ? '' : String(f.minImpresionPlaca);
    material.value = f.materialTipo || material.value;
    if (f.machineId && usables.some((m) => m.id === f.machineId)) selMaq.value = f.machineId;
    prep.value = String(r.vigente.minPreparacion ?? 0); manual.value = String(r.vigente.minManualUnidad ?? 0);
    if (Number(cantidad.value) < f.piezasPorPlaca) cantidad.value = String(f.piezasPorPlaca);
    const det = await app.recetas.obtener(r.id);
    estado.lineas.splice(0, estado.lineas.length, ...(det.lineas[r.vigente.id] || []).map(({ tipo, descripcion, supplyId, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA }) => ({ tipo, descripcion, supplyId, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA })));
    pintarExtras();
    ponerBobinas(Math.min(MAX_BOBINAS, f.colores.length), f.colores.map((c) => ({ ...c, spoolId: (bobinas.find((b) => c.color && b.color.toLowerCase() === c.color.toLowerCase() && b.material.toLowerCase() === (f.materialTipo || '').toLowerCase()) || {}).id })));
    programar();
  });

  const pintarExtras = () => listaExtras(contExtras, estado.lineas, { insumos, idAgregar: 'calc-agregar-extra', alCambiar: programar });

  // ---- Cálculo ----
  let temporizador = null; let turno = 0;
  function programar() { clearTimeout(temporizador); temporizador = setTimeout(calcular, 200); }
  function leerBobinas() {
    return estado.filas.map((f, i) => {
      const s = bobinas.find((b) => b.id === f.spool.value) || null;
      const nueva = muestraBobina(s); f.muestra.replaceWith(nueva); f.muestra = nueva;
      const totalCg = leerG(f.total.value); const piezaCg = leerG(f.pieza.value);
      try { f.resto.style.color = ''; f.resto.textContent = totalCg ? formatGrams(desdeSlicer({ totalCg, piezaCg: piezaCg ?? 0 }).soporteCg) : '—'; } catch (e) { f.resto.textContent = e.message; f.resto.style.color = 'var(--error)'; }
      if (totalCg == null) throw new Error(`Bobina ${i + 1}: cargá el Total que muestra el slicer.`);
      return { totalCg, piezaCg: piezaCg ?? 0, spool: s };
    });
  }
  async function calcular() {
    const mio = ++turno;
    const caja = (et, va, id) => h('div', null, h('div', { class: 'chico', style: 'color:#FFB37A' }, et), h('div', { class: 'num-grande', style: 'font-size:1.05rem;white-space:nowrap', id }, va));
    try {
      const filas = leerBobinas();
      // Cada fila cuesta lo de su bobina; donde no se eligió ninguna, el promedio del material.
      const prom = filas.every((f) => f.spool) ? null : await app.presupuestos.referenciaPorTexto(material.value, '');
      const materialRef = costoPonderado(filas.map((f) => (f.spool ? { costoCentavos: f.spool.costoCentavos, pesoInicialCg: f.spool.pesoInicialCg, gramosCg: f.totalCg }
        : { costoCentavos: prom?.costoCentavos ?? null, pesoInicialCg: prom?.pesoCg ?? 0, gramosCg: f.totalCg })));
      const m = maquinas.find((x) => x.id === selMaq.value) || null;
      const entrada = entradaCalculadora({
        cantidad: Number(cantidad.value), piezasPorPlaca: Number(piezas.value), minImpresionPlaca: tiempo.value === '' ? NaN : Number(tiempo.value),
        minPreparacion: Number(prep.value) || 0, minManualUnidad: Number(manual.value) || 0, materialTipo: material.value,
        bobinas: filas, maquina: m ? { id: m.id, potenciaW: m.potenciaW ?? null, usoHoraCentavos: m.costoHora?.origen === 'sin_datos' ? null : m.costoHora?.centavos ?? null } : null,
        lineas: estado.lineas, materialRef
      });
      const v = valorMetodo.value.trim() === '' ? null : Number(valorMetodo.value.replace(',', '.'));
      const precio = { metodo: estado.metodo, margenPct: estado.metodo === 'margen' ? (v ?? settings.precios.margenObjetivoPct) : settings.precios.margenObjetivoPct,
        recargoPct: estado.metodo === 'recargo' ? (v ?? settings.precios.recargoPct) : settings.precios.recargoPct, manualCentavos: null, ajusteCentavos: 0 };
      const r = await app.presupuestos.previsualizarItem({ descripcion: 'Calculadora', productId: null, entrada, precio });
      if (mio !== turno) return;
      const c = r.costo; const l = r.linea; const d = c.desglose; const n = entrada.cantidad;
      infoPlacas.textContent = `${c.placas} placa${c.placas === 1 ? '' : 's'} · ${formatGrams(c.gramosTotalesCg)} de filamento en total`;
      poner(resultado,
        h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(3,minmax(0,1fr));gap:8px' },
          caja('Costo c/u', formatARS(c.unitarioCentavos), 'calc-costo'), caja('Precio c/u', formatARS(l.precioEfectivoUnitarioCentavos), 'calc-precio'), caja(`Total (${n})`, formatARS(l.subtotalCentavos), 'calc-total')),
        h('p', { class: 'chico', style: 'margin:8px 0 0;color:#E9D9C4' }, `Ganancia ${formatARS(l.subtotalCentavos - c.totalCentavos)} · margen ${pct(l.margenEquivalenteBp)} · recargo ${pct(l.recargoEquivalenteBp)}${l.escala ? ' · con escala por cantidad' : ''}`),
        materialRef ? null : h('p', { class: 'chico', style: 'margin:6px 0 0;color:var(--aviso)' }, `Sin costo de material: no hay bobinas de ${material.value || 'ese material'} con costo cargado.`));
      const p = probar.value.trim() ? parseAmountToCents(probar.value) : null;
      if (p == null) { resProbar.textContent = 'Escribí un precio por pieza para ver cuánto ganás.'; resProbar.style.color = 'var(--texto-suave)'; }
      else {
        const gan = p - c.unitarioCentavos;
        resProbar.textContent = gan >= 0 ? `Ganás ${formatARS(gan)} por pieza (margen ${pct(Math.round((gan / p) * 10000))}) · ${formatARS(gan * n)} en total.` : `Perdés ${formatARS(-gan)} por pieza: queda por debajo del costo.`;
        resProbar.style.color = gan >= 0 ? 'var(--ok)' : 'var(--error)';
      }
      const fila = (et, va) => (va ? h('div', { class: 'entre chico' }, h('span', { class: 'suave' }, et), h('span', null, formatARS(va))) : null);
      poner(desglose, h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
        h('div', { class: 'chico suave' }, `Para ${n} pieza${n === 1 ? '' : 's'} · ${c.placas} placa${c.placas === 1 ? '' : 's'}`),
        fila('Filamento de la pieza', d.filamento), fila('Torre y descargado', d.soportes), fila('Merma', d.merma), fila('Electricidad', d.electricidad), fila('Uso de la máquina', d.usoMaquina),
        fila('Mano de obra', d.manoObra), fila('Preparación', d.preparacion), fila('Insumos', d.insumos), fila('Postprocesado y otros', d.postprocesado), fila('Indirectos', d.indirectos), fila('Provisión por fallas', d.fallas),
        h('div', { class: 'entre', style: 'border-top:1px solid var(--borde);padding-top:6px' }, h('b', null, 'Costo total'), h('b', null, formatARS(c.totalCentavos))),
        c.avisos.length ? h('ul', { class: 'lista-avisos chico' }, c.avisos.map((a) => h('li', null, a))) : null));
      poner(errores, null);
    } catch (e) {
      if (mio !== turno) return;
      poner(resultado, h('p', { class: 'chico', style: 'margin:0;color:#E9D9C4' }, 'Completá cantidad, piezas por placa, tiempo y el Total de cada bobina para ver el costo.'));
      poner(errores, h('p', { class: 'chico suave' }, e.message));
      poner(desglose, null); infoPlacas.textContent = '';
    }
  }

  const seccion = (titulo, ...hijos) => h('section', { style: 'margin-bottom:18px' }, h('h2', { class: 'titulo-seccion' }, titulo), ...hijos);
  poner(cont,
    h('div', { class: 'entre', style: 'margin-bottom:10px' }, h('p', { class: 'chico suave', style: 'margin:0' }, 'Para orientarte: no se guarda nada.'),
      h('button', { type: 'button', id: 'calc-limpiar', onclick: () => calculadora(app, cont) }, 'Limpiar')),
    resultado,
    seccion('Partir de un producto (opcional)', selProd),
    seccion('1 · Cantidad y placa', h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' }, campo('calc-cantidad', 'Cantidad', cantidad), campo('calc-ppp', 'Piezas por placa', piezas)),
      h('div', { style: 'margin-top:10px' }, campo('calc-min', 'Tiempo de impresión por placa', tiempo, 'Ej.: 130 min o 2:10.')), infoPlacas),
    seccion('2 · Filamento por placa (copiá del slicer)', campo('calc-material', 'Material', material), h('datalist', { id: 'calc-materiales' }, TIPOS_MATERIAL.map((t) => h('option', { value: t }))),
      h('div', { class: 'chico suave', style: 'margin:10px 0 6px' }, '¿Cuántas bobinas usa?'), segBobinas, contFilas),
    seccion('3 · Máquina, mano de obra y extras', campo('calc-maquina', 'Impresora', selMaq),
      h('div', { class: 'rejilla', style: 'margin-top:10px;gap:10px' }, campo('calc-prep', 'Preparación (por trabajo)', prep), campo('calc-manual', 'Trabajo manual (por pieza)', manual)),
      h('div', { style: 'margin-top:10px' }, contExtras)),
    seccion('4 · Precio', segMetodo, h('div', { class: 'rejilla', style: 'gap:10px' }, h('div', { class: 'campo' }, etMetodo, valorMetodo, h('span', { class: 'ayuda' }, 'Vacío = el de Configuración.')), campo('calc-probar', 'Probar un precio por pieza ($)', probar)), resProbar),
    h('details', { class: 'detalle', style: 'margin-bottom:16px' }, h('summary', null, 'Ver desglose del costo'), desglose),
    errores);
  pintarMetodo(); pintarExtras(); ponerBobinas(1); programar();
}
