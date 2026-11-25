import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { ProductService } from '../src/services/productService.js';
import { CustomerService } from '../src/services/customerService.js';
import { StockService } from '../src/services/stockService.js';
import { InventoryService } from '../src/services/inventoryService.js';
import { ImportService } from '../src/services/importService.js';
import { ImageService } from '../src/services/imageService.js';
import { leerCsv, leerXlsx } from '../src/infra/tablas.js';
import { crearXlsx, crearCsv } from '../src/infra/xlsx.js';
import { checkIntegrity } from '../src/domain/integrity.js';

async function entorno() {
  const store = await nuevoStore(); const settings = new SettingsService(store, ctxA); await settings.get();
  const productos = new ProductService(store, ctxA, settings); const clientes = new CustomerService(store, ctxA, settings); const stock = new StockService(store, ctxA, settings);
  const inventario = new InventoryService(store, ctxA, settings);
  const imp = new ImportService({ store, ctx: ctxA, productos, clientes, stock, inventario });
  return { store, productos, clientes, stock, inventario, imp, imagenes: new ImageService(store, ctxA, settings) };
}
const csv = (t) => new TextEncoder().encode(t);

test('lectores: CSV con ; comillas y BOM, y XLSX propio ida y vuelta', () => {
  const f = leerCsv('﻿Nombre;Precio\r\n"Maceta; grande";"1.250,50"\r\n"Dice ""hola""";3\r\n');
  assert.deepEqual(f, [['Nombre', 'Precio'], ['Maceta; grande', '1.250,50'], ['Dice "hola"', '3']]);
  assert.deepEqual(leerCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  const x = leerXlsx(crearXlsx([{ nombre: 'H', filas: [['Nombre', 'Precio'], ['Ñandú & <co>', { v: 12.5, fmt: 'money' }]] }]));
  assert.deepEqual(x, [['Nombre', 'Precio'], ['Ñandú & <co>', 12.5]]);
});

test('importar productos: vista previa, errores, duplicados (omitir / actualizar) y registro con hash', async () => {
  const e = await entorno();
  await e.productos.crear({ code: 'MAC-01', nombre: 'Maceta vieja', precioComercialCentavos: 100000, categoria: 'Hogar' }, 'k1');
  const archivo = csv('Código;Nombre;Precio comercial ($);Modo de venta\nMAC-01;Maceta nueva;"1.500,00";\nLLA-01;Llavero;350,50;a pedido\n;Sin precio;;\nX-1;;10;\nLLA-01;Repetido;1;\nZ-9;Mal precio;abc;\n');
  const v = await e.imp.previsualizar('productos', 'p.csv', archivo);
  assert.deepEqual(v.resumen, { total: 6, nuevos: 2, duplicados: 1, errores: 3 });
  assert.equal(v.filas[1].datos.modoVenta, 'pedido'); assert.equal(v.filas[1].datos.precioComercialCentavos, 35050);
  assert.match(v.filas[3].problemas.join(' '), /nombre/i);
  assert.match(v.filas[4].problemas.join(' '), /Repetido/);
  assert.match(v.filas[5].problemas.join(' '), /Precio comercial/);
  await assert.rejects(() => e.imp.importar(v, { duplicados: 'inventada' }), /opción/);
  const r = await e.imp.importar(v, { duplicados: 'omitir' }, 'imp1');
  assert.deepEqual([r.creados, r.actualizados, r.omitidos, r.errores, r.resultado], [2, 0, 1, 3, 'ok']);
  assert.equal((await e.productos.listar()).length, 3);
  assert.equal((await e.productos.listar()).find((p) => p.code === 'MAC-01').nombre, 'Maceta vieja', 'omitir no toca lo existente');
  // mismo archivo otra vez: aviso + actualizar solo los campos con valor
  const v2 = await e.imp.previsualizar('productos', 'p.csv', archivo);
  assert.ok(v2.yaImportado);
  const r2 = await e.imp.importar(v2, { duplicados: 'actualizar' }, 'imp2');
  assert.equal(r2.actualizados, 3);
  const mac = (await e.productos.listar()).find((p) => p.code === 'MAC-01');
  assert.equal(mac.nombre, 'Maceta nueva'); assert.equal(mac.precioComercialCentavos, 150000); assert.equal(mac.categoria, 'Hogar', 'la categoría no venía en el archivo: se conserva');
  assert.equal((await e.imp.historial()).length, 2);
  assert.deepEqual(checkIntegrity(await e.store.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});

test('importar clientes e insumos (con stock inicial como compra) y faltante de columna obligatoria', async () => {
  const e = await entorno();
  await e.clientes.crear({ nombre: 'Ana Pérez', telefono: '11 5555-1234' }, 'c1');
  const vc = await e.imp.previsualizar('clientes', 'c.csv', csv('Nombre;Teléfono;Email\nAna Perez;;\nLuis;(11) 5555 1234;\nMaría;;maria@x.com\n'));
  assert.equal(vc.resumen.duplicados, 2, 'por nombre sin tildes y por teléfono');
  await e.imp.importar(vc, { duplicados: 'crear' }, 'i1');
  assert.equal((await e.clientes.listar()).length, 4);
  assert.equal(new Set((await e.clientes.listar()).map((c) => c.codigo)).size, 4);
  const vi = await e.imp.previsualizar('insumos', 'i.csv', csv('Insumo;Unidad;Costo unitario;Stock inicial\nImán 8 mm;u;150,00;100\nCinta;m;20;5,5\n'));
  assert.equal(vi.resumen.nuevos, 2);
  await assert.rejects(() => e.imp.importar(vi, { duplicados: 'crear' }), /opción/);
  await e.imp.importar(vi, { duplicados: 'omitir' }, 'i2');
  const l = await e.stock.listarInsumos();
  assert.equal(l.find((s) => s.nombre === 'Imán 8 mm').stockMilli, 100000);
  assert.equal(l.find((s) => s.nombre === 'Cinta').stockMilli, 5500);
  assert.equal(l.find((s) => s.nombre === 'Cinta').costoUnitarioCentavos, 2000);
  const vf = await e.imp.previsualizar('productos', 'x.csv', csv('Precio;Categoria\n1;a\n'));
  assert.deepEqual(vf.faltantes, ['nombre']);
  await assert.rejects(() => e.imp.importar(vf), /obligatoria/);
  assert.deepEqual(checkIntegrity(await e.store.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});

test('exportar → importar: la exportación se vuelve a leer sin errores y la plantilla es válida', async () => {
  const e = await entorno();
  await e.productos.crear({ code: 'A-1', nombre: 'Uno', precioComercialCentavos: 123456 }, 'p1');
  const filas = await e.imp.tabla('productos');
  const v = await e.imp.previsualizar('productos', 'x.xlsx', crearXlsx([{ nombre: 'Productos', filas }]));
  assert.deepEqual(v.resumen, { total: 1, nuevos: 0, duplicados: 1, errores: 0 });
  assert.equal(v.filas[0].datos.precioComercialCentavos, 123456);
  const pl = await e.imp.previsualizar('clientes', 'pl.csv', csv(crearCsv(await e.imp.tabla('clientes', { plantilla: true }))));
  assert.equal(pl.resumen.errores, 0);
});

test('imágenes sin uso: detecta y limpia solo las que ningún dato referencia', async () => {
  const e = await entorno();
  const p = await e.productos.crear({ nombre: 'Con foto' }, 'p1');
  const usada = await e.imagenes.agregarAProducto(p.id, { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png', width: 1, height: 1 });
  const suelta = await e.imagenes.guardarArchivo(new Uint8Array([9, 9, 9]), 'image/png');
  assert.deepEqual((await e.imagenes.huerfanas()).map((x) => x.hash), [suelta]);
  const r = await e.imagenes.limpiarHuerfanas();
  assert.equal(r.eliminadas, 1);
  assert.equal((await e.store.listBlobHashes()).length, 1);
  await e.imagenes.quitar(usada.id);
  assert.equal((await e.imagenes.huerfanas()).length, 1, 'al quitar la foto del producto queda sin uso');
});

test('foto de la bobina: se adjunta, se cambia, se quita y la anterior queda como imagen sin uso', async () => {
  const { InventoryService } = await import('../src/services/inventoryService.js');
  const e = await entorno();
  const settings = new SettingsService(e.store, ctxA);
  const inv = new InventoryService(e.store, ctxA, settings);
  const { spool } = await inv.crearBobina({ marca: 'A', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, costoCentavos: 2500000 }, 'b1');
  assert.equal(spool.fotoHash, null);
  const a = await e.imagenes.asignarFotoBobina(spool.id, { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' });
  assert.match(a.fotoHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(await e.imagenes.huerfanas(), []);
  const b = await e.imagenes.asignarFotoBobina(spool.id, { bytes: new Uint8Array([4, 5, 6]), mime: 'image/png' });
  assert.notEqual(b.fotoHash, a.fotoHash);
  assert.deepEqual((await e.imagenes.huerfanas()).map((x) => x.hash), [a.fotoHash], 'la foto reemplazada queda sin uso');
  const q = await e.imagenes.quitarFotoBobina(spool.id);
  assert.equal(q.fotoHash, null);
  assert.equal((await e.imagenes.huerfanas()).length, 2);
  assert.equal((await inv.obtenerBobina(spool.id)).spool.saldoCache <= 100000, true, 'el saldo no se ve afectado');
  await assert.rejects(() => e.imagenes.asignarFotoBobina('no-existe', { bytes: new Uint8Array([7]), mime: 'image/png' }), /no existe|encontr/i);
});

test('importar bobinas: altas con saldo, códigos automáticos, errores y duplicados por código', async () => {
  const e = await entorno();
  await e.inventario.crearBobina({ codigo: 'B-0100', marca: 'Grilon3', material: 'PLA', color: 'Negro', pesoInicialCg: 100000, costoCentavos: 1500000 }, 'k-prev');
  const archivo = csv([
    'Código;Marca;Material;Color;Diámetro (mm);Peso neto inicial (g);Tara del carretel (g);Costo de compra ($);Fecha de compra;Saldo actual (g) (solo altas)',
    'B-0100;Grilon3;PLA;Negro;1,75;1000;250;"20.000,00";2026-10-01;',   // ya existe
    ';Printalot;PETG;Rojo;1,75;1000;;"18.500,00";15/10/2026;640,5',      // nueva, ya usada, código automático
    'B-0200;Sunlu;PLA;Blanco;;1.000;;;;',                                  // nueva sin costo
    ';Sunlu;PLA;;;1000;;;;',                                               // sin color
    'B-0300;Sunlu;PLA;Azul;;0;;;;',                                        // peso inválido
    'B-0400;Sunlu;PLA;Verde;;1000;;;;1500',                                // saldo mayor al peso
    'B-0200;Sunlu;PLA;Blanco;;1000;;;;'                                    // repetido en el archivo
  ].join('\n'));
  const v = await e.imp.previsualizar('bobinas', 'b.csv', archivo);
  assert.deepEqual(v.resumen, { total: 7, nuevos: 2, duplicados: 1, errores: 4 });
  assert.equal(v.filas[1].datos.fechaCompra, '2026-10-15'); assert.equal(v.filas[1].datos.saldoCg, 64050);
  assert.match(v.filas[3].problemas.join(' '), /color/i);
  assert.match(v.filas[5].problemas.join(' '), /saldo/i);
  assert.match(v.filas[6].problemas.join(' '), /Repetido/);
  const r = await e.imp.importar(v, { duplicados: 'omitir' }, 'imp-b');
  assert.deepEqual([r.creados, r.omitidos, r.errores, r.resultado], [2, 1, 4, 'ok']);
  const bobs = await e.inventario.listarBobinas();
  assert.equal(bobs.length, 3);
  const usada = bobs.find((b) => b.marca === 'Printalot');
  assert.ok(usada.codigo, 'tiene código automático'); assert.equal(usada.pesoInicialCg, 100000); assert.equal(usada.saldoCache, 64050);
  const movs = await e.inventario.movimientos(usada.id);
  assert.deepEqual(movs.map((m) => m.tipo).sort(), ['ajuste_inventario', 'compra'], 'el consumo previo queda documentado');
  assert.equal(bobs.find((b) => b.codigo === 'B-0200').saldoCache, 100000, '1.000 g con separador de miles');
  // Actualizar: cambia marca y ubicación pero nunca el peso ni el saldo.
  const v2 = await e.imp.previsualizar('bobinas', 'b2.csv', csv('Código;Marca;Material;Color;Peso neto inicial (g);Ubicación;Saldo actual (g) (solo altas)\nB-0100;Grilon 3 PLUS;PLA;Negro;5;Estante 2;5\n'));
  assert.equal(v2.resumen.duplicados, 1);
  await e.imp.importar(v2, { duplicados: 'actualizar' }, 'imp-b2');
  const b100 = (await e.inventario.listarBobinas()).find((b) => b.codigo === 'B-0100');
  assert.deepEqual([b100.marca, b100.ubicacion, b100.pesoInicialCg, b100.saldoCache], ['Grilon 3 PLUS', 'Estante 2', 100000, 100000]);
  assert.deepEqual(await e.store.getAll('spools').then((l) => l.length), 3);
});

test('exportar bobinas: la tabla exportada se vuelve a importar sin errores y trae el saldo actual', async () => {
  const e = await entorno();
  const { spool } = await e.inventario.crearBobina({ codigo: 'B-1', marca: 'M', material: 'PLA', color: 'Rojo', pesoInicialCg: 100000, taraCg: 25000, costoCentavos: 1850000, fechaCompra: '2026-10-01', ubicacion: 'E1' }, 'k1');
  await e.inventario.registrarConsumo(spool.id, 25000, {}, 'c1');
  const filas = await e.imp.tabla('bobinas');
  assert.equal(filas[0].length, 13); assert.equal(filas[1][0], 'B-1'); assert.equal(filas[1][12].v, 750);
  const xlsx = leerXlsx(crearXlsx([{ nombre: 'Bobinas', filas }]));
  const v = await e.imp.previsualizar('bobinas', 'exp.xlsx', crearXlsx([{ nombre: 'Bobinas', filas }]));
  assert.deepEqual(v.resumen, { total: 1, nuevos: 0, duplicados: 1, errores: 0 });
  assert.equal(xlsx[1][5], 1000);
  const plantilla = await e.imp.tabla('bobinas', { plantilla: true });
  assert.equal(plantilla.length, 2);
  const vp = await e.imp.previsualizar('bobinas', 'pl.csv', csv(crearCsv(plantilla)));
  assert.equal(vp.resumen.errores, 0);
});
