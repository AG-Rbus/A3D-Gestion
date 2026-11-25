// Estadísticas: cada indicador se calcula desde los registros fuente y devuelve el detalle que lo originó (documentacion/03 G).
// No se suman unidades distintas: dinero con dinero, gramos con gramos, minutos con minutos, unidades por producto.
// Presupuestos emitidos, ventas confirmadas, cobros y ganancias (estimada vs. realizada) se muestran por separado.

import { enPeriodo, ultimosMeses } from '../domain/periodos.js';
import { valorMaterial } from '../domain/inventoryRules.js';
import { divRound } from '../domain/money.js';
import { saldoPedido } from '../domain/orderRules.js';
import { ETIQUETA_DEFECTO } from '../domain/jobRules.js';

const dia = (ts) => (ts ? String(ts).slice(0, 10) : null);
const suma = (a, f) => a.reduce((x, y) => x + f(y), 0);

export class StatsService {
  constructor(store, ctx, settings, pedidos = null, trabajos = null) { this.store = store; this.ctx = ctx; this.settings = settings; this.pedidos = pedidos; this.trabajos = trabajos; this.ahora = () => new Date(); }

  async calcular({ desde = null, hasta = null } = {}) {
    const per = { desde, hasta };
    const [quotes, orders, items, payments, customers, products, jobs, jobCons, movs, spools, machines, supplies, finished] = await Promise.all(
      ['quotes', 'orders', 'orderItems', 'payments', 'customers', 'products', 'productionJobs', 'jobConsumptions', 'stockMovements', 'spools', 'machines', 'supplies', 'finishedStock'].map((c) => this.store.getAll(c)));
    const vivos = (l) => l.filter((x) => !x.deletedAt);
    const qs = vivos(quotes); const os = vivos(orders); const its = vivos(items); const cs = vivos(customers); const ps = vivos(products);
    const cliMap = new Map(cs.map((c) => [c.id, c])); const ordMap = new Map(os.map((o) => [o.id, o])); const prodMap = new Map(ps.map((p) => [p.id, p]));
    const pagosPorPedido = new Map(); for (const p of payments) { if (!pagosPorPedido.has(p.orderId)) pagosPorPedido.set(p.orderId, []); pagosPorPedido.get(p.orderId).push(p); }
    const cliente = (id) => cliMap.get(id)?.nombre ?? 'Sin cliente';
    const fila = (ruta, etiqueta, fecha, centavos, texto = '') => ({ ruta, etiqueta, fecha, centavos, texto });

    // ---- Presupuestos (por fecha de emisión)
    const emitidos = qs.filter((q) => q.fechaEmision && enPeriodo(q.fechaEmision, per));
    const grupoQ = (lista) => ({ cantidad: lista.length, totalCentavos: suma(lista, (q) => q.totales?.totalCentavos ?? 0), detalle: lista.map((q) => fila(`#/presupuestos/${q.id}`, `${q.numero} · ${q.clienteNombre || 'sin cliente'}`, q.fechaEmision, q.totales?.totalCentavos ?? 0, q.estado)) });
    const aceptados = emitidos.filter((q) => q.estado === 'aceptado'); const rechazados = emitidos.filter((q) => q.estado === 'rechazado');
    const presupuestos = {
      emitidos: grupoQ(emitidos), aceptados: grupoQ(aceptados), rechazados: grupoQ(rechazados),
      tasaAceptacionBp: emitidos.length ? Math.round((aceptados.length * 10000) / emitidos.length) : null
    };

    // ---- Ventas confirmadas (por fecha de confirmación, sin canceladas)
    const confirmados = os.filter((o) => o.fechaConfirmacion && o.estado !== 'cancelado' && enPeriodo(o.fechaConfirmacion, per));
    const ventas = {
      cantidad: confirmados.length, netoCentavos: suma(confirmados, (o) => o.totales.netoCentavos), totalCentavos: suma(confirmados, (o) => o.totales.totalCentavos),
      descuentosCentavos: suma(confirmados, (o) => o.totales.descuentoGlobalCentavos || 0),
      detalle: confirmados.map((o) => fila(`#/pedidos/${o.id}`, `${o.numero} · ${cliente(o.customerId)}`, o.fechaConfirmacion, o.totales.netoCentavos, o.estado))
    };

    // ---- Cobros (por fecha de pago)
    const pagos = payments.filter((p) => enPeriodo(p.fecha, per));
    const cobros = pagos.filter((p) => p.tipo === 'cobro'); const reembolsos = pagos.filter((p) => p.tipo === 'reembolso');
    const numPed = (id) => ordMap.get(id)?.numero ?? '?';
    const cobrado = {
      cobrosCentavos: suma(cobros, (p) => p.importeCentavos), reembolsosCentavos: suma(reembolsos, (p) => p.importeCentavos),
      netoCentavos: suma(cobros, (p) => p.importeCentavos) - suma(reembolsos, (p) => p.importeCentavos),
      detalle: pagos.map((p) => fila(`#/pedidos/${p.orderId}`, `${numPed(p.orderId)} · ${p.tipo === 'cobro' ? 'Cobro' : 'Reembolso'} (${p.medio})`, p.fecha, p.tipo === 'cobro' ? p.importeCentavos : -p.importeCentavos))
    };

    // ---- Saldo pendiente hoy (pedidos confirmados no cancelados; no depende del período)
    const pend = [];
    for (const o of os.filter((x) => x.fechaConfirmacion && x.estado !== 'cancelado')) {
      const s = saldoPedido(o.totales.totalCentavos, pagosPorPedido.get(o.id) || []);
      if (s.saldoCentavos > 0) pend.push(fila(`#/pedidos/${o.id}`, `${o.numero} · ${cliente(o.customerId)}`, o.fechaConfirmacion, s.saldoCentavos, o.estado));
    }
    const saldoPendiente = { totalCentavos: suma(pend, (r) => r.centavos), cantidad: pend.length, detalle: pend };

    // ---- Ganancias: estimada (confirmados no entregados) vs realizada (entregados en el período)
    const estimadaFilas = confirmados.filter((o) => o.estado !== 'entregado').map((o) => fila(`#/pedidos/${o.id}`, `${o.numero} · ${cliente(o.customerId)}`, o.fechaConfirmacion, o.totales.netoCentavos - o.totales.costoTotalCentavos, 'estimada'));
    const entregados = os.filter((o) => o.estado === 'entregado' && enPeriodo(o.fechaEntrega, per));
    const realizadaFilas = []; let conCostoEstimado = 0;
    for (const o of entregados) {
      let g = o.totales.netoCentavos - o.totales.costoTotalCentavos; let nota = 'costo estimado';
      if (this.pedidos) { const r = await this.pedidos.rentabilidad(o.id); if (r.gananciaConCostosRealesCentavos != null) { g = r.gananciaConCostosRealesCentavos; nota = 'costo real'; } }
      if (nota === 'costo estimado') conCostoEstimado++;
      realizadaFilas.push(fila(`#/pedidos/${o.id}`, `${o.numero} · ${cliente(o.customerId)}`, o.fechaEntrega, g, nota));
    }
    const ganancia = {
      estimada: { centavos: suma(estimadaFilas, (r) => r.centavos), detalle: estimadaFilas },
      realizada: { centavos: suma(realizadaFilas, (r) => r.centavos), detalle: realizadaFilas, conCostoEstimado }
    };

    // ---- Producción
    const cerrados = vivos(jobs).filter((j) => j.estado === 'cerrado' && enPeriodo(dia(j.fin), per));
    const spoolDe = new Map(spools.map((s) => [s.id, s]));
    const movsConsumo = movs.filter((m) => m.itemTipo === 'bobina' && m.tipo === 'consumo_produccion' && enPeriodo(dia(m.fecha), per));
    const idsConsumo = new Set(movsConsumo.map((m) => m.id));
    const reversiones = movs.filter((m) => m.tipo === 'reversion' && idsConsumo.has(m.reversaDeId));
    const porMat = new Map();
    for (const m of movsConsumo) { const mat = spoolDe.get(m.itemId)?.material || 'Sin material'; const e = porMat.get(mat) || { material: mat, gramosCg: 0, detalle: [] }; e.gramosCg += -m.cantidad; e.detalle.push(fila(`#/inventario/${m.itemId}`, `${spoolDe.get(m.itemId)?.codigo ?? '?'} · ${m.motivo}`, dia(m.fecha), 0, `${-m.cantidad} cg`)); porMat.set(mat, e); }
    for (const m of reversiones) { const orig = movsConsumo.find((x) => x.id === m.reversaDeId); const mat = spoolDe.get(orig.itemId)?.material || 'Sin material'; porMat.get(mat).gramosCg -= m.cantidad; }
    const consumoFilamento = [...porMat.values()].sort((a, b) => b.gramosCg - a.gramosCg);

    const porMaq = new Map();
    for (const j of cerrados) { const m = machines.find((x) => x.id === j.machineId); const k = m?.id || 'sin'; const e = porMaq.get(k) || { machineId: k, nombre: m ? `${m.codigo} ${m.nombre}` : 'Sin máquina', minutos: 0, trabajos: 0, detalle: [] }; e.minutos += j.minutosReales || 0; e.trabajos++; e.detalle.push(fila(`#/trabajos/${j.id}`, `${j.numero} (${j.resultado})`, dia(j.fin), 0, `${j.minutosReales} min`)); porMaq.set(k, e); }
    const horasPorMaquina = [...porMaq.values()].sort((a, b) => b.minutos - a.minutos);

    const fallidos = cerrados.filter((j) => j.resultado === 'fallido');
    const idsFall = new Set(fallidos.map((j) => j.id));
    const gramosFallidos = suma(jobCons.filter((c) => idsFall.has(c.jobId)), (c) => c.gramosRealesCg);
    const gramosTotales = suma(jobCons.filter((c) => cerrados.some((j) => j.id === c.jobId)), (c) => c.gramosRealesCg);
    const mermas = movs.filter((m) => m.tipo === 'merma' && m.itemTipo === 'bobina' && enPeriodo(dia(m.fecha), per));
    const desperdicio = {
      gramosFallidosCg: gramosFallidos, gramosTotalesCg: gramosTotales, pctBp: gramosTotales ? Math.round((gramosFallidos * 10000) / gramosTotales) : null,
      mermaCg: suma(mermas, (m) => -m.cantidad),
      detalle: fallidos.map((j) => fila(`#/trabajos/${j.id}`, `${j.numero} · ${j.motivoFalla || 'sin motivo'}`, dia(j.fin), 0, `${suma(jobCons.filter((c) => c.jobId === j.id), (c) => c.gramosRealesCg)} cg`))
    };
    // ---- Pérdidas: trabajos cerrados que no terminaron en stock para vender (falla, regalo, muestra, prueba)
    const categoriaPerdida = (j) => (['falla', 'regalo', 'muestra', 'prueba'].includes(j.destino) ? j.destino : (j.resultado === 'fallido' ? 'falla' : null));
    const perdidas = { total: { trabajos: 0, gramosCg: 0, costoCentavos: 0 }, porTipo: {}, detalle: [] };
    for (const t of ['falla', 'regalo', 'muestra', 'prueba']) perdidas.porTipo[t] = { trabajos: 0, gramosCg: 0, costoCentavos: 0 };
    const defectos = new Map();
    for (const j of cerrados) {
      const cat = categoriaPerdida(j);
      const malas = j.piezasMalas || 0;
      if (malas > 0) { const k = j.defecto || 'otro'; const e = defectos.get(k) || { defecto: k, etiqueta: ETIQUETA_DEFECTO[k] || k, piezas: 0, detalle: [] }; e.piezas += malas; e.detalle.push(fila(`#/trabajos/${j.id}`, `${j.numero} · ${malas} u.`, dia(j.fin), 0, j.motivoFalla || '')); defectos.set(k, e); }
      if (!cat && malas < 1) continue;
      let costo = 0; if (this.trabajos) { try { costo = (await this.trabajos.costoReal(j.id)).totalCentavos; } catch { costo = 0; } }
      let g = suma(jobCons.filter((c) => c.jobId === j.id), (c) => c.gramosRealesCg);
      let tipo = cat;
      if (!cat) {
        // Trabajo con piezas buenas y algunas con falla: la pérdida es la parte proporcional del costo y del material.
        const parte = malas / Math.max(1, malas + (j.piezasBuenas || 0));
        costo = Math.round(costo * parte); g = Math.round(g * parte); tipo = 'falla';
      }
      for (const x of [perdidas.porTipo[tipo], perdidas.total]) { x.trabajos++; x.gramosCg += g; x.costoCentavos += costo; }
      perdidas.detalle.push(fila(`#/trabajos/${j.id}`, `${j.numero} · ${tipo}${!cat ? ` (${malas} pieza${malas === 1 ? '' : 's'} con falla)` : ''}${j.motivoFalla ? ` · ${j.motivoFalla}` : ''}`, dia(j.fin), costo, `${g} cg`));
    }
    perdidas.piezasMalas = suma([...defectos.values()], (e) => e.piezas);
    perdidas.porDefecto = [...defectos.values()].sort((x, y) => y.piezas - x.piezas);
    const produccion = { trabajosCerrados: cerrados.length, consumoFilamento, horasPorMaquina, desperdicio, perdidas };

    // ---- Rankings (sobre las ventas confirmadas del período)
    const idsConf = new Set(confirmados.map((o) => o.id));
    const porProd = new Map();
    for (const it of its.filter((i) => idsConf.has(i.orderId))) {
      const k = it.productId || `libre:${it.descripcion}`;
      const e = porProd.get(k) || { clave: k, productId: it.productId, nombre: it.productId ? (prodMap.get(it.productId)?.nombre ?? it.descripcion) : `${it.descripcion} (libre)`, unidades: 0, importeCentavos: 0, detalle: [] };
      e.unidades += it.cantidad; e.importeCentavos += it.subtotalCentavos;
      e.detalle.push(fila(`#/pedidos/${it.orderId}`, `${numPed(it.orderId)} · ${it.cantidad} u.`, ordMap.get(it.orderId)?.fechaConfirmacion, it.subtotalCentavos));
      porProd.set(k, e);
    }
    const porCli = new Map();
    for (const o of confirmados) { const e = porCli.get(o.customerId) || { customerId: o.customerId, nombre: cliente(o.customerId), pedidos: 0, netoCentavos: 0, detalle: [] }; e.pedidos++; e.netoCentavos += o.totales.netoCentavos; e.detalle.push(fila(`#/pedidos/${o.id}`, o.numero, o.fechaConfirmacion, o.totales.netoCentavos)); porCli.set(o.customerId, e); }
    const rankings = { productos: [...porProd.values()].sort((a, b) => b.importeCentavos - a.importeCentavos), clientes: [...porCli.values()].sort((a, b) => b.netoCentavos - a.netoCentavos) };

    // ---- Inventario hoy
    const conSaldo = vivos(spools).filter((s) => s.estado !== 'descartada');
    const inventario = {
      valorBobinasCentavos: suma(conSaldo, (s) => valorMaterial(s.saldoCache ?? 0, s)), saldoBobinasCg: suma(conSaldo, (s) => s.saldoCache ?? 0),
      valorInsumosCentavos: suma(vivos(supplies), (s) => divRound((s.stockMilli ?? 0) * s.costoUnitarioCentavos, 1000)),
      unidadesTerminadas: suma(vivos(finished), (f) => f.enMano ?? 0), unidadesReservadas: suma(vivos(finished), (f) => f.reservado ?? 0)
    };

    // ---- Serie mensual (6 meses terminando en el fin del período o en hoy): ventas netas y cobrado neto
    const meses = ultimosMeses(6, hasta, this.ahora());
    const serieMensual = meses.map((mes) => ({
      mes,
      ventasNetoCentavos: suma(os.filter((o) => o.fechaConfirmacion?.startsWith(mes) && o.estado !== 'cancelado'), (o) => o.totales.netoCentavos),
      cobradoNetoCentavos: suma(payments.filter((p) => p.fecha?.startsWith(mes)), (p) => (p.tipo === 'cobro' ? p.importeCentavos : -p.importeCentavos))
    }));

    return { periodo: per, presupuestos, ventas, cobrado, saldoPendiente, ganancia, produccion, rankings, inventario, serieMensual };
  }
}
