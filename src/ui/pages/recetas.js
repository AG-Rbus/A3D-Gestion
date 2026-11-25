// Pantalla Recetas: lista, alta, ficha con versiones, líneas de costo y costo unitario estimado.
// Rutas: #/recetas, #/recetas/nueva[/<productId>], #/recetas/<id>[/<versionId>]

import { marcarAvanzado } from '../modo.js';
import { campoInsumo } from '../componentes/lineaInsumo.js';
import { costoHoraMaquina } from '../../domain/machineRules.js';
import { campoDuracion } from '../componentes/duracion.js';
import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';
import { crearTabla } from '../componentes/tabla.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, centsToInputString, formatARS, parseGramsToCg, formatGrams } from '../../domain/money.js';
import { versionVacia, lineaVacia, TIPOS_LINEA, coloresDeVersion } from '../../domain/recipeRules.js';
import { newId } from '../../domain/hash.js';

const ETQ_TIPO = { insumo: 'Insumo', postprocesado: 'Postprocesado', otro: 'Otro costo' };
const ETQ_APLICA = { pieza: 'Por pieza', trabajo: 'Por trabajo' };

export default async function recetas(app, cont, { partes = [] } = {}) {
  const [sub, extra] = partes;
  if (!sub) return lista(app, cont);
  if (sub === 'nueva') return nueva(app, cont, extra || null);
  return ficha(app, cont, sub, extra || null);
}

// ---------------------------------------------------------------- Lista
async function lista(app, cont) {
  const todas = await app.recetas.listar();
  const hayDesc = todas.some((r) => r.estado === 'descontinuada');
  let verDesc = false; try { verDesc = sessionStorage.getItem('recetas.verDescontinuadas') === '1'; } catch { /* sin almacenamiento */ }
  const filas = verDesc ? todas : todas.filter((r) => r.estado !== 'descontinuada');
  // Costo estimado por unidad de la versión vigente (una placa completa dividida por las piezas que entran).
  await Promise.all(filas.map(async (f) => {
    f.costoUnitario = null;
    if (!f.vigente) return;
    try { const r = await app.recetas.estimarCosto(f.vigente.id, f.vigente.piezasPorPlaca || 1); f.costoUnitario = Math.round(r.totalCentavos / (f.vigente.piezasPorPlaca || 1)); } catch { /* receta incompleta: sin costo */ }
  }));
  const puede = app.sync.canEdit();
  const vacio = h('section', { class: 'tarjeta vacio' },
    h('h2', null, 'Todavía no cargaste recetas'),
    h('p', null, 'Una receta es la ficha de fabricación de un producto: cuánto filamento usa, cuánto tarda en imprimirse, cuántas piezas entran por placa y qué insumos lleva. Cada cambio importante genera una versión nueva, así los costos de trabajos pasados no se alteran.'),
    puede ? h('p', null, h('a', { class: 'boton primario', href: '#/recetas/nueva' }, 'Crear la primera receta')) : h('p', { class: 'meta' }, 'Esta PC está en solo lectura.'));
  const tabla = crearTabla({
    etiqueta: 'recetas', filas, vacio, ordenInicial: 'nombre',
    textoBusqueda: (f) => `${f.nombre} ${f.producto.code} ${f.producto.nombre}`,
    columnas: [
      { clave: 'nombre', titulo: 'Receta', render: (f) => [h('a', { href: `#/recetas/${f.id}` }, f.nombre), f.estado === 'descontinuada' ? h('span', { class: 'meta' }, ' · Descontinuada') : null] },
      { clave: 'producto', titulo: 'Producto', valor: (f) => f.producto.nombre, render: (f) => `${f.producto.code} · ${f.producto.nombre}` },
      { clave: 'material', titulo: 'Material', valor: (f) => f.vigente?.materialTipo || '', render: (f) => (f.vigente?.tipoImpresion === 'multicolor' ? `${f.vigente.materialTipo || ''} · Multicolor (${f.vigente.colores.length})`.trim() : [f.vigente?.materialTipo, f.vigente?.color].filter(Boolean).join(' ')) || '—' },
      { clave: 'gramos', titulo: 'Filamento por placa', num: true, valor: (f) => f.vigente?.gramosPlacaCg ?? 0, render: (f) => (f.vigente ? formatGrams(f.vigente.gramosPlacaCg) : '—') },
      { clave: 'piezas', titulo: 'Piezas por placa', num: true, valor: (f) => f.vigente?.piezasPorPlaca ?? 0, render: (f) => String(f.vigente?.piezasPorPlaca ?? '—') },
      { clave: 'costo', titulo: 'Costo estimado por unidad', num: true, valor: (f) => f.costoUnitario ?? 0, render: (f) => (f.costoUnitario == null ? '—' : formatARS(f.costoUnitario)) },
      { clave: 'version', titulo: 'Versión vigente', num: true, valor: (f) => f.vigente?.numero ?? 0, render: (f) => `v${f.vigente?.numero ?? '?'} de ${f.nVersiones}` }
    ]
  });
  poner(cont,
    filas.length || hayDesc ? h('div', { class: 'acciones barra-superior' }, puede ? h('a', { class: 'boton primario', href: '#/recetas/nueva' }, 'Nueva receta') : null,
      hayDesc ? h('label', { class: 'meta' }, h('input', { type: 'checkbox', id: 'ver-descontinuadas', checked: verDesc, onchange: (ev) => { try { sessionStorage.setItem('recetas.verDescontinuadas', ev.target.checked ? '1' : '0'); } catch { /* sin almacenamiento */ } lista(app, cont); } }), ' Mostrar descontinuadas') : null) : null,
    h('div', { class: filas.length ? 'tarjeta' : false }, tabla));
}

// ---------------------------------------------------------------- Formulario de versión (compartido por alta y ficha)
const decimal = (txt, nombre, { entero = false } = {}) => {
  const t = String(txt).trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`"${nombre}" no es un número válido.`);
  if (entero && !Number.isInteger(n)) throw new Error(`"${nombre}" debe ser un número entero.`);
  return n;
};
const gramosCg = (txt, nombre) => { const t = String(txt).trim(); if (t === '') return null; try { return parseGramsToCg(t); } catch { throw new Error(`"${nombre}" no es un número válido de gramos.`); } };

async function materialesConocidos(app) {
  const sp = (await app.store.getAll('spools')).filter((s) => !s.deletedAt);
  return { tipos: [...new Set(sp.map((s) => s.material).filter(Boolean))].sort(), colores: [...new Set(sp.map((s) => s.color).filter(Boolean))].sort() };
}

function formVersion(base, { ro, conocidos, maquinas = [], prefijo = 'ver', purgaStd = 0 }) {
  const campos = {};
  const g2 = (cg) => (cg == null ? '' : formatGrams(cg).replace(' g', ''));
  const ctl = (n, v, extra = {}) => { const el = h('input', { id: `${prefijo}-${n}`, type: 'text', value: v ?? '', disabled: ro, ...extra }); campos[n] = el; return el; };
  const dur = (n, v) => { const el = campoDuracion({ id: `${prefijo}-${n}`, valorMin: v, disabled: ro }); campos[n] = el; return el; };
  const area = (n, v) => { const el = h('textarea', { id: `${prefijo}-${n}`, value: v ?? '', disabled: ro }); campos[n] = el; return el; };
  const campo = (n, et, el, ayuda) => h('div', { class: 'campo' }, h('label', { for: `${prefijo}-${n}` }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  // --- Tipo de impresión: un solo color / multicolor (cantidad de colores y gramos por color)
  const esMulti0 = base.tipoImpresion === 'multicolor' && Array.isArray(base.colores) && base.colores.length >= 2;
  const selTipo = h('select', { id: `${prefijo}-tipoImpresion`, disabled: ro }, h('option', { value: 'unico', selected: !esMulti0 }, 'Un solo color'), h('option', { value: 'multicolor', selected: esMulti0 }, 'Multicolor'));
  campos.tipoImpresion = selTipo;
  const selCant = h('select', { id: `${prefijo}-cantColores`, disabled: ro }, [2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: n, selected: n === (esMulti0 ? base.colores.length : 2) }, String(n))));
  campos.cantColores = selCant;
  const filasColores = h('div', { class: 'rejilla', id: `${prefijo}-colores-filas` });
  const totalColores = h('p', { class: 'meta', id: `${prefijo}-total-colores`, 'aria-live': 'polite' });
  const entradasColor = []; // [{ nombre, gramos }]
  const pintarColores = () => {
    const n = Number(selCant.value);
    while (entradasColor.length < n) {
      const i = entradasColor.length; const previo = esMulti0 ? coloresDeVersion(base)[i] : null;
      entradasColor.push({
        nombre: h('input', { id: `${prefijo}-color-${i + 1}-nombre`, type: 'text', value: previo?.color ?? '', list: `${prefijo}-colores`, disabled: ro, placeholder: 'Opcional: ej. Negro' }),
        gramos: h('input', { id: `${prefijo}-color-${i + 1}-gramos`, type: 'text', value: previo ? g2(previo.gramosCg) : '', inputmode: 'decimal', disabled: ro }),
        soporte: h('input', { id: `${prefijo}-color-${i + 1}-soporte`, type: 'text', value: previo ? g2(previo.soporteCg) : (purgaStd ? String(purgaStd) : ''), inputmode: 'decimal', disabled: ro, placeholder: '0' })
      });
      entradasColor[i].gramos.addEventListener('input', sumar); entradasColor[i].soporte.addEventListener('input', sumar);
    }
    poner(filasColores, entradasColor.slice(0, n).map((e, i) => [
      h('div', { class: 'campo' }, h('label', { for: `${prefijo}-color-${i + 1}-gramos` }, `Color ${i + 1}: gramos de pieza por placa *`), e.gramos),
      h('div', { class: 'campo' }, h('label', { for: `${prefijo}-color-${i + 1}-soporte` }, `Color ${i + 1}: soportes y purga por placa (g)`), e.soporte),
      h('div', { class: 'campo' }, h('label', { for: `${prefijo}-color-${i + 1}-nombre` }, `Color ${i + 1}: nombre sugerido`), e.nombre)]));
    sumar();
  };
  function sumar() {
    const n = Number(selCant.value); let total = 0; let sop = 0; let ok = true;
    for (const e of entradasColor.slice(0, n)) { try { total += gramosCg(e.gramos.value, 'g') ?? 0; sop += gramosCg(e.soporte.value, 'g') ?? 0; } catch { ok = false; } }
    totalColores.textContent = ok ? `Por placa: ${formatGrams(total)} de pieza + ${formatGrams(sop)} de soportes y purga = ${formatGrams(total + sop)} (suma de los ${n} colores).` : 'Revisá los gramos de cada color.';
  }
  const bloqueMulti = h('div', { id: `${prefijo}-bloque-multi`, style: 'margin-top:12px' },
    h('p', { class: 'meta' }, 'Cargá, para cada color, los gramos de pieza y los de soportes/purga que indica el slicer por filamento. El color real (qué bobina) se elige al cerrar el trabajo; el nombre es solo una sugerencia.'),
    filasColores, totalColores);
  const aplicarTipo = () => {
    const multi = selTipo.value === 'multicolor';
    bloqueMulti.hidden = !multi; campoCantidad.hidden = !multi;
    if (campoGramos) campoGramos.hidden = multi; if (campoColor) campoColor.hidden = multi; if (campoSoporte) campoSoporte.hidden = multi;
    if (multi) pintarColores();
  };
  const campoCantidad = h('div', { class: 'campo' }, h('label', { for: `${prefijo}-cantColores` }, 'Cantidad de colores'), selCant);
  let campoGramos = null; let campoColor = null; let campoSoporte = null;
  const el = h('div', null,
    h('datalist', { id: `${prefijo}-tipos` }, conocidos.tipos.map((t) => h('option', { value: t }))),
    h('datalist', { id: `${prefijo}-colores` }, conocidos.colores.map((t) => h('option', { value: t }))),
    h('div', { class: 'rejilla' },
      campo('tipoImpresion', 'Tipo de impresión', selTipo, 'Multicolor: una pieza con varios colores, cada uno con sus gramos.'),
      campoCantidad,
      campo('materialTipo', 'Material', ctl('materialTipo', base.materialTipo, { list: `${prefijo}-tipos` }), 'Se usa para tomar el costo de las bobinas cargadas. Es el tipo (PLA, PETG…), no el color.'),
      campoColor = campo('color', 'Color', ctl('color', base.color, { list: `${prefijo}-colores` }), 'Vacío = cualquiera: la bobina se elige al producir.'),
      campoGramos = campo('gramos', 'Filamento por placa (g) *', ctl('gramos', g2(base.gramosPlacaCg), { inputmode: 'decimal' })),
      campoSoporte = campo('soporte', 'Soportes y purga por placa (g)', ctl('soporte', g2(base.gramosSoporteCg), { inputmode: 'decimal' })),
      campo('merma', 'Merma (%)', ctl('merma', base.mermaPct ?? '', { inputmode: 'decimal' }), 'Vacío = usar la de Configuración.'),
      campo('piezas', 'Piezas por placa *', ctl('piezas', base.piezasPorPlaca, { inputmode: 'numeric' })),
      campo('tImp', 'Impresión por placa *', dur('tImp', base.minImpresionPlaca ?? null), 'En minutos u horas (ej. 1,5 h o 1:30). Se guarda en minutos.'),
      campo('tPrep', 'Preparación por trabajo', dur('tPrep', base.minPreparacion ?? 0), 'Se paga una vez por trabajo.'),
      campo('tMan', 'Trabajo manual por unidad', dur('tMan', base.minManualUnidad ?? 0), 'Postprocesado, armado, empaque.'),
      campo('potencia', 'Potencia de la impresora (W)', ctl('potencia', base.potenciaW ?? '', { inputmode: 'numeric' }), 'Para estimar la electricidad.'),
      campo('usoHora', 'Tarifa de uso de máquina ($/h)', ctl('usoHora', base.usoMaquinaHoraCentavos == null ? '' : centsToInputString(base.usoMaquinaHoraCentavos), { inputmode: 'decimal' }), 'Desgaste y mantenimiento; opcional.'),
      campo('maquina', 'Impresora', (() => { const sel = h('select', { id: `${prefijo}-maquina`, disabled: ro }, h('option', { value: '' }, '— sin asignar —'), maquinas.map((m) => h('option', { value: m.id, selected: m.id === base.machineId }, `${m.codigo} · ${m.nombre}`))); campos.maquina = sel;
        sel.addEventListener('change', () => {
          const m = maquinas.find((x) => x.id === sel.value); const aviso = document.getElementById(`${prefijo}-maquina-aviso`);
          if (!m) { if (aviso) aviso.textContent = ''; return; }
          const hora = costoHoraMaquina(m); const falta = [];
          if (m.potenciaW != null) campos.potencia.value = m.potenciaW; else falta.push('potencia');
          if (hora.origen !== 'sin_datos') campos.usoHora.value = centsToInputString(hora.centavos); else falta.push('desgaste/uso');
          if (aviso) aviso.textContent = `Tomado de ${m.codigo}${falta.length ? `; no tiene cargado: ${falta.join(' ni ')}` : ''}. Podés corregirlo para esta receta.`;
        });
        return sel; })(), 'Al elegirla se copian la potencia y el desgaste/uso desde Máquinas (quedan editables).'),
      h('span', { class: 'ayuda', id: `${prefijo}-maquina-aviso`, 'aria-live': 'polite' }),
      campo('impresora', 'Impresora recomendada (texto)', ctl('impresora', base.impresoraRecomendada))),
    bloqueMulti,
    h('div', { class: 'rejilla', style: 'margin-top:12px' },
      h('div', { class: 'campo ancho' }, h('label', { for: `${prefijo}-parametros` }, 'Parámetros de impresión'), area('parametros', base.parametros)),
      h('div', { class: 'campo ancho' }, h('label', { for: `${prefijo}-notas` }, 'Notas'), area('notas', base.notas))));

  selTipo.addEventListener('change', aplicarTipo); selCant.addEventListener('change', pintarColores);
  aplicarTipo();

  function leer() {
    const problemas = [];
    const t = (fn) => { try { return fn(); } catch (e) { problemas.push(e.message); return null; } };
    const multi = selTipo.value === 'multicolor';
    const colores = multi ? entradasColor.slice(0, Number(selCant.value)).map((e, i) => ({ color: e.nombre.value, gramosCg: t(() => gramosCg(e.gramos.value, `Color ${i + 1}`)), soporteCg: t(() => gramosCg(e.soporte.value, `Soportes del color ${i + 1}`)) ?? 0 })) : [];
    if (multi) colores.forEach((c, i) => { if (c.gramosCg == null) problemas.push(`Cargá los gramos del color ${i + 1}.`); });
    const datos = {
      tipoImpresion: multi ? 'multicolor' : 'unico', colores,
      materialTipo: campos.materialTipo.value, color: multi ? '' : campos.color.value,
      gramosPlacaCg: multi ? colores.reduce((a, c) => a + (c.gramosCg || 0), 0) : t(() => gramosCg(campos.gramos.value, 'Filamento por placa')),
      gramosSoporteCg: multi ? colores.reduce((a, c) => a + (c.soporteCg || 0), 0) : (t(() => gramosCg(campos.soporte.value, 'Soportes y purga')) ?? 0),
      mermaPct: t(() => decimal(campos.merma.value, 'Merma')),
      piezasPorPlaca: t(() => decimal(campos.piezas.value, 'Piezas por placa', { entero: true })),
      minImpresionPlaca: t(() => decimal(campos.tImp.value, 'Impresión por placa', { entero: true })),
      minPreparacion: t(() => decimal(campos.tPrep.value, 'Preparación', { entero: true })) ?? 0,
      minManualUnidad: t(() => decimal(campos.tMan.value, 'Trabajo manual', { entero: true })) ?? 0,
      potenciaW: t(() => decimal(campos.potencia.value, 'Potencia', { entero: true })),
      usoMaquinaHoraCentavos: t(() => (campos.usoHora.value.trim() === '' ? null : parseAmountToCents(campos.usoHora.value))),
      machineId: campos.maquina.value || null, impresoraRecomendada: campos.impresora.value, parametros: campos.parametros.value, notas: campos.notas.value
    };
    return { datos, problemas };
  }
  marcarAvanzado(el, ['#'+prefijo+'-merma', '#'+prefijo+'-tPrep', '#'+prefijo+'-potencia', '#'+prefijo+'-usoHora', '#'+prefijo+'-maquina', '#'+prefijo+'-impresora', '#'+prefijo+'-parametros']);
  return { el, leer };
}

// ---------------------------------------------------------------- Alta
async function nueva(app, cont, productIdInicial) {
  const [productos, conocidos] = await Promise.all([app.productos.listar(), materialesConocidos(app)]);
  const activos = productos.filter((p) => p.estado !== 'discontinuado').sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  if (!activos.length) {
    poner(cont, h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Primero necesitás un producto'),
      h('p', null, 'Cada receta pertenece a un producto.'), h('p', null, h('a', { class: 'boton primario', href: '#/productos/nuevo' }, 'Crear un producto'))));
    return;
  }
  const claveForm = newId();
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const selProd = h('select', { id: 'rec-producto' }, activos.map((p) => h('option', { value: p.id, selected: p.id === productIdInicial }, `${p.code} · ${p.nombre}`)));
  const selVar = h('select', { id: 'rec-variante' }, h('option', { value: '' }, 'Todas las variantes'));
  const nombre = h('input', { id: 'rec-nombre', type: 'text', value: 'Estándar' });
  const cargarVariantes = async () => {
    const { variantes } = await app.productos.obtener(selProd.value);
    const { describirVariante } = await import('../../domain/productRules.js');
    poner(selVar, h('option', { value: '' }, 'Todas las variantes'), variantes.map((v) => h('option', { value: v.id }, describirVariante(v))));
  };
  selProd.addEventListener('change', cargarVariantes);
  await cargarVariantes();
  const fv = formVersion({ ...versionVacia(), piezasPorPlaca: 1, gramosSoporteCg: 0 }, { ro: false, conocidos, maquinas: await app.maquinas.listar(), purgaStd: (await app.settings.get()).produccion?.purgaPorColorG || 0 });

  async function guardar(ev) {
    ev.preventDefault();
    const { datos, problemas } = fv.leer();
    if (problemas.length) { mostrar(problemas); return; }
    try {
      const { receta } = await app.escribir(() => app.recetas.crear(selProd.value, { nombre: nombre.value, variantId: selVar.value || null }, datos, claveForm));
      toast('Receta creada.', 'ok');
      location.hash = `#/recetas/${receta.id}`;
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  poner(cont, h('form', { onsubmit: guardar, novalidate: true },
    h('section', { class: 'tarjeta' }, h('h2', null, 'Nueva receta'),
      h('div', { class: 'rejilla' },
        h('div', { class: 'campo' }, h('label', { for: 'rec-producto' }, 'Producto *'), selProd),
        h('div', { class: 'campo' }, h('label', { for: 'rec-variante' }, 'Variante'), selVar),
        h('div', { class: 'campo' }, h('label', { for: 'rec-nombre' }, 'Nombre de la receta *'), nombre))),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Versión 1'), fv.el),
    errores,
    h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, 'Crear receta'), h('a', { class: 'boton', href: '#/recetas' }, 'Cancelar'))));
}

// ---------------------------------------------------------------- Ficha
async function ficha(app, cont, id, versionId) {
  let det;
  try { det = await app.recetas.obtener(id); } catch (e) {
    poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/recetas' }, 'Volver a la lista'))));
    return;
  }
  const { receta, producto, versiones } = det;
  const ver = versiones.find((v) => v.id === versionId) || versiones.find((v) => v.id === receta.versionVigenteId) || versiones[versiones.length - 1];
  const ro = !app.sync.canEdit();
  const editable = !ro && !ver.usada;
  const lineas = det.lineas[ver.id] || [];
  const conocidos = await materialesConocidos(app);
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const volver = (vid = ver.id) => ficha(app, cont, id, vid);
  const accion = async (fn, ok, despues) => { try { const r = await app.escribir(fn); toast(ok, 'ok'); await (despues ? despues(r) : volver()); } catch (e) { toast(mensajeDeError(e), 'error'); } };

  const selVersion = h('select', { id: 'rec-version', 'aria-label': 'Versión', onchange: (e) => { location.hash = `#/recetas/${id}/${e.target.value}`; } },
    versiones.map((v) => h('option', { value: v.id, selected: v.id === ver.id }, `Versión ${v.numero}${v.id === receta.versionVigenteId ? ' (vigente)' : ''}${v.usada ? ' · usada' : ''}`)));

  const fv = formVersion(ver, { ro: !editable, conocidos, maquinas: await app.maquinas.listar() });
  async function guardarVersion(ev) {
    ev.preventDefault();
    const { datos, problemas } = fv.leer();
    if (problemas.length) { mostrar(problemas); return; }
    try { await app.escribir(() => app.recetas.actualizarVersion(ver.id, datos)); toast('Versión guardada.', 'ok'); await volver(); } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  // Líneas
  const formLinea = async (l = null) => {
    const insumos = await app.stock.listarInsumos();
    const v = await dialogoForm({ titulo: l ? 'Editar línea' : 'Agregar línea de costo', textoOk: l ? 'Guardar' : 'Agregar',
      texto: 'Insumos, postprocesado u otros costos (tornillos, imanes, pintura, caja…).',
      campos: [
        { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: l?.tipo || 'insumo', opciones: TIPOS_LINEA.map((t) => [t, ETQ_TIPO[t]]) },
        campoInsumo(insumos, l?.supplyId || ''),
        { nombre: 'descripcion', etiqueta: 'Descripción', valor: l?.descripcion || '', obligatorio: true },
        { nombre: 'cantidad', etiqueta: 'Cantidad', valor: l ? String(l.cantidadMilli / 1000).replace('.', ',') : '1', inputmode: 'decimal', obligatorio: true },
        { nombre: 'unidad', etiqueta: 'Unidad', valor: l?.unidad || 'u' },
        { nombre: 'costo', etiqueta: 'Costo por unidad ($)', valor: l ? centsToInputString(l.costoUnitarioCentavos) : '', inputmode: 'decimal', obligatorio: true },
        { nombre: 'aplicaA', etiqueta: 'Se aplica', tipo: 'select', valor: l?.aplicaA || 'pieza', opciones: [['pieza', 'Por cada pieza'], ['trabajo', 'Una vez por trabajo']] }],
      validar: (x) => { try { const c = decimal(x.cantidad, 'Cantidad'); parseAmountToCents(x.costo); return c > 0 ? [] : ['La cantidad debe ser mayor que cero.']; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const datos = { tipo: v.tipo, supplyId: v.tipo === 'insumo' && v.supplyId ? v.supplyId : null, descripcion: v.descripcion, cantidadMilli: Math.round(decimal(v.cantidad, 'Cantidad') * 1000), unidad: v.unidad, costoUnitarioCentavos: parseAmountToCents(v.costo), aplicaA: v.aplicaA };
    await accion(() => (l ? app.recetas.actualizarLinea(l.id, datos) : app.recetas.agregarLinea(ver.id, datos)), l ? 'Línea guardada.' : 'Línea agregada.');
  };

  const tablaLineas = lineas.length
    ? h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'líneas de costo' },
      h('thead', null, h('tr', null, ['Tipo', 'Descripción', 'Cantidad', 'Costo unitario', 'Se aplica', ''].map((t, i) => h('th', { scope: 'col', class: [2, 3].includes(i) ? 'num' : false }, t)))),
      h('tbody', null, lineas.map((l) => h('tr', null,
        h('td', null, ETQ_TIPO[l.tipo]), h('td', null, l.descripcion, l.supplyId ? h('span', { class: 'estado ok', title: 'Se descuenta del stock del insumo al cerrar un trabajo' }, 'descuenta stock') : null),
        h('td', { class: 'num' }, `${String(l.cantidadMilli / 1000).replace('.', ',')} ${l.unidad || ''}`.trim()), h('td', { class: 'num' }, formatARS(l.costoUnitarioCentavos)),
        h('td', null, ETQ_APLICA[l.aplicaA]),
        h('td', null, editable ? h('span', { class: 'acciones' },
          h('button', { type: 'button', onclick: () => formLinea(l) }, 'Editar'),
          h('button', { type: 'button', onclick: async () => { if (await confirmar({ titulo: 'Quitar línea', mensaje: `¿Quitar "${l.descripcion}" de la versión ${ver.numero}?`, textoOk: 'Quitar', peligro: true })) await accion(() => app.recetas.eliminarLinea(l.id), 'Línea quitada.'); } }, 'Quitar')) : null))))))
    : h('p', { class: 'meta' }, 'Esta versión no tiene insumos ni otros costos.');

  // Costo estimado
  const cantidad = h('input', { id: 'est-cantidad', type: 'text', inputmode: 'numeric', value: String(ver.piezasPorPlaca), 'aria-label': 'Cantidad de piezas' });
  const resultado = h('div', { 'aria-live': 'polite' });
  async function estimar() {
    try {
      const q = decimal(cantidad.value, 'Cantidad', { entero: true });
      if (!q || q < 1) throw new Error('Indicá una cantidad de 1 o más.');
      const r = await app.recetas.estimarCosto(ver.id, q);
      const fila = (t, v) => h('tr', null, h('td', null, t), h('td', { class: 'num' }, formatARS(v)));
      const d = r.desglose;
      poner(resultado,
        h('p', null, `${r.placas} placa${r.placas === 1 ? '' : 's'} · ${formatGrams(r.gramosTotalesCg)} de material · ${Math.floor(r.minutosImpresion / 60)} h ${r.minutosImpresion % 60} min de impresión`),
        h('table', { class: 'tabla', 'aria-label': 'costo estimado' }, h('tbody', null,
          fila('Filamento', d.filamento), fila('Soportes y purga', d.soportes), fila('Merma', d.merma), fila('Electricidad', d.electricidad),
          fila('Uso de máquina', d.usoMaquina), fila('Mano de obra', d.manoObra), fila('Insumos y otros costos', d.insumos),
          h('tr', null, h('th', { scope: 'row' }, 'Costo total'), h('th', { class: 'num' }, formatARS(r.totalCentavos))),
          h('tr', null, h('th', { scope: 'row' }, 'Costo por unidad'), h('th', { class: 'num', id: 'est-unitario' }, formatARS(r.unitarioCentavos))))),
        r.avisos.length ? h('ul', { class: 'lista-avisos' }, r.avisos.map((a) => h('li', null, a))) : null,
        h('p', { class: 'meta' }, 'Es una estimación con el costo actual de las bobinas y las tarifas de Configuración. No incluye costos indirectos ni provisión por fallas; el presupuesto los calcula y congela su propio detalle.'));
    } catch (e) { poner(resultado, h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  }

  const vigente = ver.id === receta.versionVigenteId;
  poner(cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'meta' }, `${producto.code} · ${producto.nombre}`),
      h('h2', { style: 'margin:.2rem 0' }, receta.nombre),
      h('div', { class: 'acciones', style: 'align-items:center' },
        h('label', { for: 'rec-version', class: 'meta' }, 'Versión:'), selVersion,
        !vigente && !ro ? h('button', { type: 'button', onclick: () => accion(() => app.recetas.establecerVigente(id, ver.id), 'Ahora es la versión vigente.') }, 'Hacer vigente') : null,
        ro ? null : h('button', { type: 'button', onclick: () => accion(() => app.recetas.crearNuevaVersion(id, ver.id, newId()), 'Versión nueva creada.', (v) => volver(v.id)) }, `Nueva versión a partir de la ${ver.numero}`)),
      receta.estado === 'descontinuada' ? h('p', { class: 'lista-avisos', id: 'aviso-descontinuada' }, `Receta descontinuada${receta.motivoDescontinuada ? `: ${receta.motivoDescontinuada}` : ''}. No se ofrece para producir ni cotizar; el historial se conserva.`) : null,
      ver.usada ? h('p', { class: 'lista-avisos' }, `La versión ${ver.numero} ya se usó en trabajos, presupuestos o pedidos: no se puede modificar para no alterar costos históricos. Creá una versión nueva para hacer cambios.`) : null,
      h('div', { class: 'acciones' },
        ro ? null : h('button', { type: 'button', onclick: async () => {
          const v = await dialogoForm({ titulo: 'Renombrar receta', campos: [{ nombre: 'n', etiqueta: 'Nombre', valor: receta.nombre, obligatorio: true }], textoOk: 'Guardar' });
          if (v) await accion(() => app.recetas.renombrar(id, v.n), 'Receta renombrada.');
        } }, 'Renombrar'),
        ro || versiones.length < 2 || ver.usada ? null : h('button', { type: 'button', id: 'eliminar-version', class: 'peligro', onclick: async () => {
          if (await confirmar({ titulo: 'Eliminar versión', mensaje: `¿Eliminar la versión ${ver.numero} de "${receta.nombre}"? Nunca se usó, así que no se pierde historial.`, textoOk: 'Eliminar versión', peligro: true })) await accion(() => app.recetas.eliminarVersion(ver.id), `Versión ${ver.numero} eliminada.`, () => volver(null));
        } }, `Eliminar versión ${ver.numero}`),
        ro ? null : (receta.estado === 'descontinuada'
          ? h('button', { type: 'button', id: 'reactivar-receta', onclick: () => accion(() => app.recetas.reactivar(id), 'Receta reactivada.') }, 'Reactivar receta')
          : h('button', { type: 'button', id: 'descontinuar-receta', onclick: async () => {
            const v = await dialogoForm({ titulo: 'Descontinuar receta', textoOk: 'Descontinuar', texto: 'La receta deja de ofrecerse para producir y cotizar, pero conserva todo su historial: los trabajos, presupuestos, pedidos y estadísticas existentes no cambian. Podés reactivarla cuando quieras.', campos: [{ nombre: 'motivo', etiqueta: 'Motivo (opcional)' }] });
            if (v) await accion(() => app.recetas.descontinuar(id, v.motivo), 'Receta descontinuada.');
          } }, 'Descontinuar receta')),
        ro ? null : h('button', { type: 'button', onclick: () => accion(() => app.recetas.duplicar(id, newId()), 'Receta duplicada.', (r) => { location.hash = `#/recetas/${r.receta.id}`; }) }, 'Duplicar receta'),
        ro ? null : h('button', { type: 'button', class: 'peligro', onclick: async () => {
          if (await confirmar({ titulo: 'Eliminar receta', mensaje: `¿Eliminar "${receta.nombre}" con todas sus versiones?`, textoOk: 'Eliminar', peligro: true })) await accion(() => app.recetas.eliminar(id), 'Receta eliminada.', () => { location.hash = '#/recetas'; });
        } }, 'Eliminar receta'),
        h('a', { class: 'boton', href: '#/recetas' }, 'Volver'))),
    h('form', { onsubmit: guardarVersion, novalidate: true },
      h('section', { class: 'tarjeta' }, h('h2', null, `Datos de fabricación · versión ${ver.numero}`), fv.el,
        errores,
        editable ? h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, 'Guardar versión')) : null)),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Insumos, postprocesado y otros costos'), tablaLineas,
      editable ? h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => formLinea() }, 'Agregar línea')) : null),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Costo estimado'),
      h('div', { class: 'acciones', style: 'align-items:end' },
        h('div', { class: 'campo' }, h('label', { for: 'est-cantidad' }, 'Cantidad de piezas'), cantidad),
        h('button', { type: 'button', class: 'primario', onclick: estimar }, 'Calcular')),
      resultado));
}
