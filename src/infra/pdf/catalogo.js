// Catálogo comercial en PDF (jsPDF local). Función pura: datos armados por CatalogService + imágenes ya convertidas.
// No incluye costos, márgenes ni notas internas: solo lo que la configuración permite mostrar.

import { jsPDF } from 'jspdf';
import { formatARS } from '../../domain/money.js';

const COLOR_DISP = { Disponible: [22, 120, 60], 'Stock limitado': [170, 110, 0], 'A pedido': [30, 90, 170], Consultar: [100, 100, 100] };

/**
 * @param {{config, negocio, secciones, fecha, total}} datos  resultado de CatalogService.armar
 * @param {{logo?: Img, imagenes?: Map<string, Img>}} extra   Img = {dataUrl, formato:'PNG'|'JPEG', ancho, alto}
 * @returns {Uint8Array}
 */
export function generarCatalogo(datos, { logo = null, imagenes = new Map() } = {}) {
  const { config: cfg, negocio, secciones } = datos;
  const o = cfg.opciones;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 15, R = W - M;
  const colW = (R - M - 8) / 2, cardH = 112, top = 30, bottom = 280;
  const T = (s, x, y, op) => doc.text(String(s ?? ''), x, y, op);

  const ajustar = (img, maxW, maxH) => {
    const r = Math.min(maxW / img.ancho, maxH / img.alto);
    return { w: img.ancho * r, h: img.alto * r };
  };

  // ---- Portada
  let y = 60;
  if (logo) { const d = ajustar(logo, 70, 35); doc.addImage(logo.dataUrl, logo.formato, (W - d.w) / 2, y, d.w, d.h); y += d.h + 12; }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(26);
  T(cfg.titulo || 'Catálogo de productos', W / 2, y + 10, { align: 'center' }); y += 22;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(13);
  if (cfg.subtitulo) { T(cfg.subtitulo, W / 2, y, { align: 'center' }); y += 10; }
  doc.setFontSize(11); doc.setTextColor(90);
  if (negocio.nombre) { T(negocio.nombre, W / 2, y + 4, { align: 'center' }); y += 10; }
  T(datos.fecha.split('-').reverse().join('/'), W / 2, y + 4, { align: 'center' }); y += 16;
  doc.setTextColor(0); doc.setFontSize(10);
  if (cfg.textoIntro) { const ls = doc.splitTextToSize(cfg.textoIntro, 130); T(ls.slice(0, 12), W / 2, y, { align: 'center' }); }

  // ---- Productos en grilla de 2 columnas
  const tarjeta = (p, x, yy) => {
    doc.setDrawColor(210); doc.roundedRect(x, yy, colW, cardH - 6, 2, 2);
    const img = p.imagenHash ? imagenes.get(p.imagenHash) : null;
    if (img) { const d = ajustar(img, colW - 6, 52); doc.addImage(img.dataUrl, img.formato, x + (colW - d.w) / 2, yy + 3 + (52 - d.h) / 2, d.w, d.h); }
    else { doc.setFillColor(242); doc.rect(x + 3, yy + 3, colW - 6, 52, 'F'); doc.setFontSize(8); doc.setTextColor(150); T('Sin foto', x + colW / 2, yy + 30, { align: 'center' }); doc.setTextColor(0); }
    let ty = yy + 62;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    const nom = doc.splitTextToSize(p.nombre, colW - 8).slice(0, 2); T(nom, x + 4, ty); ty += nom.length * 4.6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120);
    if (p.codigo) { T(`Cód. ${p.codigo}`, x + 4, ty); ty += 4; }
    doc.setTextColor(40);
    if (p.descripcion) { const ls = doc.splitTextToSize(p.descripcion, colW - 8).slice(0, 3); T(ls, x + 4, ty); ty += ls.length * 3.6 + 1; }
    const vs = p.variantes.slice(0, 3);
    for (const v of vs) { T(`• ${v.etiqueta}${v.precioCentavos != null ? ` — ${formatARS(v.precioCentavos)}` : ''}`, x + 4, ty); ty += 3.6; }
    if (p.variantes.length > 3) { T(`+ ${p.variantes.length - 3} variantes más`, x + 4, ty); }
    doc.setTextColor(0);
    const base = yy + cardH - 12;
    if (p.precioCentavos != null) { doc.setFont('helvetica', 'bold'); doc.setFontSize(12); T(formatARS(p.precioCentavos), x + 4, base); }
    if (p.disponibilidad) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); const c = COLOR_DISP[p.disponibilidad] || [0, 0, 0]; doc.setTextColor(...c);
      T(`${p.disponibilidad}${p.stock != null ? ` (${p.stock} u.)` : ''}`, x + colW - 4, base, { align: 'right' }); doc.setTextColor(0);
    } else if (p.stock != null) { doc.setFontSize(8); T(`Stock: ${p.stock} u.`, x + colW - 4, base, { align: 'right' }); }
    doc.setFont('helvetica', 'normal');
  };

  let hayPagina = false;
  for (const sec of secciones) {
    let i = 0;
    while (i < sec.productos.length) {
      doc.addPage(); hayPagina = true;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); T(sec.categoria, M, M + 8);
      doc.setDrawColor(150); doc.line(M, M + 11, R, M + 11);
      for (let fila = 0; fila < 2 && i < sec.productos.length; fila++) {
        for (let col = 0; col < 2 && i < sec.productos.length; col++) tarjeta(sec.productos[i++], M + col * (colW + 8), top + fila * cardH);
      }
    }
  }
  if (!hayPagina) { doc.addPage(); doc.setFontSize(12); T('El catálogo no tiene productos con la selección elegida.', W / 2, 120, { align: 'center' }); }
  if (cfg.textoCierre) {
    doc.addPage(); doc.setFont('helvetica', 'normal'); doc.setFontSize(12);
    T(doc.splitTextToSize(cfg.textoCierre, R - M).slice(0, 30), M, 50);
  }
  // ---- Pie con contacto y numeración (no en la portada)
  const n = doc.getNumberOfPages();
  const contacto = [negocio.nombre, negocio.telefono, negocio.email, negocio.web].filter(Boolean).join(' · ');
  for (let p = 2; p <= n; p++) {
    doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120);
    T(contacto, M, 289); T(`${p - 1}`, R, 289, { align: 'right' }); doc.setTextColor(0);
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
