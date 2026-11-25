// Reglas puras de clientes, pedidos y pagos (documentacion/02 sección 8, documentacion/03 F). Dinero en centavos enteros.

import { ValidationError } from './errors.js';

export const ESTADOS_PEDIDO = ['borrador', 'presupuestado', 'confirmado', 'pendiente_materiales', 'en_produccion', 'control_calidad', 'terminado', 'pendiente_entrega', 'entregado', 'cancelado'];
export const ETIQUETA_ESTADO = {
  borrador: 'Borrador', presupuestado: 'Presupuestado', confirmado: 'Confirmado', pendiente_materiales: 'Pendiente de materiales', en_produccion: 'En producción',
  control_calidad: 'Control de calidad', terminado: 'Terminado', pendiente_entrega: 'Pendiente de entrega', entregado: 'Entregado', cancelado: 'Cancelado'
};
export const TRANSICIONES = {
  borrador: ['presupuestado', 'confirmado', 'cancelado'],
  presupuestado: ['borrador', 'confirmado', 'cancelado'],
  confirmado: ['pendiente_materiales', 'en_produccion', 'pendiente_entrega', 'cancelado'],
  pendiente_materiales: ['en_produccion', 'cancelado'],
  en_produccion: ['pendiente_materiales', 'control_calidad', 'cancelado'],
  control_calidad: ['en_produccion', 'terminado', 'cancelado'],
  terminado: ['pendiente_entrega', 'entregado', 'cancelado'],
  pendiente_entrega: ['entregado', 'cancelado'],
  entregado: [],
  cancelado: []
};
export const ESTADOS_EDITABLES = ['borrador', 'presupuestado'];
export const ESTADOS_ENTREGABLES = ['terminado', 'pendiente_entrega'];
export const MEDIOS_PAGO_DEFECTO = ['Efectivo', 'Transferencia'];

export const puedeTransicionar = (desde, hasta) => (TRANSICIONES[desde] || []).includes(hasta);

export function clienteVacio() {
  return { nombre: '', telefono: '', email: '', direccion: '', cuit: '', observaciones: '' };
}

export function validateCliente(c) {
  const e = [];
  const nombre = String(c?.nombre ?? '').trim();
  if (!nombre) e.push('El nombre del cliente es obligatorio.');
  else if (nombre.length > 80) e.push('El nombre no puede superar los 80 caracteres.');
  const mail = String(c?.email ?? '').trim();
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) e.push('El correo electrónico no parece válido.');
  return e;
}

const norm = (t) => String(t ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const digitos = (t) => String(t ?? '').replace(/\D/g, '');

/** Posibles duplicados (aviso, nunca bloquea): mismo nombre, mismo teléfono (≥ 6 dígitos) o mismo correo. */
export function similares(c, otros) {
  return otros.filter((o) => o.id !== c.id && !o.deletedAt && (
    (norm(c.nombre) && norm(o.nombre) === norm(c.nombre))
    || (digitos(c.telefono).length >= 6 && digitos(o.telefono) === digitos(c.telefono))
    || (norm(c.email) && norm(o.email) === norm(c.email))));
}

export function validateItemPedido(i) {
  const e = [];
  if (!String(i?.descripcion ?? '').trim()) e.push('La descripción del ítem es obligatoria.');
  if (!Number.isSafeInteger(i?.cantidad) || i.cantidad < 1) e.push('La cantidad debe ser un entero de 1 o más.');
  if (!Number.isSafeInteger(i?.precioUnitarioCentavos) || i.precioUnitarioCentavos < 0) e.push('El precio unitario debe ser 0 o mayor.');
  if (i?.costoUnitarioEstimadoCentavos != null && (!Number.isSafeInteger(i.costoUnitarioEstimadoCentavos) || i.costoUnitarioEstimadoCentavos < 0)) e.push('El costo estimado debe ser 0 o mayor.');
  return e;
}

/** Cobrado neto = cobros − reembolsos. Saldo pendiente = total − cobros + reembolsos (documentacion/03 F). */
export function saldoPedido(totalCentavos, pagos) {
  let cobros = 0; let reembolsos = 0;
  for (const p of pagos) { if (p.tipo === 'cobro') cobros += p.importeCentavos; else if (p.tipo === 'reembolso') reembolsos += p.importeCentavos; }
  return { cobrosCentavos: cobros, reembolsosCentavos: reembolsos, cobradoNetoCentavos: cobros - reembolsos, saldoCentavos: totalCentavos - cobros + reembolsos };
}

export function validatePago(p) {
  const e = [];
  if (!['cobro', 'reembolso'].includes(p?.tipo)) e.push('Indicá si es un cobro o un reembolso.');
  if (!Number.isSafeInteger(p?.importeCentavos) || p.importeCentavos <= 0) e.push('El importe debe ser mayor que cero.');
  if (!String(p?.medio ?? '').trim()) e.push('Indicá el medio de pago.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p?.fecha ?? ''))) e.push('La fecha del pago no es válida.');
  if (p?.tipo === 'reembolso' && !String(p?.observaciones ?? '').trim()) e.push('Indicá el motivo del reembolso.');
  return e;
}

export function assertValid(errores, mensaje) {
  if (errores.length) throw new ValidationError(mensaje, errores);
}

/** Rentabilidad de un pedido (documentacion/03 F). Ganancia "estimada" mientras el pedido no esté entregado o falten costos reales. */
export function calcularRentabilidad({ totales, estado, itemsCubiertos, itemsTotales, costoRealCentavos, saldoCentavos }) {
  const vendido = totales.netoCentavos;
  const costoEst = totales.costoTotalCentavos;
  const gananciaEst = vendido - costoEst;
  const completo = itemsTotales > 0 && itemsCubiertos === itemsTotales;
  const gananciaReal = completo ? vendido - costoRealCentavos : null;
  const base = gananciaReal ?? gananciaEst;
  const margenBp = vendido > 0 ? Math.round((base * 10000) / vendido) : null;
  const realizada = estado === 'entregado' && completo;
  return {
    vendidoCentavos: vendido, descuentosCentavos: totales.descuentoGlobalCentavos || 0, costoEstimadoCentavos: costoEst,
    costoRealCentavos: completo ? costoRealCentavos : null, costoRealParcialCentavos: costoRealCentavos,
    gananciaEstimadaCentavos: gananciaEst, gananciaConCostosRealesCentavos: gananciaReal, margenBp,
    etiqueta: realizada ? 'Ganancia realizada' : (estado === 'entregado' ? 'Ganancia estimada (faltan costos reales)' : 'Ganancia estimada'),
    realizada, coberturaCostoReal: `${itemsCubiertos}/${itemsTotales}`, saldoCentavos
  };
}
