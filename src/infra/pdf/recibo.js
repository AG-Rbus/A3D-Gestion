// Recibo de pago en PDF (jsPDF). Constancia interna: NO es una factura fiscal. No incluye costos ni ganancia.

import { jsPDF } from 'jspdf';
import { formatARS } from '../../domain/money.js';

const fmtFecha = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/**
 * @param {{pago, pedido, cliente, negocio, saldoCentavos, cobradoNetoCentavos}} d
 * @returns {Uint8Array}
 */
export function generarRecibo({ pago, pedido, cliente, negocio = {}, saldoCentavos, cobradoNetoCentavos }, { logo = null } = {}) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const M = 15, R = 195; let y = M;
  const texto = (s, x, yy, o = {}) => doc.text(String(s ?? ''), x, yy, o);
  let x = M;
  if (logo) {
    const alto = 18, ancho = Math.min(40, (logo.ancho / logo.alto) * alto);
    doc.addImage(logo.dataUrl, logo.formato, M, y, ancho, ancho * logo.alto / logo.ancho > alto ? alto : ancho * logo.alto / logo.ancho);
    x = M + ancho + 4;
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); texto(negocio.nombre || 'Recibo', x, y + 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  let yy = y + 10;
  for (const l of [negocio.direccion, [negocio.telefono, negocio.email].filter(Boolean).join(' · '), negocio.web]) if (l) { texto(l, x, yy); yy += 4.5; }
  const esReembolso = pago.tipo === 'reembolso';
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  texto(esReembolso ? 'COMPROBANTE DE REEMBOLSO' : 'RECIBO DE PAGO', R, y + 5, { align: 'right' });
  doc.setFontSize(10); texto(`N.º ${pago.numero || 's/n'}`, R, y + 11, { align: 'right' });
  doc.setFont('helvetica', 'normal'); texto(`Fecha: ${fmtFecha(pago.fecha)}`, R, y + 16, { align: 'right' });
  y = Math.max(yy, y + 24) + 6;
  doc.line(M, y, R, y); y += 8;

  const fila = (k, v) => { doc.setFont('helvetica', 'bold'); texto(k, M, y); doc.setFont('helvetica', 'normal'); texto(v, M + 45, y); y += 6.5; };
  fila('Cliente', cliente?.nombre || 'Sin cliente asignado');
  fila('Pedido', pedido.numero);
  fila('Medio de pago', pago.medio);
  if (pago.referencia) fila('Referencia', pago.referencia);
  y += 4;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  texto(`${esReembolso ? 'Importe reembolsado' : 'Importe recibido'}:  ${formatARS(pago.importeCentavos)}`, M, y); y += 10;
  doc.setFontSize(10); doc.setFont('helvetica', 'normal');
  fila('Total del pedido', formatARS(pedido.totales.totalCentavos));
  fila('Cobrado a la fecha', formatARS(cobradoNetoCentavos));
  fila('Saldo pendiente', formatARS(Math.max(0, saldoCentavos)));
  y += 8;
  doc.setFontSize(8); doc.setTextColor(110);
  texto('Este documento es una constancia de pago. No es una factura ni un comprobante fiscal.', M, y);
  doc.setTextColor(0);
  return new Uint8Array(doc.output('arraybuffer'));
}
