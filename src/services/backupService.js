// Respaldo completo (.3dgestion) y restauración con validación previa.
// Formato: ZIP con manifest.json, data.json e images/<hash>. Ver documentacion/01-arquitectura.md sección 4.5.
// Un respaldo completo NO es una exportación tabular: preserva ids, relaciones, configuración e imágenes.

import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { SCHEMA_VERSION, FORMAT_NAME, COLLECTIONS, validateDataShape, migrateData } from '../domain/schema.js';
import { checkIntegrity } from '../domain/integrity.js';
import { sha256Hex } from '../domain/hash.js';
import { BackupError } from '../domain/errors.js';

export const APP_VERSION = '0.2.0';
export const EXTENSION = '.3dgestion';

function pad(n) { return String(n).padStart(2, '0'); }
export function stampForFilename(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function blobToBytes(blob) {
  if (blob instanceof Uint8Array) return blob;
  return new Uint8Array(await blob.arrayBuffer());
}

/** Crea el respaldo completo a partir del almacenamiento. */
export async function createBackup(store, { dispositivo = 'desconocido', datasetId = null, ahora = new Date() } = {}) {
  const data = await store.exportAll();
  const dataJson = JSON.stringify(data);
  const imagenes = [];
  const archivos = {};
  for (const hash of await store.listBlobHashes()) {
    const blob = await store.getBlob(hash);
    if (!blob) continue;
    const bytes = await blobToBytes(blob);
    imagenes.push({ hash, bytes: bytes.length });
    archivos[`images/${hash}`] = [bytes, { level: 0 }]; // las imágenes ya están comprimidas
  }
  const conteos = {};
  for (const c of COLLECTIONS) conteos[c] = data[c].length;
  const manifest = {
    formato: FORMAT_NAME,
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    creadoEn: ahora.toISOString(),
    dispositivo,
    datasetId,
    conteos,
    imagenes,
    checksumData: await sha256Hex(dataJson)
  };
  archivos['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  archivos['data.json'] = strToU8(dataJson);
  const bytes = zipSync(archivos, { level: 6 });
  return { bytes, manifest, nombreArchivo: `respaldo-${stampForFilename(ahora)}${EXTENSION}` };
}

/**
 * Valida un respaldo SIN modificar nada.
 * @returns {{ ok: boolean, errores: string[], advertencias: string[], manifest?: object, data?: object, imagenes?: Map<string, Uint8Array>, hallazgos?: object[] }}
 */
export async function validateBackup(bytes, { ultimoCambioLocal = null } = {}) {
  const errores = [];
  const advertencias = [];
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return { ok: false, errores: ['El archivo está vacío.'], advertencias };
  }
  let archivos;
  try {
    archivos = unzipSync(bytes);
  } catch {
    return { ok: false, errores: ['El archivo no es un respaldo válido: no se pudo abrir como paquete .3dgestion (puede estar dañado o ser de otro tipo).'], advertencias };
  }
  if (!archivos['manifest.json']) return { ok: false, errores: ['Falta manifest.json: no es un respaldo de esta aplicación o está incompleto.'], advertencias };
  if (!archivos['data.json']) return { ok: false, errores: ['Falta data.json: el respaldo está incompleto.'], advertencias };

  let manifest;
  try { manifest = JSON.parse(strFromU8(archivos['manifest.json'])); } catch { return { ok: false, errores: ['manifest.json está dañado.'], advertencias }; }
  if (manifest.formato !== FORMAT_NAME) return { ok: false, errores: ['El archivo no es un respaldo de esta aplicación (formato desconocido).'], advertencias };
  if (!Number.isInteger(manifest.schemaVersion)) return { ok: false, errores: ['El respaldo no indica la versión del formato de datos.'], advertencias };
  if (manifest.schemaVersion > SCHEMA_VERSION) {
    return { ok: false, errores: [`El respaldo fue creado con una versión más nueva de la aplicación (formato ${manifest.schemaVersion}; esta versión entiende hasta ${SCHEMA_VERSION}). Actualizá la aplicación.`], advertencias };
  }

  const dataText = strFromU8(archivos['data.json']);
  const checksum = await sha256Hex(dataText);
  if (checksum !== manifest.checksumData) {
    return { ok: false, errores: ['La suma de verificación no coincide: el contenido del respaldo fue alterado o se dañó durante la copia.'], advertencias };
  }
  let data;
  try { data = JSON.parse(dataText); } catch { return { ok: false, errores: ['data.json está dañado.'], advertencias }; }

  try {
    data = migrateData(data, manifest.schemaVersion);
  } catch (e) {
    return { ok: false, errores: [e.message], advertencias };
  }
  const forma = validateDataShape(data);
  errores.push(...forma.errores);
  advertencias.push(...forma.advertencias);

  // Conteos declarados vs. reales
  if (manifest.conteos && errores.length === 0) {
    for (const c of COLLECTIONS) {
      if (typeof manifest.conteos[c] === 'number' && manifest.conteos[c] !== data[c].length) {
        errores.push(`La colección "${c}" declara ${manifest.conteos[c]} registros pero contiene ${data[c].length}: el respaldo está incompleto.`);
      }
    }
  }

  // Imágenes
  const imagenes = new Map();
  for (const im of manifest.imagenes || []) {
    const archivo = archivos[`images/${im.hash}`];
    if (!archivo) { errores.push(`Falta la imagen ${im.hash.slice(0, 12)}… declarada en el respaldo.`); continue; }
    if ((await sha256Hex(archivo)) !== im.hash) { errores.push(`La imagen ${im.hash.slice(0, 12)}… está dañada (no coincide su huella).`); continue; }
    imagenes.set(im.hash, archivo);
  }
  if (errores.length === 0) {
    for (const pi of data.productImages) {
      if (pi.hash && !imagenes.has(pi.hash)) advertencias.push(`La foto de un producto (${pi.hash.slice(0, 12)}…) no está incluida en el respaldo.`);
    }
  }

  let hallazgos = [];
  if (errores.length === 0) {
    const integridad = checkIntegrity(data);
    hallazgos = integridad.hallazgos;
    if (integridad.resumen.errores) advertencias.push(`El respaldo contiene ${integridad.resumen.errores} inconsistencia(s) internas (referencias o saldos). Se pueden revisar luego con la herramienta de integridad.`);
  }

  if (errores.length === 0 && ultimoCambioLocal && manifest.creadoEn && manifest.creadoEn < ultimoCambioLocal) {
    advertencias.push(`Este respaldo (${manifest.creadoEn.slice(0, 16).replace('T', ' ')}) es anterior a los últimos cambios de esta PC (${ultimoCambioLocal.slice(0, 16).replace('T', ' ')}). Al restaurarlo se reemplazarán datos más recientes.`);
  }
  return { ok: errores.length === 0, errores, advertencias, manifest, data, imagenes, hallazgos };
}

/**
 * Restaura un respaldo ya validado (reemplazo total, sin fusión: decisión P15).
 * `guardarCopiaSeguridad(bytes, nombre)` debe guardar/entregar el respaldo del estado actual; si falla, no se restaura.
 */
export async function restoreBackup(store, validado, { guardarCopiaSeguridad, dispositivo, datasetId } = {}) {
  if (!validado || !validado.ok) throw new BackupError('No se puede restaurar un respaldo que no pasó la validación.');
  if (typeof guardarCopiaSeguridad !== 'function') throw new BackupError('Falta el paso obligatorio de copia de seguridad previa.');
  const previa = await createBackup(store, { dispositivo, datasetId });
  await guardarCopiaSeguridad(previa.bytes, previa.nombreArchivo.replace('respaldo-', 'antes-de-restaurar-'));
  for (const [hash, bytes] of validado.imagenes) {
    if (!(await store.getBlob(hash))) await store.putBlob(hash, new Blob([bytes]));
  }
  await store.replaceAll(validado.data); // atómico
  return { registros: Object.fromEntries(COLLECTIONS.map((c) => [c, validado.data[c].length])) };
}
