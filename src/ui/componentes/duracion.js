// Campo de duración con unidad (minutos / horas). Expone `.value` = minutos como texto, para que los formularios
// existentes lo lean igual que un <input>. Acepta también "1:30".

import { h } from '../dom.js';
import { parseDuracionAMin, mostrarDuracion } from '../../domain/duracion.js';

export function campoDuracion({ id, valorMin = null, disabled = false }) {
  const ini = mostrarDuracion(valorMin);
  const entrada = h('input', { id, type: 'text', inputmode: 'decimal', value: ini.texto, disabled, autocomplete: 'off' });
  const unidad = h('select', { 'aria-label': 'Unidad de tiempo', disabled }, h('option', { value: 'min', selected: ini.unidad === 'min' }, 'min'), h('option', { value: 'h', selected: ini.unidad === 'h' }, 'horas'));
  const resumen = h('span', { class: 'ayuda', 'aria-live': 'polite' });
  const el = h('div', { class: 'duracion', style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, entrada, unidad, resumen);
  const actualizar = () => {
    try { const m = parseDuracionAMin(entrada.value, unidad.value); resumen.textContent = m == null ? '' : (unidad.value === 'h' || entrada.value.includes(':') ? `= ${m} min` : (m >= 60 ? `= ${Math.floor(m / 60)} h ${m % 60} min` : '')); } catch { resumen.textContent = 'Valor no válido'; }
  };
  entrada.addEventListener('input', actualizar); unidad.addEventListener('change', () => { actualizar(); el.dispatchEvent(new Event('input', { bubbles: true })); }); actualizar();
  Object.defineProperty(el, 'value', {
    get() { const m = parseDuracionAMin(entrada.value, unidad.value); return m == null ? '' : String(m); },
    set(v) { const d = mostrarDuracion(v === '' || v == null ? null : Number(v)); entrada.value = d.texto; unidad.value = d.unidad; actualizar(); }
  });
  Object.defineProperty(el, 'disabled', { get: () => entrada.disabled, set(v) { entrada.disabled = v; unidad.disabled = v; } });
  return el;
}
