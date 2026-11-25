// Herramienta de integridad: detecta registros huérfanos, referencias inexistentes e inconsistencias de inventario.
// Solo lee; nunca modifica datos. Devuelve una lista de hallazgos con el registro de origen para poder rastrearlos.

import { RELATIONS, COLLECTIONS } from './schema.js';

/** @returns {{ hallazgos: Array<{severidad:'error'|'aviso', tipo:string, coleccion:string, id:string, mensaje:string}>, resumen: object }} */
export function checkIntegrity(data) {
  const hallazgos = [];
  const add = (severidad, tipo, coleccion, id, mensaje) => hallazgos.push({ severidad, tipo, coleccion, id, mensaje });

  const indice = {};
  for (const c of COLLECTIONS) indice[c] = new Map((data[c] || []).map((r) => [r.id, r]));

  // 1. Referencias inexistentes
  for (const [origen, campo, destino, obligatoria] of RELATIONS) {
    for (const r of data[origen] || []) {
      const ref = r[campo];
      if (ref === undefined || ref === null || ref === '') {
        if (obligatoria) add('error', 'referencia_faltante', origen, r.id, `${origen}.${campo} es obligatorio y está vacío.`);
        continue;
      }
      if (!indice[destino].has(ref)) add('error', 'referencia_inexistente', origen, r.id, `${origen}.${campo} apunta a ${destino}/${ref}, que no existe.`);
    }
  }

  // 2. Presupuesto convertido dos veces
  const porQuote = new Map();
  for (const o of data.orders || []) {
    if (!o.quoteId) continue;
    if (!porQuote.has(o.quoteId)) porQuote.set(o.quoteId, []);
    porQuote.get(o.quoteId).push(o.id);
  }
  for (const [quoteId, pedidos] of porQuote) {
    if (pedidos.length > 1) add('error', 'presupuesto_duplicado', 'quotes', quoteId, `El presupuesto generó ${pedidos.length} pedidos (${pedidos.join(', ')}). Debe ser uno solo.`);
  }

  // 3. Códigos únicos
  const dupCodigos = (coleccion, campo, etiqueta) => {
    const vistos = new Map();
    for (const r of data[coleccion] || []) {
      if (r.deletedAt) continue;
      const k = r[campo];
      if (k === undefined || k === null || k === '') continue;
      const norm = String(k).trim().toLowerCase();
      if (vistos.has(norm)) add('error', 'codigo_duplicado', coleccion, r.id, `${etiqueta} "${k}" repetido (también en ${vistos.get(norm)}).`);
      else vistos.set(norm, r.id);
    }
  };
  dupCodigos('products', 'code', 'Código de producto');
  dupCodigos('spools', 'codigo', 'Código de bobina');
  dupCodigos('machines', 'codigo', 'Código de máquina');
  dupCodigos('quotes', 'numero', 'Número de presupuesto');
  dupCodigos('orders', 'numero', 'Número de pedido');

  // 4. Libro de stock: saldos encadenados y sin negativos
  const porItem = new Map();
  for (const m of data.stockMovements || []) {
    const k = `${m.itemTipo}:${m.itemId}`;
    if (!porItem.has(k)) porItem.set(k, []);
    porItem.get(k).push(m);
  }
  const saldoFinal = new Map();
  for (const [k, movs] of porItem) {
    movs.sort((a, b) => (a.secuencia ?? 0) - (b.secuencia ?? 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
    let saldo = 0;
    for (const m of movs) {
      saldo += m.cantidad;
      if (m.saldoResultante !== saldo) {
        add('error', 'saldo_inconsistente', 'stockMovements', m.id, `El saldo registrado (${m.saldoResultante}) no coincide con la suma de movimientos (${saldo}).`);
        saldo = m.saldoResultante; // evita arrastrar el error a los siguientes
      }
      if (saldo < 0) add('error', 'saldo_negativo', 'stockMovements', m.id, 'El movimiento deja un saldo negativo. Falta un ajuste de inventario trazable.');
    }
    saldoFinal.set(k, saldo);
  }
  for (const s of data.spools || []) {
    const k = `bobina:${s.id}`;
    const esperado = saldoFinal.get(k) ?? 0;
    if (typeof s.saldoCache === 'number' && s.saldoCache !== esperado) {
      add('error', 'cache_desactualizada', 'spools', s.id, `El saldo guardado de la bobina (${s.saldoCache}) difiere del calculado desde movimientos (${esperado}).`);
    }
  }

  for (const i of data.supplies || []) {
    if (i.deletedAt) continue;
    const esperado = saldoFinal.get(`insumo:${i.id}`) ?? 0;
    if ((i.stockMilli ?? 0) !== esperado) add('error', 'cache_desactualizada', 'supplies', i.id, `El stock guardado del insumo (${i.stockMilli}) difiere del calculado desde movimientos (${esperado}).`);
  }
  const reservado = new Map();
  for (const r of data.reservations || []) if (r.estado === 'activa') reservado.set(r.itemId, (reservado.get(r.itemId) || 0) + r.cantidad);
  for (const f of data.finishedStock || []) {
    const esperado = saldoFinal.get(`terminado:${f.id}`) ?? 0;
    if ((f.enMano ?? 0) !== esperado) add('error', 'cache_desactualizada', 'finishedStock', f.id, `El stock guardado (${f.enMano}) difiere del calculado desde movimientos (${esperado}).`);
    if ((f.reservado ?? 0) !== (reservado.get(f.id) || 0)) add('error', 'reserva_inconsistente', 'finishedStock', f.id, `Lo reservado (${f.reservado}) difiere de la suma de reservas activas (${reservado.get(f.id) || 0}).`);
    if ((f.reservado ?? 0) > (f.enMano ?? 0)) add('error', 'reserva_excede_stock', 'finishedStock', f.id, 'Hay más unidades reservadas que en mano.');
  }

  // 5. Movimientos sin referencia de origen (trazabilidad)
  for (const m of data.stockMovements || []) {
    if (m.tipo !== 'compra' && !m.refId && !m.motivo) add('aviso', 'sin_trazabilidad', 'stockMovements', m.id, 'Movimiento sin motivo ni referencia.');
  }

  const resumen = { errores: 0, avisos: 0 };
  for (const h of hallazgos) { if (h.severidad === 'error') resumen.errores++; else resumen.avisos++; }
  return { hallazgos, resumen };
}
