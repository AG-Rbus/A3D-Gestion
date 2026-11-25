import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { StockService } from '../src/services/stockService.js';
import { CatalogService } from '../src/services/catalogService.js';
import { disponibilidad } from '../src/domain/catalogRules.js';
import { generarCatalogo } from '../src/infra/pdf/catalogo.js';

// PNG de 1×1 píxel
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function entorno() {
  const store = await nuevoStore();
  const settings = new SettingsService(store, ctxA);
  const s = await settings.get();
  await settings.save({ ...s, negocio: { ...s.negocio, nombre: 'Taller Prueba', telefono: '11 5555' } });
  let n = 0; const clave = () => `c-${++n}`;
  const productos = new ProductService(store, ctxA, settings);
  const stock = new StockService(store, ctxA, settings);
  const cat = new CatalogService(store, ctxA, settings);
  return { store, settings, productos, stock, cat, clave };
}

test('disponibilidad: las cuatro etiquetas según modo de venta y stock', () => {
  assert.equal(disponibilidad({ modoVenta: 'pedido' }, 50), 'A pedido');
  assert.equal(disponibilidad({ modoVenta: 'ambos', stockMinimo: 3 }, 10), 'Disponible');
  assert.equal(disponibilidad({ modoVenta: 'ambos', stockMinimo: 3 }, 3), 'Stock limitado');
  assert.equal(disponibilidad({ modoVenta: 'ambos' }, 0), 'A pedido');
  assert.equal(disponibilidad({ modoVenta: 'stock' }, 0), 'Consultar');
  assert.equal(disponibilidad({ modoVenta: 'stock' }, 2), 'Disponible');
});

test('configuraciones: validar, guardar, actualizar y eliminar', async () => {
  const { cat, clave } = await entorno();
  await assert.rejects(() => cat.crear({ nombre: '' }, clave()), (e) => e.detalle.some((d) => /nombre/.test(d)));
  await assert.rejects(() => cat.crear({ nombre: 'X', seleccion: { modo: 'categorias', categorias: [] } }, clave()), (e) => e.detalle.some((d) => /categoría/.test(d)));
  const c = await cat.crear({ nombre: 'Macetas 2026', opciones: { mostrarPrecios: false } }, clave());
  assert.equal(c.opciones.mostrarPrecios, false); assert.equal(c.opciones.mostrarCodigos, true);
  await cat.actualizar(c.id, { ...c, nombre: 'Macetas v2' });
  assert.equal((await cat.listar())[0].nombre, 'Macetas v2');
  await cat.eliminar(c.id);
  assert.equal((await cat.listar()).length, 0);
});

test('armar: respeta selección, oculta lo que no se pide y nunca expone costos', async () => {
  const { productos, stock, cat, store, clave } = await entorno();
  const a = await productos.crear({ nombre: 'Maceta', categoria: 'Hogar', precioComercialCentavos: 500000, modoVenta: 'ambos', stockMinimo: 2, descripcion: 'Maceta lisa', observaciones: 'COSTO-INTERNO' }, clave());
  const b = await productos.crear({ nombre: 'Llavero', categoria: 'Accesorios', precioSugeridoCentavos: 120000, modoVenta: 'stock' }, clave());
  const c = await productos.crear({ nombre: 'Viejo', categoria: 'Hogar', estado: 'discontinuado' }, clave());
  const d = await productos.crear({ nombre: 'Oculto', categoria: 'Hogar', estado: 'inactivo' }, clave());
  await productos.agregarVariante(a.id, { atributos: { color: 'Rojo', tamano: 'Grande' }, precioCentavos: 600000 });
  await stock.ingresarTerminados({ productId: a.id, cantidad: 2, motivo: 'Inicial' }, clave());
  const todo = await cat.armar({ nombre: 'x' });
  assert.deepEqual(todo.secciones.map((s) => s.categoria), ['Accesorios', 'Hogar']);
  assert.equal(todo.total, 2, 'sin discontinuados ni inactivos');
  const m = todo.secciones[1].productos[0];
  assert.deepEqual([m.disponibilidad, m.precioCentavos, m.codigo !== null, m.variantes[0].etiqueta, m.variantes[0].precioCentavos], ['Stock limitado', 500000, true, 'Rojo · Grande', 600000]);
  assert.equal(todo.secciones[0].productos[0].disponibilidad, 'Consultar');
  assert.equal(todo.secciones[0].productos[0].precioCentavos, 120000, 'usa el sugerido si falta el comercial');
  const ocultos = await cat.armar({ nombre: 'x', seleccion: { modo: 'productos', productIds: [a.id] }, opciones: { mostrarPrecios: false, mostrarCodigos: false, mostrarStock: true, mostrarVariantes: false } });
  const p = ocultos.secciones[0].productos[0];
  assert.deepEqual([ocultos.total, p.precioCentavos, p.codigo, p.stock, p.variantes.length], [1, null, null, 2, 0]);
  assert.ok(!JSON.stringify(todo).includes('COSTO-INTERNO'), 'las observaciones internas no salen');
  assert.equal((await cat.armar({ nombre: 'x', seleccion: { modo: 'categorias', categorias: ['Hogar'] }, opciones: { incluirInactivos: true } })).total, 2, 'incluye el inactivo si se pide (no el discontinuado)');
  assert.ok(await store.getAll('products'));
});

test('PDF del catálogo: portada, grilla con fotos, ocultamientos y paginación', async () => {
  const { productos, cat, clave } = await entorno();
  const ids = [];
  for (let i = 1; i <= 9; i++) ids.push((await productos.crear({ nombre: `Producto ${i}`, categoria: i <= 5 ? 'Hogar' : 'Juguetes', precioComercialCentavos: i * 100000, descripcion: 'Una descripción de ejemplo bastante larga para probar el corte de líneas dentro de la tarjeta del catálogo.' }, clave())).id);
  const datos = await cat.armar({ nombre: 'Cat', titulo: 'Catálogo Primavera', subtitulo: 'Colección 2026', textoIntro: 'Hola', textoCierre: 'Gracias por elegirnos' });
  const img = { dataUrl: PNG, formato: 'PNG', ancho: 1, alto: 1 };
  const imagenes = new Map(); // sin fotos: debe mostrar el marcador
  const dir = mkdtempSync(join(tmpdir(), 'cat-'));
  const f = join(dir, 'c.pdf');
  writeFileSync(f, generarCatalogo(datos, { logo: img, imagenes }));
  const txt = execFileSync('pdftotext', ['-layout', f, '-']).toString();
  assert.match(txt, /Catálogo Primavera/); assert.match(txt, /Colección 2026/); assert.match(txt, /Hogar/); assert.match(txt, /Juguetes/);
  assert.match(txt, /Producto 9/); assert.match(txt, /\$ 1\.000,00/); assert.match(txt, /Gracias por elegirnos/); assert.match(txt, /Sin foto/);
  const info = execFileSync('pdfinfo', [f]).toString();
  assert.match(info, /Pages:\s+(5|6)/, info); // portada + 2 pág. Hogar (5 prod.) + 1 Juguetes (4) + cierre
  // sin precios ni códigos
  const oculto = await cat.armar({ nombre: 'Cat', opciones: { mostrarPrecios: false, mostrarCodigos: false } });
  writeFileSync(f, generarCatalogo(oculto, {}));
  const t2 = execFileSync('pdftotext', ['-layout', f, '-']).toString();
  assert.doesNotMatch(t2, /\$ \d/); assert.doesNotMatch(t2, /Cód\./);
  // con una foto real
  const conFoto = { ...datos, secciones: [{ categoria: 'Hogar', productos: [{ ...datos.secciones[0].productos[0], imagenHash: 'h1' }] }] };
  writeFileSync(f, generarCatalogo(conFoto, { imagenes: new Map([['h1', img]]) }));
  assert.doesNotMatch(execFileSync('pdftotext', ['-layout', f, '-']).toString(), /Sin foto/);
  // catálogo vacío
  writeFileSync(f, generarCatalogo({ ...datos, secciones: [], total: 0 }, {}));
  assert.match(execFileSync('pdftotext', [f, '-']).toString(), /no tiene productos/);
});
