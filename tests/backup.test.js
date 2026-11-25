import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { nuevoStore, ctxA, sembrarBobina, sembrarImagen } from './helpers.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { newRecord } from '../src/services/records.js';
import { COLLECTIONS } from '../src/domain/schema.js';

async function poblar(store) {
  await sembrarBobina(store);
  const hash = await sembrarImagen(store, 'foto-1');
  await store.transaction(['products', 'productImages', 'customers'], 'rw', async (tx) => {
    const p = newRecord({ code: 'PROD-0001', nombre: 'Soporte', estado: 'activo' }, ctxA);
    await tx.add('products', p);
    await tx.add('productImages', newRecord({ productId: p.id, hash, orden: 0 }, ctxA));
    await tx.add('customers', newRecord({ nombre: 'Ana' }, ctxA));
  });
  return hash;
}

test('respaldo: exportar y restaurar deja los datos idénticos, con imágenes y relaciones', async () => {
  const origen = await nuevoStore();
  const hash = await poblar(origen);
  const { bytes, manifest, nombreArchivo } = await createBackup(origen, { dispositivo: 'PC-A' });
  assert.match(nombreArchivo, /^respaldo-\d{8}-\d{6}\.3dgestion$/);
  assert.equal(manifest.conteos.products, 1);
  assert.equal(manifest.imagenes.length, 1);

  const validado = await validateBackup(bytes);
  assert.equal(validado.ok, true, validado.errores.join('; '));
  assert.equal(validado.hallazgos.length, 0); // sin inconsistencias internas

  const destino = await nuevoStore();
  await sembrarBobina(destino, ctxA, { codigo: 'B-9999', gramos: 5 }); // datos previos que deben ser reemplazados
  let copia = null;
  await restoreBackup(destino, validado, { guardarCopiaSeguridad: async (b, n) => { copia = { b, n }; } });

  assert.ok(copia && copia.b.length > 0, 'se entregó la copia de seguridad previa');
  assert.match(copia.n, /^antes-de-restaurar-/);
  assert.deepEqual(await destino.exportAll(), await origen.exportAll());
  assert.ok(await destino.getBlob(hash), 'la imagen quedó restaurada');
  const [prod] = await destino.getAll('products');
  const [img] = await destino.getAll('productImages');
  assert.equal(img.productId, prod.id); // relación preservada
});

test('respaldo: la copia previa contiene el estado anterior y es válida', async () => {
  const destino = await nuevoStore();
  await sembrarBobina(destino, ctxA, { codigo: 'B-9999', gramos: 5 });
  const origen = await nuevoStore();
  await poblar(origen);
  const validado = await validateBackup((await createBackup(origen)).bytes);
  let copia;
  await restoreBackup(destino, validado, { guardarCopiaSeguridad: async (b) => { copia = b; } });
  const previa = await validateBackup(copia);
  assert.equal(previa.ok, true);
  assert.equal(previa.data.spools[0].codigo, 'B-9999');
});

test('respaldo: si la copia de seguridad previa falla, NO se restaura (no se pierde nada)', async () => {
  const destino = await nuevoStore();
  await sembrarBobina(destino, ctxA, { codigo: 'B-9999', gramos: 5 });
  const origen = await nuevoStore();
  await poblar(origen);
  const validado = await validateBackup((await createBackup(origen)).bytes);
  await assert.rejects(restoreBackup(destino, validado, { guardarCopiaSeguridad: async () => { throw new Error('disco lleno'); } }), /disco lleno/);
  assert.equal((await destino.getAll('spools'))[0].codigo, 'B-9999');
  assert.equal((await destino.getAll('products')).length, 0);
});

test('respaldo: rechaza archivos inválidos, incompletos o alterados', async () => {
  const origen = await nuevoStore();
  await poblar(origen);
  const { bytes } = await createBackup(origen);

  // No es un ZIP
  let r = await validateBackup(strToU8('esto no es un respaldo'));
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /no es un respaldo válido/);

  // Vacío
  r = await validateBackup(new Uint8Array(0));
  assert.equal(r.ok, false);

  // ZIP sin manifest
  r = await validateBackup(zipSync({ 'otra-cosa.txt': strToU8('hola') }));
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /manifest/);

  // data.json alterado: checksum no coincide
  const archivos = unzipSync(bytes);
  const alterado = zipSync({ ...archivos, 'data.json': strToU8(new TextDecoder().decode(archivos['data.json']).replace('Soporte', 'Soporte2')) });
  r = await validateBackup(alterado);
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /suma de verificación/);

  // Falta una imagen declarada
  const sinImagen = { ...archivos };
  for (const k of Object.keys(sinImagen)) if (k.startsWith('images/')) delete sinImagen[k];
  r = await validateBackup(zipSync(sinImagen));
  assert.equal(r.ok, false);
  assert.match(r.errores.join(' '), /Falta la imagen/);

  // Versión de formato más nueva
  const manifest = JSON.parse(new TextDecoder().decode(archivos['manifest.json']));
  manifest.schemaVersion = 99;
  r = await validateBackup(zipSync({ ...archivos, 'manifest.json': strToU8(JSON.stringify(manifest)) }));
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /versión más nueva/);

  // Formato de otra aplicación
  manifest.schemaVersion = 1; manifest.formato = 'otra-app';
  r = await validateBackup(zipSync({ ...archivos, 'manifest.json': strToU8(JSON.stringify(manifest)) }));
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /no es un respaldo de esta aplicación/);
});

test('respaldo: advierte si es más viejo que los últimos cambios locales', async () => {
  const origen = await nuevoStore();
  await poblar(origen);
  const { bytes } = await createBackup(origen, { ahora: new Date('2026-01-01T10:00:00Z') });
  const r = await validateBackup(bytes, { ultimoCambioLocal: '2026-06-01T10:00:00.000Z' });
  assert.equal(r.ok, true);
  assert.ok(r.advertencias.some((a) => /anterior a los últimos cambios/.test(a)));
});

test('respaldo: todas las colecciones del modelo se incluyen aunque estén vacías', async () => {
  const store = await nuevoStore();
  const { manifest } = await createBackup(store);
  assert.deepEqual(Object.keys(manifest.conteos).sort(), [...COLLECTIONS].sort());
});
