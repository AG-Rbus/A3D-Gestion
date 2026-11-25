// Modo de uso por persona: "básico" (solo lo necesario para producir y registrar) o "avanzado" (todo).
// Se recuerda en este navegador. El colaborador en modo nube arranca en básico.
import { h } from './dom.js';

const CLAVE = 'taller3d.modo';
export const MODOS_USO = ['basico', 'avanzado'];

export function modoGuardado(rol = null) {
  try { const v = localStorage.getItem(CLAVE); if (MODOS_USO.includes(v)) return v; } catch { /* sin almacenamiento */ }
  return rol === 'colaborador' ? 'basico' : 'avanzado';
}
export function aplicarModo(modo) {
  document.body.dataset.modo = modo;
  try { localStorage.setItem(CLAVE, modo); } catch { /* sin almacenamiento */ }
}
export function selectorModo(modoInicial) {
  const sel = h('select', { id: 'modo-uso', 'aria-label': 'Modo de uso', onchange: (e) => aplicarModo(e.target.value) },
    h('option', { value: 'basico', selected: modoInicial === 'basico' }, 'Modo básico'),
    h('option', { value: 'avanzado', selected: modoInicial === 'avanzado' }, 'Modo avanzado'));
  return h('div', { class: 'campo modo-uso' }, h('label', { for: 'modo-uso', class: 'meta' }, 'Pantallas simplificadas'), sel);
}
/** Marca como "solo avanzado" los elementos que coincidan con los selectores dentro de raíz. */
export function marcarAvanzado(raiz, selectores) {
  for (const s of selectores) raiz.querySelectorAll(s).forEach((n) => (n.closest('.campo, details, section') || n).classList.add('solo-avanzado'));
}
