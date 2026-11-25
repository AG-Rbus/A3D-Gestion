// Convierte el resultado de StatsService en hojas de cálculo (Excel/CSV). Importes en pesos con formato numérico real.

const $ = (c) => ({ v: c / 100, fmt: 'money' });
const n = (v) => ({ v, fmt: 'int' });
const g = (cg) => ({ v: cg / 100, fmt: 'money' }); // gramos con 2 decimales
const bp = (b) => (b == null ? null : { v: b / 10000, fmt: 'pct' });
const fecha = (f) => (f ? f.split('-').reverse().join('/') : '');

const detalle = (lista, { dinero = true } = {}) => [['Fecha', 'Registro', dinero ? 'Importe ($)' : 'Importe', 'Nota'], ...lista.map((r) => [fecha(r.fecha), r.etiqueta, dinero ? $(r.centavos) : null, r.texto])];

export function hojasDeEstadisticas(r, { etiquetaPeriodo = '' } = {}) {
  const resumen = [
    ['Indicador', 'Valor', 'Unidad / nota'],
    ['Período', etiquetaPeriodo || `${fecha(r.periodo.desde) || 'inicio'} a ${fecha(r.periodo.hasta) || 'hoy'}`, ''],
    ['Presupuestos emitidos', n(r.presupuestos.emitidos.cantidad), 'cantidad'], ['Presupuestos emitidos: total', $(r.presupuestos.emitidos.totalCentavos), '$ (con IVA si corresponde)'],
    ['Presupuestos aceptados', n(r.presupuestos.aceptados.cantidad), 'cantidad'], ['Presupuestos rechazados', n(r.presupuestos.rechazados.cantidad), 'cantidad'],
    ['Tasa de aceptación', bp(r.presupuestos.tasaAceptacionBp), 'aceptados / emitidos en el período'],
    ['Ventas confirmadas', n(r.ventas.cantidad), 'pedidos confirmados (sin cancelados)'], ['Ventas confirmadas: neto', $(r.ventas.netoCentavos), '$ sin IVA'], ['Ventas confirmadas: total', $(r.ventas.totalCentavos), '$ con IVA'],
    ['Descuentos otorgados', $(r.ventas.descuentosCentavos), '$'],
    ['Cobros', $(r.cobrado.cobrosCentavos), '$'], ['Reembolsos', $(r.cobrado.reembolsosCentavos), '$'], ['Cobrado neto', $(r.cobrado.netoCentavos), '$ (cobrar no es ganar)'],
    ['Saldo pendiente de cobro (hoy)', $(r.saldoPendiente.totalCentavos), `$ en ${r.saldoPendiente.cantidad} pedidos`],
    ['Ganancia estimada', $(r.ganancia.estimada.centavos), '$ pedidos confirmados aún no entregados'],
    ['Ganancia realizada', $(r.ganancia.realizada.centavos), `$ pedidos entregados (${r.ganancia.realizada.conCostoEstimado} con costo estimado)`],
    ['Trabajos cerrados', n(r.produccion.trabajosCerrados), 'cantidad'],
    ['Consumo de trabajos fallidos', g(r.produccion.desperdicio.gramosFallidosCg), 'gramos'], ['Desperdicio sobre consumo total', bp(r.produccion.desperdicio.pctBp), 'fallidos / total (gramos)'], ['Merma registrada', g(r.produccion.desperdicio.mermaCg), 'gramos'],
    ['Valor de bobinas en stock (hoy)', $(r.inventario.valorBobinasCentavos), '$ al costo de cada bobina'], ['Valor de insumos en stock (hoy)', $(r.inventario.valorInsumosCentavos), '$'],
    ['Productos terminados en mano (hoy)', n(r.inventario.unidadesTerminadas), 'unidades']
  ];
  return [
    { nombre: 'Resumen', filas: resumen, anchos: [40, 18, 48] },
    { nombre: 'Ventas', filas: detalle(r.ventas.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Cobros', filas: detalle(r.cobrado.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Presupuestos', filas: detalle(r.presupuestos.emitidos.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Saldos pendientes', filas: detalle(r.saldoPendiente.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Ganancia estimada', filas: detalle(r.ganancia.estimada.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Ganancia realizada', filas: detalle(r.ganancia.realizada.detalle), anchos: [12, 40, 16, 14] },
    { nombre: 'Productos', filas: [['Producto', 'Unidades', 'Importe ($)'], ...r.rankings.productos.map((p) => [p.nombre, n(p.unidades), $(p.importeCentavos)])], anchos: [40, 12, 16] },
    { nombre: 'Clientes', filas: [['Cliente', 'Pedidos', 'Neto vendido ($)'], ...r.rankings.clientes.map((c) => [c.nombre, n(c.pedidos), $(c.netoCentavos)])], anchos: [40, 12, 18] },
    { nombre: 'Consumo de filamento', filas: [['Material', 'Gramos'], ...r.produccion.consumoFilamento.map((m) => [m.material, g(m.gramosCg)])], anchos: [24, 14] },
    { nombre: 'Horas por máquina', filas: [['Máquina', 'Trabajos', 'Horas'], ...r.produccion.horasPorMaquina.map((m) => [m.nombre, n(m.trabajos), { v: Math.round((m.minutos / 60) * 100) / 100, fmt: 'money' }])], anchos: [30, 12, 12] },
    { nombre: 'Trabajos fallidos', filas: detalle(r.produccion.desperdicio.detalle, { dinero: false }), anchos: [12, 40, 4, 14] },
    { nombre: 'Serie mensual', filas: [['Mes', 'Ventas netas ($)', 'Cobrado neto ($)'], ...r.serieMensual.map((m) => [m.mes, $(m.ventasNetoCentavos), $(m.cobradoNetoCentavos)])], anchos: [12, 18, 18] }
  ];
}
