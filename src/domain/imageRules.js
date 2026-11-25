// Reglas de imágenes (puras). El procesamiento con canvas vive en src/infra/images.js.
// Decisión (documentacion/01 sección 5): imágenes redimensionadas a 1600 px como máximo, guardadas como archivos
// (Blob en IndexedDB + archivo en la carpeta images/), identificadas por su huella SHA-256. Nunca en Base64.

import { ValidationError } from './errors.js';

export const MAX_LADO_PX = 1600;
export const MAX_ARCHIVO_BYTES = 25 * 1024 * 1024; // límite del archivo original que se acepta
export const TIPOS_ACEPTADOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];

/** Tamaño final manteniendo la proporción; nunca agranda. */
export function fitSize(ancho, alto, max = MAX_LADO_PX) {
  if (!(ancho > 0) || !(alto > 0)) throw new ValidationError('Las dimensiones de la imagen no son válidas.');
  const mayor = Math.max(ancho, alto);
  if (mayor <= max) return { width: Math.round(ancho), height: Math.round(alto), redimensionada: false };
  const factor = max / mayor;
  return { width: Math.max(1, Math.round(ancho * factor)), height: Math.max(1, Math.round(alto * factor)), redimensionada: true };
}

/** Valida tipo y tamaño del archivo elegido por el usuario, antes de procesarlo. */
export function validateImageFile({ type, size, name = 'archivo' }) {
  if (!TIPOS_ACEPTADOS.includes(type)) {
    throw new ValidationError(`"${name}" no es una imagen compatible. Usá JPG, PNG, WebP, GIF, BMP o AVIF.`);
  }
  if (!(size > 0)) throw new ValidationError(`"${name}" está vacío.`);
  if (size > MAX_ARCHIVO_BYTES) throw new ValidationError(`"${name}" pesa más de ${MAX_ARCHIVO_BYTES / 1024 / 1024} MB. Reducila antes de cargarla.`);
}
