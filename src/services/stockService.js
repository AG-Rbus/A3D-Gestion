// Insumos y productos terminados: mismo libro inmutable (stockMovements) que las bobinas. Ningún movimiento deja saldo negativo;
// un faltante exige un ajuste de inventario con motivo en la misma transacción (R-04). Reservas: solo para terminados.

import { insumoVacio, validateInsumo, idStockTerminado, disponible, assertCantidadEntera, FaltanteStockError } from '../domain/stockRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { divRound } from '../domain/money.js';

const COLS_INS = ['supplies', 'stockMovements'];
const COLS_FIN = ['finishedStock', 'stockMovements', 'reservations', 'products', 'productVariants'];
const motivoReq = (m, que) => { const t = String(m ?? '').trim(); if (!t) throw new ValidationError(`Indicá el motivo de ${que}: queda registrado.`); return t; };

/** Asiento genérico en el libro para insumos y terminados. `item` es el registro a actualizar (campo de saldo según tipo). */
async function asentar(tx, ctx, itemTipo, item, campo, { tipo, cantidad, motivo, refTipo = null, refId = null, costoUnitarioCentavos = null, reversaDeId = null, clave = null }) {
  const saldo = (item[campo] ?? 0) + cantidad;
  if (saldo < 0) throw new ValidationError('El movimiento dejaría el saldo negativo.');
  const secuencia = (item.ultimaSecuencia ?? 0) + 1;
  const mov = newRecord({
    fecha: nowIso(), tipo, itemTipo, itemId: item.id, secuencia, cantidad, unidad: itemTipo === 'insumo' ? 'milli' : 'u', saldoResultante: saldo,
    costoUnitarioCentavos, valorCentavos: costoUnitarioCentavos == null ? 0 : (itemTipo === 'insumo' ? divRound(cantidad * costoUnitarioCentavos, 1000) : cantidad * costoUnitarioCentavos),
    motivo: motivo ?? '', refTipo, refId, reversaDeId, claveOperacion: clave
  }, ctx);
  await tx.add('stockMovements', mov);
  const nuevo = touch(item, { [campo]: saldo, ultimaSecuencia: secuencia }, ctx);
  await tx.put(itemTipo === 'insumo' ? 'supplies' : 'finishedStock', nuevo);
  return { item: nuevo, movimiento: mov };
}

/** Ingreso de piezas terminadas (producción o ajuste). Debe correr en una transacción con COLS_FIN. */
export async function ingresarTerminadoEnTx(tx, ctx, { productId, variantId = null, cantidad, motivo, refTipo = null, refId = null, costoUnitarioCentavos = null, tipo = 'ingreso_terminado', clave = null }) {
  const id = idStockTerminado(productId, variantId);
  let fs = await tx.get('finishedStock', id);
  if (!fs) { fs = { ...newRecord({ productId, variantId: variantId || null, enMano: 0, reservado: 0, ultimaSecuencia: 0 }, ctx), id }; await tx.add('finishedStock', fs); }
  return asentar(tx, ctx, 'terminado', fs, 'enMano', { tipo, cantidad, motivo, refTipo, refId, costoUnitarioCentavos, clave });
}

/** Reserva hasta `cantidad` piezas disponibles para un ítem de pedido. Devuelve las reservadas. Corre en transacción con COLS_FIN. */
export async function reservarEnTx(tx, ctx, { productId, variantId = null, cantidad, orderId, orderItemId }) {
  const fs = await tx.get('finishedStock', idStockTerminado(productId, variantId));
  const puede = Math.min(cantidad, disponible(fs));
  if (puede <= 0) return 0;
  await tx.add('reservations', newRecord({ orderId, orderItemId, itemTipo: 'terminado', itemId: fs.id, cantidad: puede, estado: 'activa', fecha: nowIso() }, ctx));
  await tx.put('finishedStock', touch(fs, { reservado: (fs.reservado ?? 0) + puede }, ctx));
  return puede;
}

/** Libera (o consume, al entregar) las reservas activas de un ítem. Devuelve la cantidad. */
export async function cerrarReservasEnTx(tx, ctx, { orderItemId, nuevoEstado, hasta = Infinity }) {
  let restante = hasta; let total = 0;
  const activas = (await tx.getAll('reservations')).filter((r) => r.orderItemId === orderItemId && r.estado === 'activa');
  for (const r of activas) {
    if (restante <= 0) break;
    const fs = await tx.get('finishedStock', r.itemId);
    if (r.cantidad <= restante) {
      await tx.put('reservations', touch(r, { estado: nuevoEstado }, ctx));
      await tx.put('finishedStock', touch(fs, { reservado: Math.max(0, (fs.reservado ?? 0) - r.cantidad) }, ctx));
      restante -= r.cantidad; total += r.cantidad;
    } else { // parcial: divide la reserva
      await tx.put('reservations', touch(r, { cantidad: r.cantidad - restante }, ctx));
      await tx.add('reservations', newRecord({ orderId: r.orderId, orderItemId: r.orderItemId, itemTipo: r.itemTipo, itemId: r.itemId, cantidad: restante, estado: nuevoEstado, fecha: r.fecha }, ctx));
      await tx.put('finishedStock', touch(fs, { reservado: Math.max(0, (fs.reservado ?? 0) - restante) }, ctx));
      total += restante; restante = 0;
    }
  }
  return total;
}

/** Salida por entrega al cliente. Usa primero lo reservado; exige que haya en mano. */
export async function entregarTerminadoEnTx(tx, ctx, { productId, variantId = null, cantidad, orderId, orderItemId, motivo, clave = null }) {
  const id = idStockTerminado(productId, variantId);
  const fs = await tx.get('finishedStock', id);
  const enMano = fs?.enMano ?? 0;
  const propias = (await tx.getAll('reservations')).filter((r) => r.orderItemId === orderItemId && r.estado === 'activa').reduce((a, r) => a + r.cantidad, 0);
  const utilizable = fs ? Math.min(enMano, disponible(fs) + propias) : 0; // no se toma lo reservado para otros pedidos
  if (!fs || utilizable < cantidad) throw new FaltanteStockError('productos terminados', utilizable, cantidad, ' u.');
  await cerrarReservasEnTx(tx, ctx, { orderItemId, nuevoEstado: 'consumida', hasta: cantidad });
  const fs2 = await tx.get('finishedStock', id);
  return asentar(tx, ctx, 'terminado', fs2, 'enMano', { tipo: 'entrega_venta', cantidad: -cantidad, motivo, refTipo: 'pedido', refId: orderId, clave });
}

/** Salida de piezas terminadas que no son una venta (regalo o muestra). Solo se toma lo disponible (no lo reservado). */
export async function retirarTerminadoEnTx(tx, ctx, { productId, variantId = null, cantidad, tipo, motivo, refTipo = null, refId = null, clave = null }) {
  const id = idStockTerminado(productId, variantId);
  const fs = await tx.get('finishedStock', id);
  const libres = fs ? disponible(fs) : 0;
  if (libres < cantidad) throw new FaltanteStockError('productos terminados', libres, cantidad, ' u.');
  return asentar(tx, ctx, 'terminado', fs, 'enMano', { tipo, cantidad: -cantidad, motivo, refTipo, refId, clave });
}

/** Consumo de un insumo dentro de una transacción ya abierta (con regla del faltante). Devuelve {item, movimientos}. */
export async function consumirInsumoEnTx(tx, ctx, supplyId, cantidadMilli, { motivo = 'Consumo', ajusteMotivo = null, refTipo = null, refId = null, clave = null } = {}) {
  assertCantidadEntera(cantidadMilli);
  let s = await tx.get('supplies', supplyId);
  if (!s || s.deletedAt) throw new NotFoundError('supplies', supplyId);
  const movs = [];
  if (cantidadMilli > s.stockMilli) {
    if (!String(ajusteMotivo ?? '').trim()) throw new FaltanteStockError(s.nombre, s.stockMilli / 1000, cantidadMilli / 1000, ` ${s.unidad}`);
    const r = await asentar(tx, ctx, 'insumo', s, 'stockMilli', { tipo: 'ajuste_inventario', cantidad: cantidadMilli - s.stockMilli, motivo: `Ajuste por faltante en consumo: ${String(ajusteMotivo).trim()}`, refTipo, refId, clave });
    s = r.item; movs.push(r.movimiento);
  }
  const r2 = await asentar(tx, ctx, 'insumo', s, 'stockMilli', { tipo: 'consumo_produccion', cantidad: -cantidadMilli, motivo, refTipo, refId, costoUnitarioCentavos: s.costoUnitarioCentavos, clave });
  movs.push(r2.movimiento);
  return { item: r2.item, movimientos: movs };
}

export class StockService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  // ---------- Insumos ----------
  async listarInsumos() { return (await this.store.getAll('supplies')).filter((s) => !s.deletedAt).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')); }

  async crearInsumo(datos, clave) {
    return runOnce(this.store, COLS_INS, clave, this.ctx, async (tx) => {
      const d = { ...insumoVacio(), ...datos, nombre: String(datos.nombre ?? '').trim() };
      const err = validateInsumo(d, await tx.getAll('supplies'));
      if (err.length) throw new ValidationError('El insumo tiene errores.', err);
      const rec = newRecord({ ...d, stockMilli: 0, ultimaSecuencia: 0 }, this.ctx);
      await tx.add('supplies', rec);
      await audit(tx, this.ctx, 'insumo_creado', 'supplies', rec.id, `Insumo ${rec.nombre} creado`);
      return rec;
    });
  }

  async actualizarInsumo(id, cambios) {
    return this.store.transaction([...COLS_INS, 'auditLog'], 'rw', async (tx) => {
      const s = await tx.get('supplies', id);
      if (!s || s.deletedAt) throw new NotFoundError('supplies', id);
      const permitidos = ['nombre', 'unidad', 'costoUnitarioCentavos', 'stockMinimoMilli', 'proveedor', 'ubicacion', 'observaciones'];
      const n = touch(s, Object.fromEntries(permitidos.filter((k) => k in cambios).map((k) => [k, typeof cambios[k] === 'string' ? cambios[k].trim() : cambios[k]])), this.ctx);
      const err = validateInsumo(n, await tx.getAll('supplies'));
      if (err.length) throw new ValidationError('El insumo tiene errores.', err);
      await tx.put('supplies', n);
      await audit(tx, this.ctx, 'insumo_actualizado', 'supplies', id, `Insumo ${n.nombre} actualizado`);
      return n;
    });
  }

  async eliminarInsumo(id) {
    return this.store.transaction([...COLS_INS, 'recipeLines', 'auditLog'], 'rw', async (tx) => {
      const s = await tx.get('supplies', id);
      if (!s || s.deletedAt) throw new NotFoundError('supplies', id);
      const mov = (await tx.getAll('stockMovements')).some((m) => m.itemTipo === 'insumo' && m.itemId === id);
      const usado = (await tx.getAll('recipeLines')).some((l) => l.supplyId === id && !l.deletedAt);
      if (mov || usado) throw new ValidationError(`"${s.nombre}" tiene movimientos o recetas asociadas: no se elimina para conservar el historial.`);
      await tx.put('supplies', touch(s, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'insumo_eliminado', 'supplies', id, `Insumo ${s.nombre} eliminado`);
    });
  }

  async #insumo(tx, id) {
    const s = await tx.get('supplies', id);
    if (!s || s.deletedAt) throw new NotFoundError('supplies', id);
    return s;
  }

  /** Compra: suma stock y actualiza el costo unitario vigente (el libro conserva el costo de cada compra). */
  async comprarInsumo(id, { cantidadMilli, costoUnitarioCentavos = null, proveedor = '' }, clave) {
    assertCantidadEntera(cantidadMilli);
    return runOnce(this.store, COLS_INS, clave, this.ctx, async (tx) => {
      let s = await this.#insumo(tx, id);
      const costo = costoUnitarioCentavos ?? s.costoUnitarioCentavos;
      if (!Number.isSafeInteger(costo) || costo < 0) throw new ValidationError('El costo unitario debe ser 0 o mayor.');
      const r = await asentar(tx, this.ctx, 'insumo', s, 'stockMilli', { tipo: 'compra', cantidad: cantidadMilli, motivo: proveedor ? `Compra a ${proveedor}` : 'Compra', costoUnitarioCentavos: costo, clave });
      const act = touch(r.item, { costoUnitarioCentavos: costo }, this.ctx); await tx.put('supplies', act);
      await audit(tx, this.ctx, 'insumo_compra', 'supplies', id, `Compra de ${cantidadMilli / 1000} ${s.unidad} de ${s.nombre}`);
      return { ...r, item: act };
    });
  }

  /** Consumo con la regla del faltante: si supera el saldo, exige `ajuste: {motivo}` y lo registra en la misma transacción. */
  async consumirInsumo(id, cantidadMilli, { motivo = 'Consumo', ajuste = null, refTipo = null, refId = null } = {}, clave) {
    assertCantidadEntera(cantidadMilli);
    return runOnce(this.store, COLS_INS, clave, this.ctx, async (tx) => {
      let s = await this.#insumo(tx, id);
      const movs = [];
      if (cantidadMilli > s.stockMilli) {
        if (!ajuste) throw new FaltanteStockError(s.nombre, s.stockMilli / 1000, cantidadMilli / 1000, ` ${s.unidad}`);
        const r = await asentar(tx, this.ctx, 'insumo', s, 'stockMilli', { tipo: 'ajuste_inventario', cantidad: cantidadMilli - s.stockMilli, motivo: `Ajuste por faltante en consumo: ${motivoReq(ajuste.motivo, 'el ajuste')}`, refTipo, refId, clave });
        s = r.item; movs.push(r.movimiento);
      }
      const r2 = await asentar(tx, this.ctx, 'insumo', s, 'stockMilli', { tipo: 'consumo_produccion', cantidad: -cantidadMilli, motivo, refTipo, refId, costoUnitarioCentavos: s.costoUnitarioCentavos, clave });
      movs.push(r2.movimiento);
      await audit(tx, this.ctx, 'insumo_consumo', 'supplies', id, `Consumo de ${cantidadMilli / 1000} ${s.unidad} de ${s.nombre}`);
      return { item: r2.item, movimientos: movs };
    });
  }

  /** Ajuste por recuento: fija el stock contado (motivo obligatorio). */
  async ajustarInsumo(id, stockContadoMilli, motivo, clave) {
    if (!Number.isSafeInteger(stockContadoMilli) || stockContadoMilli < 0) throw new ValidationError('El stock contado debe ser 0 o mayor.');
    return runOnce(this.store, COLS_INS, clave, this.ctx, async (tx) => {
      const s = await this.#insumo(tx, id);
      const delta = stockContadoMilli - s.stockMilli;
      if (delta === 0) throw new ValidationError('El stock contado coincide con el registrado: no hay nada que ajustar.');
      const r = await asentar(tx, this.ctx, 'insumo', s, 'stockMilli', { tipo: 'ajuste_inventario', cantidad: delta, motivo: motivoReq(motivo, 'el ajuste de inventario'), costoUnitarioCentavos: s.costoUnitarioCentavos, clave });
      await audit(tx, this.ctx, 'insumo_ajuste', 'supplies', id, `Ajuste de ${s.nombre}: ${s.stockMilli / 1000} → ${stockContadoMilli / 1000} ${s.unidad}`);
      return r;
    });
  }

  async movimientosInsumo(id) { return this.#movs('insumo', id); }
  async #movs(tipo, id) { return (await this.store.getAll('stockMovements')).filter((m) => m.itemTipo === tipo && m.itemId === id).sort((a, b) => (b.secuencia ?? 0) - (a.secuencia ?? 0)); }

  async resumenInsumos() {
    const l = await this.listarInsumos();
    const bajos = l.filter((s) => s.stockMinimoMilli != null && s.stockMilli <= s.stockMinimoMilli);
    return { cantidad: l.length, valorCentavos: l.reduce((a, s) => a + divRound(s.stockMilli * s.costoUnitarioCentavos, 1000), 0), bajos };
  }

  // ---------- Productos terminados ----------
  async listarTerminados() {
    const [fss, ps, vs] = await Promise.all([this.store.getAll('finishedStock'), this.store.getAll('products'), this.store.getAll('productVariants')]);
    return fss.filter((f) => !f.deletedAt).map((f) => {
      const p = ps.find((x) => x.id === f.productId); const v = f.variantId ? vs.find((x) => x.id === f.variantId) : null;
      return { ...f, disponible: disponible(f), producto: p || null, variante: v || null };
    }).sort((a, b) => String(a.producto?.code).localeCompare(String(b.producto?.code), 'es', { numeric: true }));
  }

  /** Stock disponible/reservado de un producto (suma de variantes) para mostrarlo en Productos. */
  async stockDeProducto(productId) {
    const l = (await this.listarTerminados()).filter((f) => f.productId === productId);
    return { enMano: l.reduce((a, f) => a + f.enMano, 0), reservado: l.reduce((a, f) => a + f.reservado, 0), disponible: l.reduce((a, f) => a + f.disponible, 0) };
  }

  async #productoValido(tx, productId, variantId) {
    const p = await tx.get('products', productId);
    if (!p || p.deletedAt) throw new NotFoundError('products', productId);
    if (variantId) { const v = await tx.get('productVariants', variantId); if (!v || v.deletedAt || v.productId !== productId) throw new NotFoundError('productVariants', variantId); }
    return p;
  }

  /** Ingreso manual (stock inicial, producción fuera de trabajos). Motivo obligatorio. */
  async ingresarTerminados({ productId, variantId = null, cantidad, motivo, costoUnitarioCentavos = null }, clave) {
    assertCantidadEntera(cantidad);
    return runOnce(this.store, COLS_FIN, clave, this.ctx, async (tx) => {
      const p = await this.#productoValido(tx, productId, variantId);
      const r = await ingresarTerminadoEnTx(tx, this.ctx, { productId, variantId, cantidad, motivo: motivoReq(motivo, 'el ingreso'), costoUnitarioCentavos, refTipo: 'manual', clave });
      await audit(tx, this.ctx, 'terminado_ingreso', 'finishedStock', r.item.id, `Ingreso de ${cantidad} u. de ${p.code}`);
      return r;
    });
  }

  /** Ajuste por recuento físico de terminados: fija lo contado (no puede quedar por debajo de lo reservado). */
  async ajustarTerminados({ productId, variantId = null, contado, motivo }, clave) {
    if (!Number.isSafeInteger(contado) || contado < 0) throw new ValidationError('La cantidad contada debe ser 0 o mayor.');
    return runOnce(this.store, COLS_FIN, clave, this.ctx, async (tx) => {
      const p = await this.#productoValido(tx, productId, variantId);
      const fs = await tx.get('finishedStock', idStockTerminado(productId, variantId));
      const actual = fs?.enMano ?? 0;
      if (contado === actual) throw new ValidationError('La cantidad contada coincide con la registrada: no hay nada que ajustar.');
      if (contado < (fs?.reservado ?? 0)) throw new ValidationError(`Hay ${fs.reservado} u. reservadas para pedidos: no se puede dejar el stock en ${contado}. Liberá la reserva (cancelando o modificando el pedido) o ajustá a ${fs.reservado} o más.`);
      const r = await ingresarTerminadoEnTx(tx, this.ctx, { productId, variantId, cantidad: contado - actual, motivo: motivoReq(motivo, 'el ajuste de inventario'), tipo: 'ajuste_inventario', refTipo: 'manual', clave });
      await audit(tx, this.ctx, 'terminado_ajuste', 'finishedStock', r.item.id, `Ajuste de ${p.code}: ${actual} → ${contado} u.`);
      return r;
    });
  }

  async movimientosTerminado(productId, variantId = null) { return this.#movs('terminado', idStockTerminado(productId, variantId)); }
}
