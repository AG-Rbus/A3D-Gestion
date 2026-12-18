// Pedidos, entregas y pagos (Etapa 5). Reglas: transiciones válidas con historial inmutable; reserva automática de productos terminados
// al confirmar; cancelar libera reservas y NO revierte consumos; pagos/entregas inmutables (se corrigen con reversión/reembolso);
// pedidos creados desde un presupuesto congelan sus totales (no se recalculan).

import {
  ETIQUETA_ESTADO, TRANSICIONES, ESTADOS_EDITABLES, ESTADOS_ENTREGABLES, puedeTransicionar, validateItemPedido, validatePago, saldoPedido,
  assertValid, calcularRentabilidad
} from '../domain/orderRules.js';
import { ValidationError, NotFoundError, AppError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { crearClienteEnTx } from './customerService.js';
import { reservarEnTx, cerrarReservasEnTx, entregarTerminadoEnTx, ingresarTerminadoEnTx } from './stockService.js';
import { coloresDeVersion } from '../domain/recipeRules.js';
import { ajustesDeEntrada, versionEfectiva, repartoPendiente } from '../domain/jobRules.js';
import { mulDivRound, pctToBp, formatARS } from '../domain/money.js';
import { estadoEfectivo, fechaIso } from '../domain/quoteRules.js';
import { nowIso } from '../domain/hash.js';

const STOCK = ['finishedStock', 'stockMovements', 'reservations', 'products', 'productVariants'];
const COLS = ['orders', 'orderItems', 'orderStatusHistory', 'payments', 'deliveries', 'customers', 'quotes', 'quoteItems', 'counters', ...STOCK];

/** Cobro mayor al saldo: la pantalla debe pedir confirmación explícita (sobrepago o anticipo). */
export class SobrepagoError extends AppError {
  constructor(saldo, importe) { super(`El cobro (${formatARS(importe)}) supera el saldo pendiente (${formatARS(Math.max(saldo, 0))}). Confirmá si es un anticipo o un sobrepago.`, 'SOBREPAGO', { saldoCentavos: saldo, importeCentavos: importe }); }
}

const totalesDe = (items, ivaActivo, ivaPct) => {
  const subtotal = items.reduce((a, i) => a + i.subtotalCentavos, 0);
  const iva = ivaActivo ? mulDivRound(subtotal, pctToBp(ivaPct), 10000) : 0;
  return { subtotalCentavos: subtotal, descuentoGlobalCentavos: 0, netoCentavos: subtotal, ivaCentavos: iva, totalCentavos: subtotal + iva, costoTotalCentavos: items.reduce((a, i) => a + (i.costoTotalEstimadoCentavos || 0), 0) };
};

export class OrderService {
  constructor(store, ctx, settings, trabajos = null) { this.store = store; this.ctx = ctx; this.settings = settings; this.trabajos = trabajos; this.ahora = () => new Date(); }
  hoy() { return fechaIso(this.ahora()); }

  // ---------- Lectura ----------
  async listar({ estado = null } = {}) {
    const [os, cs, ps] = await Promise.all(['orders', 'customers', 'payments'].map((c) => this.store.getAll(c)));
    const cli = new Map(cs.map((c) => [c.id, c])); const pagos = new Map();
    for (const p of ps) { if (!pagos.has(p.orderId)) pagos.set(p.orderId, []); pagos.get(p.orderId).push(p); }
    return os.filter((o) => !o.deletedAt && (!estado || o.estado === estado)).map((o) => ({
      ...o, cliente: cli.get(o.customerId) || null, ...saldoPedido(o.totales.totalCentavos, pagos.get(o.id) || [])
    })).sort((a, b) => String(b.numero).localeCompare(String(a.numero), 'es', { numeric: true }));
  }

  async obtener(id) {
    const o = await this.store.get('orders', id);
    if (!o || o.deletedAt) throw new NotFoundError('orders', id);
    const [items, pagos, hist, ents, res, jobs, cliente, quote] = await Promise.all([
      this.store.getAll('orderItems'), this.store.getAll('payments'), this.store.getAll('orderStatusHistory'), this.store.getAll('deliveries'),
      this.store.getAll('reservations'), this.store.getAll('productionJobs'), o.customerId ? this.store.get('customers', o.customerId) : null, o.quoteId ? this.store.get('quotes', o.quoteId) : null
    ]);
    const mios = items.filter((i) => i.orderId === id && !i.deletedAt).sort((a, b) => a.orden - b.orden);
    const pagosO = pagos.filter((p) => p.orderId === id).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const revertidos = new Set(pagosO.filter((p) => p.reversaDeId).map((p) => p.reversaDeId));
    return {
      pedido: o, cliente, presupuesto: quote,
      items: mios.map((i) => {
        const reservado = res.filter((r) => r.orderItemId === i.id && r.estado === 'activa').reduce((a, r) => a + r.cantidad, 0);
        const trabajos = jobs.filter((j) => j.orderItemId === i.id && !j.deletedAt);
        return { ...i, reservado, entregado: i.cantidadEntregada || 0, porEntregar: i.cantidad - (i.cantidadEntregada || 0), devuelto: i.cantidadDevuelta || 0, faltaFabricar: Math.max(0, i.cantidad - (i.cantidadEntregada || 0) - reservado), trabajos };
      }),
      pagos: pagosO.map((p) => ({ ...p, revertido: revertidos.has(p.id) })), ...saldoPedido(o.totales.totalCentavos, pagosO),
      historial: hist.filter((h) => h.orderId === id).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))),
      entregas: ents.filter((d) => d.orderId === id).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    };
  }

  async #pedido(tx, id) {
    const o = await tx.get('orders', id);
    if (!o || o.deletedAt) throw new NotFoundError('orders', id);
    return o;
  }

  async #itemsDe(tx, orderId) { return (await tx.getAll('orderItems')).filter((i) => i.orderId === orderId && !i.deletedAt).sort((a, b) => a.orden - b.orden); }

  async #historial(tx, o, hacia, motivo) {
    await tx.add('orderStatusHistory', newRecord({ orderId: o.id, desde: o.estado, hacia, fecha: nowIso(), motivo: String(motivo ?? '').trim(), dispositivo: this.ctx.deviceName }, this.ctx));
  }

  // ---------- Alta y edición (borrador / presupuestado, solo pedidos manuales) ----------
  async crear({ customerId = null, fechaEntregaPrevista = null, notas = '', ivaActivo = false, ivaPct = 21 } = {}, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      if (customerId) { const c = await tx.get('customers', customerId); if (!c || c.deletedAt) throw new NotFoundError('customers', customerId); }
      const o = newRecord({
        numero: await nextNumber(tx, 'pedido', settings, this.ctx), customerId, quoteId: null, estado: 'borrador', fecha: this.hoy(),
        fechaEntregaPrevista: fechaEntregaPrevista || null, fechaConfirmacion: null, fechaEntrega: null, notas: String(notas ?? '').trim(),
        ivaActivo: !!ivaActivo, ivaPct, totales: totalesDe([], false, 0), motivoCancelacion: ''
      }, this.ctx);
      await tx.add('orders', o);
      await audit(tx, this.ctx, 'pedido_creado', 'orders', o.id, `Pedido ${o.numero} creado`);
      return o;
    });
  }

  async #recalcular(tx, o) {
    const items = await this.#itemsDe(tx, o.id);
    const n = touch(o, { totales: totalesDe(items, o.ivaActivo, o.ivaPct) }, this.ctx);
    await tx.put('orders', n);
    return n;
  }

  async #editable(tx, id) {
    const o = await this.#pedido(tx, id);
    if (!ESTADOS_EDITABLES.includes(o.estado)) throw new ValidationError(`El pedido ${o.numero} está ${ETIQUETA_ESTADO[o.estado].toLowerCase()}: ya no se pueden modificar sus ítems.`);
    if (o.quoteId) throw new ValidationError(`El pedido ${o.numero} viene del presupuesto: sus importes están congelados. Si hay que cambiar algo, cancelalo y generá un presupuesto nuevo.`);
    return o;
  }

  async actualizarCabecera(id, { customerId, fechaEntregaPrevista, notas, ivaActivo, ivaPct }) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const o = await this.#pedido(tx, id);
      if (['entregado', 'cancelado'].includes(o.estado)) throw new ValidationError(`El pedido ${o.numero} está ${ETIQUETA_ESTADO[o.estado].toLowerCase()}.`);
      const cambios = {};
      if (customerId !== undefined) { if (customerId && !(await tx.get('customers', customerId))) throw new NotFoundError('customers', customerId); cambios.customerId = customerId || null; }
      if (fechaEntregaPrevista !== undefined) cambios.fechaEntregaPrevista = fechaEntregaPrevista || null;
      if (notas !== undefined) cambios.notas = String(notas ?? '').trim();
      if ((ivaActivo !== undefined || ivaPct !== undefined)) {
        if (o.quoteId || !ESTADOS_EDITABLES.includes(o.estado)) throw new ValidationError('El IVA no se puede cambiar en este pedido.');
        if (ivaActivo !== undefined) cambios.ivaActivo = !!ivaActivo;
        if (ivaPct !== undefined) cambios.ivaPct = ivaPct;
        if ((cambios.ivaActivo ?? o.ivaActivo) && !((cambios.ivaPct ?? o.ivaPct) > 0)) throw new ValidationError('Con el IVA activado, indicá un porcentaje mayor que cero.');
      }
      let n = touch(o, cambios, this.ctx); await tx.put('orders', n);
      if ('ivaActivo' in cambios || 'ivaPct' in cambios) n = await this.#recalcular(tx, n);
      await audit(tx, this.ctx, 'pedido_actualizado', 'orders', id, `Pedido ${o.numero} actualizado`);
      return n;
    });
  }

  async agregarItem(orderId, datos, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#editable(tx, orderId);
      const d = { descripcion: String(datos.descripcion ?? '').trim(), productId: datos.productId || null, variantId: datos.variantId || null, cantidad: datos.cantidad, precioUnitarioCentavos: datos.precioUnitarioCentavos, costoUnitarioEstimadoCentavos: datos.costoUnitarioEstimadoCentavos ?? null };
      assertValid(validateItemPedido(d), 'El ítem tiene errores.');
      if (d.productId) { const p = await tx.get('products', d.productId); if (!p || p.deletedAt) throw new NotFoundError('products', d.productId); }
      const items = await this.#itemsDe(tx, orderId);
      const it = newRecord({
        orderId, orden: items.length ? Math.max(...items.map((i) => i.orden)) + 1 : 0, ...d, subtotalCentavos: d.cantidad * d.precioUnitarioCentavos,
        costoTotalEstimadoCentavos: d.costoUnitarioEstimadoCentavos == null ? 0 : d.cantidad * d.costoUnitarioEstimadoCentavos, cantidadEntregada: 0
      }, this.ctx);
      await tx.add('orderItems', it);
      await this.#recalcular(tx, o);
      await audit(tx, this.ctx, 'pedido_item_agregado', 'orderItems', it.id, `Ítem agregado al pedido ${o.numero}`);
      return it;
    });
  }

  async eliminarItem(itemId) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const it = await tx.get('orderItems', itemId);
      if (!it || it.deletedAt) throw new NotFoundError('orderItems', itemId);
      const o = await this.#editable(tx, it.orderId);
      await tx.put('orderItems', touch(it, { deletedAt: nowIso() }, this.ctx));
      await this.#recalcular(tx, o);
      await audit(tx, this.ctx, 'pedido_item_eliminado', 'orderItems', itemId, `Ítem quitado del pedido ${o.numero}`);
    });
  }

  // ---------- Conversión desde presupuesto ----------
  /**
   * Presupuesto enviado → pedido en estado "presupuestado" con importes y costos congelados. Marca el presupuesto como aceptado
   * y lo vincula (un presupuesto genera un solo pedido). `cliente`: { id } existente o { nuevo: {nombre,...} } (se crea en la misma operación).
   */
  async crearDesdePresupuesto(quoteId, { cliente, confirmaVencido = false, fechaEntregaPrevista = null } = {}, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const q = await tx.get('quotes', quoteId);
      if (!q || q.deletedAt) throw new NotFoundError('quotes', quoteId);
      if (q.orderId) throw new ValidationError(`El presupuesto ${q.numero} ya fue convertido en un pedido.`);
      if (q.estado !== 'enviado') throw new ValidationError(q.estado === 'borrador' ? `El presupuesto ${q.numero} es un borrador: emitilo antes de convertirlo.` : `El presupuesto ${q.numero} está ${q.estado}: no se puede convertir.`);
      if (estadoEfectivo(q, this.hoy()) === 'vencido' && !confirmaVencido) throw new AppError(`El presupuesto ${q.numero} venció el ${q.validaHasta}. Confirmá si querés convertirlo igualmente con los precios congelados.`, 'VENCIDO', { validaHasta: q.validaHasta });
      let customerId = cliente?.id || null;
      if (!customerId && cliente?.nuevo) customerId = (await crearClienteEnTx(tx, this.ctx, settings, cliente.nuevo)).id;
      if (!customerId) throw new ValidationError('Elegí el cliente del pedido (existente o nuevo).');
      if (!(await tx.get('customers', customerId))) throw new NotFoundError('customers', customerId);
      const qitems = (await tx.getAll('quoteItems')).filter((i) => i.quoteId === quoteId && !i.deletedAt).sort((a, b) => a.orden - b.orden);
      const o = newRecord({
        numero: await nextNumber(tx, 'pedido', settings, this.ctx), customerId, quoteId, estado: 'presupuestado', fecha: this.hoy(),
        fechaEntregaPrevista: fechaEntregaPrevista || null, fechaConfirmacion: null, fechaEntrega: null, notas: q.observaciones || '',
        ivaActivo: q.ivaActivo, ivaPct: q.ivaPct, totales: { ...q.totales }, anticipo: q.anticipo || { activo: false, pct: 0 },
        plazoFabricacion: q.plazoFabricacion || '', condicionesPago: q.condicionesPago || '', motivoCancelacion: ''
      }, this.ctx);
      await tx.add('orders', o);
      let orden = 0;
      for (const qi of qitems) {
        const l = qi.calculado.linea; const cant = qi.entrada.cantidad;
        await tx.add('orderItems', newRecord({
          orderId: o.id, orden: orden++, descripcion: qi.descripcion, productId: qi.productId || null, variantId: qi.variantId || null, quoteItemId: qi.id,
          cantidad: cant, precioUnitarioCentavos: l.precioEfectivoUnitarioCentavos ?? l.precioUnitarioCentavos, subtotalCentavos: l.subtotalCentavos,
          costoUnitarioEstimadoCentavos: Math.round(l.costoTotalCentavos / cant), costoTotalEstimadoCentavos: l.costoTotalCentavos, cantidadEntregada: 0
        }, this.ctx));
      }
      await tx.add('orderStatusHistory', newRecord({ orderId: o.id, desde: null, hacia: 'presupuestado', fecha: nowIso(), motivo: `Convertido del presupuesto ${q.numero}`, dispositivo: this.ctx.deviceName }, this.ctx));
      await tx.put('quotes', touch(q, { estado: 'aceptado', orderId: o.id, customerId, fechaAceptacion: this.hoy() }, this.ctx));
      await audit(tx, this.ctx, 'presupuesto_aceptado', 'quotes', quoteId, `Presupuesto ${q.numero} aceptado y convertido en el pedido ${o.numero}`);
      return o;
    });
  }

  // ---------- Estados ----------
  async cambiarEstado(id, nuevo, { motivo = '' } = {}, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#pedido(tx, id);
      if (nuevo === 'entregado') throw new ValidationError('Para marcar el pedido como entregado registrá la entrega (descuenta el stock y queda trazada).');
      if (!puedeTransicionar(o.estado, nuevo)) {
        const permitidas = (TRANSICIONES[o.estado] || []).map((e) => ETIQUETA_ESTADO[e]).join(', ');
        throw new ValidationError(`Un pedido ${ETIQUETA_ESTADO[o.estado].toLowerCase()} no puede pasar a ${ETIQUETA_ESTADO[nuevo]?.toLowerCase() ?? nuevo}.${permitidas ? ` Opciones: ${permitidas}.` : ' Es un estado final.'}`);
      }
      const items = await this.#itemsDe(tx, id);
      const cambios = { estado: nuevo };
      if (nuevo === 'confirmado') {
        if (!items.length) throw new ValidationError('Agregá al menos un ítem antes de confirmar el pedido.');
        if (!o.customerId) throw new ValidationError('Elegí el cliente antes de confirmar el pedido.');
        cambios.fechaConfirmacion = this.hoy();
        for (const it of items) if (it.productId) await reservarEnTx(tx, this.ctx, { productId: it.productId, variantId: it.variantId, cantidad: it.cantidad - (it.cantidadEntregada || 0), orderId: id, orderItemId: it.id });
      }
      if (nuevo === 'pendiente_entrega' && o.estado === 'confirmado') {
        const res = (await tx.getAll('reservations')).filter((r) => r.orderId === id && r.estado === 'activa');
        const falta = items.filter((it) => !it.productId || res.filter((r) => r.orderItemId === it.id).reduce((a, r) => a + r.cantidad, 0) < it.cantidad - (it.cantidadEntregada || 0));
        if (falta.length) throw new ValidationError(`Solo se pasa directo a pendiente de entrega si todo sale de stock reservado. Falta stock para: ${falta.map((i) => i.descripcion).join(', ')}.`);
      }
      if (nuevo === 'cancelado') {
        if (!String(motivo ?? '').trim()) throw new ValidationError('Indicá el motivo de la cancelación.');
        if (items.some((i) => (i.cantidadEntregada || 0) > 0)) throw new ValidationError('El pedido tiene entregas registradas: las correcciones se hacen con devoluciones o reembolsos, no cancelando.');
        for (const it of items) await cerrarReservasEnTx(tx, this.ctx, { orderItemId: it.id, nuevoEstado: 'liberada' });
        cambios.motivoCancelacion = String(motivo).trim();
      }
      await this.#historial(tx, o, nuevo, motivo);
      const n = touch(o, cambios, this.ctx);
      await tx.put('orders', n);
      await audit(tx, this.ctx, 'pedido_estado', 'orders', id, `Pedido ${o.numero}: ${ETIQUETA_ESTADO[o.estado]} → ${ETIQUETA_ESTADO[nuevo]}${motivo ? ` (${motivo})` : ''}`);
      return n;
    });
  }

  /** Reserva de nuevo lo disponible (p. ej. después de ingresar stock). Solo pedidos confirmados y no entregados. */
  async reservarDisponible(id, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#pedido(tx, id);
      if (['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado)) throw new ValidationError(`Un pedido ${ETIQUETA_ESTADO[o.estado].toLowerCase()} no reserva stock.`);
      let total = 0;
      const res = await tx.getAll('reservations');
      for (const it of await this.#itemsDe(tx, id)) {
        if (!it.productId) continue;
        const ya = res.filter((r) => r.orderItemId === it.id && r.estado === 'activa').reduce((a, r) => a + r.cantidad, 0);
        const pend = it.cantidad - (it.cantidadEntregada || 0) - ya;
        if (pend > 0) total += await reservarEnTx(tx, this.ctx, { productId: it.productId, variantId: it.variantId, cantidad: pend, orderId: id, orderItemId: it.id });
      }
      await audit(tx, this.ctx, 'pedido_reserva', 'orders', id, `Pedido ${o.numero}: reservadas ${total} unidades`);
      return total;
    });
  }

  /** Planifica un trabajo de producción para lo que todavía no está reservado ni en producción (receta vigente del producto). */
  /**
   * Receta con la que se fabrica un ítem del pedido: la versión que se cotizó (con los parámetros del presupuesto) y, si el ítem
   * no vino de un presupuesto con receta, la versión vigente del producto. Devuelve { version (efectiva), versionId, ajustes }.
   */
  #recetaDeItem(it, { recetas, versiones, quoteItems, spools = [] }) {
    const vigente = () => {
      const r = recetas.find((x) => !x.deletedAt && x.estado !== 'descontinuada' && x.productId === it.productId && (x.variantId || null) === (it.variantId || null) && x.versionVigenteId)
        || recetas.find((x) => !x.deletedAt && x.estado !== 'descontinuada' && x.productId === it.productId && x.versionVigenteId);
      return r ? versiones.find((v) => v.id === r.versionVigenteId && !v.deletedAt) : null;
    };
    const qi = it.quoteItemId ? quoteItems.find((x) => x.id === it.quoteItemId && !x.deletedAt) : null;
    const cotizada = qi?.recipeVersionId ? versiones.find((v) => v.id === qi.recipeVersionId && !v.deletedAt) : null;
    const rc = cotizada ? recetas.find((r) => r.id === cotizada.recipeId && !r.deletedAt && r.estado !== 'descontinuada') : null;
    const base = rc ? cotizada : vigente();
    if (!base) return { version: null, versionId: null, ajustes: null };
    const ajustes = qi ? ajustesDeEntrada(qi.entrada, spools) : null;
    return { version: versionEfectiva(base, ajustes), versionId: base.id, ajustes };
  }

  /**
   * Lo que falta fabricar de un ítem, partido por combinación de colores si el presupuesto tenía un reparto (surtido).
   * Devuelve [{ idx, unidades, ajustes }]; sin reparto, una sola línea con los ajustes cotizados.
   */
  #lineasPendientes(it, rv, faltan, { jobs, quoteItems }) {
    const qi = it.quoteItemId ? quoteItems.find((x) => x.id === it.quoteItemId && !x.deletedAt) : null;
    const reparto = qi?.entrada?.reparto;
    if (!Array.isArray(reparto) || !reparto.length) return [{ idx: null, unidades: faltan, ajustes: rv.ajustes }];
    const hechos = {};
    for (const j of jobs.filter((x) => x.orderItemId === it.id && !x.deletedAt && x.estado !== 'cancelado' && x.ajustes?.repartoIdx != null)) {
      hechos[j.ajustes.repartoIdx] = (hechos[j.ajustes.repartoIdx] || 0) + (j.estado === 'cerrado' ? (j.piezasBuenas ?? j.piezasPrevistas) : j.piezasPrevistas);
    }
    const lineas = repartoPendiente(reparto, it.cantidad, faltan, hechos);
    if (!lineas.length) return [{ idx: null, unidades: faltan, ajustes: rv.ajustes }];
    return lineas.map((l) => ({ idx: l.idx, unidades: l.unidades, ajustes: { ...(rv.ajustes || {}), colores: l.colores, repartoIdx: l.idx } }));
  }

  /**
   * Asocia un producto a un ítem «libre» (sin producto) para poder fabricarlo con su receta. No cambia descripción,
   * cantidades ni importes (también vale para ítems que vinieron de un presupuesto); si el pedido ya está confirmado,
   * reserva el stock terminado disponible igual que al confirmar.
   */
  async asociarProducto(orderItemId, productId, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const it = await tx.get('orderItems', orderItemId);
      if (!it || it.deletedAt) throw new NotFoundError('orderItems', orderItemId);
      if (it.productId) throw new ValidationError('Este ítem ya tiene producto asociado.');
      const o = await tx.get('orders', it.orderId);
      if (['entregado', 'cancelado'].includes(o.estado)) throw new ValidationError(`El pedido está ${o.estado}: ya no se puede cambiar.`);
      const p = await tx.get('products', productId);
      if (!p || p.deletedAt) throw new NotFoundError('products', productId);
      const n = touch(it, { productId }, this.ctx);
      await tx.put('orderItems', n);
      if (!['borrador', 'presupuestado'].includes(o.estado)) {
        const pend = n.cantidad - (n.cantidadEntregada || 0);
        if (pend > 0) await reservarEnTx(tx, this.ctx, { productId, variantId: n.variantId, cantidad: pend, orderId: o.id, orderItemId: n.id });
      }
      await audit(tx, this.ctx, 'pedido_item_producto', 'orderItems', n.id, `Pedido ${o.numero}: ítem "${n.descripcion}" asociado al producto ${p.nombre}`);
      return n;
    });
  }

  /**
   * «Planificar producción» desde el tablero: planifica lo que falta de cada ítem con producto y receta, y si quedó algo
   * en producción pasa el pedido a «En producción». Repetirlo con la misma clave no duplica trabajos.
   * Devuelve { creados, sinProducto, sinReceta, estado }.
   */
  async planificarPedido(orderId, clave) {
    const o = await this.store.get('orders', orderId);
    if (!o || o.deletedAt) throw new NotFoundError('orders', orderId);
    if (['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado)) throw new ValidationError('Confirmá el pedido antes de planificar la producción.');
    const items = (await this.store.getAll('orderItems')).filter((i) => i.orderId === orderId && !i.deletedAt);
    const cola = (await this.colaProduccion()).filter((c) => c.orderId === orderId);
    const creados = []; const sinReceta = [];
    for (const c of cola) {
      if (!c.tieneReceta) { sinReceta.push(items.find((i) => i.id === c.orderItemId)); continue; }
      const j = await this.planificarTrabajo(c.orderItemId, `${clave}:${c.orderItemId}`);
      creados.push(...j.creados);
    }
    const sinProducto = items.filter((i) => !i.productId && i.cantidad - (i.cantidadEntregada || 0) > 0);
    const hayTrabajos = (await this.store.getAll('productionJobs')).some((j) => !j.deletedAt && items.some((i) => i.id === j.orderItemId) && ['planificado', 'en_curso'].includes(j.estado));
    let estado = o.estado;
    if (hayTrabajos && ['confirmado', 'pendiente_materiales'].includes(o.estado)) estado = (await this.cambiarEstado(orderId, 'en_produccion', {}, `${clave}:estado`)).estado;
    return { creados, sinProducto, sinReceta, estado };
  }

  async planificarTrabajo(orderItemId, clave) {
    if (!this.trabajos) throw new ValidationError('Los trabajos no están disponibles.');
    const it = await this.store.get('orderItems', orderItemId);
    if (!it || it.deletedAt) throw new NotFoundError('orderItems', orderItemId);
    if (!it.productId) throw new ValidationError('Este ítem no tiene producto asociado: no hay receta para fabricarlo.');
    const o = await this.store.get('orders', it.orderId);
    if (['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado)) throw new ValidationError('Confirmá el pedido antes de planificar la producción.');
    const [recetas, res, jobs, versiones, quoteItems, spools] = await Promise.all(['recipes', 'reservations', 'productionJobs', 'recipeVersions', 'quoteItems', 'spools'].map((c) => this.store.getAll(c)));
    const rv = this.#recetaDeItem(it, { recetas, versiones, quoteItems, spools });
    if (!rv.versionId) throw new ValidationError('El producto no tiene una receta con versión vigente.');
    const reservado = res.filter((x) => x.orderItemId === it.id && x.estado === 'activa').reduce((a, x) => a + x.cantidad, 0);
    const enCurso = jobs.filter((j) => j.orderItemId === it.id && ['planificado', 'en_curso'].includes(j.estado)).reduce((a, j) => a + j.piezasPrevistas, 0);
    const faltan = it.cantidad - (it.cantidadEntregada || 0) - reservado - enCurso;
    if (faltan <= 0) throw new ValidationError('No falta fabricar nada: lo pendiente ya está reservado o en trabajos planificados.');
    const partes = this.#lineasPendientes(it, rv, faltan, { jobs, quoteItems });
    const creados = [];
    for (const p of partes) {
      const colores = p.ajustes?.colores?.filter(Boolean).join(' + ');
      creados.push(await this.trabajos.planificar({ recipeVersionId: rv.versionId, piezasPrevistas: p.unidades, orderItemId, ajustes: p.ajustes, notas: `Pedido ${o.numero}${colores ? ` · ${colores}` : ''}` }, partes.length > 1 ? `${clave}:${p.idx}` : clave));
    }
    return Object.assign(creados[0], { creados });
  }

  /** Cola de producción: lo que los pedidos confirmados todavía necesitan fabricar (no reservado ni ya planificado). */
  async colaProduccion() {
    const [os, cs, items, recetas, res, jobs, prods] = await Promise.all(
      ['orders', 'customers', 'orderItems', 'recipes', 'reservations', 'productionJobs', 'products'].map((c) => this.store.getAll(c)));
    const cli = new Map(cs.map((c) => [c.id, c])); const prod = new Map(prods.map((p) => [p.id, p]));
    const activos = os.filter((o) => !o.deletedAt && !['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado));
    const cola = [];
    for (const o of activos) {
      for (const it of items.filter((i) => i.orderId === o.id && !i.deletedAt && i.productId)) {
        const reservado = res.filter((x) => x.orderItemId === it.id && x.estado === 'activa').reduce((a, x) => a + x.cantidad, 0);
        const enTrabajo = jobs.filter((j) => j.orderItemId === it.id && !j.deletedAt && ['planificado', 'en_curso'].includes(j.estado)).reduce((a, j) => a + j.piezasPrevistas, 0);
        const faltan = it.cantidad - (it.cantidadEntregada || 0) - reservado - enTrabajo;
        if (faltan <= 0) continue;
        const tieneReceta = recetas.some((r) => !r.deletedAt && r.estado !== 'descontinuada' && r.productId === it.productId && r.versionVigenteId);
        cola.push({ orderId: o.id, numero: o.numero, estado: o.estado, cliente: cli.get(o.customerId)?.nombre || '', fechaEntregaPrevista: o.fechaEntregaPrevista || null,
          orderItemId: it.id, descripcion: it.descripcion, producto: prod.get(it.productId)?.nombre || '', faltan, tieneReceta });
      }
    }
    return cola.sort((a, b) => String(a.fechaEntregaPrevista || '9999').localeCompare(String(b.fechaEntregaPrevista || '9999')) || String(a.numero).localeCompare(String(b.numero), 'es', { numeric: true }));
  }

  /**
   * Lo que ya está "comprometido": filamento (por material|color, en cg) e insumos (por id, en milli) que necesitan los trabajos
   * planificados o en curso y lo que los pedidos confirmados todavía tienen que fabricar. Sirve para saber qué parte del
   * inventario ya tiene dueño antes de aceptar otro trabajo.
   */
  async demandaPendiente() {
    const [os, items, recetas, versiones, lineas, res, jobs, quoteItems, spools] = await Promise.all(
      ['orders', 'orderItems', 'recipes', 'recipeVersions', 'recipeLines', 'reservations', 'productionJobs', 'quoteItems', 'spools'].map((c) => this.store.getAll(c)));
    const t = (x) => String(x ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const filamento = {}; const insumos = {};
    const sumar = (vBase, piezas, ajustes = null) => {
      if (!(piezas > 0) || !vBase) return;
      const v = versionEfectiva(vBase, ajustes);
      const placas = Math.ceil(piezas / v.piezasPorPlaca);
      coloresDeVersion(v).forEach((c) => {
        const k = `${t(v.materialTipo)}|${t(c.color)}`;
        filamento[k] = (filamento[k] || 0) + placas * c.totalCg;
      });
      for (const l of lineas.filter((x) => x.recipeVersionId === v.id && !x.deletedAt && x.tipo === 'insumo' && x.supplyId)) {
        insumos[l.supplyId] = (insumos[l.supplyId] || 0) + (l.aplicaA === 'pieza' ? l.cantidadMilli * piezas : l.cantidadMilli);
      }
    };
    for (const j of jobs.filter((x) => !x.deletedAt && ['planificado', 'en_curso'].includes(x.estado))) sumar(versiones.find((v) => v.id === j.recipeVersionId), j.piezasPrevistas, j.ajustes);
    const activos = new Set(os.filter((o) => !o.deletedAt && !['borrador', 'presupuestado', 'entregado', 'cancelado'].includes(o.estado)).map((o) => o.id));
    for (const it of items.filter((i) => !i.deletedAt && i.productId && activos.has(i.orderId))) {
      const reservado = res.filter((x) => x.orderItemId === it.id && x.estado === 'activa').reduce((a, x) => a + x.cantidad, 0);
      const enTrabajo = jobs.filter((j) => j.orderItemId === it.id && !j.deletedAt && ['planificado', 'en_curso'].includes(j.estado)).reduce((a, j) => a + j.piezasPrevistas, 0);
      const faltan = it.cantidad - (it.cantidadEntregada || 0) - reservado - enTrabajo;
      if (faltan <= 0) continue;
      const rv = this.#recetaDeItem(it, { recetas, versiones, quoteItems, spools });
      for (const p of this.#lineasPendientes(it, rv, faltan, { jobs, quoteItems })) sumar(rv.versionId && versiones.find((v) => v.id === rv.versionId), p.unidades, p.ajustes);
    }
    return { filamento, insumos };
  }

  /**
   * Materiales que faltan para fabricar lo pendiente del pedido (aviso informativo; no cambia estados).
   * Lo pendiente = cantidad − entregado − reservado − ya planificado/en curso. Compara filamento contra el saldo total de
   * bobinas del mismo material y color (y el color "cualquiera" si la receta no lo fija) y los insumos de la receta contra su stock.
   */
  async faltantesMateriales(orderId) {
    const o = await this.store.get('orders', orderId);
    if (!o || o.deletedAt) throw new NotFoundError('orders', orderId);
    const [items, recetas, versiones, lineas, res, jobs, bobinas, insumos, quoteItems] = await Promise.all(
      ['orderItems', 'recipes', 'recipeVersions', 'recipeLines', 'reservations', 'productionJobs', 'spools', 'supplies', 'quoteItems'].map((c) => this.store.getAll(c)));
    const t = (x) => String(x ?? '').trim().toLowerCase();
    const filamento = new Map(); const ins = new Map(); const sinReceta = [];
    for (const it of items.filter((i) => i.orderId === orderId && !i.deletedAt && i.productId)) {
      const reservado = res.filter((x) => x.orderItemId === it.id && x.estado === 'activa').reduce((a, x) => a + x.cantidad, 0);
      const enCurso = jobs.filter((j) => j.orderItemId === it.id && !j.deletedAt && ['planificado', 'en_curso'].includes(j.estado)).reduce((a, j) => a + j.piezasPrevistas, 0);
      const faltan = it.cantidad - (it.cantidadEntregada || 0) - reservado - enCurso;
      if (faltan <= 0) continue;
      const rv = this.#recetaDeItem(it, { recetas, versiones, quoteItems, spools: bobinas });
      if (!rv.version) { sinReceta.push({ descripcion: it.descripcion, faltan }); continue; }
      const base = versiones.find((x) => x.id === rv.versionId);
      for (const parte of this.#lineasPendientes(it, rv, faltan, { jobs, quoteItems })) {
        const v = versionEfectiva(base, parte.ajustes);
        const placas = Math.ceil(parte.unidades / v.piezasPorPlaca);
        // Un solo color: una necesidad. Multicolor: una por color (los soportes y la purga se cargan al primer color).
        coloresDeVersion(v).forEach((c) => {
          const clave = `${t(v.materialTipo)}|${t(c.color)}`;
          const f = filamento.get(clave) || { material: v.materialTipo, color: c.color, necesarioCg: 0 };
          f.necesarioCg += placas * c.totalCg; filamento.set(clave, f);
        });
        for (const l of lineas.filter((x) => x.recipeVersionId === rv.versionId && !x.deletedAt && x.tipo === 'insumo' && x.supplyId)) {
          ins.set(l.supplyId, (ins.get(l.supplyId) || 0) + (l.aplicaA === 'pieza' ? l.cantidadMilli * parte.unidades : l.cantidadMilli));
        }
      }
    }
    const filamentos = [...filamento.values()].map((f) => {
      const disp = bobinas.filter((b) => !b.deletedAt && b.estado !== 'descartada' && t(b.material) === t(f.material) && (!f.color || t(b.color) === t(f.color))).reduce((a, b) => a + Math.max(0, b.saldoCache ?? 0), 0);
      return { ...f, disponibleCg: disp, faltaCg: Math.max(0, f.necesarioCg - disp) };
    });
    const insumosR = [...ins].map(([supplyId, necesarioMilli]) => {
      const s = insumos.find((x) => x.id === supplyId);
      return { supplyId, nombre: s?.nombre || '(insumo eliminado)', unidad: s?.unidad || 'u', necesarioMilli, disponibleMilli: s?.stockMilli ?? 0, faltaMilli: Math.max(0, necesarioMilli - (s?.stockMilli ?? 0)) };
    });
    return { filamentos, insumos: insumosR, sinReceta, hayFaltantes: filamentos.some((f) => f.faltaCg > 0) || insumosR.some((x) => x.faltaMilli > 0) };
  }

  // ---------- Entregas ----------
  async entregar(id, { items, observaciones = '' } = {}, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#pedido(tx, id);
      if (!ESTADOS_ENTREGABLES.includes(o.estado)) throw new ValidationError(`Solo se entrega un pedido terminado o pendiente de entrega (este está ${ETIQUETA_ESTADO[o.estado].toLowerCase()}).`);
      const todos = await this.#itemsDe(tx, id);
      const pedidos = (items || []).filter((x) => x.cantidad > 0);
      if (!pedidos.length) throw new ValidationError('Indicá qué se entrega.');
      for (const p of pedidos) {
        const it = todos.find((i) => i.id === p.orderItemId);
        if (!it) throw new ValidationError('Hay un ítem que no pertenece al pedido.');
        if (!Number.isSafeInteger(p.cantidad) || p.cantidad > it.cantidad - (it.cantidadEntregada || 0)) throw new ValidationError(`No se pueden entregar ${p.cantidad} de "${it.descripcion}": quedan ${it.cantidad - (it.cantidadEntregada || 0)} por entregar.`);
      }
      const ent = newRecord({ orderId: id, fecha: this.hoy(), items: pedidos.map((p) => ({ orderItemId: p.orderItemId, cantidad: p.cantidad })), observaciones: String(observaciones ?? '').trim() }, this.ctx);
      await tx.add('deliveries', ent);
      for (const p of pedidos) {
        const it = todos.find((i) => i.id === p.orderItemId);
        if (it.productId) await entregarTerminadoEnTx(tx, this.ctx, { productId: it.productId, variantId: it.variantId, cantidad: p.cantidad, orderId: id, orderItemId: it.id, motivo: `Entrega del pedido ${o.numero}`, clave });
        else await cerrarReservasEnTx(tx, this.ctx, { orderItemId: it.id, nuevoEstado: 'consumida', hasta: p.cantidad });
        await tx.put('orderItems', touch(it, { cantidadEntregada: (it.cantidadEntregada || 0) + p.cantidad }, this.ctx));
      }
      const despues = await this.#itemsDe(tx, id);
      const completo = despues.every((i) => (i.cantidadEntregada || 0) >= i.cantidad);
      let n = o;
      if (completo) {
        await this.#historial(tx, o, 'entregado', 'Entrega completa');
        n = touch(o, { estado: 'entregado', fechaEntrega: this.hoy() }, this.ctx); await tx.put('orders', n);
      }
      await audit(tx, this.ctx, 'pedido_entrega', 'deliveries', ent.id, `Pedido ${o.numero}: entrega ${completo ? 'completa' : 'parcial'}`);
      return { entrega: ent, pedido: n, completo };
    });
  }

  /**
   * Devolución posterior a la entrega. No borra la entrega: registra un movimiento 'devolucion' (inmutable).
   * Si `reingresaStock`, las piezas vuelven a productos terminados; si no (rotas/descartadas), solo queda el registro.
   * El reembolso de dinero es opcional y usa el mismo circuito de pagos (puede hacerse aparte).
   */
  async registrarDevolucion(orderId, { items, motivo, reingresaStock = true, reembolsoCentavos = 0, medio = '' } = {}, clave) {
    const m = String(motivo ?? '').trim();
    if (!m) throw new ValidationError('Indicá el motivo de la devolución: queda registrado.');
    const pedidos = (items || []).filter((p) => p.cantidad > 0);
    if (!pedidos.length) throw new ValidationError('Indicá al menos una unidad devuelta.');
    if (reembolsoCentavos && !String(medio).trim()) throw new ValidationError('Indicá el medio del reembolso.');
    const r = await runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#pedido(tx, orderId);
      const todos = await this.#itemsDe(tx, orderId);
      for (const p of pedidos) {
        const it = todos.find((i) => i.id === p.orderItemId);
        if (!it) throw new ValidationError('Hay un ítem que no pertenece al pedido.');
        const vuelve = (it.cantidadEntregada || 0) - (it.cantidadDevuelta || 0);
        if (!Number.isSafeInteger(p.cantidad) || p.cantidad > vuelve) throw new ValidationError(`No se pueden devolver ${p.cantidad} de "${it.descripcion}": lo entregado y no devuelto es ${vuelve}.`);
      }
      if (reembolsoCentavos > 0) {
        const sd = saldoPedido(o.totales.totalCentavos, (await tx.getAll('payments')).filter((x) => x.orderId === orderId));
        if (reembolsoCentavos > sd.cobradoNetoCentavos) throw new ValidationError(`No se puede reembolsar ${formatARS(reembolsoCentavos)}: lo cobrado neto es ${formatARS(sd.cobradoNetoCentavos)}.`);
      }
      const dev = newRecord({ orderId, tipo: 'devolucion', fecha: this.hoy(), items: pedidos.map((p) => ({ orderItemId: p.orderItemId, cantidad: p.cantidad })), observaciones: m, reingresaStock: !!reingresaStock }, this.ctx);
      await tx.add('deliveries', dev);
      for (const p of pedidos) {
        const it = todos.find((i) => i.id === p.orderItemId);
        if (reingresaStock && it.productId) await ingresarTerminadoEnTx(tx, this.ctx, { productId: it.productId, variantId: it.variantId, cantidad: p.cantidad, motivo: `Devolución del pedido ${o.numero}: ${m}`, refTipo: 'pedido', refId: orderId, tipo: 'devolucion_cliente', clave });
        await tx.put('orderItems', touch(it, { cantidadDevuelta: (it.cantidadDevuelta || 0) + p.cantidad }, this.ctx));
      }
      await audit(tx, this.ctx, 'pedido_devolucion', 'deliveries', dev.id, `Pedido ${o.numero}: devolución (${m})${reingresaStock ? ', reingresa al stock' : ', sin reingreso'}`);
      return dev;
    });
    if (reembolsoCentavos > 0) await this.registrarPago(orderId, { tipo: 'reembolso', importeCentavos: reembolsoCentavos, medio, observaciones: `Reembolso por devolución: ${m}` }, `${clave}:reembolso`);
    return r;
  }

  // ---------- Pagos ----------
  async registrarPago(orderId, { tipo = 'cobro', importeCentavos, medio, fecha = null, referencia = '', observaciones = '', confirmaSobrepago = false }, clave) {
    const cfgNum = { ...(await this.settings.get()) };
    cfgNum.numeracion = { recibo: { prefijo: 'R-', digitos: 4 }, ...cfgNum.numeracion };
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const o = await this.#pedido(tx, orderId);
      const d = { tipo, importeCentavos, medio: String(medio ?? '').trim(), fecha: fecha || this.hoy(), referencia: String(referencia ?? '').trim(), observaciones: String(observaciones ?? '').trim() };
      assertValid(validatePago(d), 'El pago tiene errores.');
      if (o.estado === 'borrador') throw new ValidationError('Pasá el pedido a presupuestado o confirmado antes de registrar pagos.');
      if (tipo === 'cobro' && o.estado === 'cancelado') throw new ValidationError('El pedido está cancelado: no admite cobros (solo reembolsos).');
      const s = saldoPedido(o.totales.totalCentavos, (await tx.getAll('payments')).filter((p) => p.orderId === orderId));
      if (tipo === 'cobro' && importeCentavos > s.saldoCentavos && !confirmaSobrepago) throw new SobrepagoError(s.saldoCentavos, importeCentavos);
      if (tipo === 'reembolso' && importeCentavos > s.cobradoNetoCentavos) throw new ValidationError(`No se puede reembolsar ${formatARS(importeCentavos)}: lo cobrado neto es ${formatARS(s.cobradoNetoCentavos)}.`);
      const numero = await nextNumber(tx, 'recibo', cfgNum, this.ctx);
      const pago = newRecord({ orderId, ...d, numero, reversaDeId: null, claveOperacion: clave }, this.ctx);
      await tx.add('payments', pago);
      await audit(tx, this.ctx, tipo === 'cobro' ? 'pago_registrado' : 'reembolso_registrado', 'payments', pago.id, `Pedido ${o.numero}: ${tipo} de ${formatARS(importeCentavos)} (${d.medio})`);
      return pago;
    });
  }

  /** Corrige un pago con un movimiento inverso trazable (nunca se edita ni se borra el original). */
  async revertirPago(paymentId, motivo, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const m = String(motivo ?? '').trim();
      if (!m) throw new ValidationError('Indicá el motivo de la corrección: queda registrado.');
      const orig = await tx.get('payments', paymentId);
      if (!orig) throw new NotFoundError('payments', paymentId);
      if (orig.reversaDeId) throw new ValidationError('Esto ya es una corrección: registrá un pago nuevo si hace falta.');
      const todos = (await tx.getAll('payments')).filter((p) => p.orderId === orig.orderId);
      if (todos.some((p) => p.reversaDeId === paymentId)) throw new ValidationError('Este pago ya fue corregido.');
      const tipo = orig.tipo === 'cobro' ? 'reembolso' : 'cobro';
      if (tipo === 'reembolso') {
        const o = await this.#pedido(tx, orig.orderId);
        if (saldoPedido(o.totales.totalCentavos, todos).cobradoNetoCentavos < orig.importeCentavos) throw new ValidationError('No se puede corregir: el neto cobrado es menor que el importe.');
      }
      const pago = newRecord({ orderId: orig.orderId, tipo, importeCentavos: orig.importeCentavos, medio: orig.medio, fecha: this.hoy(), referencia: '', observaciones: `Corrección de pago: ${m}`, reversaDeId: paymentId, claveOperacion: clave }, this.ctx);
      await tx.add('payments', pago);
      await audit(tx, this.ctx, 'pago_corregido', 'payments', pago.id, `Corrección de un ${orig.tipo} de ${formatARS(orig.importeCentavos)}: ${m}`);
      return pago;
    });
  }

  // ---------- Rentabilidad ----------
  async rentabilidad(id) {
    const d = await this.obtener(id);
    let costoReal = 0; let cubiertos = 0;
    for (const it of d.items) {
      const cerrados = it.trabajos.filter((j) => j.estado === 'cerrado');
      if (cerrados.length && this.trabajos) { cubiertos++; for (const j of cerrados) costoReal += (await this.trabajos.costoReal(j.id)).totalCentavos; }
    }
    return calcularRentabilidad({ totales: d.pedido.totales, estado: d.pedido.estado, itemsCubiertos: cubiertos, itemsTotales: d.items.length, costoRealCentavos: costoReal, saldoCentavos: d.saldoCentavos });
  }
}
