// Escalas por cantidad (documentacion/03 D.2, P11): tabla global editable con override por producto. Arranca vacía: no se inventan descuentos.

import { validateEscala } from '../domain/pricing.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';

const CAMPOS = ['desdeCantidad', 'modo', 'tipo', 'valor', 'productId'];
const pick = (d) => { const o = {}; for (const k of CAMPOS) if (k in d) o[k] = d[k]; if (!o.productId) o.productId = null; return o; };

export class TierService {
  constructor(store, ctx) { this.store = store; this.ctx = ctx; }

  async listar() {
    return (await this.store.getAll('priceTierSets')).filter((t) => !t.deletedAt)
      .sort((a, b) => String(a.productId || '').localeCompare(String(b.productId || '')) || a.desdeCantidad - b.desdeCantidad);
  }

  #validar(t, otras) {
    const e = validateEscala(t);
    if (otras.some((o) => o.id !== t.id && !o.deletedAt && (o.productId || null) === (t.productId || null) && o.desdeCantidad === t.desdeCantidad)) e.push(`Ya hay una escala que empieza en ${t.desdeCantidad} unidades${t.productId ? ' para ese producto' : ''}.`);
    if (e.length) throw new ValidationError('La escala tiene errores.', e);
  }

  async crear(datos, clave) {
    return runOnce(this.store, ['priceTierSets', 'products'], clave, this.ctx, async (tx) => {
      const rec = newRecord(pick(datos), this.ctx);
      if (rec.productId) { const p = await tx.get('products', rec.productId); if (!p || p.deletedAt) throw new NotFoundError('products', rec.productId); }
      this.#validar(rec, await tx.getAll('priceTierSets'));
      await tx.add('priceTierSets', rec);
      await audit(tx, this.ctx, 'escala_creada', 'priceTierSets', rec.id, `Escala desde ${rec.desdeCantidad} u.: ${rec.tipo === 'pct' ? `${rec.valor} %` : 'monto'} (${rec.modo})`);
      return rec;
    });
  }

  async actualizar(id, cambios) {
    return this.store.transaction(['priceTierSets', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('priceTierSets', id);
      if (!a || a.deletedAt) throw new NotFoundError('priceTierSets', id);
      const n = touch(a, pick({ ...a, ...cambios }), this.ctx);
      this.#validar(n, await tx.getAll('priceTierSets'));
      await tx.put('priceTierSets', n);
      await audit(tx, this.ctx, 'escala_actualizada', 'priceTierSets', id, 'Escala actualizada');
      return n;
    });
  }

  /** Los presupuestos emitidos conservan su propia copia de las escalas (en el snapshot), por eso se puede eliminar sin afectarlos. */
  async eliminar(id) {
    return this.store.transaction(['priceTierSets', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('priceTierSets', id);
      if (!a || a.deletedAt) throw new NotFoundError('priceTierSets', id);
      await tx.put('priceTierSets', touch(a, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'escala_eliminada', 'priceTierSets', id, `Escala desde ${a.desdeCantidad} u. eliminada`);
    });
  }
}
