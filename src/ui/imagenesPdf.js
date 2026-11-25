// Convierte imágenes guardadas (Blob) a un formato que jsPDF entiende, reduciendo el tamaño para que el PDF no pese de más.

export async function imagenParaPdf(app, hash, { maxPx = 700, formato = 'JPEG' } = {}) {
  if (!hash) return null;
  const blob = await app.store.getBlob(hash);
  if (!blob) return null;
  try {
    const bmp = await createImageBitmap(blob);
    const r = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * r)); const hh = Math.max(1, Math.round(bmp.height * r));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d');
    if (formato === 'JPEG') { g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); }
    g.drawImage(bmp, 0, 0, w, hh);
    return { dataUrl: c.toDataURL(formato === 'JPEG' ? 'image/jpeg' : 'image/png', 0.85), formato, ancho: w, alto: hh };
  } catch { return null; }
}
