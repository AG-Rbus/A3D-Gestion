// Clientes: ficha, búsqueda de duplicados (aviso) e historial vinculado. Un cliente con historial no se elimina: se archiva.

import { clienteVacio, validateCliente, similares, assertValid } from '../domain/orderRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';

const COLS = ['customers', 'counters'];
const CAMPOS = ['nombre', 'telefono', 'email', 'direccion', 'cuit', 'observaciones'];
const limpio = (d) => Object.fromEntries(CAMPOS.filter((k) => k in d).map((k) => [k, String(d[k] ?? '').trim()]));

export async function crearClienteEnTx(tx, ctx, settings, datos) {
  const d = { ...clienteVacio(), ...limpio(datos) };
  assertValid(validateCliente(d), 'El cliente tiene errores.');
  const rec = newRecord({ ...d, codigo: await nextNumber(tx, 'cliente', settings, ctx), activo: true }, ctx);
  await tx.add('customers', rec);
  await audit(tx, ctx, 'cliente_creado', 'customers', rec.id, `Cliente ${rec.codigo} ${rec.nombre} creado`);
  return rec;
}

export class CustomerService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  async listar({ incluirArchivados = false } = {}) {
    const [cs, qs, os] = await Promise.all(['customers', 'quotes', 'orders'].map((c) => this.store.getAll(c)));
    const cuenta = (l) => { const m = new Map(); for (const x of l) if (!x.deletedAt && x.customerId) m.set(x.customerId, (m.get(x.customerId) || 0) + 1); return m; };
    const nq = cuenta(qs); const no = cuenta(os);
    return cs.filter((c) => !c.deletedAt && (incluirArchivados || c.activo !== false)).map((c) => ({
      ...c, nPresupuestos: nq.get(c.id) || 0, nPedidos: no.get(c.id) || 0
    })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  async obtener(id) {
    const c = await this.store.get('customers', id);
    if (!c || c.deletedAt) throw new NotFoundError('customers', id);
    const [qs, os, ps] = await Promise.all(['quotes', 'orders', 'payments'].map((x) => this.store.getAll(x)));
    const pedidos = os.filter((o) => o.customerId === id && !o.deletedAt);
    const ids = new Set(pedidos.map((o) => o.id));
    return {
      cliente: c, presupuestos: qs.filter((q) => q.customerId === id && !q.deletedAt), pedidos,
      pagos: ps.filter((p) => ids.has(p.orderId)), similares: similares(c, await this.store.getAll('customers'))
    };
  }

  /** Posibles duplicados de unos datos (para avisar antes de crear). */
  async buscarSimilares(datos) { return similares({ ...clienteVacio(), ...limpio(datos), id: null }, await this.store.getAll('customers')); }

  async crear(datos, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, (tx) => crearClienteEnTx(tx, this.ctx, settings, datos));
  }

  async actualizar(id, cambios) {
    return this.store.transaction(['customers', 'auditLog'], 'rw', async (tx) => {
      const c = await tx.get('customers', id);
      if (!c || c.deletedAt) throw new NotFoundError('customers', id);
      const n = touch(c, limpio(cambios), this.ctx);
      assertValid(validateCliente(n), 'El cliente tiene errores.');
      await tx.put('customers', n);
      await audit(tx, this.ctx, 'cliente_actualizado', 'customers', id, `Cliente ${n.codigo} actualizado`);
      return n;
    });
  }

  async archivar(id, archivar = true) {
    return this.store.transaction(['customers', 'auditLog'], 'rw', async (tx) => {
      const c = await tx.get('customers', id);
      if (!c || c.deletedAt) throw new NotFoundError('customers', id);
      const n = touch(c, { activo: !archivar }, this.ctx);
      await tx.put('customers', n);
      await audit(tx, this.ctx, archivar ? 'cliente_archivado' : 'cliente_reactivado', 'customers', id, `Cliente ${c.codigo} ${archivar ? 'archivado' : 'reactivado'}`);
      return n;
    });
  }

  async eliminar(id) {
    return this.store.transaction(['customers', 'quotes', 'orders', 'auditLog'], 'rw', async (tx) => {
      const c = await tx.get('customers', id);
      if (!c || c.deletedAt) throw new NotFoundError('customers', id);
      const usado = (await tx.getAll('quotes')).some((q) => q.customerId === id && !q.deletedAt) || (await tx.getAll('orders')).some((o) => o.customerId === id && !o.deletedAt);
      if (usado) throw new ValidationError(`${c.nombre} tiene presupuestos o pedidos: no se elimina. Archivalo para ocultarlo de las listas.`);
      await tx.put('customers', touch(c, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'cliente_eliminado', 'customers', id, `Cliente ${c.codigo} eliminado`);
    });
  }
}
