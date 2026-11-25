// Utilidades de interfaz sin dependencias: creación de elementos, avisos, confirmaciones y descargas.

export function h(tag, attrs, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of hijos.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function vaciar(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

/** Agrega hijos ignorando null/undefined/false (Node.append imprimiría "null" como texto). */
export function agregar(el, ...hijos) {
  for (const c of hijos.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Reemplaza el contenido de `el` por los hijos dados. */
export function poner(el, ...hijos) { return agregar(vaciar(el), ...hijos); }

export function toast(mensaje, tipo = 'info', ms = 4500) {
  const cont = document.getElementById('toasts');
  const t = h('div', { class: `toast ${tipo}` }, mensaje);
  cont.append(t);
  setTimeout(() => t.remove(), tipo === 'error' ? Math.max(ms, 8000) : ms);
}

/** Diálogo de confirmación accesible (<dialog>). Devuelve una promesa con true/false. */
export function confirmar({ titulo, mensaje, textoOk = 'Aceptar', textoCancelar = 'Cancelar', peligro = false }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { 'aria-labelledby': 'dlg-titulo' },
      h('h2', { id: 'dlg-titulo' }, titulo),
      h('div', null, ...(Array.isArray(mensaje) ? mensaje.map((m) => h('p', null, m)) : [h('p', null, mensaje)])),
      h('div', { class: 'acciones' },
        h('button', { type: 'button', class: peligro ? 'peligro' : 'primario', onclick: () => cerrar(true) }, textoOk),
        h('button', { type: 'button', onclick: () => cerrar(false) }, textoCancelar)));
    let resuelto = false;
    function cerrar(v) { if (resuelto) return; resuelto = true; dlg.close(); dlg.remove(); resolve(v); }
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); cerrar(false); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function descargar(bytes, nombre, tipo = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type: tipo }));
  const a = h('a', { href: url, download: nombre });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function fechaHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

/** Mensaje legible para el usuario a partir de cualquier error. */
export function mensajeDeError(e) {
  if (e && e.detalle && Array.isArray(e.detalle) && e.detalle.length) return `${e.message} ${e.detalle.join(' ')}`;
  return (e && e.message) || String(e);
}
