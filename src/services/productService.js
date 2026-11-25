// Casos de uso de productos y variantes. Ver documentacion/02 (Product, ProductVariant) y documentacion/03.
// Reglas: el código es único; un producto con historial no se elimina (se marca discontinuado);
// los cambios no alteran el historial comercial (presupuestos y pedidos guardan su propia instantánea, R-09).

import { assertValidProduct, assertValidVariant, productoVacio } from '../domain/productRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { clonarReceta } from './recipeService.js';

const CAMPOS_EDITABLES = [
  'code', 'nombre', 'descripcion', 'categoria', 'estado', 'modoVenta', 'precioComercialCentavos', 'precioSugeridoCentavos',
  'dimensiones', 'pesoCg', 'tiempoImpresionMin', 'tiempoManualMin', 'stockMinimo', 'observaciones', 'instrucciones', 'esDemo'
];

function limpiarTextos(d) {
  const out = { ...d };
  for (const k of ['code', 'nombre', 'descripcion', 'categoria', 'observaciones', 'instrucciones']) if (typeof out[k] === 'string') out[k] = out[k].trim();
  return out;
}

function soloEditables(d) {
  const out = {};
  for (const k of CAMPOS_EDITABLES) if (k in d) out[k] = d[k];
  return out;
}

export class ProductService {
  /** @param settings SettingsService (para la numeración de códigos) */
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  async listar() {
    return (await this.store.getAll('products')).filter((p) => !p.deletedAt && !p.sistema);
  }

  async categorias() {
    return [...new Set((await this.listar()).map((p) => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  }

  async obtener(id) {
    const producto = await this.store.get('products', id);
    if (!producto || producto.deletedAt) throw new NotFoundError('products', id);
    const [variantes, imagenes] = await Promise.all([
      this.store.getAll('productVariants'), this.store.getAll('productImages')
    ]);
    return {
      producto,
      variantes: variantes.filter((v) => v.productId === id && !v.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      imagenes: imagenes.filter((i) => i.productId === id && !i.deletedAt).sort((a, b) => a.orden - b.orden)
    };
  }

  /** Genera un código libre con la numeración configurada (PROD-0001...). Dentro de una transacción con 'counters' y 'products'. */
  async #codigoLibre(tx, settings, existentes) {
    const usados = new Set(existentes.filter((p) => !p.deletedAt).map((p) => String(p.code).trim().toLowerCase()));
    for (let i = 0; i < 1000; i++) {
      const c = await nextNumber(tx, 'producto', settings, this.ctx);
      if (!usados.has(c.toLowerCase())) return c;
    }
    throw new ValidationError('No se pudo generar un código libre. Indicá uno manualmente.');
  }

  /** @param clave clave de operación (anti doble clic), la genera la pantalla al abrir el formulario */
  async crear(datos, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, ['products', 'counters'], clave, this.ctx, async (tx) => {
      const existentes = await tx.getAll('products');
      const base = { ...productoVacio(), ...limpiarTextos(soloEditables(datos)) };
      if (!base.code) base.code = await this.#codigoLibre(tx, settings, existentes);
      const rec = newRecord(base, this.ctx);
      assertValidProduct(rec, existentes);
      await tx.add('products', rec);
      await audit(tx, this.ctx, 'producto_creado', 'products', rec.id, `Producto ${rec.code} creado`);
      return rec;
    });
  }

  async actualizar(id, cambios) {
    return this.store.transaction(['products', 'auditLog'], 'rw', async (tx) => {
      const actual = await tx.get('products', id);
      if (!actual || actual.deletedAt) throw new NotFoundError('products', id);
      const nuevo = touch(actual, limpiarTextos(soloEditables(cambios)), this.ctx);
      assertValidProduct(nuevo, await tx.getAll('products'));
      await tx.put('products', nuevo);
      const estadoCambio = actual.estado !== nuevo.estado ? ` (estado: ${actual.estado} → ${nuevo.estado})` : '';
      await audit(tx, this.ctx, 'producto_actualizado', 'products', id, `Producto ${nuevo.code} actualizado${estadoCambio}`);
      return nuevo;
    });
  }

  /**
   * Elimina (borrado lógico) solo si no tiene historial. Con historial hay que marcarlo como discontinuado
   * para no romper presupuestos, pedidos ni movimientos que lo referencian.
   */
  async eliminar(id) {
    return this.store.transaction(
      ['products', 'productVariants', 'productImages', 'recipes', 'orderItems', 'quoteItems', 'finishedStock', 'stockMovements', 'auditLog'], 'rw',
      async (tx) => {
        const p = await tx.get('products', id);
        if (!p || p.deletedAt) throw new NotFoundError('products', id);
        const usos = [];
        if ((await tx.getAll('recipes')).some((r) => r.productId === id && !r.deletedAt)) usos.push('recetas');
        if ((await tx.getAll('quoteItems')).some((q) => q.productId === id)) usos.push('presupuestos');
        if ((await tx.getAll('orderItems')).some((o) => o.productId === id)) usos.push('pedidos');
        if ((await tx.getAll('finishedStock')).some((f) => f.productId === id)) usos.push('stock de productos terminados');
        if ((await tx.getAll('stockMovements')).some((m) => m.itemTipo === 'terminado' && m.itemId === id)) usos.push('movimientos de stock');
        if (usos.length) {
          throw new ValidationError(`No se puede eliminar "${p.code}": tiene ${usos.join(', ')}. Marcalo como discontinuado para conservar el historial.`);
        }
        const ahora = nowIso();
        await tx.put('products', touch(p, { deletedAt: ahora }, this.ctx));
        for (const v of (await tx.getAll('productVariants')).filter((x) => x.productId === id && !x.deletedAt)) await tx.put('productVariants', touch(v, { deletedAt: ahora }, this.ctx));
        for (const i of (await tx.getAll('productImages')).filter((x) => x.productId === id && !x.deletedAt)) await tx.put('productImages', touch(i, { deletedAt: ahora }, this.ctx));
        await audit(tx, this.ctx, 'producto_eliminado', 'products', id, `Producto ${p.code} eliminado`);
      });
  }

  /**
   * Duplica un producto con sus variantes y fotos (las fotos comparten el mismo archivo).
   * La copia queda INACTIVA y con código nuevo, para no publicarla por error antes de revisarla.
   * No copia stock, historial ni movimientos. Las recetas se copian con su versión vigente (como versión 1).
   */
  async duplicar(id, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, ['products', 'productVariants', 'productImages', 'recipes', 'recipeVersions', 'recipeLines', 'counters'], clave, this.ctx, async (tx) => {
      const origen = await tx.get('products', id);
      if (!origen || origen.deletedAt) throw new NotFoundError('products', id);
      const existentes = await tx.getAll('products');
      const { id: _i, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, schemaVersion: _s, ...resto } = origen;
      const copia = newRecord({
        ...resto, code: await this.#codigoLibre(tx, settings, existentes),
        nombre: `${origen.nombre} (copia)`.slice(0, 120), estado: 'inactivo', precioSugeridoCentavos: origen.precioSugeridoCentavos
      }, this.ctx);
      assertValidProduct(copia, existentes);
      await tx.add('products', copia);
      const mapaVariantes = new Map();
      for (const v of (await tx.getAll('productVariants')).filter((x) => x.productId === id && !x.deletedAt)) {
        const { id: _vi, createdAt: _vc, updatedAt: _vu, createdBy: _vcb, updatedBy: _vub, schemaVersion: _vs, ...vr } = v;
        const vc = newRecord({ ...vr, productId: copia.id }, this.ctx);
        mapaVariantes.set(v.id, vc.id);
        await tx.add('productVariants', vc);
      }
      for (const r of (await tx.getAll('recipes')).filter((x) => x.productId === id && !x.deletedAt)) {
        await clonarReceta(tx, this.ctx, r, { productId: copia.id, variantId: r.variantId ? (mapaVariantes.get(r.variantId) || null) : null, nombre: r.nombre });
      }
      for (const im of (await tx.getAll('productImages')).filter((x) => x.productId === id && !x.deletedAt)) {
        const { id: _ii, createdAt: _ic, updatedAt: _iu, createdBy: _icb, updatedBy: _iub, schemaVersion: _is, ...ir } = im;
        await tx.add('productImages', newRecord({ ...ir, productId: copia.id }, this.ctx));
      }
      await audit(tx, this.ctx, 'producto_duplicado', 'products', copia.id, `Producto ${origen.code} duplicado como ${copia.code}`);
      return copia;
    });
  }

  // ---------- Variantes ----------
  async agregarVariante(productId, datos) {
    return this.store.transaction(['products', 'productVariants', 'auditLog'], 'rw', async (tx) => {
      const p = await tx.get('products', productId);
      if (!p || p.deletedAt) throw new NotFoundError('products', productId);
      const hermanas = (await tx.getAll('productVariants')).filter((v) => v.productId === productId && !v.deletedAt);
      const rec = newRecord({
        productId, atributos: { color: '', tamano: '', material: '', terminacion: '', ...(datos.atributos || {}) },
        codigo: String(datos.codigo ?? '').trim(), precioCentavos: datos.precioCentavos ?? null
      }, this.ctx);
      for (const k of Object.keys(rec.atributos)) if (typeof rec.atributos[k] === 'string') rec.atributos[k] = rec.atributos[k].trim();
      assertValidVariant(rec, hermanas);
      await tx.add('productVariants', rec);
      await audit(tx, this.ctx, 'variante_agregada', 'productVariants', rec.id, `Variante agregada a ${p.code}`);
      return rec;
    });
  }

  async actualizarVariante(variantId, datos) {
    return this.store.transaction(['productVariants', 'auditLog'], 'rw', async (tx) => {
      const actual = await tx.get('productVariants', variantId);
      if (!actual || actual.deletedAt) throw new NotFoundError('productVariants', variantId);
      const hermanas = (await tx.getAll('productVariants')).filter((v) => v.productId === actual.productId && !v.deletedAt);
      const nuevo = touch(actual, {
        atributos: { ...actual.atributos, ...(datos.atributos || {}) },
        codigo: 'codigo' in datos ? String(datos.codigo ?? '').trim() : actual.codigo,
        precioCentavos: 'precioCentavos' in datos ? datos.precioCentavos : actual.precioCentavos
      }, this.ctx);
      for (const k of Object.keys(nuevo.atributos)) if (typeof nuevo.atributos[k] === 'string') nuevo.atributos[k] = nuevo.atributos[k].trim();
      assertValidVariant(nuevo, hermanas);
      await tx.put('productVariants', nuevo);
      await audit(tx, this.ctx, 'variante_actualizada', 'productVariants', variantId, 'Variante actualizada');
      return nuevo;
    });
  }

  async eliminarVariante(variantId) {
    return this.store.transaction(['productVariants', 'recipes', 'orderItems', 'quoteItems', 'finishedStock', 'auditLog'], 'rw', async (tx) => {
      const v = await tx.get('productVariants', variantId);
      if (!v || v.deletedAt) throw new NotFoundError('productVariants', variantId);
      const usada = (await tx.getAll('recipes')).some((r) => r.variantId === variantId && !r.deletedAt)
        || (await tx.getAll('quoteItems')).some((q) => q.variantId === variantId)
        || (await tx.getAll('orderItems')).some((o) => o.variantId === variantId)
        || (await tx.getAll('finishedStock')).some((f) => f.variantId === variantId);
      if (usada) throw new ValidationError('La variante tiene recetas, presupuestos, pedidos o stock asociados y no se puede eliminar.');
      await tx.put('productVariants', touch(v, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'variante_eliminada', 'productVariants', variantId, 'Variante eliminada');
    });
  }
}
