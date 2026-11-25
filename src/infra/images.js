// Procesamiento de imágenes en el navegador (canvas). No tiene lógica de negocio: la validación y el cálculo
// de tamaño están en domain/imageRules.js (probados). Se prueba en Chromium real (tests/e2e).

import { fitSize, validateImageFile, MAX_LADO_PX } from '../domain/imageRules.js';
import { ValidationError } from '../domain/errors.js';

async function aBlob(canvas, tipo, calidad) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: tipo, quality: calidad });
  return new Promise((res) => canvas.toBlob(res, tipo, calidad));
}

/**
 * Lee un File de imagen, lo redimensiona a MAX_LADO_PX como máximo y lo recodifica.
 * Conserva la transparencia (WebP); si el navegador no codifica WebP usa JPEG con fondo blanco.
 * @returns {{ bytes: Uint8Array, mime: string, width: number, height: number, original: { bytes: number, width: number, height: number } }}
 */
export async function procesarImagen(file, { max = MAX_LADO_PX, calidad = 0.86 } = {}) {
  validateImageFile({ type: file.type, size: file.size, name: file.name });
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ValidationError(`No se pudo leer "${file.name}": el archivo puede estar dañado.`);
  }
  try {
    const { width, height } = fitSize(bitmap.width, bitmap.height, max);
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, width, height);
    let blob = await aBlob(canvas, 'image/webp', calidad);
    if (!blob || blob.type !== 'image/webp') {
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, width, height);
      blob = await aBlob(canvas, 'image/jpeg', calidad);
    }
    if (!blob) throw new ValidationError(`No se pudo procesar "${file.name}".`);
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, width, height,
      original: { bytes: file.size, width: bitmap.width, height: bitmap.height }
    };
  } finally {
    if (bitmap.close) bitmap.close();
  }
}
