// Imágenes de productos y logotipo. Los archivos se guardan como Blob (nunca Base64), identificados por su
// huella SHA-256; los registros solo guardan la huella. Ver documentacion/01 sección 5 y documentacion/02 (ProductImage).

import { sha256Hex } from '../domain/hash.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit } from './records.js';
import { nowIso } from '../domain/hash.js';

export class ImageService {
  /** @param settings SettingsService (solo para el logotipo) */
  constructor(store, ctx, settings = null) { this.store = store; this.ctx = ctx; this.settings = settings; }

  /** Guarda el archivo (si todavía no está) y devuelve su huella. Es idempotente: la misma imagen no se duplica. */
  async guardarArchivo(bytes, mime) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new ValidationError('La imagen está vacía.');
    const hash = await sha256Hex(bytes);
    if (!(await this.store.getBlob(hash))) await this.store.putBlob(hash, new Blob([bytes], { type: mime }));
    return hash;
  }

  async listarProducto(productId) {
    const todas = await this.store.getAll('productImages');
    return todas.filter((i) => i.productId === productId && !i.deletedAt).sort((a, b) => a.orden - b.orden);
  }

  async agregarAProducto(productId, { bytes, mime, width, height, variantId = null }) {
    const hash = await this.guardarArchivo(bytes, mime);
    return this.store.transaction(['products', 'productImages', 'auditLog'], 'rw', async (tx) => {
      const producto = await tx.get('products', productId);
      if (!producto || producto.deletedAt) throw new NotFoundError('products', productId);
      const existentes = (await tx.getAll('productImages')).filter((i) => i.productId === productId && !i.deletedAt);
      if (existentes.some((i) => i.hash === hash)) throw new ValidationError('Esa foto ya está cargada en este producto.');
      const orden = existentes.length ? Math.max(...existentes.map((i) => i.orden)) + 1 : 0;
      const rec = newRecord({ productId, variantId, hash, orden, ancho: width ?? null, alto: height ?? null, bytes: bytes.length, mime: mime ?? null }, this.ctx);
      await tx.add('productImages', rec);
      await audit(tx, this.ctx, 'foto_agregada', 'productImages', rec.id, `Foto agregada a ${producto.code}`);
      return rec;
    });
  }

  /** Quita la foto del producto (borrado lógico). El archivo se conserva por si otra referencia lo usa. */
  async quitar(imageId) {
    return this.store.transaction(['productImages', 'auditLog'], 'rw', async (tx) => {
      const img = await tx.get('productImages', imageId);
      if (!img || img.deletedAt) throw new NotFoundError('productImages', imageId);
      await tx.put('productImages', touch(img, { deletedAt: nowIso() }, this.ctx));
      const restantes = (await tx.getAll('productImages')).filter((i) => i.productId === img.productId && !i.deletedAt && i.id !== imageId).sort((a, b) => a.orden - b.orden);
      for (let n = 0; n < restantes.length; n++) if (restantes[n].orden !== n) await tx.put('productImages', touch(restantes[n], { orden: n }, this.ctx));
      await audit(tx, this.ctx, 'foto_quitada', 'productImages', imageId, 'Foto quitada del producto');
    });
  }

  /** Reordena las fotos del producto. `idsEnOrden` debe contener exactamente las fotos actuales. La primera es la principal. */
  async reordenar(productId, idsEnOrden) {
    return this.store.transaction(['productImages', 'auditLog'], 'rw', async (tx) => {
      const actuales = (await tx.getAll('productImages')).filter((i) => i.productId === productId && !i.deletedAt);
      const a = new Set(actuales.map((i) => i.id));
      if (idsEnOrden.length !== a.size || idsEnOrden.some((id) => !a.has(id)) || new Set(idsEnOrden).size !== a.size) {
        throw new ValidationError('El orden recibido no coincide con las fotos del producto.');
      }
      const porId = new Map(actuales.map((i) => [i.id, i]));
      for (let n = 0; n < idsEnOrden.length; n++) {
        const img = porId.get(idsEnOrden[n]);
        if (img.orden !== n) await tx.put('productImages', touch(img, { orden: n }, this.ctx));
      }
      await audit(tx, this.ctx, 'fotos_reordenadas', 'productImages', productId, 'Orden de fotos actualizado');
    });
  }

  /** Foto de una bobina (una sola). La foto anterior queda sin uso y se limpia con «Imágenes sin uso». */
  async asignarFotoBobina(spoolId, { bytes, mime }) {
    const hash = await this.guardarArchivo(bytes, mime);
    return this.#fotoBobina(spoolId, hash);
  }
  async quitarFotoBobina(spoolId) { return this.#fotoBobina(spoolId, null); }
  async #fotoBobina(spoolId, hash) {
    return this.store.transaction(['spools', 'auditLog'], 'rw', async (tx) => {
      const s = await tx.get('spools', spoolId);
      if (!s || s.deletedAt) throw new NotFoundError('spools', spoolId);
      const n = touch(s, { fotoHash: hash }, this.ctx);
      await tx.put('spools', n);
      await audit(tx, this.ctx, hash ? 'bobina_foto' : 'bobina_foto_quitada', 'spools', spoolId, `${hash ? 'Foto asignada a' : 'Foto quitada de'} la bobina ${s.codigo}`);
      return n;
    });
  }

  /** Guarda el logotipo del emprendimiento (ya procesado) y lo referencia desde la configuración. */
  async guardarLogo({ bytes, mime }) {
    if (!this.settings) throw new ValidationError('Falta el servicio de configuración.');
    const hash = await this.guardarArchivo(bytes, mime);
    const cfg = await this.settings.get();
    cfg.negocio.logoHash = hash;
    await this.settings.save(cfg);
    return hash;
  }

  async quitarLogo() {
    const cfg = await this.settings.get();
    cfg.negocio.logoHash = null;
    await this.settings.save(cfg);
  }

  /**
   * Archivos de imagen que ningún dato referencia (fotos de productos quitadas, logos reemplazados que no están en un
   * presupuesto emitido). Se busca la huella en TODOS los registros (incluidas las instantáneas de presupuestos), salvo en
   * fotos de producto ya eliminadas. Devuelve [{hash, bytes}].
   */
  async huerfanas() {
    const todo = await this.store.exportAll();
    const partes = [];
    for (const [col, registros] of Object.entries(todo.data || todo)) {
      if (!Array.isArray(registros)) continue;
      for (const r of registros) { if (col === 'productImages' && r.deletedAt) continue; partes.push(JSON.stringify(r)); }
    }
    const texto = partes.join('\n');
    const out = [];
    for (const hash of await this.store.listBlobHashes()) {
      if (texto.includes(hash)) continue;
      const b = await this.store.getBlob(hash);
      out.push({ hash, bytes: b ? b.size : 0 });
    }
    return out;
  }

  /** Borra del equipo las imágenes huérfanas. La copia de la carpeta de sincronización no se toca. */
  async limpiarHuerfanas() {
    const l = await this.huerfanas();
    for (const x of l) await this.store.removeBlob(x.hash);
    return { eliminadas: l.length, bytes: l.reduce((a, x) => a + x.bytes, 0) };
  }
}
