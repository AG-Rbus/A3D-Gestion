// Casos de uso de trabajos de impresión (tramo 3E). Reglas (documentacion/03 C): iniciar NO descuenta material; el consumo real se
// registra UNA sola vez, al cerrar, con referencia al trabajo; si supera el saldo exige ajuste en la misma transacción;
// un trabajo fallido registra el consumo real de ese intento. Referenciar una versión de receta la vuelve inmutable.

import { calcularPrevisto, versionEfectiva, validateCierre } from '../domain/jobRules.js';
import { costoHoraMaquina } from '../domain/machineRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { consumirEnTx, FaltanteError } from './inventoryService.js';
import { FaltanteStockError } from '../domain/stockRules.js';
import { calcularConsumo } from '../domain/inventoryRules.js';
import { mulDivRound } from '../domain/money.js';
import { nowIso } from '../domain/hash.js';
import { ingresarTerminadoEnTx, reservarEnTx, consumirInsumoEnTx, retirarTerminadoEnTx } from './stockService.js';

const COLS = ['productionJobs', 'jobConsumptions', 'spools', 'stockMovements', 'machines', 'recipeVersions', 'recipes', 'counters', 'finishedStock', 'reservations', 'orderItems', 'products', 'productVariants', 'supplies', 'recipeLines'];

export class JobService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  async listar() {
    const [js, vs, rs, ps, ms, its, os, cs] = await Promise.all(['productionJobs', 'recipeVersions', 'recipes', 'products', 'machines', 'orderItems', 'orders', 'customers'].map((c) => this.store.getAll(c)));
    const ver = new Map(vs.map((v) => [v.id, v])); const rec = new Map(rs.map((r) => [r.id, r])); const prod = new Map(ps.map((p) => [p.id, p])); const maq = new Map(ms.map((m) => [m.id, m]));
    const item = new Map(its.map((i) => [i.id, i])); const ped = new Map(os.map((o) => [o.id, o])); const cli = new Map(cs.map((c) => [c.id, c]));
    // Pedido del trabajo (si se planificó para uno): número, lo que se vendió y el cliente, para distinguir trabajos del mismo producto.
    const pedidoDe = (j) => { const it = j.orderItemId && item.get(j.orderItemId); const o = it && ped.get(it.orderId); return o ? { id: o.id, numero: o.numero, descripcion: it.descripcion, cliente: cli.get(o.customerId)?.nombre || '' } : null; };
    return js.filter((j) => !j.deletedAt).map((j) => {
      const v = ver.get(j.recipeVersionId); const r = v && rec.get(v.recipeId); const p = r && prod.get(r.productId);
      return { ...j, nombre: j.nombre || '', version: v || null, receta: r || null, producto: p || null, maquina: maq.get(j.machineId) || null, pedido: pedidoDe(j) };
    }).sort((a, b) => String(b.numero).localeCompare(String(a.numero), 'es', { numeric: true }));
  }

  async obtener(id) {
    const j = (await this.listar()).find((x) => x.id === id);
    if (!j) throw new NotFoundError('productionJobs', id);
    const [cons, spools, movs] = await Promise.all([this.store.getAll('jobConsumptions'), this.store.getAll('spools'), this.store.getAll('stockMovements')]);
    const consumos = cons.filter((c) => c.jobId === id).map((c) => ({
      ...c, spool: spools.find((s) => s.id === c.spoolId) || null,
      movimiento: movs.find((m) => m.id === c.movimientoId) || null, ajuste: movs.find((m) => m.id === c.ajusteMovimientoId) || null
    }));
    return { trabajo: j, consumos };
  }

  async #version(tx, versionId) {
    const v = await tx.get('recipeVersions', versionId);
    if (!v || v.deletedAt) throw new NotFoundError('recipeVersions', versionId);
    return v;
  }

  async #maquinaExistente(tx, machineId) {
    const m = await tx.get('machines', machineId);
    if (!m || m.deletedAt) throw new NotFoundError('machines', machineId);
    return m;
  }

  async #maquinaUsable(tx, machineId) {
    if (!machineId) return null;
    const m = await tx.get('machines', machineId);
    if (!m || m.deletedAt) throw new NotFoundError('machines', machineId);
    if (m.estado === 'fuera_de_servicio') throw new ValidationError(`La máquina ${m.codigo} está fuera de servicio.`);
    return m;
  }

  /** Planifica un trabajo de fabricación (por ahora para stock; el vínculo con pedidos llega en la Etapa 5). */
  async planificar({ recipeVersionId, piezasPrevistas, machineId = null, notas = '', orderItemId = null, ajustes = null }, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const v = await this.#version(tx, recipeVersionId);
      const recDe = await tx.get('recipes', v.recipeId);
      if (recDe && recDe.estado === 'descontinuada') throw new ValidationError(`La receta "${recDe.nombre}" está descontinuada: reactivala para producir con ella.`);
      await this.#maquinaUsable(tx, machineId);
      const prev = calcularPrevisto(versionEfectiva(v, ajustes), piezasPrevistas);
      const rec = newRecord({
        numero: await nextNumber(tx, 'trabajo', settings, this.ctx), origen: orderItemId ? 'pedido' : 'stock', orderItemId: orderItemId || null, recipeVersionId, machineId: machineId || null,
        piezasPrevistas, ...prev, ajustes: ajustes || null, estado: 'planificado', inicio: null, fin: null, resultado: null, piezasBuenas: null,
        minutosReales: null, minutosManuales: null, motivoFalla: '', reimpresionDeId: null, cierreOperacionKey: null, notas: String(notas ?? '').trim()
      }, this.ctx);
      await tx.add('productionJobs', rec);
      await audit(tx, this.ctx, 'trabajo_planificado', 'productionJobs', rec.id, `Trabajo ${rec.numero} planificado: ${piezasPrevistas} piezas`);
      return rec;
    });
  }

  async actualizar(id, { piezasPrevistas, machineId, notas }) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      if (j.estado !== 'planificado') throw new ValidationError(`El trabajo ${j.numero} ya no está planificado: no se puede modificar.`);
      const v = await this.#version(tx, j.recipeVersionId);
      const cambios = {};
      if (piezasPrevistas !== undefined) { Object.assign(cambios, calcularPrevisto(versionEfectiva(v, j.ajustes), piezasPrevistas), { piezasPrevistas }); }
      if (machineId !== undefined) { await this.#maquinaUsable(tx, machineId); cambios.machineId = machineId || null; }
      if (notas !== undefined) cambios.notas = String(notas ?? '').trim();
      const n = touch(j, cambios, this.ctx);
      await tx.put('productionJobs', n);
      await audit(tx, this.ctx, 'trabajo_actualizado', 'productionJobs', id, `Trabajo ${j.numero} actualizado`);
      return n;
    });
  }

  /** Nombre a mano del trabajo (en cualquier estado; no cambia nada más). Vacío = vuelve al nombre automático. */
  async renombrar(id, nombre) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      const limpio = String(nombre ?? '').trim();
      if (limpio.length > 120) throw new ValidationError('El nombre puede tener hasta 120 caracteres.');
      const n = touch(j, { nombre: limpio }, this.ctx);
      await tx.put('productionJobs', n);
      await audit(tx, this.ctx, 'trabajo_renombrado', 'productionJobs', id, limpio ? `Trabajo ${j.numero} renombrado: ${limpio}` : `Trabajo ${j.numero}: vuelve al nombre automático`);
      return n;
    });
  }

  /** Pasa a en_curso. No descuenta material. Exige máquina operativa y libre. */
  /** @param retroactivo true al registrar algo que ya se imprimió: no exige máquina libre ni operativa (solo que exista). */
  async iniciar(id, machineId = undefined, { retroactivo = false } = {}) {
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      if (j.estado !== 'planificado') throw new ValidationError(`El trabajo ${j.numero} no está planificado.`);
      const mid = machineId || j.machineId;
      if (!mid) throw new ValidationError('Elegí la máquina para iniciar el trabajo.');
      const m = retroactivo ? await this.#maquinaExistente(tx, mid) : await this.#maquinaUsable(tx, mid);
      if (!retroactivo && m.estado !== 'operativa') throw new ValidationError(`La máquina ${m.codigo} está en mantenimiento.`);
      const ocupante = retroactivo ? null : (await tx.getAll('productionJobs')).find((x) => x.machineId === mid && x.estado === 'en_curso' && x.id !== id);
      if (ocupante) throw new ValidationError(`La máquina ${m.codigo} ya tiene en curso el trabajo ${ocupante.numero}.`);
      const n = touch(j, { estado: 'en_curso', machineId: mid, inicio: nowIso() }, this.ctx);
      await tx.put('productionJobs', n);
      await audit(tx, this.ctx, 'trabajo_iniciado', 'productionJobs', id, `Trabajo ${j.numero} iniciado en ${m.codigo}`);
      return n;
    });
  }

  /**
   * Cierra el trabajo y registra el consumo real. Todo en UNA transacción: si falta material en alguna bobina y no se indicó
   * ajuste, lanza FaltanteError (detalle.faltantes lista todas) y no se guarda nada.
   * @param datos { resultado, piezasBuenas, minutosReales, minutosManuales, motivoFalla, consumos:[{spoolId, gramosCg, ajusteMotivo?}] }
   */
  async cerrar(id, datos, clave) {
    const problemas = validateCierre(datos);
    if (problemas.length) throw new ValidationError('El cierre tiene errores.', problemas);
    return runOnce(this.store, [...COLS], clave, this.ctx, async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      if (j.estado !== 'en_curso') throw new ValidationError(`El trabajo ${j.numero} no está en curso${j.estado === 'cerrado' ? ' (ya está cerrado)' : ''}.`);
      // 1. Verificar faltantes de todas las bobinas antes de escribir nada.
      const faltantes = [];
      for (const c of datos.consumos) {
        const s = await tx.get('spools', c.spoolId);
        if (!s || s.deletedAt) throw new NotFoundError('spools', c.spoolId);
        const { faltanteCg, requiereAjuste } = calcularConsumo(s.saldoCache ?? 0, c.gramosCg);
        if (requiereAjuste && !String(c.ajusteMotivo ?? '').trim()) faltantes.push({ spoolId: s.id, codigo: s.codigo, saldoCg: s.saldoCache ?? 0, consumoCg: c.gramosCg, diferenciaCg: faltanteCg });
      }
      // 1b. Insumos de la receta (líneas con insumo vinculado): por pieza × piezas buenas, por trabajo ×1 si hubo piezas buenas.
      const motivosIns = new Map((datos.insumos || []).map((x) => [x.supplyId, x.ajusteMotivo]));
      const reqIns = await this.#insumosRequeridos(tx, j, datos.piezasBuenas);
      const faltIns = [];
      for (const r of reqIns) {
        const s = await tx.get('supplies', r.supplyId);
        if (!s || s.deletedAt) continue;
        if (r.cantidadMilli > s.stockMilli && !String(motivosIns.get(r.supplyId) ?? '').trim()) faltIns.push({ supplyId: s.id, nombre: s.nombre, unidad: s.unidad, saldoMilli: s.stockMilli, consumoMilli: r.cantidadMilli, diferenciaMilli: r.cantidadMilli - s.stockMilli });
      }
      if (faltantes.length || faltIns.length) {
        if (!faltantes.length) {
          const f = faltIns[0];
          const e = new FaltanteStockError(f.nombre, f.saldoMilli / 1000, f.consumoMilli / 1000, ` ${f.unidad}`);
          e.detalle = { ...e.detalle, faltantes: [], faltantesInsumos: faltIns };
          throw e;
        }
      }
      if (faltantes.length) {
        const e = new FaltanteError(faltantes[0].saldoCg, faltantes[0].consumoCg, { id: faltantes[0].spoolId, codigo: faltantes[0].codigo });
        e.detalle = { ...e.detalle, faltantes, faltantesInsumos: faltIns };
        throw e;
      }
      // 2. Consumos reales con referencia al trabajo.
      const unico = datos.consumos.length === 1;
      for (const c of datos.consumos) {
        const r = await consumirEnTx(tx, this.ctx, c.spoolId, c.gramosCg, {
          motivo: `Consumo del trabajo ${j.numero}`, refTipo: 'trabajo', refId: j.id, clave,
          ajuste: String(c.ajusteMotivo ?? '').trim() ? { motivo: c.ajusteMotivo } : null
        });
        const [ajuste, consumo] = r.movimientos.length === 2 ? r.movimientos : [null, r.movimientos[0]];
        await tx.add('jobConsumptions', newRecord({
          jobId: j.id, spoolId: c.spoolId, gramosPrevistosCg: unico ? j.gramosPrevistosCg : null, gramosRealesCg: c.gramosCg,
          movimientoId: consumo.id, ajusteMovimientoId: ajuste ? ajuste.id : null
        }, this.ctx));
      }
      for (const r of reqIns) {
        const s = await tx.get('supplies', r.supplyId);
        if (!s || s.deletedAt) continue;
        await consumirInsumoEnTx(tx, this.ctx, r.supplyId, r.cantidadMilli, { motivo: `Consumo del trabajo ${j.numero}`, ajusteMotivo: motivosIns.get(r.supplyId), refTipo: 'trabajo', refId: j.id, clave });
      }
      const n = touch(j, {
        estado: 'cerrado', fin: nowIso(), resultado: datos.resultado, piezasBuenas: datos.piezasBuenas, minutosReales: datos.minutosReales,
        minutosManuales: datos.minutosManuales ?? 0, motivoFalla: String(datos.motivoFalla ?? '').trim(), piezasMalas: datos.piezasMalas ?? 0, defecto: datos.piezasMalas > 0 ? datos.defecto : null, destino: datos.destino || null, cierreOperacionKey: clave
      }, this.ctx);
      await tx.put('productionJobs', n);
      // Las piezas buenas ingresan a productos terminados (y se reservan para el pedido si el trabajo era para uno), en la misma transacción.
      if (datos.piezasBuenas > 0) {
        const v = await tx.get('recipeVersions', j.recipeVersionId); const rec = v && await tx.get('recipes', v.recipeId);
        if (rec && rec.productId) {
          await ingresarTerminadoEnTx(tx, this.ctx, { productId: rec.productId, variantId: rec.variantId || null, cantidad: datos.piezasBuenas, motivo: `Producción del trabajo ${j.numero}`, refTipo: 'trabajo', refId: j.id, clave });
          if (['regalo', 'muestra'].includes(datos.destino)) {
            await retirarTerminadoEnTx(tx, this.ctx, { productId: rec.productId, variantId: rec.variantId || null, cantidad: datos.piezasBuenas, tipo: datos.destino === 'regalo' ? 'salida_obsequio' : 'salida_muestra', motivo: `${datos.destino === 'regalo' ? 'Regalo' : 'Muestra'} (trabajo ${j.numero}): ${String(datos.motivoFalla ?? '').trim()}`, refTipo: 'trabajo', refId: j.id, clave });
          } else if (j.orderItemId) {
            const oi = await tx.get('orderItems', j.orderItemId);
            if (oi && !oi.deletedAt) {
              const res = (await tx.getAll('reservations')).filter((r) => r.orderItemId === oi.id && r.estado === 'activa').reduce((a, r) => a + r.cantidad, 0);
              const pend = oi.cantidad - res - (oi.cantidadEntregada || 0);
              if (pend > 0) await reservarEnTx(tx, this.ctx, { productId: rec.productId, variantId: rec.variantId || null, cantidad: pend, orderId: oi.orderId, orderItemId: oi.id });
            }
          }
        }
      }
      await audit(tx, this.ctx, 'trabajo_cerrado', 'productionJobs', id, `Trabajo ${j.numero} cerrado (${datos.resultado}): ${datos.piezasBuenas} piezas buenas`);
      return n;
    });
  }

  async #insumosRequeridos(tx, j, piezasBuenas) {
    if (!(piezasBuenas > 0)) return [];
    const lineas = (await tx.getAll('recipeLines')).filter((l) => l.recipeVersionId === j.recipeVersionId && !l.deletedAt && l.tipo === 'insumo' && l.supplyId);
    const acum = new Map();
    for (const l of lineas) acum.set(l.supplyId, (acum.get(l.supplyId) || 0) + (l.aplicaA === 'pieza' ? l.cantidadMilli * piezasBuenas : l.cantidadMilli));
    return [...acum].map(([supplyId, cantidadMilli]) => ({ supplyId, cantidadMilli }));
  }

  /** Insumos que se descontarán al cerrar (para mostrarlos en el diálogo). */
  async insumosDelCierre(id, piezasBuenas) {
    return this.store.transaction([...COLS], 'r', async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j) throw new NotFoundError('productionJobs', id);
      const req = await this.#insumosRequeridos(tx, j, piezasBuenas);
      const out = [];
      for (const r of req) { const s = await tx.get('supplies', r.supplyId); if (s && !s.deletedAt) out.push({ ...r, nombre: s.nombre, unidad: s.unidad, stockMilli: s.stockMilli }); }
      return out;
    });
  }

  /** Solo trabajos sin consumo registrado (planificados o en curso). */
  async cancelar(id, motivo) {
    const m = String(motivo ?? '').trim();
    if (!m) throw new ValidationError('Indicá el motivo de la cancelación.');
    return this.store.transaction([...COLS, 'auditLog'], 'rw', async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      if (!['planificado', 'en_curso'].includes(j.estado)) throw new ValidationError(`El trabajo ${j.numero} está ${j.estado}: no se puede cancelar.`);
      const n = touch(j, { estado: 'cancelado', fin: nowIso(), motivoCancelacion: m }, this.ctx);
      await tx.put('productionJobs', n);
      await audit(tx, this.ctx, 'trabajo_cancelado', 'productionJobs', id, `Trabajo ${j.numero} cancelado: ${m}`);
      return n;
    });
  }

  /** Nuevo trabajo planificado para reponer las piezas que faltaron de un trabajo fallido o parcial. */
  async reimprimir(id, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const j = await tx.get('productionJobs', id);
      if (!j || j.deletedAt) throw new NotFoundError('productionJobs', id);
      if (j.estado !== 'cerrado' || j.resultado === 'ok') throw new ValidationError('Solo se reimprimen trabajos cerrados como fallidos o parciales.');
      const v = await this.#version(tx, j.recipeVersionId);
      const faltan = Math.max(1, j.piezasPrevistas - (j.piezasBuenas || 0));
      const rec = newRecord({
        numero: await nextNumber(tx, 'trabajo', settings, this.ctx), origen: j.origen, orderItemId: j.orderItemId, recipeVersionId: j.recipeVersionId, machineId: j.machineId,
        piezasPrevistas: faltan, ...calcularPrevisto(versionEfectiva(v, j.ajustes), faltan), ajustes: j.ajustes || null, estado: 'planificado', inicio: null, fin: null, resultado: null, piezasBuenas: null,
        minutosReales: null, minutosManuales: null, motivoFalla: '', reimpresionDeId: j.id, cierreOperacionKey: null, notas: `Reimpresión de ${j.numero}`, nombre: j.nombre ? `${j.nombre} (reimpresión)` : ''
      }, this.ctx);
      await tx.add('productionJobs', rec);
      await audit(tx, this.ctx, 'trabajo_reimpresion', 'productionJobs', rec.id, `Trabajo ${rec.numero}: reimpresión de ${j.numero}`);
      return rec;
    });
  }

  /** Costo REAL de un trabajo cerrado (R-15): material de los movimientos + uso de máquina + mano de obra reales. */
  async costoReal(id) {
    const { trabajo: j, consumos } = await this.obtener(id);
    if (j.estado !== 'cerrado') throw new ValidationError('El costo real existe cuando el trabajo está cerrado.');
    const settings = await this.settings.get();
    const material = consumos.reduce((a, c) => a - (c.movimiento?.valorCentavos || 0), 0);
    const maquina = j.machineId ? await this.store.get('machines', j.machineId) : null;
    const usoMaquina = maquina ? mulDivRound(j.minutosReales, costoHoraMaquina(maquina).centavos, 60) : 0;
    const watts = j.version?.potenciaW ?? maquina?.potenciaW ?? 0;
    const electricidad = mulDivRound(watts * (j.minutosReales || 0), settings.tarifas.kwhCentavos || 0, 60 * 1000);
    const manoObra = mulDivRound(j.minutosManuales || 0, settings.tarifas.manoObraHoraCentavos || 0, 60);
    return { real: true, materialCentavos: material, usoMaquinaCentavos: usoMaquina, electricidadCentavos: electricidad, manoObraCentavos: manoObra, totalCentavos: material + usoMaquina + electricidad + manoObra };
  }
}
