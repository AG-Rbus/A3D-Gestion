// Esquema de datos: colecciones, versión y migraciones. Ver documentacion/02-modelo-de-datos.md.

import { BackupError } from './errors.js';

export const SCHEMA_VERSION = 1;
export const FORMAT_NAME = '3dgestion';

/** Todas las colecciones del modelo. Las de etapas futuras existen vacías para que el respaldo sea estable. */
export const COLLECTIONS = [
  // Configuración
  'settings', 'settingsSnapshots', 'priceTierSets', 'counters', 'paymentMethods',
  // Catálogo
  'products', 'productVariants', 'productImages', 'recipes', 'recipeVersions', 'recipeLines',
  // Inventario
  'materials', 'spools', 'supplies', 'finishedStock', 'stockMovements', 'reservations',
  // Producción
  'machines', 'maintenanceLogs', 'productionJobs', 'jobConsumptions',
  // Comercial
  'customers', 'quotes', 'quoteItems', 'orders', 'orderItems', 'orderStatusHistory', 'payments', 'deliveries', 'savedCatalogs',
  // Sistema
  'importLogs', 'auditLog', 'operationKeys'
];

/** Colecciones cuyos registros nunca se editan ni borran (solo se agregan). */
export const IMMUTABLE_COLLECTIONS = new Set([
  'stockMovements', 'orderStatusHistory', 'payments', 'deliveries', 'maintenanceLogs',
  'importLogs', 'auditLog', 'settingsSnapshots'
]);

export function emptyData() {
  const data = {};
  for (const c of COLLECTIONS) data[c] = [];
  return data;
}

/**
 * Migraciones: clave = versión de origen; la función devuelve los datos en la versión siguiente.
 * Hoy solo existe la versión 1. Cuando se cree la 2, agregar `1: (data) => {...}`.
 */
export const MIGRATIONS = {};

export function migrateData(data, desdeVersion, hastaVersion = SCHEMA_VERSION) {
  if (!Number.isInteger(desdeVersion) || desdeVersion < 1) {
    throw new BackupError('La versión del formato de datos es inválida.');
  }
  if (desdeVersion > hastaVersion) {
    throw new BackupError(`El archivo fue creado con una versión más nueva de la aplicación (formato ${desdeVersion}). Actualizá la aplicación antes de abrirlo.`, { desdeVersion, hastaVersion });
  }
  let actual = data;
  for (let v = desdeVersion; v < hastaVersion; v++) {
    const fn = MIGRATIONS[v];
    if (!fn) throw new BackupError(`No existe migración desde la versión ${v}.`, { v });
    actual = fn(actual);
  }
  return actual;
}

/**
 * Validación estructural de un conjunto de datos (respaldo o snapshot).
 * Devuelve { errores: [], advertencias: [] }. No modifica nada.
 */
export function validateDataShape(data) {
  const errores = [];
  const advertencias = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { errores: ['Los datos no tienen la estructura esperada (se esperaba un objeto).'], advertencias };
  }
  for (const c of COLLECTIONS) {
    if (!(c in data)) { errores.push(`Falta la colección "${c}".`); continue; }
    if (!Array.isArray(data[c])) { errores.push(`La colección "${c}" no es una lista.`); continue; }
    const ids = new Set();
    data[c].forEach((r, i) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) { errores.push(`${c}[${i}] no es un registro válido.`); return; }
      if (typeof r.id !== 'string' || r.id === '') { errores.push(`${c}[${i}] no tiene identificador.`); return; }
      if (ids.has(r.id)) errores.push(`${c}: identificador duplicado ${r.id}.`);
      ids.add(r.id);
    });
  }
  for (const c of Object.keys(data)) {
    if (!COLLECTIONS.includes(c)) advertencias.push(`Colección desconocida "${c}": se ignorará.`);
  }
  return { errores, advertencias };
}

/** Relaciones que se verifican en la herramienta de integridad: [colecciónOrigen, campo, colecciónDestino, obligatoria]. */
export const RELATIONS = [
  ['productVariants', 'productId', 'products', true],
  ['productImages', 'productId', 'products', true],
  ['recipes', 'productId', 'products', true],
  ['recipeVersions', 'recipeId', 'recipes', true],
  ['recipeLines', 'recipeVersionId', 'recipeVersions', true],
  ['spools', 'materialId', 'materials', false],
  ['stockMovements', 'reversaDeId', 'stockMovements', false],
  ['reservations', 'orderItemId', 'orderItems', true],
  ['maintenanceLogs', 'machineId', 'machines', true],
  ['productionJobs', 'recipeVersionId', 'recipeVersions', false],
  ['productionJobs', 'machineId', 'machines', false],
  ['jobConsumptions', 'jobId', 'productionJobs', true],
  ['jobConsumptions', 'spoolId', 'spools', true],
  ['quotes', 'customerId', 'customers', false],
  ['quoteItems', 'quoteId', 'quotes', true],
  ['orders', 'customerId', 'customers', false],
  ['orders', 'quoteId', 'quotes', false],
  ['orderItems', 'orderId', 'orders', true],
  ['orderStatusHistory', 'orderId', 'orders', true],
  ['payments', 'orderId', 'orders', true],
  ['payments', 'reversaDeId', 'payments', false],
  ['deliveries', 'orderId', 'orders', true]
];
