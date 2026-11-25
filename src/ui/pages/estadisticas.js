// Estadísticas: indicadores por período, cada uno con su detalle rastreable hasta los registros fuente, y exportación a Excel/CSV.
// Regla: no se mezclan unidades (pesos, gramos, minutos y unidades se muestran por separado); cobrar no es ganar.

import { h, poner, toast, mensajeDeError, descargar } from '../dom.js';
import { formatARS, formatGrams } from '../../domain/money.js';
import { PRESETS, periodoPreset } from '../../domain/periodos.js';
import { hojasDeEstadisticas } from '../../infra/exportStats.js';
import { crearXlsx, crearCsv } from '../../infra/xlsx.js';

const pct = (bp) => (bp == null ? '—' : `${(bp / 100).toFixed(2).replace('.', ',')} %`);
const fechaCorta = (f) => (f ? f.split('-').reverse().join('/') : '—');
const horas = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const etiquetaMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

/** Tabla con desplazamiento horizontal propio (no desborda la pantalla en el celular). */
const TBL = (attrs, ...hijos) => h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', ...attrs }, ...hijos));

export default async function estadisticas(app, cont) {
  function pintarSimple(r) {
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Período', style: 'margin-bottom:14px' },
      PRESETS.filter(([k]) => ['mes', 'mes_anterior', '90', 'anio', 'todo'].includes(k)).map(([k, t]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(k === clavePreset), onclick: () => { clavePreset = k; periodo = periodoPreset(k); pintar(); } }, t)));
    const ganancia = r.ganancia.estimada.centavos + r.ganancia.realizada.centavos;
    const margen = r.ventas.netoCentavos > 0 ? Math.round((ganancia * 100) / r.ventas.netoCentavos) : null;
    const kpi = (id, et, va, nota, det, extra = '') => h('button', { type: 'button', class: `kpi ${extra}`, id: `kpi-${id}`, onclick: () => { completo = true; abierto = det ? { titulo: et, filas: det, dinero: true } : null; pintar(); } },
      h('div', { class: 'et' }, et), h('div', { class: 'va' }, va), nota ? h('div', { class: 'chico suave', style: 'margin-top:4px' }, nota) : null);
    const serie = r.serieMensual.slice(-6);
    const max = Math.max(1, ...serie.flatMap((m) => [m.ventasNetoCentavos, m.cobradoNetoCentavos]));
    const barra = (v, color) => h('span', { style: `width:14px;height:${Math.max(2, Math.round((v / max) * 140))}px;background:${color};border-radius:4px 4px 0 0` });
    const pe = r.produccion.perdidas;
    const top = r.rankings.productos[0];
    poner(cont, chips,
      h('div', { class: 'kpis' },
        kpi('vendido', 'Vendido', formatARS(r.ventas.netoCentavos), `${r.ventas.cantidad} pedido${r.ventas.cantidad === 1 ? '' : 's'}`, r.ventas.detalle),
        kpi('cobrado', 'Cobrado', formatARS(r.cobrado.netoCentavos), null, r.cobrado.detalle),
        kpi('ganancia', 'Ganancia', formatARS(ganancia), margen == null ? null : `margen ${margen} %`, null, 'destacado'),
        kpi('porcobrar', 'Por cobrar', formatARS(r.saldoPendiente.totalCentavos), `${r.saldoPendiente.cantidad} pedido${r.saldoPendiente.cantidad === 1 ? '' : 's'}`, r.saldoPendiente.detalle)),
      h('section', { class: 'tarjeta' },
        h('div', { class: 'entre' }, h('h2', { style: 'margin:0;font-size:1rem' }, 'Por mes'),
          h('div', { class: 'fila chico suave', style: 'gap:12px' }, h('span', { class: 'fila', style: 'gap:5px' }, h('span', { style: 'width:10px;height:10px;border-radius:3px;background:var(--primario)' }), 'Vendido'), h('span', { class: 'fila', style: 'gap:5px' }, h('span', { style: 'width:10px;height:10px;border-radius:3px;background:#8C877F' }), 'Cobrado'))),
        h('div', { role: 'img', 'aria-label': `Vendido y cobrado de los últimos ${serie.length} meses`, style: `display:grid;grid-template-columns:repeat(${serie.length},minmax(0,1fr));gap:8px;align-items:end;height:150px;border-bottom:1px solid var(--borde);margin-top:12px` },
          serie.map((m) => h('div', { style: 'display:flex;gap:3px;align-items:flex-end;justify-content:center' }, barra(m.ventasNetoCentavos, 'var(--primario)'), barra(m.cobradoNetoCentavos, '#8C877F')))),
        h('div', { style: `display:grid;grid-template-columns:repeat(${serie.length},minmax(0,1fr));gap:8px;margin-top:6px;text-align:center`, class: 'chico suave' }, serie.map((m) => h('span', null, MESES[Number(m.mes.slice(5, 7)) - 1])))),
      h('section', { class: 'tarjeta', id: 'est-perdidas' },
        h('div', { class: 'entre' }, h('h2', { style: 'margin:0;font-size:1rem' }, 'Pérdidas'), h('b', { style: 'color:var(--error)' }, `${formatARS(pe.total.costoCentavos)} · ${formatGrams(pe.total.gramosCg)}`)),
        h('div', { style: 'display:flex;flex-direction:column;gap:6px;margin-top:10px' },
          Object.entries(pe.porTipo || {}).filter(([, v]) => v && (v.costoCentavos || v.trabajos)).map(([k, v]) => h('div', { class: 'entre chico' }, h('span', { class: 'suave' }, { falla: 'Fallas', regalo: 'Regalos', muestra: 'Muestras', prueba: 'Pruebas', parcial: 'Piezas con falla' }[k] || k), h('span', null, formatARS(v.costoCentavos || 0)))),
          pe.piezasMalas ? h('div', { class: 'entre chico' }, h('span', { class: 'suave' }, 'Piezas con falla'), h('span', null, String(pe.piezasMalas))) : null),
        h('a', { href: '#/trabajos', class: 'chico', style: 'display:inline-block;margin-top:10px;font-weight:600' }, 'Ver trabajos con falla →')),
      top ? h('div', { class: 'item-tarjeta', style: 'margin-bottom:14px' }, h('span', { class: 'suave', style: 'flex:1' }, 'Más vendido'), h('b', null, `${top.nombre} · ${top.unidades} u.`)) : null,
      h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'est-completo', onclick: () => { completo = true; pintar(); } }, 'Ver todo el detalle'), h('button', { type: 'button', id: 'exportar-excel', onclick: exportarExcel }, 'Exportar a Excel')));
  }

  let clavePreset = 'mes';
  let periodo = periodoPreset('mes');
  let abierto = null; // { titulo, filas, dinero }
  let datos = null;
  let completo = false; // la vista simple muestra 4 números, el gráfico mensual y las pérdidas

  async function pintar() {
    try { datos = await app.estadisticas.calcular(periodo); } catch (e) { poner(cont, h('p', { class: 'lista-errores' }, mensajeDeError(e))); return; }
    const r = datos;
    if (!completo && !abierto) { pintarSimple(r); return; }
    const tarjeta = (id, titulo, valor, nota, det, dinero = true) => h('div', { class: 'tarjeta indicador', id: `ind-${id}` },
      h('div', { class: 'meta' }, titulo), h('div', { class: 'valor' }, valor), nota ? h('div', { class: 'meta' }, nota) : null,
      det && det.length ? h('button', { type: 'button', class: 'enlace', onclick: () => { abierto = { titulo, filas: det, dinero }; pintar(); } }, `Ver detalle (${det.length})`) : null);

    const selector = h('select', { id: 'est-periodo', onchange: (e) => { clavePreset = e.target.value; if (clavePreset !== 'personalizado') { periodo = periodoPreset(clavePreset); abierto = null; pintar(); } else pintar(); } }, PRESETS.map(([k, t]) => h('option', { value: k, selected: k === clavePreset }, t)));
    const desde = h('input', { id: 'est-desde', type: 'date', value: periodo.desde || '' }); const hasta = h('input', { id: 'est-hasta', type: 'date', value: periodo.hasta || '' });
    const barra = h('div', { class: 'acciones barra-superior' },
      h('button', { type: 'button', id: 'est-simple', onclick: () => { completo = false; abierto = null; pintar(); } }, '← Vista simple'),
      h('label', { for: 'est-periodo' }, 'Período'), selector,
      clavePreset === 'personalizado' ? [h('label', { for: 'est-desde' }, 'Desde'), desde, h('label', { for: 'est-hasta' }, 'Hasta'), hasta, h('button', { type: 'button', onclick: () => { periodo = { desde: desde.value || null, hasta: hasta.value || null, etiqueta: 'Personalizado' }; abierto = null; pintar(); } }, 'Aplicar')] : null,
      h('button', { type: 'button', class: 'primario', id: 'exportar-excel', onclick: exportarExcel }, 'Exportar a Excel'));

    const maxSerie = Math.max(1, ...r.serieMensual.flatMap((m) => [m.ventasNetoCentavos, m.cobradoNetoCentavos]));
    const W = 560; const H = 180; const bw = 22; const paso = W / r.serieMensual.length;
    const barras = r.serieMensual.flatMap((m, i) => [
      h2('rect', { x: i * paso + paso / 2 - bw - 2, y: H - 30 - (Math.max(0, m.ventasNetoCentavos) / maxSerie) * (H - 50), width: bw, height: (Math.max(0, m.ventasNetoCentavos) / maxSerie) * (H - 50), fill: '#1f5fbf' }),
      h2('rect', { x: i * paso + paso / 2 + 2, y: H - 30 - (Math.max(0, m.cobradoNetoCentavos) / maxSerie) * (H - 50), width: bw, height: (Math.max(0, m.cobradoNetoCentavos) / maxSerie) * (H - 50), fill: '#c47a00' }),
      h2('text', { x: i * paso + paso / 2, y: H - 12, 'text-anchor': 'middle', 'font-size': 11, fill: 'currentColor' }, etiquetaMes(m.mes))]);
    const grafico = h('section', { class: 'tarjeta' }, h('h2', null, 'Ventas y cobros por mes'),
      h2('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Ventas netas y cobrado neto de los últimos 6 meses (detalle en la tabla de abajo)', style: 'width:100%;max-width:620px;height:auto' }, ...barras),
      h('p', { class: 'meta' }, h('span', { style: 'color:#1f5fbf' }, '■'), ' Ventas confirmadas (neto)   ', h('span', { style: 'color:#c47a00' }, '■'), ' Cobrado neto'),
      h('details', null, h('summary', null, 'Ver los valores'), TBL({ 'aria-label': 'serie mensual' }, h('thead', null, h('tr', null, ['Mes', 'Ventas (neto)', 'Cobrado (neto)'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, r.serieMensual.map((m) => h('tr', null, h('td', null, etiquetaMes(m.mes)), h('td', { class: 'num' }, formatARS(m.ventasNetoCentavos)), h('td', { class: 'num' }, formatARS(m.cobradoNetoCentavos))))))));

    const tabla = (etq, cols, filas) => TBL({ 'aria-label': etq }, h('thead', null, h('tr', null, cols.map((c) => (c.startsWith('>') ? h('th', { scope: 'col', class: 'num' }, c.slice(1)) : h('th', { scope: 'col' }, c))))), h('tbody', null, filas.length ? filas : h('tr', null, h('td', { colspan: cols.length, class: 'meta' }, 'Sin datos en el período.'))));
    const panelDetalle = abierto ? h('section', { class: 'tarjeta', id: 'detalle-indicador' }, h('h2', null, `Detalle: ${abierto.titulo}`),
      tabla('detalle', ['Fecha', 'Registro', abierto.dinero ? '>Importe' : '', 'Nota'], abierto.filas.map((f) => h('tr', null, h('td', null, fechaCorta(f.fecha)), h('td', null, h('a', { href: f.ruta }, f.etiqueta)), h('td', { class: 'num' }, abierto.dinero ? formatARS(f.centavos) : ''), h('td', null, f.texto)))),
      h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => descargar(new TextEncoder().encode(crearCsv([['Fecha', 'Registro', 'Importe ($)', 'Nota'], ...abierto.filas.map((f) => [fechaCorta(f.fecha), f.etiqueta, abierto.dinero ? f.centavos / 100 : null, f.texto])])), 'detalle.csv', 'text/csv') }, 'Exportar este detalle (CSV)'), h('button', { type: 'button', onclick: () => { abierto = null; pintar(); } }, 'Cerrar'))) : null;

    poner(cont, barra, h('p', { class: 'meta' }, `Período: ${periodo.desde ? fechaCorta(periodo.desde) : 'inicio'} a ${periodo.hasta ? fechaCorta(periodo.hasta) : 'hoy'}. Cada número se calcula desde los registros; «Ver detalle» muestra cuáles.`),
      h('h2', null, 'Comercial'),
      h('div', { class: 'rejilla resumen' },
        tarjeta('presup-emitidos', 'Presupuestos emitidos', r.presupuestos.emitidos.cantidad, formatARS(r.presupuestos.emitidos.totalCentavos), r.presupuestos.emitidos.detalle),
        tarjeta('presup-aceptados', 'Aceptados', r.presupuestos.aceptados.cantidad, `Tasa de aceptación: ${pct(r.presupuestos.tasaAceptacionBp)}`, r.presupuestos.aceptados.detalle),
        tarjeta('presup-rechazados', 'Rechazados', r.presupuestos.rechazados.cantidad, formatARS(r.presupuestos.rechazados.totalCentavos), r.presupuestos.rechazados.detalle),
        tarjeta('ventas', 'Ventas confirmadas', formatARS(r.ventas.netoCentavos), `${r.ventas.cantidad} ${r.ventas.cantidad === 1 ? 'pedido' : 'pedidos'} · sin IVA${r.ventas.descuentosCentavos ? ` · descuentos ${formatARS(r.ventas.descuentosCentavos)}` : ''}`, r.ventas.detalle),
        tarjeta('cobrado', 'Cobrado neto', formatARS(r.cobrado.netoCentavos), `Cobros ${formatARS(r.cobrado.cobrosCentavos)} − reembolsos ${formatARS(r.cobrado.reembolsosCentavos)}`, r.cobrado.detalle),
        tarjeta('saldos', 'Saldo pendiente de cobro (hoy)', formatARS(r.saldoPendiente.totalCentavos), `${r.saldoPendiente.cantidad} ${r.saldoPendiente.cantidad === 1 ? 'pedido' : 'pedidos'}`, r.saldoPendiente.detalle),
        tarjeta('ganancia-est', 'Ganancia estimada', formatARS(r.ganancia.estimada.centavos), 'Pedidos confirmados aún no entregados', r.ganancia.estimada.detalle),
        tarjeta('ganancia-real', 'Ganancia realizada', formatARS(r.ganancia.realizada.centavos), `Pedidos entregados${r.ganancia.realizada.conCostoEstimado ? ` · ${r.ganancia.realizada.conCostoEstimado} con costo estimado` : ''}`, r.ganancia.realizada.detalle)),
      grafico,
      h('h2', null, 'Producción'),
      h('div', { class: 'rejilla resumen' },
        tarjeta('trabajos', 'Trabajos cerrados', r.produccion.trabajosCerrados, null, null),
        tarjeta('defectos', 'Piezas con falla por defecto', r.produccion.perdidas.piezasMalas,
          r.produccion.perdidas.porDefecto.length ? r.produccion.perdidas.porDefecto.map((d) => `${d.etiqueta}: ${d.piezas}`).join(' · ') : 'Sin piezas con falla registradas', r.produccion.perdidas.porDefecto.flatMap((d) => d.detalle), false),
        tarjeta('perdidas', 'Pérdidas del período', formatARS(r.produccion.perdidas.total.costoCentavos),
          `${r.produccion.perdidas.total.trabajos} ${r.produccion.perdidas.total.trabajos === 1 ? 'trabajo' : 'trabajos'} · ${formatGrams(r.produccion.perdidas.total.gramosCg)} · ` + ['falla', 'regalo', 'muestra', 'prueba'].map((t) => `${t} ${formatARS(r.produccion.perdidas.porTipo[t].costoCentavos)}`).join(' · '), r.produccion.perdidas.detalle),
        tarjeta('desperdicio', 'Consumo de trabajos fallidos', formatGrams(r.produccion.desperdicio.gramosFallidosCg), `${pct(r.produccion.desperdicio.pctBp)} del consumo total (${formatGrams(r.produccion.desperdicio.gramosTotalesCg)}) · merma registrada ${formatGrams(r.produccion.desperdicio.mermaCg)}`, r.produccion.desperdicio.detalle, false)),
      h('section', { class: 'tarjeta' }, h('h2', null, 'Consumo de filamento por material'), tabla('consumo por material', ['Material', '>Consumo'], r.produccion.consumoFilamento.map((m) => h('tr', null, h('td', null, m.material), h('td', { class: 'num' }, formatGrams(m.gramosCg)))))),
      h('section', { class: 'tarjeta' }, h('h2', null, 'Horas de impresión por máquina'), tabla('horas por máquina', ['Máquina', '>Trabajos', '>Tiempo'], r.produccion.horasPorMaquina.map((m) => h('tr', null, h('td', null, m.nombre), h('td', { class: 'num' }, m.trabajos), h('td', { class: 'num' }, horas(m.minutos)))))),
      h('h2', null, 'Rankings del período'),
      h('section', { class: 'tarjeta' }, h('h2', null, 'Productos más vendidos'), tabla('productos más vendidos', ['Producto', '>Unidades', '>Importe'], r.rankings.productos.slice(0, 10).map((p) => h('tr', null, h('td', null, p.nombre), h('td', { class: 'num' }, p.unidades), h('td', { class: 'num' }, formatARS(p.importeCentavos)))))),
      h('section', { class: 'tarjeta' }, h('h2', null, 'Mejores clientes'), tabla('mejores clientes', ['Cliente', '>Pedidos', '>Neto vendido'], r.rankings.clientes.slice(0, 10).map((c) => h('tr', null, h('td', null, c.nombre), h('td', { class: 'num' }, c.pedidos), h('td', { class: 'num' }, formatARS(c.netoCentavos)))))),
      h('h2', null, 'Inventario hoy'),
      h('div', { class: 'rejilla resumen' },
        tarjeta('inv-bobinas', 'Filamento en stock', formatARS(r.inventario.valorBobinasCentavos), formatGrams(r.inventario.saldoBobinasCg), null),
        tarjeta('inv-insumos', 'Insumos en stock', formatARS(r.inventario.valorInsumosCentavos), null, null),
        tarjeta('inv-terminados', 'Productos terminados', `${r.inventario.unidadesTerminadas} u.`, `${r.inventario.unidadesReservadas} reservadas`, null)),
      panelDetalle);
  }
  function exportarExcel() {
    try { descargar(crearXlsx(hojasDeEstadisticas(datos, { etiquetaPeriodo: periodo.etiqueta })), `estadisticas_${periodo.desde || 'inicio'}_${periodo.hasta || 'hoy'}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); toast('Excel generado.', 'ok'); } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  await pintar();
}

function h2(tag, attrs, ...hijos) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  for (const c of hijos) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
