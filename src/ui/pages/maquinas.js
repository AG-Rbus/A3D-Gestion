// Pantalla Máquinas: lista, alta/edición, estado y registro de mantenimiento.
// Rutas: #/maquinas, #/maquinas/nueva, #/maquinas/<id>

import { icono } from '../iconos.js';
import { h, poner, toast, confirmar, mensajeDeError, fechaHora } from '../dom.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, centsToInputString, formatARS } from '../../domain/money.js';
import { ESTADOS_MAQUINA, TIPOS_MANTENIMIENTO, maquinaVacia } from '../../domain/machineRules.js';
import { newId } from '../../domain/hash.js';

const ETQ_ESTADO = { operativa: 'Operativa', mantenimiento: 'En mantenimiento', fuera_de_servicio: 'Fuera de servicio' };
const CLS_ESTADO = { operativa: 'ok', mantenimiento: 'aviso', fuera_de_servicio: 'error' };
const ETQ_MANT = { preventivo: 'Preventivo', correctivo: 'Correctivo', limpieza: 'Limpieza', calibracion: 'Calibración', reemplazo_pieza: 'Reemplazo de pieza', otro: 'Otro' };
const ORIGEN = { manual: 'tarifa manual', calculado: 'desgaste calculado', sin_datos: 'sin datos' };
export const horas = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;

export default async function maquinas(app, cont, { partes = [] } = {}) {
  const [sub] = partes;
  if (!sub) return lista(app, cont);
  return ficha(app, cont, sub === 'nueva' ? null : sub);
}

async function lista(app, cont) {
  const filas = await app.maquinas.listar();
  const puede = app.sync.canEdit();
  const vacio = h('section', { class: 'tarjeta vacio' },
    h('h2', null, 'Todavía no cargaste máquinas'),
    h('p', null, 'Cargá tus impresoras con su potencia y su costo de adquisición y vida útil. Con eso la app calcula el costo por hora de uso (desgaste) y lleva el control de horas y mantenimientos.'),
    puede ? h('p', null, h('a', { class: 'boton primario', href: '#/maquinas/nueva' }, 'Cargar la primera máquina')) : h('p', { class: 'meta' }, 'Esta PC está en solo lectura.'));
  if (!filas.length) { poner(cont, vacio); return; }
  const trabajos = await app.trabajos.listar();
  const color = { operativa: 'var(--ok)', mantenimiento: 'var(--aviso)', fuera_de_servicio: 'var(--error)' };
  const tarjeta = (m) => {
    const cerr = trabajos.filter((j) => j.machineId === m.id && j.estado === 'cerrado');
    const fallas = cerr.filter((j) => j.resultado && j.resultado !== 'ok').length;
    const ahora = trabajos.find((j) => j.machineId === m.id && j.estado === 'en_curso');
    const dato = (et, va) => h('div', null, h('div', { class: 'et' }, et), h('div', { class: 'va' }, va));
    return h('a', { class: 'tarjeta', href: `#/maquinas/${m.id}`, style: 'display:flex;flex-direction:column;gap:12px;margin:0;color:var(--texto);text-decoration:none' },
      h('div', { class: 'fila' }, h('div', { class: 'muestra', style: 'width:56px;height:56px;border-radius:16px;border:0;display:flex;align-items:center;justify-content:center;color:var(--primario)' }, icono('maquina', { tam: 30 })),
        h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 'chico suave' }, [m.codigo, m.marca].filter(Boolean).join(' · ')), h('div', { style: 'font-weight:700;font-size:1.1rem' }, m.nombre || m.modelo),
          h('div', { class: 'chico', style: `color:${color[m.estado]};display:flex;align-items:center;gap:6px` }, h('span', { style: `width:8px;height:8px;border-radius:4px;background:${color[m.estado]}` }), ETQ_ESTADO[m.estado], ahora ? ` · imprimiendo ${ahora.numero}` : ''))),
      h('div', { class: 'cifras' }, dato('Horas de uso', horas(m.minutosAcumulados)), dato('Potencia', m.potenciaW ? `${m.potenciaW} W` : '—'), dato('Fallas', cerr.length ? `${Math.round((fallas * 100) / cerr.length)} %` : '—')),
      h('div', { class: 'entre chico' }, h('span', { class: 'suave' }, 'Costo por hora'), h('b', null, m.costoHora.origen === 'sin_datos' ? 'sin datos' : formatARS(m.costoHora.centavos))));
  };
  poner(cont, puede ? h('a', { class: 'boton primario', href: '#/maquinas/nueva', style: 'display:inline-flex;margin-bottom:12px' }, '+ Nueva máquina') : null,
    h('div', { class: 'lista-tarjetas' }, filas.map(tarjeta)));
}

const entero = (t, n) => { const x = String(t).trim().replace(',', '.'); if (x === '') return null; const v = Number(x); if (!Number.isInteger(v)) throw new Error(`"${n}" debe ser un número entero.`); return v; };
const dinero = (t) => (String(t).trim() === '' ? null : parseAmountToCents(t));

async function ficha(app, cont, id) {
  let det = null;
  if (id) {
    try { det = await app.maquinas.obtener(id); } catch (e) {
      poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/maquinas' }, 'Volver a la lista'))));
      return;
    }
  }
  const base = det ? det.maquina : maquinaVacia();
  const ro = !app.sync.canEdit();
  const claveForm = newId();
  const campos = {};
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const ctl = (n, v, extra = {}) => { const el = h('input', { id: `maq-${n}`, type: 'text', value: v ?? '', disabled: ro, ...extra }); campos[n] = el; return el; };
  const campo = (n, et, el, ayuda) => h('div', { class: 'campo' }, h('label', { for: `maq-${n}` }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  const money = (c) => (c == null ? '' : centsToInputString(c));

  function leer() {
    const problemas = [];
    const t = (fn) => { try { return fn(); } catch (e) { problemas.push(e.message); return null; } };
    return { problemas, datos: {
      codigo: campos.codigo.value, nombre: campos.nombre.value, marca: campos.marca.value, modelo: campos.modelo.value, fechaAdquisicion: campos.fecha.value,
      costoAdquisicionCentavos: t(() => dinero(campos.costo.value)), vidaUtilHoras: t(() => entero(campos.vida.value, 'Vida útil')),
      mantenimientoHoraCentavos: t(() => dinero(campos.mant.value)) ?? 0, potenciaW: t(() => entero(campos.potencia.value, 'Potencia')),
      tarifaUsoHoraCentavos: t(() => dinero(campos.tarifa.value)),
      minutosIniciales: (t(() => entero(campos.previas.value, 'Horas previas')) ?? 0) * 60, observaciones: campos.obs.value
    } };
  }
  async function guardar(ev) {
    ev.preventDefault();
    const { datos, problemas } = leer();
    if (problemas.length) { mostrar(problemas); return; }
    try {
      if (id) { await app.escribir(() => app.maquinas.actualizar(id, datos)); toast('Máquina guardada.', 'ok'); await ficha(app, cont, id); }
      else { const m = await app.escribir(() => app.maquinas.crear(datos, claveForm)); toast(`Máquina ${m.codigo} creada.`, 'ok'); location.hash = `#/maquinas/${m.id}`; }
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  const form = h('form', { onsubmit: guardar, novalidate: true },
    h('section', { class: 'tarjeta' }, h('h2', null, id ? 'Datos de la máquina' : 'Nueva máquina'),
      h('div', { class: 'rejilla' },
        campo('codigo', 'Código', ctl('codigo', base.codigo, { placeholder: 'Automático si lo dejás vacío' })),
        campo('nombre', 'Nombre *', ctl('nombre', base.nombre)),
        campo('marca', 'Marca', ctl('marca', base.marca)), campo('modelo', 'Modelo', ctl('modelo', base.modelo)),
        campo('fecha', 'Fecha de adquisición', ctl('fecha', base.fechaAdquisicion, { placeholder: 'AAAA-MM-DD' })),
        campo('costo', 'Costo de adquisición ($)', ctl('costo', money(base.costoAdquisicionCentavos), { inputmode: 'decimal' })),
        campo('vida', 'Vida útil (horas)', ctl('vida', base.vidaUtilHoras ?? '', { inputmode: 'numeric' }), 'Horas de impresión estimadas hasta reemplazarla.'),
        campo('mant', 'Mantenimiento por hora ($)', ctl('mant', money(base.mantenimientoHoraCentavos), { inputmode: 'decimal' })),
        campo('potencia', 'Potencia (W)', ctl('potencia', base.potenciaW ?? '', { inputmode: 'numeric' }), 'Para estimar la electricidad.'),
        campo('tarifa', 'Tarifa de uso por hora ($)', ctl('tarifa', money(base.tarifaUsoHoraCentavos), { inputmode: 'decimal' }), 'Opcional. Si la cargás, REEMPLAZA el cálculo de desgaste (no se suman).'),
        campo('previas', 'Horas de uso previas', ctl('previas', Math.floor((base.minutosIniciales || 0) / 60), { inputmode: 'numeric' }), 'Si ya usaste la máquina antes de empezar a registrar.'),
        campo('obs', 'Observaciones', ctl('obs', base.observaciones)))),
    errores,
    h('div', { class: 'acciones' }, ro ? null : h('button', { type: 'submit', class: 'primario' }, id ? 'Guardar cambios' : 'Crear máquina'), h('a', { class: 'boton', href: '#/maquinas' }, 'Volver')));
  if (!id) { poner(cont, form); return; }

  const m = base;
  const refrescar = () => ficha(app, cont, id);
  const accion = async (fn, ok, despues) => { try { const r = await app.escribir(fn); toast(ok, 'ok'); await (despues ? despues(r) : refrescar()); } catch (e) { toast(mensajeDeError(e), 'error'); } };

  async function estado() {
    const v = await dialogoForm({ titulo: `Estado de ${m.codigo}`, textoOk: 'Cambiar',
      campos: [{ nombre: 'estado', etiqueta: 'Nuevo estado', tipo: 'select', valor: m.estado, opciones: ESTADOS_MAQUINA.map((e) => [e, ETQ_ESTADO[e]]) }, { nombre: 'motivo', etiqueta: 'Motivo (opcional)' }] });
    if (v) await accion(() => app.maquinas.cambiarEstado(id, v.estado, v.motivo), 'Estado actualizado.');
  }
  async function mantenimiento() {
    const hoy = new Date().toISOString().slice(0, 10);
    const v = await dialogoForm({ titulo: `Registrar mantenimiento · ${m.codigo}`, textoOk: 'Registrar',
      texto: 'Los registros no se modifican; si te equivocás, cargá uno nuevo que lo aclare.',
      campos: [
        { nombre: 'tipo', etiqueta: 'Tipo', tipo: 'select', valor: 'preventivo', opciones: TIPOS_MANTENIMIENTO.map((t) => [t, ETQ_MANT[t]]) },
        { nombre: 'fecha', etiqueta: 'Fecha', valor: hoy, obligatorio: true, ayuda: 'AAAA-MM-DD' },
        { nombre: 'descripcion', etiqueta: 'Qué se hizo', tipo: 'textarea', obligatorio: true },
        { nombre: 'costo', etiqueta: 'Costo ($, opcional)', inputmode: 'decimal' }],
      validar: (x) => { try { dinero(x.costo); return []; } catch (e) { return [e.message]; } } });
    if (v) await accion(() => app.maquinas.registrarMantenimiento(id, { tipo: v.tipo, fecha: v.fecha, descripcion: v.descripcion, costoCentavos: dinero(v.costo) ?? 0 }, newId()), 'Mantenimiento registrado.');
  }

  const tablaMant = det.mantenimientos.length
    ? h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'mantenimientos' },
      h('thead', null, h('tr', null, ['Fecha', 'Tipo', 'Detalle', 'Costo', 'Uso de la máquina'].map((t, i) => h('th', { scope: 'col', class: [3, 4].includes(i) ? 'num' : false }, t)))),
      h('tbody', null, det.mantenimientos.map((l) => h('tr', null, h('td', null, l.fecha), h('td', null, ETQ_MANT[l.tipo] || l.tipo), h('td', null, l.descripcion),
        h('td', { class: 'num' }, l.costoCentavos ? formatARS(l.costoCentavos) : '—'), h('td', { class: 'num' }, horas(l.minutosMaquinaAlMomento || 0)))))))
    : h('p', { class: 'meta' }, 'Todavía no hay mantenimientos registrados.');

  poner(cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'meta' }, `${m.codigo} · ${m.marca} ${m.modelo}`.trim()),
      h('h2', { style: 'margin:.2rem 0' }, m.nombre),
      h('p', null, h('span', { class: `estado ${CLS_ESTADO[m.estado]}` }, ETQ_ESTADO[m.estado]), ' ',
        h('span', { class: 'meta' }, `Uso acumulado: ${horas(m.minutosAcumulados)} · Costo por hora: ${m.costoHora.origen === 'sin_datos' ? 'sin datos' : `${formatARS(m.costoHora.centavos)} (${ORIGEN[m.costoHora.origen]})`}`)),
      h('div', { class: 'acciones' },
        ro ? null : h('button', { type: 'button', onclick: estado }, 'Cambiar estado'),
        ro ? null : h('button', { type: 'button', class: 'primario', onclick: mantenimiento }, 'Registrar mantenimiento'),
        ro ? null : h('button', { type: 'button', class: 'peligro', onclick: async () => {
          if (await confirmar({ titulo: 'Eliminar máquina', mensaje: `¿Eliminar ${m.codigo}? Solo se puede si no tiene trabajos ni mantenimientos.`, textoOk: 'Eliminar', peligro: true })) await accion(() => app.maquinas.eliminar(id), 'Máquina eliminada.', () => { location.hash = '#/maquinas'; });
        } }, 'Eliminar'))),
    form,
    h('section', { class: 'tarjeta' }, h('h2', null, 'Mantenimiento'), tablaMant));
}
