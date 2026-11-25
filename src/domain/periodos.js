// Períodos de estadísticas (fechas locales AAAA-MM-DD, extremos incluidos).

const p2 = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

export const PRESETS = [
  ['mes', 'Este mes'], ['mes_anterior', 'Mes anterior'], ['30', 'Últimos 30 días'], ['90', 'Últimos 90 días'], ['anio', 'Este año'], ['todo', 'Todo el historial'], ['personalizado', 'Personalizado']
];

/** @returns {{desde:string|null, hasta:string|null, etiqueta:string}} */
export function periodoPreset(clave, hoy = new Date()) {
  const y = hoy.getFullYear(); const m = hoy.getMonth();
  switch (clave) {
    case 'mes': return { desde: iso(new Date(y, m, 1)), hasta: iso(new Date(y, m + 1, 0)), etiqueta: 'Este mes' };
    case 'mes_anterior': return { desde: iso(new Date(y, m - 1, 1)), hasta: iso(new Date(y, m, 0)), etiqueta: 'Mes anterior' };
    case '30': return { desde: iso(new Date(y, m, hoy.getDate() - 29)), hasta: iso(hoy), etiqueta: 'Últimos 30 días' };
    case '90': return { desde: iso(new Date(y, m, hoy.getDate() - 89)), hasta: iso(hoy), etiqueta: 'Últimos 90 días' };
    case 'anio': return { desde: `${y}-01-01`, hasta: `${y}-12-31`, etiqueta: `Año ${y}` };
    default: return { desde: null, hasta: null, etiqueta: 'Todo el historial' };
  }
}

export const enPeriodo = (f, { desde, hasta }) => !!f && (!desde || f >= desde) && (!hasta || f <= hasta);

/** Últimos n meses (AAAA-MM) terminando en el mes de `hasta` (o de hoy). */
export function ultimosMeses(n, hasta = null, hoy = new Date()) {
  const base = hasta ? new Date(Number(hasta.slice(0, 4)), Number(hasta.slice(5, 7)) - 1, 1) : new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  return Array.from({ length: n }, (_, i) => { const d = new Date(base.getFullYear(), base.getMonth() - (n - 1 - i), 1); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; });
}
