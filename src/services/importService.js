// Importación y exportación de tablas (documentacion/03 sección H). Flujo: archivo → columnas → vista previa → validación → confirmación → ImportLog.
// Todas las filas se validan ANTES de escribir; luego se aplica fila por fila con los mismos servicios que usa la pantalla
// (cada alta/cambio es una transacción con auditoría). Nunca se borra nada: "actualizar" solo cambia los campos del archivo.

import { ENTIDADES, analizarFilas } from '../domain/importRules.js';
import { leerTabla } from '../infra/tablas.js';
import { ValidationError } from '../domain/errors.js';
import { newRecord, audit } from './records.js';
import { sha256Hex } from '../domain/hash.js';

export const OPCIONES_DUPLICADOS = {
  productos: ['omitir', 'actualizar', 'crear'], clientes: ['omitir', 'actualizar', 'crear'], insumos: ['omitir', 'actualizar'], bobinas: ['omitir', 'actualizar']
};

const COL_DE = { productos: 'products', clientes: 'customers', insumos: 'supplies', bobinas: 'spools' };

export class ImportService {
  constructor({ store, ctx, productos, clientes, stock, inventario }) { this.store = store; this.ctx = ctx; this.productos = productos; this.clientes = clientes; this.stock = stock; this.inventario = inventario; }

  /** Lee el archivo, identifica columnas, valida y devuelve la vista previa. No escribe nada. */
  async previsualizar(tipo, nombreArchivo, bytes) {
    if (!ENTIDADES[tipo]) throw new ValidationError('Módulo de importación desconocido.');
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new ValidationError('El archivo está vacío.');
    const hash = await sha256Hex(bytes);
    const filas = leerTabla(nombreArchivo, bytes);
    if (filas.length < 2) throw new ValidationError('El archivo no tiene datos: la primera fila debe ser el encabezado y debajo van los registros.');
    const analisis = analizarFilas(tipo, filas, await this.store.getAll(COL_DE[tipo]));
    const logs = await this.store.getAll('importLogs');
    const repetido = logs.find((l) => l.hash === hash && l.modulo === tipo && l.resultado !== 'error') || null;
    return { tipo, archivo: nombreArchivo, hash, ...analisis, yaImportado: repetido ? { fecha: repetido.createdAt, creados: repetido.creados, actualizados: repetido.actualizados } : null };
  }

  /** Aplica la vista previa confirmada. `duplicados`: 'omitir' | 'actualizar' | 'crear'. */
  async importar(vista, { duplicados = 'omitir' } = {}, clave = null) {
    const { tipo } = vista;
    if (!OPCIONES_DUPLICADOS[tipo]?.includes(duplicados)) throw new ValidationError('Esa opción para duplicados no está disponible en este módulo.');
    if (vista.faltantes?.length) throw new ValidationError(`Falta la columna obligatoria: ${vista.faltantes.join(', ')}.`);
    const c = { creados: 0, actualizados: 0, omitidos: 0, errores: vista.filas.filter((f) => f.estado === 'error').length };
    let fallo = null; let k = 0;
    for (const f of vista.filas) {
      if (f.estado === 'error') continue;
      if (f.estado === 'duplicado' && duplicados === 'omitir') { c.omitidos++; continue; }
      try {
        if (f.estado === 'duplicado' && duplicados === 'actualizar') { await this.#actualizar(tipo, f); c.actualizados++; } else { await this.#crear(tipo, f, f.estado === 'duplicado', `${clave || vista.hash}:${tipo}:${f.n}:${k++}`); c.creados++; }
      } catch (e) { fallo = `Fila ${f.n}: ${e.message}`; break; }
    }
    const log = newRecord({ modulo: tipo, archivo: vista.archivo, hash: vista.hash, resultado: fallo ? 'parcial' : 'ok', ...c, duplicados, detalleError: fallo }, this.ctx);
    await this.store.transaction(['importLogs', 'auditLog'], 'rw', async (tx) => {
      await tx.add('importLogs', log);
      await audit(tx, this.ctx, 'importacion', 'importLogs', log.id, `Importación de ${ENTIDADES[tipo].etiqueta} (${vista.archivo}): ${c.creados} nuevos, ${c.actualizados} actualizados, ${c.omitidos} omitidos, ${c.errores} con errores${fallo ? ` — se detuvo: ${fallo}` : ''}`);
    });
    return { ...c, resultado: log.resultado, detalleError: fallo, logId: log.id };
  }

  async #crear(tipo, f, esDuplicado, clave) {
    const d = f.datos;
    if (tipo === 'productos') return this.productos.crear(esDuplicado ? { ...d, code: '' } : d, clave);
    if (tipo === 'clientes') return this.clientes.crear(d, clave);
    if (tipo === 'bobinas') {
      const { saldoCg, ...datos } = d;
      const r = await this.inventario.crearBobina(datos, clave);
      // Bobina ya usada: se ingresa con su peso inicial y se deja constancia del consumo previo con un ajuste.
      if (saldoCg != null && saldoCg < datos.pesoInicialCg) await this.inventario.ajustarInventario(r.spool.id, saldoCg - datos.pesoInicialCg, 'Saldo al importar la bobina', `${clave}:saldo`);
      return r.spool;
    }
    const { stockInicialMilli, ...ins } = d;
    const s = await this.stock.crearInsumo(ins, clave);
    if (stockInicialMilli > 0) await this.stock.comprarInsumo(s.id, { cantidadMilli: stockInicialMilli, costoUnitarioCentavos: ins.costoUnitarioCentavos, proveedor: ins.proveedor || 'Carga inicial' }, `${clave}:stock`);
    return s;
  }

  async #actualizar(tipo, f) {
    // Solo se cambian los campos que el archivo trae con valor; lo demás queda como estaba.
    const d = Object.fromEntries(Object.entries(f.datos).filter(([k]) => f.cambios.includes(k)));
    if (tipo === 'productos') { return this.productos.actualizar(f.existenteId, d); }
    if (tipo === 'clientes') return this.clientes.actualizar(f.existenteId, d);
    if (tipo === 'bobinas') { delete d.pesoInicialCg; delete d.saldoCg; return this.inventario.actualizarBobina(f.existenteId, d); } // peso y saldo solo cambian con movimientos
    delete d.stockInicialMilli; // el stock de un insumo existente se cambia con compras o ajustes, nunca por importación
    return this.stock.actualizarInsumo(f.existenteId, d);
  }

  async historial() { return (await this.store.getAll('importLogs')).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); }

  // ---------- Exportación (mismas columnas que la importación) ----------
  /** Hoja con encabezado + (opcionalmente) los registros actuales. Sin registros devuelve la plantilla con una fila de ejemplo. */
  async tabla(tipo, { plantilla = false } = {}) {
    const def = ENTIDADES[tipo];
    const enc = def.columnas.map((c) => c.titulo);
    if (plantilla) return [enc, def.columnas.map((c) => c.ejemplo)];
    const reg = (await this.store.getAll(COL_DE[tipo])).filter((r) => !r.deletedAt);
    const money = (c) => (c == null ? null : { v: c / 100, fmt: 'money' });
    let filas;
    if (tipo === 'productos') filas = reg.sort((a, b) => String(a.code).localeCompare(String(b.code), 'es', { numeric: true })).map((p) => [p.code, p.nombre, p.categoria, p.estado, p.modoVenta, money(p.precioComercialCentavos), money(p.precioSugeridoCentavos), p.stockMinimo, p.descripcion]);
    else if (tipo === 'bobinas') {
      const g = (cg) => (cg == null ? null : { v: cg / 100, fmt: 'money' });
      filas = reg.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true })).map((b) => [b.codigo, b.marca, b.material, b.color, b.diametroMm, g(b.pesoInicialCg), g(b.taraCg), money(b.costoCentavos), b.proveedor, b.fechaCompra, b.lote, b.ubicacion, g(b.saldoCache)]);
    } else if (tipo === 'clientes') filas = reg.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map((c) => [c.nombre, c.telefono, c.email, c.direccion, c.cuit, c.observaciones]);
    else filas = reg.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).map((s) => [s.nombre, s.unidad, money(s.costoUnitarioCentavos), s.stockMinimoMilli == null ? null : { v: s.stockMinimoMilli / 1000, fmt: 'money' }, s.proveedor, s.ubicacion, { v: s.stockMilli / 1000, fmt: 'money' }]);
    return [enc, ...filas];
  }

  textoResumen(r) { return `${r.creados} nuevos, ${r.actualizados} actualizados, ${r.omitidos} omitidos, ${r.errores} con errores`; }
}
