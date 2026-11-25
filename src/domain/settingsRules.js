// Validación de la configuración (regla R-14: validar antes de modificar datos).

import { ValidationError } from './errors.js';

const METODOS = ['margen', 'recargo', 'manual'];
const MODOS_REDONDEO = ['cercano', 'arriba', 'abajo'];

function esEnteroNoNegativo(v) { return Number.isSafeInteger(v) && v >= 0; }
function esPct(v, max = Infinity) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max; }

/** Devuelve la lista de problemas (vacía si es válida). */
export function validateSettings(s) {
  const e = [];
  if (!s || typeof s !== 'object') return ['La configuración no es válida.'];

  if (typeof s.negocio?.nombre !== 'string') e.push('El nombre del emprendimiento debe ser texto.');
  if (s.negocio?.email && !/^\S+@\S+\.\S+$/.test(s.negocio.email)) e.push('El correo electrónico del emprendimiento no es válido.');

  if (s.moneda !== 'ARS') e.push('Por ahora la única moneda soportada es ARS.');

  if (!MODOS_REDONDEO.includes(s.redondeo?.modo)) e.push('El modo de redondeo no es válido.');
  if (!Number.isSafeInteger(s.redondeo?.pasoCentavos) || s.redondeo.pasoCentavos < 1) e.push('El paso de redondeo debe ser un entero de al menos 1 centavo.');

  if (!esEnteroNoNegativo(s.tarifas?.kwhCentavos)) e.push('La tarifa por kWh debe ser un importe válido (0 o mayor).');
  if (!esEnteroNoNegativo(s.tarifas?.manoObraHoraCentavos)) e.push('La tarifa de mano de obra por hora debe ser un importe válido (0 o mayor).');
  if (!esPct(s.tarifas?.mermaPct, 100)) e.push('La merma debe estar entre 0 y 100 %.');

  if (!METODOS.includes(s.precios?.metodoPredeterminado)) e.push('El método de precio no es válido.');
  if (!esPct(s.precios?.margenObjetivoPct) || s.precios.margenObjetivoPct >= 100) e.push('El margen objetivo debe ser mayor o igual a 0 y menor que 100 %.');
  if (!esPct(s.precios?.recargoPct)) e.push('El recargo debe ser 0 o mayor.');
  if (!esPct(s.precios?.provisionFallasPct, 100)) e.push('La provisión por fallas debe estar entre 0 y 100 %.');

  if (typeof s.impuestos?.ivaActivo !== 'boolean') e.push('El estado del IVA no es válido.');
  if (!esPct(s.impuestos?.ivaPct, 100)) e.push('El porcentaje de IVA debe estar entre 0 y 100 %.');
  if (s.impuestos?.ivaActivo === true && !(s.impuestos.ivaPct > 0)) e.push('Si el IVA está activado, indicá un porcentaje mayor que 0.');

  if (!Number.isInteger(s.presupuestos?.vigenciaDias) || s.presupuestos.vigenciaDias < 1 || s.presupuestos.vigenciaDias > 365) e.push('La vigencia del presupuesto debe estar entre 1 y 365 días.');
  if (!esPct(s.presupuestos?.anticipoPct, 100)) e.push('El anticipo debe estar entre 0 y 100 %.');
  if (s.presupuestos?.anticipoActivo === true && !(s.presupuestos.anticipoPct > 0)) e.push('Si el anticipo está activado, indicá un porcentaje mayor que 0.');

  for (const [tipo, n] of Object.entries(s.numeracion || {})) {
    if (typeof n?.prefijo !== 'string' || n.prefijo.length > 10) e.push(`El prefijo de numeración de "${tipo}" no es válido (máximo 10 caracteres).`);
    if (!Number.isInteger(n?.digitos) || n.digitos < 1 || n.digitos > 10) e.push(`Los dígitos de numeración de "${tipo}" deben estar entre 1 y 10.`);
  }

  if (!Array.isArray(s.mediosPago) || s.mediosPago.length === 0) e.push('Definí al menos un medio de pago.');
  else {
    const vistos = new Set();
    for (const m of s.mediosPago) {
      if (typeof m !== 'string' || m.trim() === '') { e.push('Hay un medio de pago vacío.'); break; }
      const k = m.trim().toLowerCase();
      if (vistos.has(k)) { e.push(`El medio de pago "${m}" está repetido.`); break; }
      vistos.add(k);
    }
  }

  if (s.inventario?.valoracion !== 'costoPorBobina') e.push('La política de valoración no es válida.');
  if (!esEnteroNoNegativo(s.produccion?.purgaPorColorG)) e.push('La purga estándar por color debe ser un entero de gramos (0 o mayor).');
  if (typeof s.produccion?.maquinaPredeterminadaId !== 'string') e.push('La impresora predeterminada no es válida.');
  if (!esEnteroNoNegativo(s.inventario?.alertaBobinaGramos)) e.push('El umbral de alerta de bobina debe ser un entero de gramos (0 o mayor).');

  if (!Number.isInteger(s.respaldos?.retencion) || s.respaldos.retencion < 1 || s.respaldos.retencion > 365) e.push('La cantidad de respaldos a conservar debe estar entre 1 y 365.');
  if (!Number.isInteger(s.respaldos?.intervaloMinutos) || s.respaldos.intervaloMinutos < 1) e.push('El intervalo de respaldo automático debe ser de al menos 1 minuto.');
  if (!Number.isInteger(s.respaldos?.recordatorioDias) || s.respaldos.recordatorioDias < 1) e.push('El recordatorio de respaldo debe ser de al menos 1 día.');
  return e;
}

export function assertValidSettings(s) {
  const problemas = validateSettings(s);
  if (problemas.length) throw new ValidationError('La configuración tiene errores.', problemas);
}

/** Lista de tarifas que siguen sin definir (para mostrar una advertencia, no un error). */
export function missingRates(s) {
  const faltan = [];
  if (!(s.tarifas.kwhCentavos > 0)) faltan.push('Tarifa por kWh');
  if (!(s.tarifas.manoObraHoraCentavos > 0)) faltan.push('Tarifa de mano de obra por hora');
  if (s.precios.metodoPredeterminado === 'margen' && !(s.precios.margenObjetivoPct > 0)) faltan.push('Margen objetivo');
  if (s.precios.metodoPredeterminado === 'recargo' && !(s.precios.recargoPct > 0)) faltan.push('Recargo');
  return faltan;
}
