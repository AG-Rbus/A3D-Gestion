// Dinero y cantidades: todo en enteros para evitar errores de precisión (regla R-13).
// - Dinero: centavos (entero). $ 1.234,56 se guarda como 123456.
// - Material: centigramos (entero). 12,34 g se guarda como 1234.
// - Porcentajes: se guardan como número (40 = 40 %) y se convierten a puntos básicos (1 % = 100 pb) al calcular.

import { ValidationError } from './errors.js';

/** División entera redondeada "half away from zero". Usa BigInt para no perder precisión. */
export function divRound(numerador, denominador) {
  if (!Number.isInteger(numerador) || !Number.isInteger(denominador)) {
    throw new ValidationError('divRound exige enteros.');
  }
  if (denominador === 0) throw new ValidationError('División por cero.');
  let n = BigInt(numerador);
  let d = BigInt(denominador);
  if (d < 0n) { n = -n; d = -d; }
  const negativo = n < 0n;
  if (negativo) n = -n;
  const q = (2n * n + d) / (2n * d); // redondeo half-up sobre el valor absoluto
  const r = negativo ? -q : q;
  return Number(r);
}

/** a × b ÷ c con redondeo half away from zero, sin desbordar. a, b, c enteros. */
export function mulDivRound(a, b, c) {
  if (![a, b, c].every(Number.isInteger)) throw new ValidationError('mulDivRound exige enteros.');
  if (c === 0) throw new ValidationError('División por cero.');
  let n = BigInt(a) * BigInt(b);
  let d = BigInt(c);
  if (d < 0n) { n = -n; d = -d; }
  const negativo = n < 0n;
  if (negativo) n = -n;
  const q = (2n * n + d) / (2n * d);
  return Number(negativo ? -q : q);
}

/** Convierte un porcentaje (p. ej. 12,5) en puntos básicos enteros (1250). Acepta hasta 2 decimales. */
export function pctToBp(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) throw new ValidationError('Porcentaje inválido.');
  return Math.round(pct * 100);
}

/**
 * Interpreta un importe escrito por una persona y devuelve centavos enteros.
 * Acepta: 1234.56, "1234,56", "1.234,56", "$ 1.234,56", "1,234.56", "1.234" (miles), "1234".
 * Lanza ValidationError si no se puede interpretar o tiene más de 2 decimales significativos (se redondea half-up).
 */
export function parseAmountToCents(entrada) {
  if (typeof entrada === 'number') {
    if (!Number.isFinite(entrada)) throw new ValidationError('Importe inválido.');
    return Math.round(entrada * 100 + Math.sign(entrada) * 1e-9);
  }
  if (typeof entrada !== 'string') throw new ValidationError('Importe inválido.');
  let s = entrada.replace(/[\s$]|AR\$/gi, '');
  if (s === '') throw new ValidationError('Importe vacío.');
  let signo = 1;
  if (s.startsWith('-')) { signo = -1; s = s.slice(1); }
  if (!/^[0-9.,]+$/.test(s)) throw new ValidationError('El importe contiene caracteres no válidos.');

  // Un entero con separadores de miles es válido solo si el primer grupo tiene 1 a 3 dígitos y los demás exactamente 3.
  const gruposValidos = (txt) => {
    const g = txt.split(/[.,]/);
    return g[0].length >= 1 && g[0].length <= 3 && g.slice(1).every((x) => x.length === 3);
  };
  const ultimoPunto = s.lastIndexOf('.');
  const ultimaComa = s.lastIndexOf(',');
  let entero;
  let decimales = '';
  if (ultimoPunto !== -1 && ultimaComa !== -1) {
    const sep = ultimoPunto > ultimaComa ? '.' : ',';
    const idx = s.lastIndexOf(sep);
    const parteEntera = s.slice(0, idx);
    if (!/[.,]/.test(parteEntera) ? false : !gruposValidos(parteEntera)) throw new ValidationError('Importe con formato ambiguo.');
    if (/[.,]/.test(parteEntera) && parteEntera.split(/[.,]/).some((x, i, a) => i > 0 && a[i - 1] === '')) throw new ValidationError('Importe con formato ambiguo.');
    entero = parteEntera.replace(/[.,]/g, '');
    decimales = s.slice(idx + 1);
  } else if (ultimaComa !== -1 || ultimoPunto !== -1) {
    const sep = ultimaComa !== -1 ? ',' : '.';
    const partes = s.split(sep);
    const ultimo = partes[partes.length - 1];
    if (partes.length > 2) {
      // Varios separadores iguales: solo puede ser agrupación de miles (1.234.567 o 1,234,567)
      if (!gruposValidos(s)) throw new ValidationError('Importe con formato ambiguo.');
      entero = partes.join('');
    } else if (sep === '.' && ultimo.length === 3 && partes[0].length >= 1 && partes[0].length <= 3) {
      entero = partes.join(''); // 1.234 -> mil doscientos treinta y cuatro (convención argentina)
    } else {
      entero = partes[0];
      decimales = ultimo;
    }
  } else {
    entero = s;
  }
  if (entero === '') entero = '0';
  if (!/^\d+$/.test(entero) || (decimales !== '' && !/^\d+$/.test(decimales))) {
    throw new ValidationError('Importe inválido.');
  }
  let centavos = BigInt(entero) * 100n;
  if (decimales.length > 0) {
    const base = BigInt((decimales + '00').slice(0, 2));
    centavos += base;
    if (decimales.length > 2 && decimales[2] >= '5') centavos += 1n; // half-up sobre el tercer decimal
  }
  const resultado = Number(centavos) * signo;
  if (!Number.isSafeInteger(resultado)) throw new ValidationError('Importe demasiado grande.');
  return resultado;
}

/** Texto numérico para editar: 123456 -> "1234,56". */
export function centsToInputString(centavos) {
  assertCents(centavos);
  const signo = centavos < 0 ? '-' : '';
  const abs = Math.abs(centavos);
  const ent = Math.floor(abs / 100);
  const dec = String(abs % 100).padStart(2, '0');
  return `${signo}${ent},${dec}`;
}

/** Formato de visualización ARS consistente: $ 1.234,56 */
export function formatARS(centavos) {
  assertCents(centavos);
  const signo = centavos < 0 ? '-' : '';
  const abs = Math.abs(centavos);
  const ent = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const dec = String(abs % 100).padStart(2, '0');
  return `${signo}$ ${ent},${dec}`;
}

/** Redondea centavos al múltiplo `paso` (en centavos) según el modo: 'cercano' | 'arriba' | 'abajo'. */
export function roundToStep(centavos, { modo = 'cercano', paso = 1 } = {}) {
  assertCents(centavos);
  if (!Number.isInteger(paso) || paso < 1) throw new ValidationError('El paso de redondeo debe ser un entero mayor o igual a 1 centavo.');
  if (paso === 1) return centavos;
  const resto = ((centavos % paso) + paso) % paso;
  const base = centavos - resto;
  switch (modo) {
    case 'abajo': return base;
    case 'arriba': return resto === 0 ? base : base + paso;
    case 'cercano': return resto * 2 >= paso ? base + paso : base;
    default: throw new ValidationError(`Modo de redondeo desconocido: ${modo}`);
  }
}

export function assertCents(valor, nombre = 'importe') {
  if (!Number.isSafeInteger(valor)) throw new ValidationError(`El ${nombre} debe ser un entero en centavos.`);
}

/** Texto -> centigramos enteros. "12,34" -> 1234. */
export function parseGramsToCg(entrada) {
  return parseAmountToCents(entrada); // misma lógica: 2 decimales
}

/** Centigramos -> texto "12,34 g". */
export function formatGrams(cg) {
  if (!Number.isSafeInteger(cg)) throw new ValidationError('Los gramos deben guardarse como entero en centigramos.');
  const signo = cg < 0 ? '-' : '';
  const abs = Math.abs(cg);
  const ent = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${signo}${ent},${String(abs % 100).padStart(2, '0')} g`;
}
