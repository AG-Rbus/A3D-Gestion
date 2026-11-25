// Color de muestra de una bobina: se guarda como #RRGGBB en `colorHex` (opcional).
// Si falta, se sugiere uno a partir del nombre del color ("Rojo de Carreras" → rojo).

const norm = (t) => String(t ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** '#abc' | 'aabbcc' | '#AABBCC' → '#AABBCC'; cualquier otra cosa → null. */
export function parseColorHex(valor) {
  const s = String(valor ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${s.split('').map((c) => c + c).join('')}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s}`.toUpperCase();
  return null;
}

// Palabra clave (castellano o inglés, sin tildes) → muestra. Se busca la primera que aparezca en el nombre.
// Los matices compuestos van antes que el color base ("verde oliva" antes que "verde").
const PALETA = [
  [['verde oliva', 'olive'], '#6B7A3A'],
  [['rosa', 'pink', 'amaranto', 'magenta', 'fucsia'], '#E0457B'],
  [['marble', 'marmol'], '#BDB8AE'],
  [['negro', 'black'], '#111111'],
  [['blanco', 'white'], '#F5F5F5'],
  [['rojo', 'red'], '#C8102E'],
  [['naranja', 'orange'], '#FF6A00'],
  [['amarillo', 'yellow'], '#F2C200'],
  [['verde', 'green'], '#2E9E4F'],
  [['celeste', 'cyan', 'turquesa', 'light blue', 'sky'], '#4FB3E8'],
  [['azul', 'blue'], '#1F5FD6'],
  [['violeta', 'purple', 'lila', 'morado'], '#7B4FC9'],
  [['marron', 'brown', 'madera', 'wood'], '#7A4E2D'],
  [['gris', 'gray', 'grey', 'plata', 'silver'], '#8C8C8C'],
  [['dorado', 'gold', 'oro'], '#C9A227'],
  [['beige', 'piel', 'skin', 'crema'], '#E3C9A8'],
  [['transparente', 'transparent', 'natural', 'clear'], '#D9E4E8']
];

export function colorSugerido(nombre) {
  const n = norm(nombre);
  if (!n) return null;
  for (const [claves, hex] of PALETA) if (claves.some((k) => n.includes(k))) return hex;
  return null;
}

/** Muestra que se dibuja para una bobina: la elegida o, si no hay, la sugerida por el nombre (puede ser null). */
export function colorDeBobina(spool) {
  return parseColorHex(spool?.colorHex) || colorSugerido(spool?.color);
}

/** Paleta rápida para el selector (además del selector libre). */
export const MUESTRAS = PALETA.map(([claves, hex]) => ({ nombre: claves[0], hex }));
