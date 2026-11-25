// Pestaña «Receta» de la ficha de producto: cómo sale de la impresora, en tres pasos y con el mismo modelo que
// Registrar consumo (Total y Pieza por color). Las versiones no se ven: si la receta ya se usó, al guardar se crea una nueva.

import { h, poner, toast, mensajeDeError } from '../dom.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { campoInsumo } from '../componentes/lineaInsumo.js';
import { campoDuracion } from '../componentes/duracion.js';
import { formatARS, formatGrams, parseGramsToCg, parseAmountToCents } from '../../domain/money.js';
import { versionDesdeFicha, fichaDesdeVersion } from '../../domain/recipeRules.js';
import { TIPOS_MATERIAL as TIPOS_MATERIAL_RECETA } from '../../domain/inventoryRules.js';
import { desdeSlicer } from '../../domain/slicerRules.js';
import { colorSugerido } from '../../domain/colorRules.js';
import { newId } from '../../domain/hash.js';
import { precioPorDefecto } from '../componentes/opcionesPrecio.js';

const gramos = (cg) => (cg ? String(Math.round(cg) / 100).replace('.', ',') : '');
const leerG = (t) => (String(t).trim() ? parseGramsToCg(t) : null);
const etiquetaTipo = (v) => (v?.tipoImpresion === 'multicolor' ? `Multicolor · ${v.colores?.length || 2}` : 'Un color');

export async function pestanaReceta(app, cont, producto, { recetaId = null, refrescar }) {
  const ro = !app.sync.canEdit();
  const [todas, maquinas, insumos, settings] = await Promise.all([app.recetas.listarPorProducto(producto.id), app.maquinas.listar(), app.stock.listarInsumos(), app.settings.get()]);
  const recetas = todas.filter((r) => r.estado !== 'descontinuada' && r.vigente);
  const actual = recetas.find((r) => r.id === recetaId) || recetas[0] || null;
  const det = actual ? await app.recetas.obtener(actual.id) : null;
  const usada = det ? det.versiones.find((v) => v.id === actual.versionVigenteId)?.usada : false;
  const f0 = actual ? fichaDesdeVersion(actual.vigente) : { materialTipo: 'PLA', piezasPorPlaca: 1, minImpresionPlaca: null, machineId: settings.produccion?.maquinaPredeterminadaId || null, colores: [{ color: '', totalCg: null, piezaCg: null }] };
  const lineas = det ? det.lineas[actual.versionVigenteId].map(({ tipo, descripcion, supplyId, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA }) => ({ tipo, descripcion, supplyId, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA })) : [];
  const estado = { colores: f0.colores.map((c) => ({ ...c })), lineas, nombre: actual?.nombre || 'Un color' };
  const clave = newId();

  // ---- Recetas del producto (chips) ----
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Recetas del producto', style: 'margin-bottom:12px' },
    recetas.map((r) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(r.id === actual?.id), onclick: () => refrescar(r.id) }, (r.nombre.toLowerCase() === etiquetaTipo(r.vigente).toLowerCase() || /color/i.test(r.nombre) ? r.nombre : `${r.nombre} · ${etiquetaTipo(r.vigente)}`))),
    ro ? null : h('button', { type: 'button', class: 'chip', id: 'rf-nueva', style: 'border-style:dashed;color:var(--primario)', onclick: nuevaReceta }, '+ Nueva'));
  async function nuevaReceta() {
    const v = await dialogoForm({ titulo: 'Nueva receta', textoOk: 'Crear', texto: 'Por ejemplo «Un color» y «Multicolor»: cada forma de imprimir el producto tiene su costo.', campos: [{ nombre: 'nombre', etiqueta: 'Nombre', obligatorio: true, valor: recetas.length ? 'Multicolor' : 'Un color' }] });
    if (!v) return;
    try {
      const base = actual ? { ...fichaDesdeVersion(actual.vigente) } : f0;
      const datos = versionDesdeFicha({ ...base, colores: base.colores.map((c) => ({ ...c, totalCg: c.totalCg || 100, piezaCg: c.piezaCg || 100 })) });
      const { receta } = await app.escribir(() => app.recetas.crear(producto.id, { nombre: v.nombre }, datos, newId()));
      toast('Receta creada: completá sus gramos y tiempos.', 'ok'); refrescar(receta.id);
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }

  // ---- 1 · Cómo sale de la impresora ----
  const piezas = h('input', { id: 'rf-ppp', type: 'text', inputmode: 'numeric', value: String(f0.piezasPorPlaca ?? 1), disabled: ro });
  const tiempo = campoDuracion({ id: 'rf-min', valorMin: f0.minImpresionPlaca, disabled: ro });
  const material = h('input', { id: 'rf-material', type: 'text', list: 'rf-materiales', value: f0.materialTipo, disabled: ro });
  const selMaq = h('select', { id: 'rf-maquina', disabled: ro }, h('option', { value: '' }, '— sin impresora —'), maquinas.map((m) => h('option', { value: m.id, selected: m.id === f0.machineId }, m.nombre || m.codigo)));

  // ---- 2 · Filamento por color ----
  const contColores = h('div', { class: 'lista-tarjetas', id: 'rf-colores' });
  function pintarColores() {
    poner(contColores, estado.colores.map((c, i) => {
      const total = h('input', { id: `rf-t${i}`, type: 'text', inputmode: 'decimal', value: gramos(c.totalCg), disabled: ro });
      const pieza = h('input', { id: `rf-p${i}`, type: 'text', inputmode: 'decimal', value: gramos(c.piezaCg), disabled: ro });
      const nombre = h('input', { id: `rf-c${i}`, type: 'text', value: c.color, placeholder: estado.colores.length > 1 ? ['Fondo', 'Letras', 'Detalle', 'Borde'][i] || 'Opcional' : 'Cualquiera', disabled: ro });
      const sw = h('span', { class: 'muestra', 'aria-hidden': 'true' });
      const resto = h('b', { id: `rf-r${i}` });
      const actualizar = () => {
        c.color = nombre.value.trim();
        const hex = colorSugerido(c.color); sw.className = hex ? 'muestra' : 'muestra sin-color'; sw.style.background = hex || '';
        try { c.totalCg = leerG(total.value); c.piezaCg = leerG(pieza.value); resto.style.color = ''; resto.textContent = c.totalCg ? formatGrams(desdeSlicer({ totalCg: c.totalCg, piezaCg: c.piezaCg ?? 0 }).soporteCg) : '—'; } catch (e) { resto.textContent = e.message; resto.style.color = 'var(--error)'; }
        programar();
      };
      for (const el of [total, pieza, nombre]) el.addEventListener('input', actualizar);
      queueMicrotask(actualizar);
      return h('div', { class: 'tarjeta', style: 'margin:0;display:flex;flex-direction:column;gap:10px' },
        h('div', { class: 'fila' }, sw, h('div', { style: 'flex:1;min-width:0' }, h('label', { for: nombre.id, class: 'chico suave' }, estado.colores.length > 1 ? `Color ${i + 1} (nombre, opcional)` : 'Color (opcional: se elige al cotizar)'), nombre),
          !ro && estado.colores.length > 1 ? h('button', { type: 'button', 'aria-label': `Quitar color ${i + 1}`, onclick: () => { estado.colores.splice(i, 1); pintarColores(); } }, '✕') : null),
        h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' },
          h('div', { class: 'campo' }, h('label', { for: total.id }, 'Total (g)'), total), h('div', { class: 'campo' }, h('label', { for: pieza.id }, 'Pieza (g)'), pieza)),
        h('div', { class: 'calculado' }, h('span', { class: 'suave' }, 'Torre + descargado'), resto));
    }));
  }

  // ---- 3 · Extras (insumos y otros costos) ----
  const contLineas = h('div', { id: 'rf-lineas' });
  function pintarLineas() {
    poner(contLineas, h('div', { class: 'lista-enlaces' },
      estado.lineas.map((l, i) => h('div', { class: 'entre', style: 'padding:12px 14px;border-bottom:1px solid var(--borde)' },
        h('div', null, h('div', { style: 'font-weight:600' }, l.descripcion), h('div', { class: 'chico suave' }, `${String(l.cantidadMilli / 1000).replace('.', ',')} ${l.unidad || 'u'} ${l.aplicaA === 'pieza' ? 'por pieza' : 'por trabajo'}${l.supplyId ? ' · descuenta del inventario' : ''}`)),
        h('div', { class: 'fila' }, h('span', null, formatARS(Math.round(l.costoUnitarioCentavos * l.cantidadMilli / 1000))),
          ro ? null : h('button', { type: 'button', 'aria-label': `Quitar ${l.descripcion}`, onclick: () => { estado.lineas.splice(i, 1); pintarLineas(); programar(); } }, '✕')))),
      ro ? null : h('button', { type: 'button', id: 'rf-agregar-extra', style: 'color:var(--primario);font-weight:600;justify-content:flex-start', onclick: agregarExtra }, '+ Insumo o costo (imán, argolla, pintura, caja…)')));
  }
  async function agregarExtra() {
    const v = await dialogoForm({ titulo: 'Agregar insumo o costo', textoOk: 'Agregar', campos: [
      campoInsumo(insumos, ''),
      { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: 'insumo', opciones: [['insumo', 'Insumo'], ['postprocesado', 'Postprocesado'], ['otro', 'Otro costo']] },
      { nombre: 'descripcion', etiqueta: 'Descripción', obligatorio: true }, { nombre: 'cantidad', etiqueta: 'Cantidad', valor: '1', inputmode: 'decimal', obligatorio: true }, { nombre: 'unidad', etiqueta: 'Unidad', valor: 'u' },
      { nombre: 'costo', etiqueta: 'Costo por unidad ($)', inputmode: 'decimal', obligatorio: true }, { nombre: 'aplicaA', etiqueta: 'Se aplica', tipo: 'select', valor: 'pieza', opciones: [['pieza', 'Por cada pieza'], ['trabajo', 'Una vez por trabajo']] }],
      validar: (x) => { try { const n = Number(String(x.cantidad).replace(',', '.')); if (!(n > 0)) return ['La cantidad debe ser mayor que cero.']; parseAmountToCents(x.costo); return []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    estado.lineas.push({ tipo: v.tipo, descripcion: v.descripcion.trim(), supplyId: v.supplyId || null, cantidadMilli: Math.round(Number(String(v.cantidad).replace(',', '.')) * 1000), unidad: v.unidad || 'u', costoUnitarioCentavos: parseAmountToCents(v.costo), aplicaA: v.aplicaA });
    pintarLineas(); programar();
  }

  // ---- Costo en vivo ----
  const cifras = h('div', { class: 'cifras', id: 'rf-cifras', 'aria-live': 'polite', style: 'margin-bottom:14px' });
  const desglose = h('div', { id: 'rf-desglose' });
  function leerFicha() {
    const n = parseInt(piezas.value, 10);
    if (!(n > 0)) throw new Error('Piezas por placa: un entero de 1 o más.');
    const minutos = tiempo.value === '' ? null : Number(tiempo.value);
    if (!(minutos > 0)) throw new Error('Cargá el tiempo por placa.');
    if (estado.colores.some((c) => !c.totalCg)) throw new Error('Cargá el Total de cada color.');
    return { materialTipo: material.value, piezasPorPlaca: n, minImpresionPlaca: minutos, machineId: selMaq.value || null, colores: estado.colores };
  }
  let temporizador = null; let turno = 0;
  function programar() { clearTimeout(temporizador); temporizador = setTimeout(calcular, 250); }
  async function calcular() {
    const mio = ++turno;
    const celda = (et, va, cls) => h('div', { class: cls || null }, h('div', { class: 'et' }, et), h('div', { class: 'va' }, va));
    try {
      const v = versionDesdeFicha(leerFicha());
      const maq = maquinas.find((m) => m.id === v.machineId);
      const ref = await app.presupuestos.referenciaPorTexto(v.materialTipo, v.tipoImpresion === 'unico' ? v.color : '');
      const entrada = { cantidad: v.piezasPorPlaca, piezasPorPlaca: v.piezasPorPlaca, gramosPlacaCg: v.tipoImpresion === 'multicolor' ? v.colores.reduce((a, c) => a + c.gramosCg, 0) : v.gramosPlacaCg,
        gramosSoporteCg: v.tipoImpresion === 'multicolor' ? v.colores.reduce((a, c) => a + c.soporteCg, 0) : v.gramosSoporteCg, mermaPct: actual?.vigente?.mermaPct ?? null,
        minImpresionPlaca: v.minImpresionPlaca, minPreparacion: actual?.vigente?.minPreparacion ?? 0, minManualUnidad: actual?.vigente?.minManualUnidad ?? 0,
        potenciaW: actual?.vigente?.potenciaW ?? maq?.potenciaW ?? null, usoMaquinaHoraCentavos: actual?.vigente?.usoMaquinaHoraCentavos ?? maq?.costoHora?.centavos ?? null,
        materialTipo: v.materialTipo, color: v.color || '', machineId: v.machineId, materialRef: ref, lineas: estado.lineas, indirectos: [] };
      const r = await app.presupuestos.previsualizarItem({ descripcion: producto.nombre, productId: null, entrada, precio: precioPorDefecto(settings) });
      if (mio !== turno) return;
      poner(cifras, celda('Costo c/u', formatARS(r.costo.unitarioCentavos)), celda('Sugerido', formatARS(r.linea.sugeridoCentavos), 'destacado'),
        celda('Tu precio', producto.precioComercialCentavos == null ? '—' : formatARS(producto.precioComercialCentavos)));
      const d = r.costo.desglose;
      const fila = (et, va) => h('div', { class: 'entre chico' }, h('span', { class: 'suave' }, et), h('span', null, formatARS(va)));
      poner(desglose, h('div', { style: 'display:flex;flex-direction:column;gap:6px' },
        h('div', { class: 'chico suave' }, `Para ${v.piezasPorPlaca} pieza${v.piezasPorPlaca === 1 ? '' : 's'} (una placa) · ${formatGrams(r.costo.gramosTotalesCg)}`),
        fila('Filamento + soportes + merma', d.filamento + d.soportes + d.merma), fila('Luz y máquina', d.electricidad + d.usoMaquina), fila('Mano de obra y preparación', d.manoObra + d.preparacion),
        fila('Extras', d.insumos + d.postprocesado), h('div', { class: 'entre' }, h('b', null, 'Costo por pieza'), h('b', null, formatARS(r.costo.unitarioCentavos))),
        r.costo.avisos.length ? h('ul', { class: 'lista-avisos chico' }, r.costo.avisos.map((a) => h('li', null, a))) : null,
        actual ? h('a', { href: `#/recetas/${actual.id}`, class: 'chico' }, 'Opciones avanzadas (merma, preparación, trabajo manual, potencia…)') : null));
    } catch (e) {
      if (mio !== turno) return;
      poner(cifras, celda('Costo c/u', '—'), celda('Sugerido', '—', 'destacado'), celda('Tu precio', producto.precioComercialCentavos == null ? '—' : formatARS(producto.precioComercialCentavos)));
      poner(desglose, h('p', { class: 'chico suave' }, mensajeDeError(e)));
    }
  }
  for (const el of [piezas, tiempo, material, selMaq]) { el.addEventListener('input', programar); el.addEventListener('change', programar); }

  const errores = h('div', { 'aria-live': 'assertive' });
  async function guardar(ev) {
    ev.preventDefault(); poner(errores, null);
    try {
      const cambios = versionDesdeFicha(leerFicha());
      if (!actual) {
        const { receta } = await app.escribir(() => app.recetas.crear(producto.id, { nombre: estado.nombre }, cambios, clave));
        if (estado.lineas.length) await app.escribir(() => app.recetas.guardarDesdeFicha(receta.id, { cambios, lineas: estado.lineas }, `${clave}:lineas`));
        toast('Receta guardada.', 'ok'); refrescar(receta.id); return;
      }
      const r = await app.escribir(() => app.recetas.guardarDesdeFicha(actual.id, { cambios, lineas: estado.lineas }, clave));
      toast(r.nueva ? 'Receta guardada como versión nueva: lo ya cotizado no cambia.' : 'Receta guardada.', 'ok'); refrescar(actual.id);
    } catch (e) { poner(errores, h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  }

  const seccion = (titulo, ...hijos) => h('section', { style: 'margin-bottom:16px' }, h('h2', { class: 'titulo-seccion' }, titulo), ...hijos);
  poner(cont, h('form', { onsubmit: guardar, novalidate: true, id: 'form-receta' },
    chips, cifras,
    seccion('1 · Cómo sale de la impresora',
      h('div', { class: 'rejilla', style: 'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px' },
        h('div', { class: 'campo' }, h('label', { for: 'rf-ppp' }, 'Piezas por placa'), piezas), h('div', { class: 'campo' }, h('label', { for: 'rf-material' }, 'Material'), material)),
      h('div', { class: 'campo', style: 'margin-top:10px' }, h('label', { for: 'rf-min' }, 'Tiempo por placa'), tiempo),
      h('datalist', { id: 'rf-materiales' }, (TIPOS_MATERIAL_RECETA || ['PLA', 'PETG', 'ABS', 'TPU']).map((t) => h('option', { value: t })))),
    seccion('2 · Filamento por placa (copiá del slicer)', contColores,
      ro ? null : h('button', { type: 'button', id: 'rf-agregar-color', class: 'secundario', style: 'border-style:dashed;margin-top:10px', onclick: () => { estado.colores.push({ color: '', totalCg: null, piezaCg: null }); pintarColores(); } }, '+ Agregar color')),
    seccion('3 · Extras (opcional)', contLineas),
    h('div', { class: 'campo', style: 'margin-bottom:14px' }, h('label', { for: 'rf-maquina' }, 'Impresora'), selMaq),
    h('details', { class: 'detalle', style: 'margin-bottom:14px' }, h('summary', null, 'Ver cómo se calcula el costo'), desglose),
    usada ? h('p', { class: 'aviso-linea aviso chico' }, 'Esta receta ya se usó en presupuestos o trabajos. Si la cambiás se guarda como una versión nueva: lo ya cotizado no cambia.') : null,
    errores,
    ro ? null : h('button', { type: 'submit', class: 'primario', id: 'rf-guardar', style: 'width:100%;min-height:54px;font-size:1.05rem' }, actual ? 'Guardar receta' : 'Crear receta')));
  pintarColores(); pintarLineas(); programar();
}
