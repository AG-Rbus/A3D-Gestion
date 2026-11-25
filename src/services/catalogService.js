// Catálogo comercial: configuraciones guardadas (savedCatalogs) y armado de los datos que se vuelcan al PDF.
// El catálogo nunca expone costos ni márgenes. Precios y stock exacto solo se muestran si la configuración lo pide.

import { configVacia, assertValidConfig, disponibilidad, entraEnSeleccion, etiquetaVariante } from '../domain/catalogRules.js';
import { NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { disponible } from '../domain/stockRules.js';

const clonar = (o) => JSON.parse(JSON.stringify(o));

export class CatalogService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  async listar() { return (await this.store.getAll('savedCatalogs')).filter((c) => !c.deletedAt).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')); }

  async obtener(id) {
    const c = await this.store.get('savedCatalogs', id);
    if (!c || c.deletedAt) throw new NotFoundError('savedCatalogs', id);
    return c;
  }

  #limpiar(datos) {
    const base = configVacia();
    const c = {
      ...base, ...datos, nombre: String(datos.nombre ?? '').trim(),
      seleccion: { ...base.seleccion, ...(datos.seleccion || {}) }, opciones: { ...base.opciones, ...(datos.opciones || {}) }
    };
    for (const k of ['titulo', 'subtitulo', 'textoIntro', 'textoCierre']) c[k] = String(c[k] ?? '').trim();
    assertValidConfig(c);
    return { nombre: c.nombre, titulo: c.titulo, subtitulo: c.subtitulo, textoIntro: c.textoIntro, textoCierre: c.textoCierre, seleccion: clonar(c.seleccion), opciones: clonar(c.opciones) };
  }

  async crear(datos, clave) {
    const c = this.#limpiar(datos);
    return runOnce(this.store, ['savedCatalogs'], clave, this.ctx, async (tx) => {
      const rec = newRecord(c, this.ctx);
      await tx.add('savedCatalogs', rec);
      await audit(tx, this.ctx, 'catalogo_creado', 'savedCatalogs', rec.id, `Catálogo "${rec.nombre}" guardado`);
      return rec;
    });
  }

  async actualizar(id, datos) {
    const c = this.#limpiar(datos);
    return this.store.transaction(['savedCatalogs', 'auditLog'], 'rw', async (tx) => {
      const actual = await tx.get('savedCatalogs', id);
      if (!actual || actual.deletedAt) throw new NotFoundError('savedCatalogs', id);
      const n = touch(actual, c, this.ctx);
      await tx.put('savedCatalogs', n);
      await audit(tx, this.ctx, 'catalogo_actualizado', 'savedCatalogs', id, `Catálogo "${n.nombre}" actualizado`);
      return n;
    });
  }

  async eliminar(id) {
    return this.store.transaction(['savedCatalogs', 'auditLog'], 'rw', async (tx) => {
      const actual = await tx.get('savedCatalogs', id);
      if (!actual || actual.deletedAt) throw new NotFoundError('savedCatalogs', id);
      await tx.put('savedCatalogs', touch(actual, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'catalogo_eliminado', 'savedCatalogs', id, `Catálogo "${actual.nombre}" eliminado`);
    });
  }

  /**
   * Datos para el PDF según una configuración (guardada o no). Agrupa por categoría. Cada producto trae su imagen principal
   * (hash), la disponibilidad y, si la configuración lo permite, precio, código, stock y variantes. Sin costos.
   */
  async armar(config) {
    const base = configVacia();
    const cfg = { ...base, ...config, seleccion: { ...base.seleccion, ...(config.seleccion || {}) }, opciones: { ...base.opciones, ...(config.opciones || {}) } };
    const [productos, variantes, imagenes, finishedStock, settings] = await Promise.all([
      this.store.getAll('products'), this.store.getAll('productVariants'), this.store.getAll('productImages'), this.store.getAll('finishedStock'), this.settings.get()
    ]);
    const o = cfg.opciones;
    const items = productos.filter((p) => !p.sistema && entraEnSeleccion(p, cfg.seleccion, o.incluirInactivos)).map((p) => {
      const stock = finishedStock.filter((f) => f.productId === p.id && !f.deletedAt).reduce((a, f) => a + disponible(f), 0);
      const vars = variantes.filter((v) => v.productId === p.id && !v.deletedAt);
      const imgs = imagenes.filter((i) => i.productId === p.id && !i.deletedAt && !i.variantId).sort((a, b) => a.orden - b.orden);
      const imgsAll = imgs.length ? imgs : imagenes.filter((i) => i.productId === p.id && !i.deletedAt).sort((a, b) => a.orden - b.orden);
      const precio = p.precioComercialCentavos ?? p.precioSugeridoCentavos ?? null;
      return {
        id: p.id, categoria: p.categoria || 'Sin categoría', nombre: p.nombre,
        codigo: o.mostrarCodigos ? p.code : null,
        descripcion: o.mostrarDescripcion ? (p.descripcion || '') : '',
        precioCentavos: o.mostrarPrecios ? precio : null,
        disponibilidad: o.mostrarDisponibilidad ? disponibilidad(p, stock) : null,
        stock: o.mostrarStock ? stock : null,
        variantes: o.mostrarVariantes ? vars.map((v) => ({ etiqueta: etiquetaVariante(v), precioCentavos: o.mostrarPrecios ? (v.precioCentavos ?? null) : null })) : [],
        imagenHash: imgsAll[0]?.hash || null
      };
    }).sort((a, b) => a.categoria.localeCompare(b.categoria, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
    const secciones = [];
    for (const it of items) {
      let s = secciones.find((x) => x.categoria === it.categoria);
      if (!s) { s = { categoria: it.categoria, productos: [] }; secciones.push(s); }
      s.productos.push(it);
    }
    return { config: cfg, negocio: clonar(settings.negocio), moneda: settings.moneda, fecha: new Date().toISOString().slice(0, 10), total: items.length, secciones };
  }
}
