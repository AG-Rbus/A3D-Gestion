// Casos de uso de presupuestos (Etapa 4). Reglas (documentacion/03 E, R-01, R-09):
//  - Un presupuesto no es una venta: no mueve stock.
//  - Borrador: editable, se recalcula con la configuración vigente. Al EMITIR (borrador → enviado) se congela una instantánea
//    (SettingsSnapshot inmutable + desglose de costos y precios de cada ítem): cambios posteriores de tarifas, recetas o precios no lo alteran.
//  - Un presupuesto emitido no se edita: se duplica. "Vencido" se calcula por fecha, no se guarda.
//  - La conversión a pedido (estado "aceptado") llega con la Etapa 5.

import { calcularCosto, calcularLinea, calcularTotales, elegirEscala } from '../domain/pricing.js';
import { ESTADOS_PRESUPUESTO, sumarDias, fechaIso, estadoEfectivo, validateCabecera, validateItem, assertValid } from '../domain/quoteRules.js';
import { costoHoraMaquina } from '../domain/machineRules.js';
import { ValidationError, NotFoundError, AppError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { describirVariante } from '../domain/productRules.js';
import { referenciaDeBobinas } from '../domain/recipeRules.js';

const COLS = ['quotes', 'quoteItems', 'settingsSnapshots', 'priceTierSets', 'counters'];
const CAB_EDITABLES = ['clienteNombre', 'clienteContacto', 'customerId', 'vigenciaDias', 'plazoFabricacion', 'condicionesPago', 'anticipo', 'observaciones', 'notasInternas', 'ivaActivo', 'ivaPct', 'descuentoGlobal'];

/** El presupuesto tiene líneas por debajo del costo y falta la confirmación explícita (R-14). */
export class BajoCostoError extends AppError {
  constructor(items) { super('Hay ítems cotizados por debajo del costo. Confirmá que querés emitir el presupuesto con pérdida.', 'BAJO_COSTO', { items }); }
}

const clonar = (o) => JSON.parse(JSON.stringify(o));

export class QuoteService {
  /** El pedido se arma en OrderService (misma transacción); esta fachada lo conecta para que la pantalla use un solo servicio. */
  convertirEnPedido(id, datos, clave) { return this.pedidos.crearDesdePresupuesto(id, datos, clave); }

  constructor(store, ctx, settings, recetas) {
    this.store = store; this.ctx = ctx; this.settings = settings; this.recetas = recetas;
    this.ahora = () => new Date();    // reemplazable en pruebas
  }

  hoy() { return fechaIso(this.ahora()); }

  // ---------- Consulta ----------
  async listar() {
    const [qs, items] = await Promise.all([this.store.getAll('quotes'), this.store.getAll('quoteItems')]);
    const hoy = this.hoy();
    return qs.filter((q) => !q.deletedAt).map((q) => ({
      ...q, estadoEfectivo: estadoEfectivo(q, hoy), nItems: items.filter((i) => i.quoteId === q.id && !i.deletedAt).length
    })).sort((a, b) => String(b.numero).localeCompare(String(a.numero), 'es', { numeric: true }));
  }

  async obtener(id) {
    const q = await this.store.get('quotes', id);
    if (!q || q.deletedAt) throw new NotFoundError('quotes', id);
    const [items, snap] = await Promise.all([this.store.getAll('quoteItems'), q.settingsSnapshotId ? this.store.get('settingsSnapshots', q.settingsSnapshotId) : null]);
    return {
      cotizacion: { ...q, estadoEfectivo: estadoEfectivo(q, this.hoy()) },
      items: items.filter((i) => i.quoteId === id && !i.deletedAt).sort((a, b) => a.orden - b.orden),
      snapshot: snap || null
    };
  }

  // ---------- Armado de entradas de costo ----------
  /** Entrada de costo a partir de una versión de receta (con su costo de referencia actual y la máquina asignada). */
  async entradaDesdeReceta(versionId, cantidad) {
    const v = await this.store.get('recipeVersions', versionId);
    if (!v || v.deletedAt) throw new NotFoundError('recipeVersions', versionId);
    const [lineas, ref, maquina] = await Promise.all([
      this.store.getAll('recipeLines'), this.recetas.referenciaMaterial(v), v.machineId ? this.store.get('machines', v.machineId) : null
    ]);
    const m = maquina && !maquina.deletedAt ? maquina : null;
    const costoHora = m ? costoHoraMaquina(m) : null;
    return {
      cantidad, piezasPorPlaca: v.piezasPorPlaca, gramosPlacaCg: v.gramosPlacaCg, gramosSoporteCg: v.gramosSoporteCg || 0, mermaPct: v.mermaPct ?? null,
      minImpresionPlaca: v.minImpresionPlaca, minPreparacion: v.minPreparacion || 0, minManualUnidad: v.minManualUnidad || 0,
      machineId: m ? m.id : null, spoolId: null,
      potenciaW: v.potenciaW ?? m?.potenciaW ?? null,
      usoMaquinaHoraCentavos: v.usoMaquinaHoraCentavos ?? (costoHora && costoHora.origen !== 'sin_datos' ? costoHora.centavos : null),
      materialTipo: v.materialTipo || '', color: v.color || '',
      materialRef: ref ? { costoCentavos: ref.costoCentavos, pesoCg: ref.pesoCg } : null,
      lineas: lineas.filter((l) => l.recipeVersionId === versionId && !l.deletedAt).map(({ tipo, descripcion, supplyId, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA }) => ({ tipo, descripcion, supplyId: supplyId || null, cantidadMilli, unidad, costoUnitarioCentavos, aplicaA })),
      indirectos: []
    };
  }

  /** Costo de referencia (costo ÷ peso) de un material y color a partir de las bobinas cargadas; null si no hay. */
  async referenciaPorTexto(materialTipo, color) {
    const t = (s) => String(s ?? '').trim().toLowerCase();
    const sp = (await this.store.getAll('spools')).filter((s) => t(s.material) === t(materialTipo) && (!color || t(s.color) === t(color)));
    const r = referenciaDeBobinas(sp);
    return r ? { costoCentavos: r.costoCentavos, pesoCg: r.pesoCg } : null;
  }

  // ---------- Cálculo ----------
  async #contexto(tx, settings) {
    const escalas = tx ? await tx.getAll('priceTierSets') : await this.store.getAll('priceTierSets');
    return { settings, escalas: escalas.filter((e) => !e.deletedAt) };
  }

  /** Calcula costo y precio de un ítem con una configuración y escalas dadas (puras: no escribe nada). */
  calcularItem(item, settings, escalas) {
    assertValid(validateItem(item), 'El ítem tiene errores.');
    const costo = calcularCosto(item.entrada, { tarifas: settings.tarifas, precios: settings.precios });
    const escala = elegirEscala(escalas, item.productId, item.entrada.cantidad);
    const linea = calcularLinea({ costo, precio: item.precio, escala, redondeo: settings.redondeo });
    return { costo, linea };
  }

  #totales(q, items, settings) {
    return calcularTotales(items.map((i) => i.calculado.linea), {
      descuentoGlobal: q.descuentoGlobal, ivaActivo: q.ivaActivo, ivaPct: q.ivaPct, redondeo: settings.redondeo
    });
  }

  async #recalcular(tx, q, settings, escalas) {
    const items = (await tx.getAll('quoteItems')).filter((i) => i.quoteId === q.id && !i.deletedAt).sort((a, b) => a.orden - b.orden);
    const nuevos = [];
    for (const it of items) {
      const n = touch(it, { calculado: this.calcularItem(it, settings, escalas) }, this.ctx);
      await tx.put('quoteItems', n); nuevos.push(n);
    }
    const totales = this.#totales(q, nuevos, settings);
    const nq = touch(q, { totales }, this.ctx);
    await tx.put('quotes', nq);
    return { cotizacion: nq, items: nuevos };
  }

  async #borrador(tx, id) {
    const q = await tx.get('quotes', id);
    if (!q || q.deletedAt) throw new NotFoundError('quotes', id);
    if (q.estado !== 'borrador') throw new ValidationError(`El presupuesto ${q.numero} ya fue emitido y no se puede modificar. Duplicalo para hacer cambios.`);
    return q;
  }

  // ---------- Borrador ----------
  async crear(datos = {}, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const base = {
        clienteNombre: '', clienteContacto: '', customerId: null, vigenciaDias: settings.presupuestos.vigenciaDias, plazoFabricacion: '',
        condicionesPago: settings.presupuestos.condicionesPago || '', anticipo: { activo: settings.presupuestos.anticipoActivo, pct: settings.presupuestos.anticipoPct },
        observaciones: '', notasInternas: '', ivaActivo: settings.impuestos.ivaActivo, ivaPct: settings.impuestos.ivaPct, descuentoGlobal: null
      };
      for (const k of CAB_EDITABLES) if (k in datos) base[k] = typeof datos[k] === 'string' ? datos[k].trim() : datos[k];
      assertValid(validateCabecera(base), 'El presupuesto tiene errores.');
      const rec = newRecord({
        ...base, numero: await nextNumber(tx, 'presupuesto', settings, this.ctx), estado: 'borrador', fecha: this.hoy(), fechaEmision: null, validaHasta: null,
        settingsSnapshotId: null, orderId: null, motivoRechazo: '', totales: calcularTotales([], { redondeo: settings.redondeo })
      }, this.ctx);
      await tx.add('quotes', rec);
      await audit(tx, this.ctx, 'presupuesto_creado', 'quotes', rec.id, `Presupuesto ${rec.numero} creado (borrador)`);
      return rec;
    });
  }

  async actualizarCabecera(id, cambios) {
    const settings = await this.settings.get();
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const q = await this.#borrador(tx, id);
      const n = { ...q };
      for (const k of CAB_EDITABLES) if (k in cambios) n[k] = typeof cambios[k] === 'string' ? cambios[k].trim() : cambios[k];
      assertValid(validateCabecera(n), 'El presupuesto tiene errores.');
      const { escalas } = await this.#contexto(tx, settings);
      const r = await this.#recalcular(tx, touch(q, Object.fromEntries(CAB_EDITABLES.filter((k) => k in cambios).map((k) => [k, n[k]])), this.ctx), settings, escalas);
      await audit(tx, this.ctx, 'presupuesto_actualizado', 'quotes', id, `Presupuesto ${q.numero} actualizado`);
      return r.cotizacion;
    });
  }

  /**
   * @param datos { descripcion, productId?, variantId?, recipeVersionId?, entrada, precio }
   * El precio por defecto sale de la configuración (método, margen objetivo, recargo).
   */
  async agregarItem(quoteId, datos) {
    const settings = await this.settings.get();
    return this.store.transaction([...COLS, 'recipeVersions', 'products', 'auditLog'], 'rw', async (tx) => {
      const q = await this.#borrador(tx, quoteId);
      if (datos.productId) { const p = await tx.get('products', datos.productId); if (!p || p.deletedAt) throw new NotFoundError('products', datos.productId); }
      const orden = (await tx.getAll('quoteItems')).filter((i) => i.quoteId === quoteId && !i.deletedAt).length;
      const item = newRecord({
        quoteId, orden, descripcion: String(datos.descripcion ?? '').trim(), productId: datos.productId || null, variantId: datos.variantId || null,
        recipeVersionId: datos.recipeVersionId || null, entrada: clonar(datos.entrada),
        precio: { metodo: settings.precios.metodoPredeterminado, margenPct: settings.precios.margenObjetivoPct, recargoPct: settings.precios.recargoPct, manualCentavos: null, ajusteCentavos: 0, ...(datos.precio || {}) },
        calculado: null, congelado: false
      }, this.ctx);
      item.calculado = this.calcularItem(item, settings, (await this.#contexto(tx, settings)).escalas);
      await tx.add('quoteItems', item);
      await this.#recalcular(tx, q, settings, (await this.#contexto(tx, settings)).escalas);
      await audit(tx, this.ctx, 'item_agregado', 'quoteItems', item.id, `Ítem "${item.descripcion}" en ${q.numero}`);
      return (await tx.get('quoteItems', item.id));
    });
  }

  async actualizarItem(itemId, cambios) {
    const settings = await this.settings.get();
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const it = await tx.get('quoteItems', itemId);
      if (!it || it.deletedAt) throw new NotFoundError('quoteItems', itemId);
      const q = await this.#borrador(tx, it.quoteId);
      const n = touch(it, {
        ...('descripcion' in cambios ? { descripcion: String(cambios.descripcion ?? '').trim() } : {}),
        ...('entrada' in cambios ? { entrada: clonar(cambios.entrada) } : {}),
        ...('precio' in cambios ? { precio: { ...it.precio, ...cambios.precio } } : {})
      }, this.ctx);
      const { escalas } = await this.#contexto(tx, settings);
      n.calculado = this.calcularItem(n, settings, escalas);
      await tx.put('quoteItems', n);
      await this.#recalcular(tx, q, settings, escalas);
      await audit(tx, this.ctx, 'item_actualizado', 'quoteItems', itemId, `Ítem "${n.descripcion}" actualizado en ${q.numero}`);
      return tx.get('quoteItems', itemId);
    });
  }

  async eliminarItem(itemId) {
    const settings = await this.settings.get();
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const it = await tx.get('quoteItems', itemId);
      if (!it || it.deletedAt) throw new NotFoundError('quoteItems', itemId);
      const q = await this.#borrador(tx, it.quoteId);
      await tx.put('quoteItems', touch(it, { deletedAt: nowIso() }, this.ctx));
      const { escalas } = await this.#contexto(tx, settings);
      await this.#recalcular(tx, q, settings, escalas);
      await audit(tx, this.ctx, 'item_eliminado', 'quoteItems', itemId, `Ítem "${it.descripcion}" quitado de ${q.numero}`);
    });
  }

  /** Solo borradores. Un presupuesto emitido nunca se elimina (se rechaza o se deja vencer). */
  async eliminar(id) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const q = await this.#borrador(tx, id);
      const ahora = nowIso();
      for (const i of (await tx.getAll('quoteItems')).filter((x) => x.quoteId === id && !x.deletedAt)) await tx.put('quoteItems', touch(i, { deletedAt: ahora }, this.ctx));
      await tx.put('quotes', touch(q, { deletedAt: ahora }, this.ctx));
      await audit(tx, this.ctx, 'presupuesto_eliminado', 'quotes', id, `Borrador ${q.numero} eliminado`);
    });
  }

  /** Vista previa del cálculo de un ítem sin guardar (el cotizador la usa en vivo). */
  async previsualizarItem(item) {
    const settings = await this.settings.get();
    const escalas = (await this.store.getAll('priceTierSets')).filter((e) => !e.deletedAt);
    return this.calcularItem(item, settings, escalas);
  }

  // ---------- Emisión ----------
  /**
   * Borrador → enviado. Recalcula con la configuración vigente y congela: snapshot inmutable de la configuración y las escalas,
   * desglose de cada ítem, totales, fecha de emisión y vigencia. Con ítems bajo costo exige `confirmaBajoCosto: true`.
   */
  async emitir(id, { confirmaBajoCosto = false } = {}, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, [...COLS], clave, this.ctx, async (tx) => {
      let q = await this.#borrador(tx, id);
      const items0 = (await tx.getAll('quoteItems')).filter((i) => i.quoteId === id && !i.deletedAt);
      if (!items0.length) throw new ValidationError('Agregá al menos un ítem antes de emitir el presupuesto.');
      assertValid(validateCabecera(q), 'El presupuesto tiene errores.');
      const { escalas } = await this.#contexto(tx, settings);
      const r = await this.#recalcular(tx, q, settings, escalas);
      q = r.cotizacion;
      const bajos = r.items.filter((i) => i.calculado.linea.bajoCosto).map((i) => i.descripcion);
      if ((bajos.length || q.totales.bajoCosto) && !confirmaBajoCosto) throw new BajoCostoError(bajos);
      const emision = this.hoy();
      const snap = newRecord({
        quoteId: id, fecha: nowIso(), moneda: settings.moneda, tarifas: clonar(settings.tarifas), precios: clonar(settings.precios), impuestos: clonar(settings.impuestos),
        presupuestos: clonar(settings.presupuestos), redondeo: clonar(settings.redondeo), negocio: clonar(settings.negocio), escalas: clonar(escalas),
        confirmoBajoCosto: !!(bajos.length || q.totales.bajoCosto)
      }, this.ctx);
      await tx.add('settingsSnapshots', snap);
      for (const i of r.items) await tx.put('quoteItems', touch(i, { congelado: true }, this.ctx));
      const emitido = touch(q, { estado: 'enviado', fechaEmision: emision, validaHasta: sumarDias(emision, q.vigenciaDias), settingsSnapshotId: snap.id }, this.ctx);
      await tx.put('quotes', emitido);
      await audit(tx, this.ctx, 'presupuesto_emitido', 'quotes', id, `Presupuesto ${q.numero} emitido por ${q.totales.totalCentavos} centavos (válido hasta ${emitido.validaHasta})${bajos.length ? ' con ítems bajo costo confirmados' : ''}`);
      return emitido;
    });
  }

  async rechazar(id, motivo = '') {
    return this.store.transaction(['quotes', 'auditLog'], 'rw', async (tx) => {
      const q = await tx.get('quotes', id);
      if (!q || q.deletedAt) throw new NotFoundError('quotes', id);
      if (q.estado !== 'enviado') throw new ValidationError(`Solo se rechazan presupuestos enviados (este está ${q.estado}).`);
      const n = touch(q, { estado: 'rechazado', motivoRechazo: String(motivo ?? '').trim() }, this.ctx);
      await tx.put('quotes', n);
      await audit(tx, this.ctx, 'presupuesto_rechazado', 'quotes', id, `Presupuesto ${q.numero} rechazado${n.motivoRechazo ? `: ${n.motivoRechazo}` : ''}`);
      return n;
    });
  }

  /**
   * Nuevo borrador con los datos del presupuesto y VALORES ACTUALES: costos de referencia, tarifas y escalas vigentes.
   * Los ítems de receta toman de nuevo la versión vigente de su receta si existe.
   */
  async duplicar(id, clave) {
    const settings = await this.settings.get();
    const origen = await this.obtener(id);
    // Entradas refrescadas (lecturas fuera de la transacción de escritura)
    const entradas = [];
    for (const it of origen.items) {
      let en = clonar(it.entrada);
      if (it.recipeVersionId) {
        try { const fresca = await this.entradaDesdeReceta(it.recipeVersionId, en.cantidad); en = { ...fresca, indirectos: en.indirectos || [] }; } catch { /* la versión ya no existe: se conserva la entrada */ }
      } else if (en.materialTipo) {
        const ref = await this.referenciaPorTexto(en.materialTipo, en.color);
        if (ref) en.materialRef = ref;
      }
      entradas.push(en);
    }
    return runOnce(this.store, [...COLS, 'recipeVersions', 'products'], clave, this.ctx, async (tx) => {
      const o = origen.cotizacion;
      const base = Object.fromEntries(CAB_EDITABLES.map((k) => [k, clonar(o[k] ?? null)]));
      const nq = newRecord({
        ...base, vigenciaDias: settings.presupuestos.vigenciaDias, numero: await nextNumber(tx, 'presupuesto', settings, this.ctx), estado: 'borrador', fecha: this.hoy(),
        fechaEmision: null, validaHasta: null, settingsSnapshotId: null, orderId: null, motivoRechazo: '', totales: null
      }, this.ctx);
      await tx.add('quotes', nq);
      const { escalas } = await this.#contexto(tx, settings);
      let orden = 0;
      for (const [k, it] of origen.items.entries()) {
        const item = newRecord({
          quoteId: nq.id, orden: orden++, descripcion: it.descripcion, productId: it.productId, variantId: it.variantId, recipeVersionId: it.recipeVersionId,
          entrada: entradas[k], precio: clonar(it.precio), calculado: null, congelado: false
        }, this.ctx);
        item.calculado = this.calcularItem(item, settings, escalas);
        await tx.add('quoteItems', item);
      }
      await this.#recalcular(tx, nq, settings, escalas);
      await audit(tx, this.ctx, 'presupuesto_duplicado', 'quotes', nq.id, `Presupuesto ${o.numero} duplicado como ${nq.numero}`);
      return tx.get('quotes', nq.id);
    });
  }
}

export { ESTADOS_PRESUPUESTO };
