import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { QuoteService } from '../src/services/quoteService.js';
import { RecipeService } from '../src/services/recipeService.js';
import { generarComprobante } from '../src/infra/pdf/comprobante.js';

test('comprobante PDF: muestra precios al cliente y nunca costos internos', async () => {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, negocio: { ...s.negocio, nombre: 'Taller Prueba', telefono: '11 5555', textoPie: 'Gracias por elegirnos' }, precios: { ...s.precios, metodoPredeterminado: 'margen', margenObjetivoPct: 40 } });
  const q = new QuoteService(store, ctxA, settings, new RecipeService(store, ctxA, settings));
  let n = 0; const k = () => `k${++n}`;
  const c = await q.crear({ clienteNombre: 'Ana Pérez', notasInternas: 'SECRETO-INTERNO', condicionesPago: 'Transferencia', observaciones: 'Entrega en taller' }, k());
  const entrada = { cantidad: 2, piezasPorPlaca: 2, gramosPlacaCg: 10000, gramosSoporteCg: 0, mermaPct: 0, minImpresionPlaca: 60, minPreparacion: 0, minManualUnidad: 0, potenciaW: null, usoMaquinaHoraCentavos: null, materialRef: { costoCentavos: 2500000, pesoCg: 100000 }, lineas: [], indirectos: [] };
  for (let i = 0; i < 40; i++) await q.agregarItem(c.id, { descripcion: `Pieza ${i + 1} con descripción bastante larga para probar el corte de línea en la tabla`, entrada, precio: { metodo: 'margen', margenPct: 40 } });
  await q.emitir(c.id, {}, k());
  const bytes = generarComprobante(await q.obtener(c.id));
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString(), '%PDF');
  const dir = mkdtempSync(join(tmpdir(), 'pdf-'));
  const f = join(dir, 'a.pdf'); writeFileSync(f, bytes);
  const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString();
  assert.match(txt, /Taller Prueba/); assert.match(txt, /P-0001/); assert.match(txt, /Ana Pérez/);
  assert.match(txt, /TOTAL/); assert.match(txt, /Pieza 40/); assert.match(txt, /Gracias por elegirnos/); assert.match(txt, /Transferencia/);
  assert.doesNotMatch(txt, /SECRETO-INTERNO/); assert.doesNotMatch(txt, /IVA/i); assert.doesNotMatch(txt, /costo|ganancia|margen/i);
  assert.match(txt, /Página 2 de/); // paginación
});
