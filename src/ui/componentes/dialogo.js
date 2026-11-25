// Diálogo con formulario (accesible, <dialog>). Devuelve una promesa con los valores en texto o null si se cancela.

import { h } from '../dom.js';

/**
 * @param {object} o
 * @param {string} o.titulo
 * @param {string|string[]} [o.texto] párrafos informativos
 * @param {Array<{nombre:string,etiqueta:string,tipo?:'text'|'textarea'|'select',valor?:string,ayuda?:string,opciones?:Array<[string,string]>,inputmode?:string,obligatorio?:boolean,alCambiar?:(valor:string,refs:object)=>void}>} o.campos
 * @param {(valores:object)=>string[]|void} [o.validar] devuelve problemas para mostrar sin cerrar
 * @param {string} [o.textoOk]
 */
export function dialogoForm({ titulo, texto = [], campos, validar, textoOk = 'Aceptar', peligro = false }) {
  return new Promise((resolve) => {
    const refs = {};
    const errores = h('div', { 'aria-live': 'assertive' });
    const filas = campos.map((c, i) => {
      const idc = `dlg-${c.nombre}`;
      const el = c.tipo === 'textarea' ? h('textarea', { id: idc, value: c.valor ?? '' })
        : c.tipo === 'select' ? h('select', { id: idc }, (c.opciones || []).map(([v, t]) => h('option', { value: v, selected: v === c.valor }, t)))
          : h('input', { id: idc, type: 'text', value: c.valor ?? '', inputmode: c.inputmode || false, autocomplete: 'off' });
      refs[c.nombre] = el;
      if (c.alCambiar) el.addEventListener('change', () => c.alCambiar(el.value, refs));
      if (i === 0) setTimeout(() => el.focus(), 0);
      return h('div', { class: 'campo' }, h('label', { for: idc }, c.etiqueta), el, c.ayuda ? h('span', { class: 'ayuda' }, c.ayuda) : null);
    });
    const leer = () => Object.fromEntries(Object.entries(refs).map(([k, el]) => [k, el.value]));
    const cuerpo = (Array.isArray(texto) ? texto : [texto]).map((t) => h('p', null, t));
    const form = h('form', { onsubmit: (ev) => {
      ev.preventDefault();
      const v = leer();
      const faltan = campos.filter((c) => c.obligatorio && !String(v[c.nombre]).trim()).map((c) => `Completá: ${c.etiqueta}.`);
      const problemas = faltan.length ? faltan : (validar ? (validar(v) || []) : []);
      if (problemas.length) {
        errores.replaceChildren(h('ul', { class: 'lista-errores' }, problemas.map((m) => h('li', null, m))));
        return;
      }
      cerrar(v);
    } }, cuerpo, h('div', { class: 'rejilla dialogo-rejilla' }, filas), errores,
    h('div', { class: 'acciones' },
      h('button', { type: 'submit', class: peligro ? 'peligro' : 'primario' }, textoOk),
      h('button', { type: 'button', onclick: () => cerrar(null) }, 'Cancelar')));
    const dlg = h('dialog', { 'aria-labelledby': 'dlg-form-titulo' }, h('h2', { id: 'dlg-form-titulo' }, titulo), form);
    let listo = false;
    function cerrar(v) { if (listo) return; listo = true; dlg.close(); dlg.remove(); resolve(v); }
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); cerrar(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
