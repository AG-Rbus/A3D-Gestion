// Comprobante de presupuesto en PDF (jsPDF, empaquetado localmente: funciona sin internet y con file://).
// Función pura: recibe datos y devuelve bytes. NUNCA incluye costos internos, ganancia ni notas internas.

import { describirReparto } from '../../domain/jobRules.js';
import { jsPDF } from 'jspdf';
import { formatARS } from '../../domain/money.js';

const fmtFecha = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/**
 * @param {{cotizacion, items, snapshot}} datos  resultado de QuoteService.obtener
 * @param {{logo?: {dataUrl:string, formato:'PNG'|'JPEG', ancho:number, alto:number}}} opciones
 * @returns {Uint8Array}
 */
export function generarComprobante({ cotizacion: q, items, snapshot }, { logo = null } = {}) {
  const negocio = snapshot?.negocio || {};
  const t = q.totales || {};
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 15, R = W - M, BOTTOM = 280;
  let y = M;

  const texto = (s, x, yy, o = {}) => doc.text(String(s ?? ''), x, yy, o);
  function pie(n, total) {
    doc.setFontSize(8); doc.setTextColor(120);
    if (negocio.textoPie) texto(doc.splitTextToSize(negocio.textoPie, R - M)[0], M, 288);
    texto(`Página ${n} de ${total}`, R, 288, { align: 'right' });
    doc.setTextColor(0);
  }

  // Encabezado: logo + datos del negocio, número y fechas
  let xTexto = M;
  if (logo) {
    const alto = 18, ancho = Math.min(40, (logo.ancho / logo.alto) * alto);
    doc.addImage(logo.dataUrl, logo.formato, M, y, ancho, ancho * logo.alto / logo.ancho > alto ? alto : ancho * logo.alto / logo.ancho);
    xTexto = M + ancho + 4;
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  texto(negocio.nombre || 'Presupuesto', xTexto, y + 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  let yy = y + 10;
  for (const l of [negocio.direccion, [negocio.telefono, negocio.email].filter(Boolean).join(' · '), negocio.web]) if (l) { texto(l, xTexto, yy); yy += 4.5; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  texto('PRESUPUESTO', R, y + 5, { align: 'right' });
  doc.setFontSize(11); texto(q.numero, R, y + 11, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  texto(`Fecha: ${fmtFecha(q.fechaEmision || q.fecha?.slice(0, 10))}`, R, y + 16, { align: 'right' });
  if (q.validaHasta) texto(`Válido hasta: ${fmtFecha(q.validaHasta)}`, R, y + 20.5, { align: 'right' });
  y = Math.max(yy, y + 24) + 4;
  doc.setDrawColor(180); doc.line(M, y, R, y); y += 6;

  // Cliente
  doc.setFont('helvetica', 'bold'); texto('Cliente', M, y); doc.setFont('helvetica', 'normal');
  texto([q.clienteNombre, q.clienteContacto].filter(Boolean).join(' · ') || '—', M + 20, y);
  y += 9;

  // Tabla de ítems
  const cDesc = M, cCant = 120, cUni = 160, cSub = R;
  const cabeceraTabla = () => {
    doc.setFillColor(235); doc.rect(M, y - 4.5, R - M, 6.5, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    texto('Descripción', cDesc + 1, y); texto('Cant.', cCant, y, { align: 'right' });
    texto('Precio unit.', cUni, y, { align: 'right' }); texto('Subtotal', cSub - 1, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += 6;
  };
  cabeceraTabla();
  for (const it of items) {
    const l = it.calculado.linea;
    const rep = Array.isArray(it.entrada.reparto) && it.entrada.reparto.some((r) => (r.colores || []).some(Boolean)) ? describirReparto(it.entrada.reparto, it.entrada.cantidad) : '';
    const lineas = doc.splitTextToSize(`${it.descripcion || ''}${rep ? `\nColores: ${rep}` : ''}`, cCant - cDesc - 18);
    const alto = lineas.length * 4.5 + 2;
    if (y + alto > BOTTOM - 10) { doc.addPage(); y = M + 6; cabeceraTabla(); }
    texto(lineas, cDesc + 1, y);
    texto(it.entrada.cantidad, cCant, y, { align: 'right' });
    texto(formatARS(l.precioUnitarioCentavos), cUni, y, { align: 'right' });
    texto(formatARS(l.subtotalBrutoCentavos ?? l.subtotalCentavos), cSub - 1, y, { align: 'right' });
    y += alto;
    doc.setDrawColor(225); doc.line(M, y - 2.5, R, y - 2.5);
  }

  // Totales (el IVA solo aparece si está activo)
  const filas = [['Subtotal', t.subtotalCentavos]];
  if (t.descuentoGlobalCentavos) filas.push(['Descuento', -t.descuentoGlobalCentavos]);
  if (q.ivaActivo) { filas.push(['Neto', t.netoCentavos]); filas.push([`IVA ${q.ivaPct}%`, t.ivaCentavos]); }
  if (y + filas.length * 5 + 40 > BOTTOM) { doc.addPage(); y = M + 6; }
  y += 3;
  doc.setFontSize(10);
  for (const [k, v] of filas) { texto(k, 140, y); texto(formatARS(v), R, y, { align: 'right' }); y += 5; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  texto('TOTAL', 140, y + 1); texto(formatARS(t.totalCentavos), R, y + 1, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); y += 9;
  if (q.anticipo?.activo && q.anticipo.pct > 0) {
    const ant = Math.round(t.totalCentavos * q.anticipo.pct / 100);
    texto(`Anticipo (${q.anticipo.pct}%): ${formatARS(ant)}  ·  Saldo: ${formatARS(t.totalCentavos - ant)}`, R, y, { align: 'right' }); y += 6;
  }

  // Condiciones
  const bloques = [['Plazo de fabricación', q.plazoFabricacion], ['Condiciones de pago', q.condicionesPago], ['Observaciones', q.observaciones]].filter(([, v]) => v);
  for (const [titulo, valor] of bloques) {
    const ls = doc.splitTextToSize(String(valor), R - M);
    if (y + 6 + ls.length * 4.2 > BOTTOM) { doc.addPage(); y = M + 6; }
    doc.setFont('helvetica', 'bold'); texto(titulo, M, y); y += 4.5;
    doc.setFont('helvetica', 'normal'); texto(ls, M, y); y += ls.length * 4.2 + 3;
  }
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); pie(i, n); }
  return new Uint8Array(doc.output('arraybuffer'));
}
