// Registrar consumo: anotar en un paso lo que ya se imprimió (producto, falla, regalo, muestra o prueba).
// Por cada bobina se cargan Total y Pieza tal como los muestra el slicer; torre + descargado = Total − Pieza.
// Por debajo crea y cierra un trabajo: descuenta bobinas, suma horas a la impresora y deja el costo real.

import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';
import { campoDuracion } from '../componentes/duracion.js';
import { formatARS, formatGrams, parseGramsToCg } from '../../domain/money.js';
import { newId } from '../../domain/hash.js';
import { desdeSlicer } from '../../domain/slicerRules.js';
import { colorDeBobina } from '../../domain/colorRules.js';
import { MAX_BOBINAS } from '../../services/consumoService.js';

const RESULTADOS = [['bueno', 'Piezas buenas'], ['falla', 'Falla'], ['regalo', 'Regalo'], ['muestra', 'Muestra'], ['prueba', 'Prueba']];
const ORIGENES = [['producto', 'Producto'], ['nuevo', 'Nuevo'], ['sin', 'Sin producto']];
const gramos = (cg) => (cg ? String(Math.round(cg) / 100).replace('.', ',') : '');
const leerG = (txt) => (String(txt).trim() ? parseGramsToCg(txt) : null);

/** Muestra circular del color de una bobina (o rayada si no tiene). */
export function muestraBobina(spool, clase = 'muestra') {
  const hex = spool ? colorDeBobina(spool) : null;
  return h('span', { class: hex ? clase : `${clase} sin-color`, style: hex ? `background:${hex}` : null, 'aria-hidden': 'true' });
}

export default async function consumo(app, cont) {
  if (!app.sync.canEdit()) { poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'estado aviso' }, 'Tu usuario es de solo lectura: no puede registrar consumos.'))); return; }
  const [productos, recetas, maquinas, bobinasTodas, cfg] = await Promise.all([app.productos.listar(), app.recetas.listar(), app.maquinas.listar(), app.inventario.listarBobinas({ incluirDescartadas: false }), app.settings.get()]);
  const bobinas = bobinasTodas.filter((b) => b.estado !== 'agotada' || (b.saldoCache ?? 0) > 0);
  const usables = maquinas.filter((m) => m.estado !== 'fuera_de_servicio');
  if (!usables.length || !bobinas.length) {
    poner(cont, h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Primero cargá lo básico'),
      h('p', null, 'Para registrar un consumo hace falta al menos una impresora y una bobina con saldo.'),
      h('div', { class: 'acciones' }, !usables.length ? h('a', { class: 'boton primario', href: '#/maquinas' }, 'Cargar una impresora') : null, !bobinas.length ? h('a', { class: 'boton primario', href: '#/inventario' }, 'Cargar una bobina') : null)));
    return;
  }
  const visibles = productos.filter((p) => !p.sistema && p.estado !== 'discontinuado');
  const conReceta = new Set(recetas.filter((r) => r.vigente && r.estado !== 'descontinuada').map((r) => r.productId));
  const clave = newId();
  const estado = { origen: 'producto', resultado: 'bueno' };
  let tocado = false; // si la persona cambió bobinas o gramos, la receta ya no los pisa

  const campo = (id, et, el, ayuda) => h('div', { class: 'campo' }, h('label', { for: id }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  const sel = (id, opciones, valor) => h('select', { id }, opciones.map(([v, t]) => h('option', { value: v, selected: v === valor }, t)));

  // ---- 1 · Qué
  const segOrigen = h('div', { class: 'segmentado', role: 'group', 'aria-label': '¿Qué imprimiste?' });
  const selProd = sel('con-producto', [['', '— elegir producto —'], ...visibles.map((p) => [p.id, `${p.nombre}${conReceta.has(p.id) ? '' : ' (sin receta)'}`])], '');
  const selReceta = sel('con-receta', [], '');
  const nombreNuevo = h('input', { id: 'con-nombre', type: 'text', autocomplete: 'off', placeholder: 'Ej.: Soporte de auriculares' });
  const cProd = campo('con-producto', 'Producto', selProd); const cReceta = campo('con-receta', 'Receta', selReceta);
  const cNuevo = campo('con-nombre', 'Nombre del producto nuevo', nombreNuevo, 'Se crea el producto con su receta a partir de lo que cargues.');

  // ---- 2 · Cómo salió
  const chipsRes = h('div', { class: 'chips', role: 'group', 'aria-label': 'Resultado', style: 'flex-wrap:wrap' });
  const piezas = h('input', { id: 'con-piezas', type: 'text', inputmode: 'numeric', value: '1', style: 'text-align:center;width:72px' });
  const paso = (d) => { const n = Math.max(1, (parseInt(piezas.value, 10) || 0) + d); piezas.value = String(n); autocompletar(); };
  const cPiezas = h('div', { class: 'entre tarjeta', style: 'margin:10px 0 0;padding:6px 6px 6px 14px' }, h('label', { for: 'con-piezas' }, 'Piezas'),
    h('div', { class: 'fila', style: 'gap:6px' }, h('button', { type: 'button', 'aria-label': 'Una pieza menos', onclick: () => paso(-1) }, '−'), piezas, h('button', { type: 'button', 'aria-label': 'Una pieza más', onclick: () => paso(1) }, '+')));
  const motivo = h('textarea', { id: 'con-motivo', rows: 2, placeholder: 'Qué pasó, para quién, qué se probó…' });
  const etMotivo = h('label', { for: 'con-motivo' }, 'Notas (opcional)');
  const cMotivo = h('div', { class: 'campo', style: 'margin-top:10px' }, etMotivo, motivo);

  // ---- 3 · Material
  const filas = [];
  const filasEl = h('div', { class: 'lista-tarjetas', id: 'con-bobinas' });
  const btnOtra = h('button', { type: 'button', id: 'con-otra', class: 'secundario', style: 'border-style:dashed', onclick: () => { tocado = true; agregarFila(); } }, '+ Otra bobina');
  const resumen = h('p', { class: 'chico suave', id: 'con-resumen', 'aria-live': 'polite' });
  const aviso = h('p', { class: 'chico suave', id: 'con-aviso', 'aria-live': 'polite' });
  const opcionesBobina = [['', '— elegir bobina —'], ...bobinas.map((b) => [b.id, `${b.codigo} · ${b.material} ${b.color} · ${formatGrams(b.saldoCache ?? 0)}`])];

  function agregarFila(datos = {}) {
    if (filas.length >= MAX_BOBINAS) return;
    const i = filas.length + 1;
    const f = {
      spool: sel(`con-b${i}-spool`, opcionesBobina, datos.spoolId || ''),
      total: h('input', { id: `con-b${i}-total`, type: 'text', inputmode: 'decimal', placeholder: '0', value: gramos(datos.totalCg) }),
      pieza: h('input', { id: `con-b${i}-pieza`, type: 'text', inputmode: 'decimal', placeholder: '0', value: gramos(datos.piezaCg) }),
      muestra: h('span'), resto: h('b', { id: `con-b${i}-resto` }, '—')
    };
    const quitar = h('button', { type: 'button', 'aria-label': `Quitar bobina ${i}`, onclick: () => { filas.splice(filas.indexOf(f), 1); tocado = true; pintarFilas(); } }, '✕');
    f.el = h('div', { class: 'tarjeta', style: 'margin:0;display:flex;flex-direction:column;gap:10px' },
      h('div', { class: 'fila' }, f.muestra, h('div', { style: 'flex:1;min-width:0' }, h('label', { for: f.spool.id, class: 'chico suave' }, `Bobina ${i}`), f.spool), quitar),
      h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' },
        campo(f.total.id, 'Total (g)', f.total), campo(f.pieza.id, 'Pieza (g)', f.pieza)),
      h('div', { class: 'calculado' }, h('span', { class: 'suave' }, 'Torre + descargado'), f.resto));
    for (const el of [f.spool, f.total, f.pieza]) { el.addEventListener('input', () => { tocado = true; recalcular(); }); el.addEventListener('change', () => { tocado = true; recalcular(); }); }
    f.quitar = quitar;
    filas.push(f);
    pintarFilas();
  }
  function pintarFilas() {
    filas.forEach((f, i) => { f.quitar.hidden = filas.length === 1; f.el.querySelector('label.chico').textContent = `Bobina ${i + 1}`; });
    poner(filasEl, filas.map((f) => f.el));
    btnOtra.hidden = filas.length >= MAX_BOBINAS;
    recalcular();
  }
  /** Lee una fila: Total y Pieza → pieza y soportes (centigramos). Lanza un error legible si algo no cierra. */
  function leerFila(f, i) {
    const total = leerG(f.total.value); const pieza = leerG(f.pieza.value);
    if (total == null && pieza == null) return { spoolId: f.spool.value, piezaCg: 0, soporteCg: 0 };
    if (total == null) throw new Error(`Bobina ${i + 1}: cargá el Total que muestra el slicer.`);
    const r = desdeSlicer({ totalCg: total, piezaCg: pieza ?? 0 });
    return { spoolId: f.spool.value, ...r };
  }
  function recalcular() {
    let total = 0; let costo = 0; let falta = null;
    filas.forEach((f, i) => {
      const s = bobinas.find((x) => x.id === f.spool.value);
      f.muestra.replaceWith(f.muestra = muestraBobina(s));
      try {
        const r = leerFila(f, i); const g = r.piezaCg + r.soporteCg;
        f.resto.textContent = g ? formatGrams(r.soporteCg) : '—'; f.resto.style.color = '';
        total += g;
        if (s) { if (s.pesoInicialCg > 0 && s.costoCentavos != null) costo += Math.round((s.costoCentavos * g) / s.pesoInicialCg); if (g > (s.saldoCache ?? 0)) falta = s; }
      } catch (e) { f.resto.textContent = e.message.replace(/^Bobina \d+: /, ''); f.resto.style.color = 'var(--error)'; }
    });
    resumen.textContent = total ? `Material total: ${formatGrams(total)} · filamento ≈ ${formatARS(costo)}.${falta ? ` A ${falta.codigo} le queda menos (${formatGrams(falta.saldoCache ?? 0)}): al guardar te pido confirmar el ajuste.` : ''}` : '';
  }

  // ---- 4 · Impresora y tiempo
  const selMaq = sel('con-maquina', [['', '— elegir impresora —'], ...usables.map((m) => [m.id, m.nombre || m.codigo])], (usables.find((m) => m.id === cfg.produccion?.maquinaPredeterminadaId)?.id || (usables.length === 1 ? usables[0].id : '')));
  const minutos = campoDuracion({ id: 'con-minutos', valorMin: null });
  const errores = h('div', { 'aria-live': 'assertive', id: 'con-errores' });

  // Sugerencias desde la receta del producto: impresora, tiempo, bobinas y gramos (se pueden corregir).
  async function autocompletar() {
    aviso.textContent = '';
    if (estado.origen !== 'producto' || !selProd.value) return;
    const q = parseInt(piezas.value, 10);
    try {
      const sug = await app.consumo.sugerir({ productId: selProd.value, recipeVersionId: selReceta.value || null, piezas: q > 0 ? q : 1 });
      if (!selMaq.value && sug.machineId && usables.some((m) => m.id === sug.machineId)) selMaq.value = sug.machineId;
      if (!minutos.value) minutos.value = String(sug.minutos);
      if (!tocado) {
        filas.length = 0;
        for (const fila of sug.filas.slice(0, MAX_BOBINAS)) agregarFila({ spoolId: fila.spoolId, totalCg: fila.piezaCg + fila.soporteCg, piezaCg: fila.piezaCg });
      }
      aviso.textContent = `Sugerido según la receta (${sug.placas} placa${sug.placas === 1 ? '' : 's'}). Corregilo con lo que muestra el slicer.`;
    } catch (e) { aviso.textContent = e.message; }
  }
  async function cargarRecetas() {
    const rs = recetas.filter((r) => r.productId === selProd.value && r.vigente && r.estado !== 'descontinuada');
    poner(selReceta, rs.map((r) => h('option', { value: r.vigente.id }, r.nombre)));
    cReceta.hidden = rs.length < 2;
  }

  function pintarOrigen() {
    poner(segOrigen, ORIGENES.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(estado.origen === v), onclick: () => { estado.origen = v; if (v === 'sin' && !['falla', 'prueba'].includes(estado.resultado)) estado.resultado = 'prueba'; pintarOrigen(); autocompletar(); } }, t)));
    cProd.hidden = estado.origen !== 'producto'; cNuevo.hidden = estado.origen !== 'nuevo';
    if (estado.origen !== 'producto') cReceta.hidden = true; else cargarRecetas();
    pintarResultado();
  }
  function pintarResultado() {
    const permitidos = estado.origen === 'sin' ? ['falla', 'prueba'] : RESULTADOS.map(([v]) => v);
    poner(chipsRes, RESULTADOS.filter(([v]) => permitidos.includes(v)).map(([v, t]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(estado.resultado === v), onclick: () => { estado.resultado = v; pintarResultado(); } }, t)));
    cPiezas.hidden = estado.origen === 'sin' || estado.resultado === 'prueba';
    const conMotivo = ['falla', 'regalo', 'muestra'].includes(estado.resultado);
    etMotivo.textContent = estado.resultado === 'falla' ? '¿Qué pasó? *' : conMotivo ? 'Motivo (para quién o para qué) *' : 'Notas (opcional)';
  }
  selProd.addEventListener('change', async () => { tocado = false; await cargarRecetas(); await autocompletar(); });
  selReceta.addEventListener('change', () => { tocado = false; autocompletar(); });
  piezas.addEventListener('change', autocompletar);

  async function registrar(ev, ajustar = false) {
    ev?.preventDefault();
    poner(errores, null);
    try {
      const q = parseInt(piezas.value, 10);
      const datos = { origen: estado.origen, productId: selProd.value || null, recipeVersionId: selReceta.value || null, nombreNuevo: nombreNuevo.value, resultado: estado.resultado,
        piezas: Number.isInteger(q) ? q : NaN, machineId: selMaq.value || null, minutosReales: minutos.value === '' ? NaN : Number(minutos.value), bobinas: filas.map(leerFila), motivo: motivo.value, ajustar };
      const r = await app.escribir(() => app.consumo.registrar(datos, ajustar ? `${clave}:ajuste` : clave));
      poner(cont, h('section', { class: 'tarjeta', id: 'con-ok' }, h('h2', null, 'Consumo registrado ✓'),
        h('p', null, `${r.trabajo.numero}: ${r.resumen}.`),
        r.producto ? h('p', null, `Se creó el producto "${r.producto.nombre}" con su receta. Podés afinarla desde su ficha.`) : null,
        ['regalo', 'muestra', 'falla', 'prueba'].includes(r.trabajo.destino) ? h('p', { class: 'estado aviso' }, 'Queda como pérdida con su costo real (material, luz y máquina).') : null,
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', id: 'con-otro', onclick: () => consumo(app, cont) }, 'Registrar otro'), h('a', { class: 'boton', href: `#/trabajos/${r.trabajo.id}` }, 'Ver el trabajo'))));
      toast('Consumo registrado.', 'ok');
    } catch (e) {
      if (e.codigo === 'FALTANTE' && !ajustar) {
        const ok = await confirmar({ titulo: 'El saldo registrado no alcanza', mensaje: `${e.message} ¿Guardar igual y corregir el saldo con un ajuste de inventario? Queda anotado como "Saldo corregido al registrar un consumo".`, textoOk: 'Guardar y ajustar' });
        if (ok) return registrar(null, true);
        return;
      }
      const det = e.detalle && Array.isArray(e.detalle) ? e.detalle : [mensajeDeError(e)];
      poner(errores, h('ul', { class: 'lista-errores' }, det.map((m) => h('li', null, m))));
    }
  }

  const seccion = (titulo, ...hijos) => h('section', { style: 'margin-bottom:18px' }, h('h2', { class: 'titulo-seccion' }, titulo), ...hijos);
  poner(cont, h('form', { onsubmit: registrar, novalidate: true },
    seccion('1 · ¿Qué imprimiste?', segOrigen, cProd, cReceta, cNuevo),
    seccion('2 · ¿Cómo salió?', chipsRes, cPiezas, cMotivo),
    seccion('3 · Material (copiá del slicer)', h('p', { class: 'aviso-linea aviso chico', style: 'margin-bottom:10px' }, 'Por cada filamento cargá Total y Pieza. Torre + descargado se calcula solo.'), filasEl, h('div', { style: 'margin-top:10px' }, btnOtra), resumen, aviso),
    seccion('4 · Impresora y tiempo', h('div', { class: 'rejilla', style: 'gap:10px' }, campo('con-maquina', 'Impresora', selMaq), campo('con-minutos', 'Tiempo de impresión', minutos))),
    errores,
    h('button', { type: 'submit', class: 'primario', id: 'con-registrar', style: 'width:100%;min-height:56px;font-size:1.05rem' }, 'Guardar consumo')));
  agregarFila(); pintarOrigen();
}
