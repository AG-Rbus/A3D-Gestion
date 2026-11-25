// Lectura de tablas para importar: CSV (; o , o tab, con comillas y BOM) y XLSX (ZIP de XML, vía fflate; primera hoja).
// Devuelve siempre filas = array de arrays con texto o número crudo. Sin dependencias nuevas.

import { unzipSync, strFromU8 } from 'fflate';
import { ValidationError } from '../domain/errors.js';

export function leerCsv(texto) {
  let t = String(texto).replace(/^﻿/, '');
  const primera = t.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map((c) => [c, primera.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const filas = []; let fila = []; let celda = ''; let comillas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (comillas) {
      if (c === '"') { if (t[i + 1] === '"') { celda += '"'; i++; } else comillas = false; } else celda += c;
    } else if (c === '"') comillas = true;
    else if (c === sep) { fila.push(celda); celda = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; fila.push(celda); filas.push(fila); fila = []; celda = ''; }
    else celda += c;
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas.filter((f) => f.some((x) => String(x).trim() !== ''));
}

const decodificar = (s) => s.replace(/&(lt|gt|amp|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (m, n, d, x) => (d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[n.toLowerCase()]));
const textoDe = (xml) => [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodificar(m[1])).join('');
const colNum = (ref) => { let n = 0; for (const ch of ref.replace(/[0-9]/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

export function leerXlsx(bytes) {
  let z; try { z = unzipSync(bytes); } catch { throw new ValidationError('El archivo no es un Excel (.xlsx) válido.'); }
  const wb = z['xl/workbook.xml']; if (!wb) throw new ValidationError('El archivo no es un Excel (.xlsx) válido.');
  const rels = z['xl/_rels/workbook.xml.rels'] ? strFromU8(z['xl/_rels/workbook.xml.rels']) : '';
  const rid = /<sheet [^>]*r:id="([^"]+)"/.exec(strFromU8(wb))?.[1];
  const rel = rid && [...rels.matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${rid}"`));
  const destino = rel ? /Target="([^"]+)"/.exec(rel)?.[1] : null;
  const ruta = destino ? (destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`) : 'xl/worksheets/sheet1.xml';
  const hoja = z[ruta]; if (!hoja) throw new ValidationError('No se encontró la primera hoja del Excel.');
  const compartidas = z['xl/sharedStrings.xml'] ? [...strFromU8(z['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1])) : [];
  const filas = [];
  for (const fm of strFromU8(hoja).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const fila = [];
    for (const cm of fm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]; const cuerpo = cm[2] || '';
      const ref = /r="([A-Z]+[0-9]+)"/.exec(attrs)?.[1]; const tipo = /t="([^"]+)"/.exec(attrs)?.[1];
      const i = ref ? colNum(ref) : fila.length;
      let v = '';
      if (tipo === 's') v = compartidas[Number(/<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1])] ?? '';
      else if (tipo === 'inlineStr') v = textoDe(cuerpo);
      else if (tipo === 'str') v = decodificar(/<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1] ?? '');
      else { const raw = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1]; v = raw === undefined ? '' : (tipo === 'b' ? raw === '1' : Number(raw)); }
      while (fila.length < i) fila.push('');
      fila[i] = v;
    }
    filas.push(fila);
  }
  return filas.filter((f) => f.some((x) => String(x).trim() !== ''));
}

/** Lee un archivo según su contenido/extensión. `bytes` es Uint8Array. */
export function leerTabla(nombre, bytes) {
  const esZip = bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (esZip || /\.xlsx$/i.test(nombre)) return leerXlsx(bytes);
  if (/\.xls$/i.test(nombre)) throw new ValidationError('Los .xls antiguos no se pueden leer: guardalo como .xlsx o como CSV desde Excel.');
  return leerCsv(new TextDecoder('utf-8').decode(bytes));
}
