// Muestra imágenes guardadas como Blob en IndexedDB (nunca Base64). Cada archivo genera una sola URL de objeto.

import { h } from './dom.js';

const urls = new Map(); // hash -> Promise<string|null>

export function urlImagen(app, hash) {
  if (!hash) return Promise.resolve(null);
  if (!urls.has(hash)) {
    urls.set(hash, app.store.getBlob(hash).then((blob) => (blob ? URL.createObjectURL(blob) : null)).catch(() => null));
  }
  return urls.get(hash);
}

/** <img> que se completa cuando el archivo está disponible; si falta, muestra un marcador. */
export function imagen(app, hash, { alt = '', clase = '' } = {}) {
  const el = h('img', { alt, class: clase, loading: 'lazy', decoding: 'async' });
  if (!hash) { el.classList.add('sin-foto'); el.removeAttribute('src'); return el; }
  urlImagen(app, hash).then((u) => { if (u) el.src = u; else { el.classList.add('sin-foto'); el.alt = `${alt} (archivo no disponible)`; } });
  return el;
}

export function marcadorSinFoto(clase = 'miniatura') {
  return h('span', { class: `${clase} sin-foto`, role: 'img', 'aria-label': 'Sin foto' }, '');
}
