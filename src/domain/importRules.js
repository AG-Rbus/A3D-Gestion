// Reglas puras de importación de tablas (documentacion/03 sección H): columnas por módulo, lectura de cada fila y detección de duplicados.
// No toca almacenamiento. Las plantillas de exportación usan EXACTAMENTE los mismos títulos, así que exportar → editar → importar funciona.

import { parseAmountToCents, parseGramsToCg } from './money.js';
import { validateSpool } from './inventoryRules.js';
import { ESTADOS_PRODUCTO, MODOS_VENTA, validateProduct } from './productRules.js';
import { validateInsumo, UNIDADES_INSUMO } from './stockRules.js';
import { validateCliente } from './orderRules.js';

export const norm = (s) => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const texto = (v) => String(v ?? '').trim();
const vacio = (v) => texto(v) === '';

/** Número decimal (acepta 1.234,56 / 1234.56 / 12,5) → centésimas enteras. Lanza Error con mensaje legible. */
function centesimas(v, etiqueta) {
  if (vacio(v)) return null;
  try { const c = parseAmountToCents(typeof v === 'number' ? v : texto(v)); if (c < 0) throw new Error(); return c; } catch { throw new Error(`"${etiqueta}" no es un número válido (0 o mayor).`); }
}
function enteroNoNeg(v, etiqueta) {
  if (vacio(v)) return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isInteger(n) || n < 0) throw new Error(`"${etiqueta}" debe ser un número entero de 0 o más.`);
  return n;
}
const elegir = (v, validos, mapa, etiqueta) => {
  if (vacio(v)) return null;
  const n = norm(v); const m = mapa[n] ?? validos.find((x) => norm(x) === n);
  if (!m) throw new Error(`"${etiqueta}": "${texto(v)}" no es válido. Opciones: ${validos.join(', ')}.`);
  return m;
};


/** Gramos (con hasta 2 decimales) → centigramos enteros. */
function gramosCg(v, etiqueta) {
  if (vacio(v)) return null;
  try { const c = typeof v === 'number' ? Math.round(v * 100) : parseGramsToCg(texto(v)); if (!Number.isSafeInteger(c) || c < 0) throw new Error(); return c; } catch { throw new Error(`"${etiqueta}" no es un número válido de gramos (0 o mayor).`); }
}
/** Fecha: aislada como AAAA-MM-DD. Acepta AAAA-MM-DD, DD/MM/AAAA y el número de serie de Excel. */
function fechaIso(v, etiqueta) {
  if (vacio(v)) return '';
  const t = texto(v); let m;
  if (typeof v === 'number' || /^\d{5}$/.test(t)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(v) * 86400000); return d.toISOString().slice(0, 10); }
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  throw new Error(`"${etiqueta}": "${t}" no es una fecha válida (usá AAAA-MM-DD o DD/MM/AAAA).`);
}

export const ENTIDADES = {
  productos: {
    etiqueta: 'Productos', modulo: 'productos', requeridas: ['nombre'],
    columnas: [
      { clave: 'code', titulo: 'Código', alias: ['codigo', 'code', 'sku'], ejemplo: 'MAC-01' },
      { clave: 'nombre', titulo: 'Nombre', alias: ['nombre', 'producto', 'descripcion corta'], ejemplo: 'Maceta cónica' },
      { clave: 'categoria', titulo: 'Categoría', alias: ['categoria', 'rubro'], ejemplo: 'Hogar' },
      { clave: 'estado', titulo: 'Estado', alias: ['estado'], ejemplo: 'activo' },
      { clave: 'modoVenta', titulo: 'Modo de venta', alias: ['modo de venta', 'modo venta', 'venta'], ejemplo: 'ambos' },
      { clave: 'precioComercial', titulo: 'Precio comercial ($)', alias: ['precio comercial', 'precio', 'precio de venta'], ejemplo: '12500,00' },
      { clave: 'precioSugerido', titulo: 'Precio sugerido ($)', alias: ['precio sugerido'], ejemplo: '' },
      { clave: 'stockMinimo', titulo: 'Stock mínimo (u.)', alias: ['stock minimo', 'minimo'], ejemplo: '2' },
      { clave: 'descripcion', titulo: 'Descripción', alias: ['descripcion', 'detalle'], ejemplo: 'Maceta de 12 cm' }
    ],
    leer(r) {
      const d = {
        code: texto(r.code), nombre: texto(r.nombre), categoria: texto(r.categoria), descripcion: texto(r.descripcion),
        estado: elegir(r.estado, ESTADOS_PRODUCTO, {}, 'Estado') ?? 'activo',
        modoVenta: elegir(r.modoVenta, MODOS_VENTA, { 'a pedido': 'pedido', 'por pedido': 'pedido', 'con stock': 'stock' }, 'Modo de venta') ?? 'ambos',
        precioComercialCentavos: centesimas(r.precioComercial, 'Precio comercial'), precioSugeridoCentavos: centesimas(r.precioSugerido, 'Precio sugerido'),
        stockMinimo: enteroNoNeg(r.stockMinimo, 'Stock mínimo')
      };
      return d;
    },
    validar: (d) => validateProduct({ ...d, code: d.code || 'AUTO' }, []),
    clave: (d) => (d.code ? `c:${norm(d.code)}` : `n:${norm(d.nombre)}`),
    claveDe: (e) => [`c:${norm(e.code)}`, `n:${norm(e.nombre)}`],
    nombreFila: (d) => d.nombre
  },
  clientes: {
    etiqueta: 'Clientes', modulo: 'clientes', requeridas: ['nombre'],
    columnas: [
      { clave: 'nombre', titulo: 'Nombre', alias: ['nombre', 'cliente', 'razon social'], ejemplo: 'Ana Pérez' },
      { clave: 'telefono', titulo: 'Teléfono', alias: ['telefono', 'tel', 'celular', 'whatsapp'], ejemplo: '11 5555-1234' },
      { clave: 'email', titulo: 'Email', alias: ['email', 'correo', 'mail'], ejemplo: 'ana@correo.com' },
      { clave: 'direccion', titulo: 'Dirección', alias: ['direccion', 'domicilio'], ejemplo: '' },
      { clave: 'cuit', titulo: 'CUIT/DNI', alias: ['cuit', 'dni', 'cuit dni', 'documento'], ejemplo: '' },
      { clave: 'observaciones', titulo: 'Observaciones', alias: ['observaciones', 'notas'], ejemplo: '' }
    ],
    leer: (r) => ({ nombre: texto(r.nombre), telefono: texto(r.telefono), email: texto(r.email), direccion: texto(r.direccion), cuit: texto(r.cuit), observaciones: texto(r.observaciones) }),
    validar: (d) => validateCliente(d),
    clave: (d) => `n:${norm(d.nombre)}`,
    claveDe: (e) => [`n:${norm(e.nombre)}`, e.email ? `e:${norm(e.email)}` : null, String(e.telefono ?? '').replace(/\D/g, '').length >= 6 ? `t:${String(e.telefono).replace(/\D/g, '')}` : null],
    clavesFila: (d) => [`n:${norm(d.nombre)}`, d.email ? `e:${norm(d.email)}` : null, String(d.telefono ?? '').replace(/\D/g, '').length >= 6 ? `t:${String(d.telefono).replace(/\D/g, '')}` : null],
    nombreFila: (d) => d.nombre
  },
  bobinas: {
    etiqueta: 'Bobinas', modulo: 'inventario', requeridas: ['marca', 'material', 'color', 'peso'],
    columnas: [
      { clave: 'codigo', titulo: 'Código', alias: ['codigo', 'cod', 'id'], ejemplo: 'B-0001' },
      { clave: 'marca', titulo: 'Marca', alias: ['marca', 'fabricante'], ejemplo: 'Grilon3' },
      { clave: 'material', titulo: 'Material', alias: ['material', 'tipo', 'tipo de material'], ejemplo: 'PLA' },
      { clave: 'color', titulo: 'Color', alias: ['color'], ejemplo: 'Negro' },
      { clave: 'diametro', titulo: 'Diámetro (mm)', alias: ['diametro', 'diametro mm'], ejemplo: '1,75' },
      { clave: 'peso', titulo: 'Peso neto inicial (g)', alias: ['peso neto inicial', 'peso inicial', 'peso', 'peso neto', 'gramos'], ejemplo: '1000' },
      { clave: 'tara', titulo: 'Tara del carretel (g)', alias: ['tara', 'tara del carretel', 'tara carretel'], ejemplo: '250' },
      { clave: 'costoCompra', titulo: 'Costo de compra ($)', alias: ['costo de compra', 'costo', 'precio', 'precio de compra'], ejemplo: '18500,00' },
      { clave: 'proveedor', titulo: 'Proveedor', alias: ['proveedor'], ejemplo: '' },
      { clave: 'fechaCompra', titulo: 'Fecha de compra', alias: ['fecha de compra', 'fecha compra', 'fecha'], ejemplo: '2026-10-01' },
      { clave: 'lote', titulo: 'Lote', alias: ['lote'], ejemplo: '' },
      { clave: 'ubicacion', titulo: 'Ubicación', alias: ['ubicacion', 'estante'], ejemplo: 'Estante 1' },
      { clave: 'saldo', titulo: 'Saldo actual (g) (solo altas)', alias: ['saldo actual', 'saldo', 'saldo actual g', 'quedan', 'stock actual'], ejemplo: '1000' }
    ],
    leer(r) {
      const dia = texto(r.diametro).replace(',', '.');
      if (dia !== '' && !(Number(dia) > 0)) throw new Error('"Diámetro (mm)" no es un número válido.');
      return {
        codigo: texto(r.codigo), marca: texto(r.marca), material: texto(r.material), color: texto(r.color), diametroMm: dia === '' ? null : Number(dia),
        pesoInicialCg: gramosCg(r.peso, 'Peso neto inicial'), taraCg: gramosCg(r.tara, 'Tara del carretel'), costoCentavos: centesimas(r.costoCompra, 'Costo de compra'),
        proveedor: texto(r.proveedor), fechaCompra: fechaIso(r.fechaCompra, 'Fecha de compra'), lote: texto(r.lote), ubicacion: texto(r.ubicacion),
        saldoCg: gramosCg(r.saldo, 'Saldo actual')
      };
    },
    validar(d) {
      const p = validateSpool({ ...d, codigo: d.codigo || 'AUTO', estado: 'disponible' }, []);
      if (d.saldoCg != null && d.pesoInicialCg != null && d.saldoCg > d.pesoInicialCg) p.push('El saldo actual no puede superar el peso neto inicial.');
      return p;
    },
    clave: (d) => (d.codigo ? `c:${norm(d.codigo)}` : null),
    claveDe: (e) => [`c:${norm(e.codigo)}`],
    nombreFila: (d) => d.codigo || `${d.marca} ${d.material} ${d.color}`
  },
  insumos: {
    etiqueta: 'Insumos', modulo: 'insumos', requeridas: ['nombre'],
    columnas: [
      { clave: 'nombre', titulo: 'Nombre', alias: ['nombre', 'insumo'], ejemplo: 'Imán 8 mm' },
      { clave: 'unidad', titulo: 'Unidad', alias: ['unidad', 'u m'], ejemplo: 'u' },
      { clave: 'costo', titulo: 'Costo unitario ($)', alias: ['costo unitario', 'costo', 'precio'], ejemplo: '150,00' },
      { clave: 'stockMinimo', titulo: 'Stock mínimo', alias: ['stock minimo', 'minimo'], ejemplo: '20' },
      { clave: 'proveedor', titulo: 'Proveedor', alias: ['proveedor'], ejemplo: '' },
      { clave: 'ubicacion', titulo: 'Ubicación', alias: ['ubicacion'], ejemplo: '' },
      { clave: 'stockInicial', titulo: 'Stock inicial (solo altas)', alias: ['stock inicial', 'stock', 'cantidad', 'stock actual'], ejemplo: '100' }
    ],
    leer(r) {
      const min = centesimas(r.stockMinimo, 'Stock mínimo'); const ini = centesimas(r.stockInicial, 'Stock inicial');
      return {
        nombre: texto(r.nombre), unidad: elegir(r.unidad, UNIDADES_INSUMO, { unidad: 'u', unidades: 'u', un: 'u', gramos: 'g', kilo: 'kg', kilos: 'kg', litro: 'l', litros: 'l', metro: 'm', metros: 'm' }, 'Unidad') ?? 'u',
        costoUnitarioCentavos: centesimas(r.costo, 'Costo unitario') ?? 0, stockMinimoMilli: min == null ? null : min * 10,
        proveedor: texto(r.proveedor), ubicacion: texto(r.ubicacion), observaciones: '', stockInicialMilli: ini == null ? 0 : ini * 10
      };
    },
    validar: (d) => validateInsumo(d, []),
    clave: (d) => `n:${norm(d.nombre)}`,
    claveDe: (e) => [`n:${norm(e.nombre)}`],
    nombreFila: (d) => d.nombre
  }
};

/** Campos de `datos` que alimenta cada columna (por defecto, el mismo nombre). */
const CAMPOS = { peso: ['pesoInicialCg'], tara: ['taraCg'], costoCompra: ['costoCentavos'], diametro: ['diametroMm'], saldo: ['saldoCg'], precioComercial: ['precioComercialCentavos'], precioSugerido: ['precioSugeridoCentavos'], costo: ['costoUnitarioCentavos'], stockMinimo: ['stockMinimo', 'stockMinimoMilli'], stockInicial: ['stockInicialMilli'] };

/** Asocia cada columna del archivo con un campo. Devuelve { indice:{clave:col}, ignoradas:[titulos], faltantes:[claves] }. */
export function mapearColumnas(tipo, encabezado) {
  const def = ENTIDADES[tipo]; const indice = {}; const ignoradas = [];
  encabezado.forEach((t, i) => {
    const n = norm(t);
    const c = def.columnas.find((x) => !(x.clave in indice) && (norm(x.titulo) === n || x.alias.includes(n)));
    if (c) indice[c.clave] = i; else if (n) ignoradas.push(texto(t));
  });
  return { indice, ignoradas, faltantes: def.requeridas.filter((k) => !(k in indice)) };
}

/**
 * Lee y valida todas las filas. `existentes` son los registros actuales del módulo.
 * estado: 'nuevo' | 'duplicado' (ya existe: se elige qué hacer) | 'error' (no se importa).
 */
export function analizarFilas(tipo, filas, existentes) {
  const def = ENTIDADES[tipo];
  const map = mapearColumnas(tipo, filas[0] || []);
  if (map.faltantes.length) return { ...map, filas: [], resumen: { total: 0, nuevos: 0, duplicados: 0, errores: 0 } };
  const claves = new Map();
  for (const e of existentes.filter((x) => !x.deletedAt)) for (const k of def.claveDe(e)) if (k && !claves.has(k)) claves.set(k, e.id);
  const vistas = new Set();
  const out = filas.slice(1).map((fila, i) => {
    const crudo = {}; for (const [k, col] of Object.entries(map.indice)) crudo[k] = fila[col];
    const base = { n: i + 2, datos: null, estado: 'error', problemas: [], existenteId: null, cambios: [] };
    let d;
    try { d = def.leer(crudo); } catch (e) { return { ...base, problemas: [e.message] }; }
    const problemas = def.validar(d);
    if (problemas.length) return { ...base, datos: d, problemas };
    const ks = (def.clavesFila ? def.clavesFila(d) : [def.clave(d)]).filter(Boolean);
    if (ks.some((k) => vistas.has(k))) return { ...base, datos: d, problemas: ['Repetido dentro del mismo archivo (mismo nombre, código, email o teléfono que una fila anterior).'] };
    ks.forEach((k) => vistas.add(k));
    const dupId = ks.map((k) => claves.get(k)).find(Boolean) || null;
    const cambios = Object.keys(crudo).filter((k) => !vacio(crudo[k])).flatMap((k) => CAMPOS[k] || [k]);
    return { ...base, datos: d, estado: dupId ? 'duplicado' : 'nuevo', existenteId: dupId, cambios };
  });
  return { ...map, filas: out, resumen: { total: out.length, nuevos: out.filter((f) => f.estado === 'nuevo').length, duplicados: out.filter((f) => f.estado === 'duplicado').length, errores: out.filter((f) => f.estado === 'error').length } };
}
