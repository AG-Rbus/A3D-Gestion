// Descarga del comprobante PDF de un presupuesto emitido (el logo se convierte a PNG para jsPDF).

import { generarComprobante } from '../infra/pdf/comprobante.js';
import { ValidationError } from '../domain/errors.js';

async function logoParaPdf(app, hash) {
  if (!hash) return null;
  const blob = await app.store.getBlob(hash);
  if (!blob) return null;
  try {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return { dataUrl: c.toDataURL('image/png'), formato: 'PNG', ancho: bmp.width, alto: bmp.height };
  } catch { return null; }
}

export async function descargarComprobante(app, id) {
  const datos = await app.presupuestos.obtener(id);
  if (!datos.snapshot) throw new ValidationError('Emití el presupuesto para generar el comprobante en PDF (los borradores no tienen comprobante).');
  const bytes = generarComprobante(datos, { logo: await logoParaPdf(app, datos.snapshot.negocio?.logoHash) });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a'); a.href = url; a.download = `${datos.cotizacion.numero}.pdf`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
