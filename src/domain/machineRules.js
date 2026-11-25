// Reglas puras de máquinas y mantenimiento (documentacion/02 sección 4, documentacion/03 B.6).

import { ValidationError } from './errors.js';
import { mulDivRound } from './money.js';

export const ESTADOS_MAQUINA = ['operativa', 'mantenimiento', 'fuera_de_servicio'];
export const TIPOS_MANTENIMIENTO = ['preventivo', 'correctivo', 'limpieza', 'calibracion', 'reemplazo_pieza', 'otro'];

const nulo = (v) => v === null || v === undefined;
const entNoNeg = (v) => Number.isSafeInteger(v) && v >= 0;

export function maquinaVacia() {
  return {
    codigo: '', nombre: '', marca: '', modelo: '', fechaAdquisicion: '', costoAdquisicionCentavos: null, vidaUtilHoras: null,
    mantenimientoHoraCentavos: 0, potenciaW: null, tarifaUsoHoraCentavos: null, minutosIniciales: 0,
    estado: 'operativa', observaciones: '', esDemo: false
  };
}

export function validateMachine(m, otras = []) {
  const e = [];
  if (!m || typeof m !== 'object') return ['La máquina no es válida.'];
  const codigo = String(m.codigo ?? '').trim();
  if (!codigo) e.push('El código de la máquina es obligatorio.');
  else if (codigo.length > 20) e.push('El código no puede superar los 20 caracteres.');
  else if (otras.some((o) => o.id !== m.id && !o.deletedAt && String(o.codigo).trim().toLowerCase() === codigo.toLowerCase())) e.push(`Ya existe una máquina con el código "${codigo}".`);
  if (!String(m.nombre ?? '').trim()) e.push('El nombre de la máquina es obligatorio.');
  if (!ESTADOS_MAQUINA.includes(m.estado)) e.push('El estado de la máquina no es válido.');
  if (!nulo(m.costoAdquisicionCentavos) && !entNoNeg(m.costoAdquisicionCentavos)) e.push('El costo de adquisición debe ser un importe válido (0 o mayor).');
  if (!nulo(m.vidaUtilHoras) && !(Number.isSafeInteger(m.vidaUtilHoras) && m.vidaUtilHoras > 0)) e.push('La vida útil debe ser un número entero de horas mayor que cero.');
  if (!nulo(m.mantenimientoHoraCentavos) && !entNoNeg(m.mantenimientoHoraCentavos)) e.push('El costo de mantenimiento por hora debe ser un importe válido (0 o mayor).');
  if (!nulo(m.potenciaW) && !entNoNeg(m.potenciaW)) e.push('La potencia debe ser un número entero de watts (0 o mayor).');
  if (!nulo(m.tarifaUsoHoraCentavos) && !entNoNeg(m.tarifaUsoHoraCentavos)) e.push('La tarifa de uso por hora debe ser un importe válido (0 o mayor).');
  if (!nulo(m.minutosIniciales) && !entNoNeg(m.minutosIniciales)) e.push('Las horas previas de uso deben ser 0 o mayores.');
  return e;
}

export function assertValidMachine(m, otras) {
  const p = validateMachine(m, otras);
  if (p.length) throw new ValidationError('La máquina tiene errores.', p);
}

export function validateMaintenance(l) {
  const e = [];
  if (!TIPOS_MANTENIMIENTO.includes(l?.tipo)) e.push('El tipo de mantenimiento no es válido.');
  if (!String(l?.descripcion ?? '').trim()) e.push('La descripción del mantenimiento es obligatoria.');
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(l?.fecha ?? ''))) e.push('La fecha del mantenimiento no es válida (AAAA-MM-DD).');
  if (!nulo(l?.costoCentavos) && !entNoNeg(l.costoCentavos)) e.push('El costo debe ser un importe válido (0 o mayor).');
  return e;
}

/**
 * Costo por hora de uso de la máquina (centavos). Regla: la tarifa de uso por hora definida a mano REEMPLAZA el cálculo
 * de desgaste (no se suman). Desgaste = costo de adquisición ÷ vida útil + mantenimiento por hora.
 * @returns {{centavos:number, origen:'manual'|'calculado'|'sin_datos'}}
 */
export function costoHoraMaquina(m) {
  if (!nulo(m.tarifaUsoHoraCentavos)) return { centavos: m.tarifaUsoHoraCentavos, origen: 'manual' };
  if (entNoNeg(m.costoAdquisicionCentavos) && m.vidaUtilHoras > 0) {
    return { centavos: mulDivRound(m.costoAdquisicionCentavos, 1, m.vidaUtilHoras) + (m.mantenimientoHoraCentavos || 0), origen: 'calculado' };
  }
  if (m.mantenimientoHoraCentavos > 0) return { centavos: m.mantenimientoHoraCentavos, origen: 'calculado' };
  return { centavos: 0, origen: 'sin_datos' };
}
