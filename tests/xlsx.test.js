import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { crearXlsx, crearCsv, columna } from '../src/infra/xlsx.js';

test('columnas estilo Excel', () => { assert.deepEqual([0, 25, 26, 27, 701, 702].map(columna), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']); });

test('CSV: separador ;, coma decimal, comillas y BOM', () => {
  assert.equal(crearCsv([['Nombre', 'Importe'], ['Ana "la" mejor; ok', 1234.5], [null, { v: 3, fmt: 'int' }]]), '﻿Nombre;Importe\r\nAna ""la"" mejor; ok";1234,5\r\n;3\r\n'.replace('Ana ""la""', '"Ana ""la""'));
});

test('XLSX: lo abre un lector real, con tildes, números, formatos y nombres de hoja seguros', () => {
  const bytes = crearXlsx([
    { nombre: 'Resumen', filas: [['Indicador', 'Valor'], ['Ventas ñandú <&>', { v: 1234.5, fmt: 'money' }], ['Cantidad', { v: 7, fmt: 'int' }], ['Tasa', { v: 0.3333, fmt: 'pct' }], ['Vacío', null]], anchos: [30, 15] },
    { nombre: 'Resumen', filas: [['A'], ['b']] }, { nombre: 'Con/barra:?', filas: [['x']] }
  ]);
  const dir = mkdtempSync(join(tmpdir(), 'xl-')); const f = join(dir, 'a.xlsx'); writeFileSync(f, bytes);
  const py = `
import sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
print(wb.sheetnames)
ws = wb['Resumen']
print(ws['A2'].value, ws['B2'].value, ws['B2'].number_format, ws['B3'].number_format, ws['B4'].number_format, ws['A1'].font.b)
`;
  const out = execFileSync('python3', ['-I', '-c', py, f]).toString();
  assert.match(out, /\['Resumen', 'Resumen 2', 'Con barra'\]/);
  assert.match(out, /Ventas ñandú <&> 1234\.5 #,##0\.00 0 0\.00% True/);
});
