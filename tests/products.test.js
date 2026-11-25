import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { ImageService } from '../src/services/imageService.js';
import { fitSize, validateImageFile } from '../src/domain/imageRules.js';
import { validateProduct, productoVacio, describirVariante } from '../src/domain/productRules.js';
import { createBackup, validateBackup, restoreBackup } from '../src/services/backupService.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { newRecord } from '../src/services/records.js';

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const productos = new ProductService(store, ctxA, settings);
  const imagenes = new ImageService(store, ctxA, settings);
  let n = 0;
  const clave = () => `op-${++n}`;
  return { store, settings, productos, imagenes, clave };
}
const foto = (texto) => ({ bytes: new TextEncoder().encode(texto), mime: 'image/webp', width: 800, height: 600 });

// ---------- Imágenes (reglas puras) ----------
test('fitSize: no agranda, respeta la proporción y limita el lado mayor a 1600', () => {
  assert.deepEqual(fitSize(800, 600), { width: 800, height: 600, redimensionada: false });
  assert.deepEqual(fitSize(1600, 1600), { width: 1600, height: 1600, redimensionada: false });
  assert.deepEqual(fitSize(4000, 3000), { width: 1600, height: 1200, redimensionada: true });
  assert.deepEqual(fitSize(3000, 4000), { width: 1200, height: 1600, redimensionada: true });
  assert.deepEqual(fitSize(10000, 1), { width: 1600, height: 1, redimensionada: true }); // nunca queda en 0
  assert.throws(() => fitSize(0, 100), /dimensiones/);
});

test('validateImageFile: rechaza tipos no compatibles, vacíos y demasiado grandes', () => {
  validateImageFile({ type: 'image/jpeg', size: 1000, name: 'a.jpg' });
  assert.throws(() => validateImageFile({ type: 'application/pdf', size: 1000, name: 'a.pdf' }), /no es una imagen compatible/);
  assert.throws(() => validateImageFile({ type: 'image/svg+xml', size: 1000, name: 'a.svg' }), /no es una imagen compatible/);
  assert.throws(() => validateImageFile({ type: 'image/png', size: 0, name: 'a.png' }), /vacío/);
  assert.throws(() => validateImageFile({ type: 'image/png', size: 26 * 1024 * 1024, name: 'a.png' }), /pesa más de 25 MB/);
});

// ---------- Validación de productos ----------
test('validateProduct: campos obligatorios y rangos', () => {
  const ok = { ...productoVacio(), id: 'x', code: 'A-1', nombre: 'Soporte' };
  assert.deepEqual(validateProduct(ok), []);
  assert.ok(validateProduct({ ...ok, code: '' }).some((m) => /código/.test(m)));
  assert.ok(validateProduct({ ...ok, nombre: '  ' }).some((m) => /nombre/.test(m)));
  assert.ok(validateProduct({ ...ok, estado: 'borrado' }).some((m) => /estado/.test(m)));
  assert.ok(validateProduct({ ...ok, precioComercialCentavos: -1 }).some((m) => /precio comercial/.test(m)));
  assert.ok(validateProduct({ ...ok, precioComercialCentavos: 10.5 }).some((m) => /precio comercial/.test(m)), 'los importes son enteros en centavos');
  assert.ok(validateProduct({ ...ok, stockMinimo: 1.5 }).some((m) => /stock mínimo/.test(m)));
  assert.ok(validateProduct({ ...ok, dimensiones: { largoMm: -3, anchoMm: null, altoMm: null } }).some((m) => /largo/.test(m)));
  assert.ok(validateProduct({ ...ok, code: 'a-1' }, [{ id: 'y', code: 'A-1' }]).some((m) => /Ya existe/.test(m)), 'código único sin distinguir mayúsculas');
  assert.deepEqual(validateProduct({ ...ok, code: 'A-1' }, [{ id: 'y', code: 'A-1', deletedAt: '2026-01-01' }]), [], 'un producto eliminado no bloquea el código');
});

// ---------- Servicio de productos ----------
test('crear: genera el código con la numeración configurada y guarda los datos', async () => {
  const { productos, clave } = await entorno();
  const a = await productos.crear({ nombre: 'Maceta', categoria: 'Hogar', precioComercialCentavos: 450000 }, clave());
  const b = await productos.crear({ nombre: 'Llavero' }, clave());
  assert.equal(a.code, 'PROD-0001');
  assert.equal(b.code, 'PROD-0002');
  assert.equal(a.estado, 'activo');
  assert.equal(a.precioComercialCentavos, 450000);
  assert.equal((await productos.listar()).length, 2);
});

test('crear: un código manual que choca con el siguiente de la serie no repite códigos', async () => {
  const { productos, clave } = await entorno();
  await productos.crear({ nombre: 'Manual', code: 'PROD-0001' }, clave());
  const auto = await productos.crear({ nombre: 'Auto' }, clave());
  assert.equal(auto.code, 'PROD-0002');
});

test('crear: nombre obligatorio y código repetido se rechazan sin guardar nada', async () => {
  const { productos, store, clave } = await entorno();
  await assert.rejects(productos.crear({ nombre: '' }, clave()), (e) => e.codigo === 'VALIDACION' && e.detalle.some((m) => /nombre/.test(m)));
  await productos.crear({ nombre: 'Uno', code: 'X-1' }, clave());
  await assert.rejects(productos.crear({ nombre: 'Dos', code: 'x-1' }, clave()), /errores/);
  assert.equal((await store.getAll('products')).length, 1);
});

test('crear: el doble clic (misma clave) no duplica el producto (R-12)', async () => {
  const { productos, store } = await entorno();
  const crear = () => productos.crear({ nombre: 'Doble' }, 'clave-fija');
  const r = await Promise.allSettled([crear(), crear()]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal((await store.getAll('products')).length, 1);
});

test('actualizar: valida unicidad, deja auditoría y no toca otros productos', async () => {
  const { productos, store, clave } = await entorno();
  const a = await productos.crear({ nombre: 'A', code: 'A' }, clave());
  const b = await productos.crear({ nombre: 'B', code: 'B' }, clave());
  await assert.rejects(productos.actualizar(b.id, { code: 'a' }), /errores/);
  const nuevo = await productos.actualizar(a.id, { nombre: 'A2', estado: 'discontinuado' });
  assert.equal(nuevo.nombre, 'A2');
  assert.equal((await productos.obtener(b.id)).producto.nombre, 'B');
  const auditoria = (await store.getAll('auditLog')).filter((x) => x.accion === 'producto_actualizado');
  assert.ok(auditoria.some((x) => /discontinuado/.test(x.resumen)));
});

test('eliminar: sin historial es borrado lógico y libera el código; con historial se rechaza', async () => {
  const { productos, store, clave } = await entorno();
  const a = await productos.crear({ nombre: 'Libre', code: 'L-1' }, clave());
  await productos.eliminar(a.id);
  assert.equal((await productos.listar()).length, 0);
  assert.equal((await store.getAll('products')).length, 1, 'el registro sigue existiendo (borrado lógico)');
  await productos.crear({ nombre: 'Reuso', code: 'L-1' }, clave()); // el código vuelve a estar disponible

  const b = await productos.crear({ nombre: 'Con receta', code: 'R-1' }, clave());
  await store.transaction(['recipes'], 'rw', (tx) => tx.add('recipes', newRecord({ productId: b.id, nombre: 'Receta' }, ctxA)));
  await assert.rejects(productos.eliminar(b.id), /tiene recetas.*discontinuado/);
  assert.equal((await productos.obtener(b.id)).producto.code, 'R-1');
});

// ---------- Variantes ----------
test('variantes: alta, repetidas, sin atributos y precio propio', async () => {
  const { productos, clave } = await entorno();
  const p = await productos.crear({ nombre: 'Maceta' }, clave());
  const v = await productos.agregarVariante(p.id, { atributos: { color: 'Rojo', tamano: 'Grande' }, precioCentavos: 500000 });
  assert.equal(describirVariante(v), 'Rojo · Grande');
  await assert.rejects(productos.agregarVariante(p.id, { atributos: { color: ' rojo ', tamano: 'GRANDE' } }), /errores/, 'mismos atributos, sin distinguir mayúsculas');
  await assert.rejects(productos.agregarVariante(p.id, { atributos: {} }), /errores/, 'sin ningún atributo');
  await assert.rejects(productos.agregarVariante(p.id, { atributos: { color: 'Azul' }, precioCentavos: -5 }), /errores/);
  const v2 = await productos.agregarVariante(p.id, { atributos: { color: 'Azul', tamano: 'Grande' }, codigo: 'MAC-AZ' });
  await assert.rejects(productos.actualizarVariante(v2.id, { atributos: { color: 'Rojo' } }), /errores/, 'no puede pasar a ser igual a otra');
  const cambiada = await productos.actualizarVariante(v2.id, { atributos: { color: 'Verde' } });
  assert.equal(describirVariante(cambiada), 'Verde · Grande');
  await productos.eliminarVariante(v.id);
  assert.equal((await productos.obtener(p.id)).variantes.length, 1);
});

// ---------- Duplicar ----------
test('duplicar: copia variantes y fotos, queda inactivo con código nuevo y comparte el mismo archivo', async () => {
  const { productos, imagenes, store, clave } = await entorno();
  const p = await productos.crear({ nombre: 'Original', categoria: 'X', precioComercialCentavos: 100000 }, clave());
  await productos.agregarVariante(p.id, { atributos: { color: 'Rojo' } });
  await productos.agregarVariante(p.id, { atributos: { color: 'Azul' } });
  await imagenes.agregarAProducto(p.id, foto('foto-1'));
  await imagenes.agregarAProducto(p.id, foto('foto-2'));
  const copia = await productos.duplicar(p.id, clave());
  assert.notEqual(copia.id, p.id);
  assert.notEqual(copia.code, p.code);
  assert.equal(copia.estado, 'inactivo');
  assert.equal(copia.nombre, 'Original (copia)');
  assert.equal(copia.precioComercialCentavos, 100000);
  const det = await productos.obtener(copia.id);
  assert.equal(det.variantes.length, 2);
  assert.equal(det.imagenes.length, 2);
  const orig = await productos.obtener(p.id);
  assert.deepEqual(det.imagenes.map((i) => i.hash), orig.imagenes.map((i) => i.hash));
  assert.equal((await store.listBlobHashes()).length, 2, 'los archivos no se duplican');
  assert.equal(orig.producto.estado, 'activo', 'el original no cambia');
});

// ---------- Fotos ----------
test('fotos: varias por producto, orden, repetidas y quitar reindexa', async () => {
  const { productos, imagenes, store, clave } = await entorno();
  const p = await productos.crear({ nombre: 'Con fotos' }, clave());
  const f1 = await imagenes.agregarAProducto(p.id, foto('uno'));
  const f2 = await imagenes.agregarAProducto(p.id, foto('dos'));
  const f3 = await imagenes.agregarAProducto(p.id, foto('tres'));
  assert.deepEqual([f1.orden, f2.orden, f3.orden], [0, 1, 2]);
  await assert.rejects(imagenes.agregarAProducto(p.id, foto('dos')), /ya está cargada/);
  assert.equal((await store.listBlobHashes()).length, 3);

  await imagenes.reordenar(p.id, [f3.id, f1.id, f2.id]);
  assert.deepEqual((await imagenes.listarProducto(p.id)).map((i) => i.id), [f3.id, f1.id, f2.id]);
  await assert.rejects(imagenes.reordenar(p.id, [f3.id, f1.id]), /no coincide/);
  await assert.rejects(imagenes.reordenar(p.id, [f3.id, f3.id, f1.id]), /no coincide/);

  await imagenes.quitar(f1.id);
  const quedan = await imagenes.listarProducto(p.id);
  assert.deepEqual(quedan.map((i) => [i.id, i.orden]), [[f3.id, 0], [f2.id, 1]]);
  assert.ok(await store.getBlob(f1.hash), 'el archivo se conserva (no se borra de la base)');
});

test('fotos: no se pueden agregar a un producto inexistente o eliminado', async () => {
  const { productos, imagenes, clave } = await entorno();
  await assert.rejects(imagenes.agregarAProducto('no-existe', foto('x')), /No existe/);
  const p = await productos.crear({ nombre: 'Temporal' }, clave());
  await productos.eliminar(p.id);
  await assert.rejects(imagenes.agregarAProducto(p.id, foto('x')), /No existe/);
});

test('logotipo: se guarda como archivo y la configuración solo guarda la huella', async () => {
  const { imagenes, settings, store } = await entorno();
  const hash = await imagenes.guardarLogo({ bytes: new TextEncoder().encode('logo'), mime: 'image/webp' });
  assert.equal((await settings.get()).negocio.logoHash, hash);
  assert.ok(await store.getBlob(hash));
  await imagenes.quitarLogo();
  assert.equal((await settings.get()).negocio.logoHash, null);
});

// ---------- Respaldo con fotos (criterio de aceptación de la Etapa 3) ----------
test('las fotos y los productos sobreviven al respaldo y la restauración, con relaciones intactas', async () => {
  const { productos, imagenes, store, clave } = await entorno();
  const p = await productos.crear({ nombre: 'Con respaldo', categoria: 'Test' }, clave());
  await productos.agregarVariante(p.id, { atributos: { color: 'Negro' } });
  await imagenes.agregarAProducto(p.id, foto('primera-foto'));
  await imagenes.agregarAProducto(p.id, foto('segunda-foto'));

  const { bytes } = await createBackup(store, { dispositivo: 'PC-A' });
  const validado = await validateBackup(bytes);
  assert.equal(validado.ok, true, validado.errores.join(' '));
  assert.equal(validado.imagenes.size, 2);
  assert.equal(validado.advertencias.filter((a) => /foto/.test(a)).length, 0);

  const destino = await nuevoStore();
  await restoreBackup(destino, validado, { guardarCopiaSeguridad: async () => {}, dispositivo: 'PC-B' });
  const prodsDestino = new ProductService(destino, ctxA, new SettingsService(destino, ctxA));
  const det = await prodsDestino.obtener(p.id);
  assert.equal(det.producto.nombre, 'Con respaldo');
  assert.equal(det.variantes.length, 1);
  assert.equal(det.imagenes.length, 2);
  for (const im of det.imagenes) {
    const blob = await destino.getBlob(im.hash);
    assert.ok(blob, 'el archivo de la foto está en el destino');
  }
  assert.equal(checkIntegrity(await destino.exportAll()).resumen.errores, 0);
});
