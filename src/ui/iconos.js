// Íconos de trazo (SVG en línea) y el isotipo de A3D. Un solo lugar para todos los dibujos de la interfaz.

const NS = 'http://www.w3.org/2000/svg';

const TRAZOS = {
  pedidos: ['M3 3h5v18H3z', 'M10 3h5v12h-5z', 'M17 3h4v8h-4z'],
  presupuesto: ['M7 3h7l5 5v13H7z', 'M14 3v5h5', 'M10 13h6', 'M10 17h4'],
  mas: ['M12 5v14', 'M5 12h14'],
  inventario: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', 'M12 3v6'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  producto: ['M12 3 21 8 12 13 3 8Z', 'M3 8v8l9 5 9-5V8'],
  trabajo: ['M3 3h18v18H3z', 'M3 8h18', 'M9 8v4h6V8'],
  maquina: ['M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M5 5l2 2', 'M17 17l2 2', 'M5 19l2-2', 'M17 7l2-2'],
  calculadora: ['M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M8 6h8v4H8z', 'M8 14h.01', 'M12 14h.01', 'M16 14h.01', 'M8 18h.01', 'M12 18h.01', 'M16 18h.01'],
  estadisticas: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
  alerta: ['M12 9v4', 'M12 17h.01', 'M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'],
  volver: ['m15 18-6-6 6-6'],
  buscar: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14', 'm20 20-3.5-3.5'],
  ok: ['m5 12 5 5L20 7'],
  pdf: ['M7 3h7l5 5v13H7z', 'M14 3v5h5'],
  cerrar: ['M6 6l12 12', 'M18 6 6 18']
};

/** Ícono de trazo. Decorativo por defecto (aria-hidden); con `titulo` pasa a ser una imagen con nombre. */
export function icono(nombre, { tam = 24, titulo = null, grosor = 2 } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ width: tam, height: tam, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': grosor, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  if (titulo) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', titulo); } else svg.setAttribute('aria-hidden', 'true');
  for (const d of TRAZOS[nombre] || []) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** Isotipo del cubo A3D (naranja, marrón y blanco hueso). */
export function logoA3D(clase = 'marca-logo') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40'); svg.setAttribute('class', clase); svg.setAttribute('aria-hidden', 'true');
  for (const [d, fill] of [['M20 3 36 12 20 21 4 12Z', '#8A3A12'], ['M4 12 20 21V38L4 29Z', '#FF6A00'], ['M36 12 20 21V38L36 29Z', '#F2EFE8'], ['M9 31 12 19h2l3 12h-2.3l-.7-3h-3l-.7 3Z M12.5 26h2l-1-4.5Z', '#F2EFE8']]) {
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', fill); svg.append(p);
  }
  return svg;
}
