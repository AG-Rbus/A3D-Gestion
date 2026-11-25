// Casos de uso de materiales, bobinas y libro de movimientos (tramo 3B). Ver documentacion/03 (R-03, R-04).
// Reglas: el libro es inmutable (solo se agregan movimientos; los errores se corrigen con reversiones);
// saldo = suma de movimientos; saldoCache y ultimaSecuencia se actualizan en la MISMA transacción;
// ningún movimiento deja el saldo negativo; un consumo mayor al saldo no se bloquea pero exige un ajuste trazable.

import {
  assertValidSpool, bobinaVacia, validateMaterial, calcularConsumo, pesoNetoDesdeBruto,
  valorMaterial, estadoTrasSaldo
} from '../domain/inventoryRules.js';
import { parseColorHex } from '../domain/colorRules.js';
import { ValidationError, NotFoundError, AppError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { formatGrams } from '../domain/money.js';

const COLS = ['spools', 'stockMovements', 'materials', 'counters'];
const CAMPOS_BOBINA_EDITABLES = [
  'codigo', 'materialId', 'marca', 'material', 'color', 'diametroMm', 'taraCg', 'pesoBrutoInicialCg', 'costoCentavos',
  'proveedor', 'fechaCompra', 'lote', 'ubicacion', 'fechaApertura', 'observaciones', 'esDemo', 'fotoHash', 'colorHex'
];
const CAMPOS_MATERIAL = ['marca', 'tipo', 'color', 'diametroMm', 'pesoNominalCg', 'taraCg', 'proveedor', 'stockMinimoCg', 'ubicacion', 'observaciones'];

/** El consumo supera el saldo: la pantalla debe pedir un ajuste de inventario con motivo. */
export class FaltanteError extends AppError {
  constructor(saldoCg, consumoCg, spool = null) {
    const dif = consumoCg - saldoCg;
    super(`El consumo (${formatGrams(consumoCg)}) supera el saldo de la bobina (${formatGrams(saldoCg)}). Falta ${formatGrams(dif)}: hay que registrar un ajuste de inventario con motivo.`,
      'FALTANTE', { saldoCg, consumoCg, diferenciaCg: dif, spoolId: spool?.id ?? null, codigo: spool?.codigo ?? null });
  }
}

const limpiar = (d, claves) => {
  const out = {};
  for (const k of claves) if (k in d) out[k] = typeof d[k] === 'string' ? d[k].trim() : d[k];
  // Muestra de color: vacío = sin muestra; válida se guarda normalizada (#RRGGBB); inválida queda tal cual y la rechaza la validación.
  if ('colorHex' in out) out.colorHex = out.colorHex ? (parseColorHex(out.colorHex) || out.colorHex) : null;
  return out;
};

function exigirMotivo(motivo, que = 'el movimiento') {
  const m = String(motivo ?? '').trim();
  if (!m) throw new ValidationError(`Indicá el motivo de ${que}: queda registrado para la trazabilidad.`);
  return m;
}

/** Agrega un movimiento y actualiza la caché de la bobina dentro de la transacción en curso (debe incluir spools y stockMovements). */
export async function moverEnTx(tx, ctx, spool, { tipo, cantidad, motivo, refTipo = null, refId = null, reversaDeId = null, clave = null }) {
  const saldoPrevio = spool.saldoCache ?? 0;
  const saldo = saldoPrevio + cantidad;
  if (saldo < 0) throw new ValidationError(`El movimiento dejaría la bobina ${spool.codigo} con saldo negativo (${formatGrams(saldo)}).`);
  const secuencia = (spool.ultimaSecuencia ?? 0) + 1;
  const mov = newRecord({
    fecha: nowIso(), tipo, itemTipo: 'bobina', itemId: spool.id, secuencia, cantidad, unidad: 'cg',
    saldoResultante: saldo, valorCentavos: cantidad === 0 ? 0 : (cantidad < 0 ? -1 : 1) * valorMaterial(cantidad, spool),
    motivo: motivo ?? '', refTipo, refId, reversaDeId, claveOperacion: clave
  }, ctx);
  await tx.add('stockMovements', mov);
  const nuevaSpool = touch(spool, { saldoCache: saldo, ultimaSecuencia: secuencia, estado: estadoTrasSaldo(spool.estado, saldo) }, ctx);
  await tx.put('spools', nuevaSpool);
  return { spool: nuevaSpool, movimiento: mov };
}

export async function bobinaEditableEnTx(tx, id, { permitirAgotada = true } = {}) {
  const s = await tx.get('spools', id);
  if (!s || s.deletedAt) throw new NotFoundError('spools', id);
  if (s.estado === 'descartada') throw new ValidationError(`La bobina ${s.codigo} está descartada: no admite más movimientos.`);
  if (!permitirAgotada && s.estado === 'agotada') throw new ValidationError(`La bobina ${s.codigo} está agotada: registrá primero un ajuste de inventario si todavía tiene material.`);
  return s;
}

/**
 * Consumo con la regla del faltante (R-04): si supera el saldo y no viene `ajuste`, lanza FaltanteError; con `ajuste: { motivo }`
 * registra el ajuste y el consumo dentro de la MISMA transacción. Debe correr en una transacción con spools y stockMovements.
 */
export async function consumirEnTx(tx, ctx, spoolId, consumoCg, { motivo = 'Consumo de producción', refTipo = null, refId = null, ajuste = null, clave = null } = {}) {
  let spool = await bobinaEditableEnTx(tx, spoolId, { permitirAgotada: false });
  const { faltanteCg, requiereAjuste } = calcularConsumo(spool.saldoCache ?? 0, consumoCg);
  const movimientos = [];
  if (requiereAjuste) {
    if (!ajuste) throw new FaltanteError(spool.saldoCache ?? 0, consumoCg, spool);
    const r = await moverEnTx(tx, ctx, spool, {
      tipo: 'ajuste_inventario', cantidad: faltanteCg, refTipo, refId, clave,
      motivo: `Ajuste por faltante en consumo: ${exigirMotivo(ajuste.motivo, 'el ajuste de inventario')}`
    });
    spool = r.spool; movimientos.push(r.movimiento);
  }
  if (spool.estado === 'disponible') spool = touch(spool, { estado: 'en_uso' }, ctx);
  const r2 = await moverEnTx(tx, ctx, spool, { tipo: 'consumo_produccion', cantidad: -consumoCg, motivo, refTipo, refId, clave });
  movimientos.push(r2.movimiento);
  await audit(tx, ctx, 'consumo_registrado', 'spools', spoolId, `Consumo de ${formatGrams(consumoCg)} en ${r2.spool.codigo}${requiereAjuste ? ` (con ajuste de ${formatGrams(faltanteCg)})` : ''}`);
  return { spool: r2.spool, movimientos };
}

export class InventoryService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  // ---------- Materiales ----------
  async listarMateriales() {
    return (await this.store.getAll('materials')).filter((m) => !m.deletedAt)
      .sort((a, b) => `${a.marca}${a.tipo}${a.color}`.localeCompare(`${b.marca}${b.tipo}${b.color}`, 'es'));
  }

  async crearMaterial(datos, clave) {
    return runOnce(this.store, ['materials'], clave, this.ctx, async (tx) => {
      const rec = newRecord({ marca: '', tipo: '', color: '', diametroMm: null, ...limpiar(datos, CAMPOS_MATERIAL) }, this.ctx);
      const p = validateMaterial(rec, await tx.getAll('materials'));
      if (p.length) throw new ValidationError('El material tiene errores.', p);
      await tx.add('materials', rec);
      await audit(tx, this.ctx, 'material_creado', 'materials', rec.id, `Material ${rec.marca} ${rec.tipo} ${rec.color}`);
      return rec;
    });
  }

  async actualizarMaterial(id, cambios) {
    return this.store.transaction(['materials', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('materials', id);
      if (!a || a.deletedAt) throw new NotFoundError('materials', id);
      const n = touch(a, limpiar(cambios, CAMPOS_MATERIAL), this.ctx);
      const p = validateMaterial(n, await tx.getAll('materials'));
      if (p.length) throw new ValidationError('El material tiene errores.', p);
      await tx.put('materials', n);
      await audit(tx, this.ctx, 'material_actualizado', 'materials', id, `Material ${n.marca} ${n.tipo} ${n.color} actualizado`);
      return n;
    });
  }

  async eliminarMaterial(id) {
    return this.store.transaction(['materials', 'spools', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('materials', id);
      if (!a || a.deletedAt) throw new NotFoundError('materials', id);
      if ((await tx.getAll('spools')).some((s) => s.materialId === id && !s.deletedAt)) throw new ValidationError('No se puede eliminar: hay bobinas asociadas a este material.');
      await tx.put('materials', touch(a, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'material_eliminado', 'materials', id, `Material ${a.marca} ${a.tipo} ${a.color} eliminado`);
    });
  }

  // ---------- Bobinas: consulta ----------
  async listarBobinas({ incluirDescartadas = true } = {}) {
    return (await this.store.getAll('spools')).filter((s) => !s.deletedAt && (incluirDescartadas || s.estado !== 'descartada'))
      .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }));
  }

  async obtenerBobina(id) {
    const spool = await this.store.get('spools', id);
    if (!spool || spool.deletedAt) throw new NotFoundError('spools', id);
    return { spool, movimientos: await this.movimientos(id) };
  }

  /** Movimientos de una bobina, del más nuevo al más viejo. */
  async movimientos(spoolId) {
    return (await this.store.getAll('stockMovements'))
      .filter((m) => m.itemTipo === 'bobina' && m.itemId === spoolId)
      .sort((a, b) => (b.secuencia ?? 0) - (a.secuencia ?? 0));
  }

  /** Total de material y valor de las bobinas con saldo (valoración por costo específico de cada bobina). */
  async resumen() {
    const sp = (await this.listarBobinas({ incluirDescartadas: false })).filter((s) => (s.saldoCache ?? 0) > 0);
    return {
      bobinas: sp.length,
      saldoTotalCg: sp.reduce((a, s) => a + s.saldoCache, 0),
      valorCentavos: sp.reduce((a, s) => a + valorMaterial(s.saldoCache, s), 0)
    };
  }

  // ---------- Núcleo del libro ----------
  #mover(tx, spool, opciones) { return moverEnTx(tx, this.ctx, spool, opciones); }

  #bobinaEditable(tx, id, opciones) { return bobinaEditableEnTx(tx, id, opciones); }

  // ---------- Alta y edición de bobinas ----------
  async crearBobina(datos, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const existentes = await tx.getAll('spools');
      const mat = datos.materialId ? await tx.get('materials', datos.materialId) : null;
      if (datos.materialId && (!mat || mat.deletedAt)) throw new NotFoundError('materials', datos.materialId);
      const base = { ...bobinaVacia(), ...limpiar(datos, [...CAMPOS_BOBINA_EDITABLES, 'pesoInicialCg']) };
      if (mat) {
        if (!base.marca) base.marca = mat.marca;
        if (!base.material) base.material = mat.tipo;
        if (!base.color) base.color = mat.color;
        if (base.diametroMm == null) base.diametroMm = mat.diametroMm ?? null;
      }
      if (!base.codigo) {
        const usados = new Set(existentes.filter((s) => !s.deletedAt).map((s) => String(s.codigo).toLowerCase()));
        for (let i = 0; i < 1000 && !base.codigo; i++) {
          const c = await nextNumber(tx, 'bobina', settings, this.ctx);
          if (!usados.has(c.toLowerCase())) base.codigo = c;
        }
        if (!base.codigo) throw new ValidationError('No se pudo generar un código libre. Indicá uno manualmente.');
      }
      const rec = newRecord({ ...base, estado: 'disponible', saldoCache: 0, ultimaSecuencia: 0, ultimoPesoMedidoCg: null, ultimoPesoMedidoFecha: null }, this.ctx);
      assertValidSpool(rec, existentes);
      await tx.add('spools', rec);
      const { spool, movimiento } = await this.#mover(tx, rec, { tipo: 'compra', cantidad: rec.pesoInicialCg, motivo: 'Ingreso de bobina', refTipo: 'compra', refId: rec.id, clave });
      await audit(tx, this.ctx, 'bobina_creada', 'spools', rec.id, `Bobina ${rec.codigo} (${rec.marca} ${rec.material} ${rec.color}) ingresada con ${formatGrams(rec.pesoInicialCg)}`);
      return { spool, movimiento };
    });
  }

  /** El peso inicial y el saldo no se editan acá: el saldo solo cambia con movimientos. */
  async actualizarBobina(id, cambios) {
    return this.store.transaction(['spools', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('spools', id);
      if (!a || a.deletedAt) throw new NotFoundError('spools', id);
      const n = touch(a, limpiar(cambios, CAMPOS_BOBINA_EDITABLES), this.ctx);
      assertValidSpool(n, await tx.getAll('spools'));
      await tx.put('spools', n);
      await audit(tx, this.ctx, 'bobina_actualizada', 'spools', id, `Bobina ${n.codigo} actualizada`);
      return n;
    });
  }

  // ---------- Movimientos ----------
  /**
   * Consumo de producción. Si supera el saldo y no viene `ajuste`, lanza FaltanteError (código FALTANTE).
   * Con `ajuste: { motivo }` registra en UNA transacción el ajuste (+diferencia) y el consumo: el saldo nunca queda negativo.
   */
  async registrarConsumo(spoolId, consumoCg, { motivo = 'Consumo de producción', refTipo = null, refId = null, ajuste = null } = {}, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, (tx) => consumirEnTx(tx, this.ctx, spoolId, consumoCg, { motivo, refTipo, refId, ajuste, clave }));
  }

  /** Ajuste por pesaje: neto = bruto medido − tara. Si coincide con el saldo, solo guarda la medición. */
  async ajustarPorPesaje(spoolId, brutoCg, { motivo = 'Ajuste por pesaje' } = {}, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const spool = await this.#bobinaEditable(tx, spoolId);
      const neto = pesoNetoDesdeBruto(brutoCg, spool.taraCg);
      const delta = neto - (spool.saldoCache ?? 0);
      const conMedida = touch(spool, { ultimoPesoMedidoCg: brutoCg, ultimoPesoMedidoFecha: nowIso() }, this.ctx);
      if (delta === 0) {
        await tx.put('spools', conMedida);
        await audit(tx, this.ctx, 'pesaje_registrado', 'spools', spoolId, `Pesaje de ${spool.codigo} sin diferencia`);
        return { spool: conMedida, movimiento: null, netoCg: neto, diferenciaCg: 0 };
      }
      const r = await this.#mover(tx, conMedida, {
        tipo: 'ajuste_pesaje', cantidad: delta, clave,
        motivo: `${String(motivo).trim() || 'Ajuste por pesaje'} (bruto ${formatGrams(brutoCg)} − tara ${formatGrams(spool.taraCg)})`
      });
      await audit(tx, this.ctx, 'ajuste_pesaje', 'spools', spoolId, `Ajuste por pesaje de ${spool.codigo}: ${formatGrams(delta)}`);
      return { spool: r.spool, movimiento: r.movimiento, netoCg: neto, diferenciaCg: delta };
    });
  }

  /** Ajuste manual de inventario (positivo o negativo). El motivo es obligatorio. */
  async ajustarInventario(spoolId, deltaCg, motivo, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      if (!Number.isSafeInteger(deltaCg) || deltaCg === 0) throw new ValidationError('El ajuste debe ser distinto de cero.');
      const m = exigirMotivo(motivo, 'el ajuste de inventario');
      const spool = await this.#bobinaEditable(tx, spoolId);
      const r = await this.#mover(tx, spool, { tipo: 'ajuste_inventario', cantidad: deltaCg, motivo: m, clave });
      await audit(tx, this.ctx, 'ajuste_inventario', 'spools', spoolId, `Ajuste de ${formatGrams(deltaCg)} en ${spool.codigo}: ${m}`);
      return r;
    });
  }

  async #salida(tipo, accion, spoolId, cg, motivo, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      if (!Number.isSafeInteger(cg) || cg <= 0) throw new ValidationError('La cantidad debe ser mayor que cero.');
      const m = exigirMotivo(motivo, tipo === 'merma' ? 'la merma' : 'la devolución');
      const spool = await this.#bobinaEditable(tx, spoolId);
      const r = await this.#mover(tx, spool, { tipo, cantidad: -cg, motivo: m, clave });
      await audit(tx, this.ctx, accion, 'spools', spoolId, `${tipo === 'merma' ? 'Merma' : 'Devolución'} de ${formatGrams(cg)} en ${spool.codigo}: ${m}`);
      return r;
    });
  }

  registrarMerma(spoolId, cg, motivo, clave) { return this.#salida('merma', 'merma_registrada', spoolId, cg, motivo, clave); }
  devolverAProveedor(spoolId, cg, motivo, clave) { return this.#salida('devolucion', 'devolucion_registrada', spoolId, cg, motivo, clave); }

  /** Baja del saldo restante y estado "descartada". Irreversible desde la pantalla (queda el historial). */
  async descartar(spoolId, motivo, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const m = exigirMotivo(motivo, 'el descarte');
      const spool = await this.#bobinaEditable(tx, spoolId);
      let actual = spool; let movimiento = null;
      if ((spool.saldoCache ?? 0) > 0) {
        const r = await this.#mover(tx, spool, { tipo: 'baja_descarte', cantidad: -spool.saldoCache, motivo: m, clave });
        actual = r.spool; movimiento = r.movimiento;
      }
      actual = touch(actual, { estado: 'descartada' }, this.ctx);
      await tx.put('spools', actual);
      await audit(tx, this.ctx, 'bobina_descartada', 'spools', spoolId, `Bobina ${actual.codigo} descartada: ${m}`);
      return { spool: actual, movimiento };
    });
  }

  /** Cambio de ubicación: queda en el libro como transferencia de cantidad 0. */
  async cambiarUbicacion(spoolId, ubicacion, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const spool = await this.#bobinaEditable(tx, spoolId);
      const nueva = String(ubicacion ?? '').trim();
      if (nueva === (spool.ubicacion ?? '')) throw new ValidationError('La ubicación es la misma que la actual.');
      const r = await this.#mover(tx, touch(spool, { ubicacion: nueva }, this.ctx), {
        tipo: 'transferencia', cantidad: 0, clave, motivo: `Ubicación: "${spool.ubicacion || 'sin ubicación'}" → "${nueva || 'sin ubicación'}"`
      });
      await audit(tx, this.ctx, 'bobina_movida', 'spools', spoolId, `Bobina ${spool.codigo} movida a "${nueva || 'sin ubicación'}"`);
      return r;
    });
  }

  /**
   * Corrige un error con un movimiento inverso que apunta al original (reversaDeId).
   * No se revierte dos veces, no se revierte una reversión ni una transferencia sin cantidad,
   * y no puede dejar el saldo negativo.
   */
  async revertirMovimiento(movId, motivo, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const m = exigirMotivo(motivo, 'la reversión');
      const orig = await tx.get('stockMovements', movId);
      if (!orig) throw new NotFoundError('stockMovements', movId);
      if (orig.itemTipo !== 'bobina') throw new ValidationError('Por ahora solo se revierten movimientos de bobinas.');
      if (orig.tipo === 'reversion') throw new ValidationError('Una reversión no se puede revertir: registrá un nuevo movimiento.');
      if (orig.cantidad === 0) throw new ValidationError('Este movimiento no modifica cantidades: no hay nada que revertir.');
      if ((await tx.getAll('stockMovements')).some((x) => x.reversaDeId === movId)) throw new ValidationError('Este movimiento ya fue revertido.');
      const spool = await this.#bobinaEditable(tx, orig.itemId);
      const r = await this.#mover(tx, spool, {
        tipo: 'reversion', cantidad: -orig.cantidad, reversaDeId: movId, refTipo: orig.refTipo, refId: orig.refId, clave,
        motivo: `Reversión de movimiento #${orig.secuencia} (${orig.tipo}): ${m}`
      });
      await audit(tx, this.ctx, 'movimiento_revertido', 'stockMovements', movId, `Reversión en ${spool.codigo} de ${formatGrams(orig.cantidad)} (${orig.tipo}): ${m}`);
      return r;
    });
  }

  /** ¿Este movimiento ya tiene su reversión? (para deshabilitar el botón en pantalla) */
  async idsRevertidos(spoolId) {
    return new Set((await this.movimientos(spoolId)).filter((m) => m.reversaDeId).map((m) => m.reversaDeId));
  }
}
