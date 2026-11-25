// Generador mínimo de archivos .xlsx (sin dependencias nuevas: un .xlsx es un ZIP de XML; se arma con fflate).
// Celdas: texto, número, null, o { v, fmt } con fmt = 'money' (#,##0.00) | 'int' | 'pct' (0,00 %: v en fracción) | 'bold'.
// También incluye un exportador CSV (separador ";" y BOM, que Excel en español abre sin romper tildes).

import { zipSync, strToU8 } from 'fflate';

const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const ESTILO = { bold: 1, money: 2, int: 3, pct: 4 };

export function columna(i) { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }

function celda(c, r, i) {
  if (c === null || c === undefined || c === '') return '';
  const ref = `${columna(i)}${r + 1}`;
  const { v, fmt } = typeof c === 'object' ? c : { v: c, fmt: null };
  const st = fmt ? ` s="${ESTILO[fmt]}"` : '';
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
  return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

function hoja(filas, anchos) {
  const cols = anchos ? `<cols>${anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const datos = filas.map((fila, r) => `<row r="${r + 1}">${fila.map((c, i) => celda(c, r, i)).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${datos}</sheetData></worksheet>`;
}

const nombreHoja = (n, usados) => {
  let base = String(n).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Hoja'; let k = base; let i = 2;
  while (usados.has(k.toLowerCase())) { k = `${base.slice(0, 28)} ${i++}`; }
  usados.add(k.toLowerCase()); return k;
};

/** @param {Array<{nombre:string, filas:any[][], anchos?:number[]}>} hojas  La primera fila de cada hoja es el encabezado. */
export function crearXlsx(hojas) {
  const usados = new Set();
  const nombres = hojas.map((h) => nombreHoja(h.nombre, usados));
  const archivos = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="0"/><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>')
  };
  hojas.forEach((h, i) => {
    const filas = h.filas.map((f, r) => (r === 0 ? f.map((c) => (c === null || c === undefined ? c : { v: typeof c === 'object' ? c.v : c, fmt: 'bold' })) : f));
    archivos[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(hoja(filas, h.anchos));
  });
  return zipSync(archivos, { level: 6 });
}

const csvCelda = (c) => {
  const v = c !== null && typeof c === 'object' ? c.v : c;
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  const s = String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function crearCsv(filas) { return `﻿${filas.map((f) => f.map(csvCelda).join(';')).join('\r\n')}\r\n`; }
