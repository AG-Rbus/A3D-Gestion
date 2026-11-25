// Simulador del circuito de venta: ejecuta el flujo real (receta → presupuesto → pedido → producción → entrega → cobro)
// sobre una base TEMPORAL EN MEMORIA. No recibe ni toca el almacenamiento real: al cerrar la pantalla se descarta todo.

import { MemoryStore } from '../repositories/local/memoryStore.js';
import { SettingsService } from './settingsService.js';
import { ProductService } from './productService.js';
import { InventoryService } from './inventoryService.js';
import { RecipeService } from './recipeService.js';
import { MachineService } from './machineService.js';
import { JobService } from './jobService.js';
import { QuoteService } from './quoteService.js';
import { StockService } from './stockService.js';
import { CustomerService } from './customerService.js';
import { OrderService } from './orderService.js';
import { AvailabilityService } from './availabilityService.js';
import { formatARS, formatGrams } from '../domain/money.js';

const CTX = { deviceId: 'simulacion', deviceName: 'Simulador' };
const G = (g) => Math.round(g * 100);          // gramos → centigramos
const PESOS = (p) => Math.round(p * 100);      // pesos → centavos
const GRAMOS_PLACA = 8, PIEZAS_PLACA = 6, MIN_PLACA = 45, PURGA_G = 2;

/** Datos de ejemplo del escenario (no son los del negocio). */
export const ESCENARIO = Object.freeze({ producto: 'Llavero personalizado', cliente: 'Cliente de ejemplo', bobina: 'PLA Negro', insumo: 'Argolla', bobinaGramos: 1000, bobinaPesos: 25000, argollasStock: 100, argollaPesos: 50 });

/** @param precioPactado pesos por unidad acordados con el cliente (vacío o 0 = precio por margen del 50 %) */
export async function crearSimulacion({ cantidad = 20, precioPactado = null } = {}) {
  const c = Math.trunc(Number(cantidad));
  cantidad = c >= 1 ? Math.min(500, c) : 20;
  const pactado = Number(String(precioPactado ?? '').replace(',', '.'));
  const precioManual = Number.isFinite(pactado) && pactado > 0 ? Math.min(pactado, 10000000) : null;
  const store = await new MemoryStore().init();
  let n = 0; const clave = () => `sim-${++n}`;
  const settings = new SettingsService(store, CTX);
  const base = await settings.get();
  await settings.save({ ...base, negocio: { ...base.negocio, nombre: base.negocio.nombre || 'Mi Taller (simulación)' }, tarifas: { kwhCentavos: PESOS(150), manoObraHoraCentavos: PESOS(3000), mermaPct: 5 }, precios: { ...base.precios, metodoPredeterminado: 'margen', margenObjetivoPct: 50 } });
  const recetas = new RecipeService(store, CTX, settings);
  const trabajos = new JobService(store, CTX, settings);
  const presupuestos = new QuoteService(store, CTX, settings, recetas);
  const stock = new StockService(store, CTX, settings);
  const clientes = new CustomerService(store, CTX, settings);
  const pedidos = new OrderService(store, CTX, settings, trabajos);
  presupuestos.pedidos = pedidos;
  const productos = new ProductService(store, CTX, settings);
  const inventario = new InventoryService(store, CTX, settings);
  const maquinas = new MachineService(store, CTX, settings);
  const disponibilidad = new AvailabilityService({ store, settings, stock, pedidos });
  const s = {}; // ids creados a lo largo de los pasos

  const pedidoDe = async () => (s.pedido ? pedidos.obtener(s.pedido) : null);

  /** Estado visible del taller en este momento (para mostrar qué cambió en cada paso). */
  async function foto() {
    const filas = [];
    const bobina = s.bobina ? (await inventario.listarBobinas({ incluirDescartadas: false })).find((b) => b.id === s.bobina) : null;
    const dem = await pedidos.demandaPendiente();
    const comprometido = Object.values(dem.filamento).reduce((a, v) => a + v, 0);
    filas.push({ grupo: 'Materiales', clave: 'bobina', etiqueta: `Bobina ${ESCENARIO.bobina}`, valor: bobina ? formatGrams(bobina.saldoCache ?? 0) : '—' });
    filas.push({ grupo: 'Materiales', clave: 'comprometido', etiqueta: 'Filamento comprometido (pedidos y trabajos)', valor: formatGrams(comprometido) });
    const ins = s.argolla ? (await stock.listarInsumos()).find((x) => x.id === s.argolla) : null;
    filas.push({ grupo: 'Materiales', clave: 'argollas', etiqueta: `Insumo: ${ESCENARIO.insumo}s`, valor: ins ? `${Math.round(ins.stockMilli / 1000)} u` : '—' });
    const t = s.producto ? await stock.stockDeProducto(s.producto) : null;
    filas.push({ grupo: 'Producto terminado', clave: 'enMano', etiqueta: 'En mano', valor: t ? String(t.enMano) : '—' });
    filas.push({ grupo: 'Producto terminado', clave: 'reservado', etiqueta: 'Reservado para pedidos', valor: t ? String(t.reservado) : '—' });
    filas.push({ grupo: 'Producto terminado', clave: 'disponible', etiqueta: 'Disponible para vender', valor: t ? String(t.disponible) : '—' });
    const d = await pedidoDe();
    const q = s.presupuesto ? (await presupuestos.obtener(s.presupuesto)).cotizacion : null;
    filas.push({ grupo: 'Venta', clave: 'presupuesto', etiqueta: 'Presupuesto', valor: q ? `${q.numero} · ${q.estado} · ${formatARS(q.totales.totalCentavos)}` : '—' });
    filas.push({ grupo: 'Venta', clave: 'pedido', etiqueta: 'Pedido', valor: d ? `${d.pedido.numero} · ${d.pedido.estado.replace(/_/g, ' ')}` : '—' });
    filas.push({ grupo: 'Venta', clave: 'cobrado', etiqueta: 'Cobrado', valor: d ? formatARS(d.cobradoNetoCentavos) : '—' });
    filas.push({ grupo: 'Venta', clave: 'saldo', etiqueta: 'Saldo por cobrar', valor: d ? formatARS(d.saldoCentavos) : '—' });
    return filas;
  }

  const pasos = [
    {
      titulo: 'Cargar el material',
      donde: { ruta: '#/inventario', texto: 'Inventario › Bobinas e Insumos, y Máquinas' },
      explica: ['Antes de vender hace falta tener qué fabricar. Cargás cada bobina con lo que pagaste, los insumos (acá, argollas para los llaveros) y tu impresora.', 'Cada compra queda como un movimiento en un libro que no se puede editar: así el saldo siempre se puede explicar.'],
      async ejecutar() {
        s.maquina = (await maquinas.crear({ nombre: 'Impresora de ejemplo' }, clave())).id;
        s.bobina = (await inventario.crearBobina({ marca: 'Grilon3', material: 'PLA', color: 'Negro', pesoInicialCg: G(ESCENARIO.bobinaGramos), costoCentavos: PESOS(ESCENARIO.bobinaPesos) }, clave())).spool.id;
        const ins = await stock.crearInsumo({ nombre: ESCENARIO.insumo, unidad: 'u', costoUnitarioCentavos: PESOS(ESCENARIO.argollaPesos) }, clave());
        s.argolla = ins.id;
        await stock.comprarInsumo(ins.id, { cantidadMilli: ESCENARIO.argollasStock * 1000, costoUnitarioCentavos: PESOS(ESCENARIO.argollaPesos) }, clave());
        return { notas: [`Bobina de ${ESCENARIO.bobinaGramos} g a ${formatARS(PESOS(ESCENARIO.bobinaPesos))} y ${ESCENARIO.argollasStock} argollas a ${formatARS(PESOS(ESCENARIO.argollaPesos))} cada una.`] };
      }
    },
    {
      titulo: 'Crear el producto y su receta',
      donde: { ruta: '#/productos', texto: 'Productos y Recetas' },
      explica: ['El producto es lo que vendés; la receta dice cómo se fabrica: gramos por placa, cuántas piezas entran, minutos de impresión y qué insumos lleva cada pieza.', 'Con la receta el sistema calcula el costo (material, electricidad, mano de obra, insumos) sin que lo hagas a mano. Si la receta cambia, se crea una versión nueva y los pedidos viejos conservan la suya.'],
      async ejecutar() {
        s.producto = (await productos.crear({ nombre: ESCENARIO.producto }, clave())).id;
        const { receta, version } = await recetas.crear(s.producto, { nombre: 'Estándar' }, { materialTipo: 'PLA', color: 'Negro', gramosPlacaCg: G(GRAMOS_PLACA), minImpresionPlaca: MIN_PLACA, piezasPorPlaca: PIEZAS_PLACA, minPreparacion: 10, minManualUnidad: 2 }, clave());
        s.receta = receta?.id; s.version = version.id;
        await recetas.agregarLinea(version.id, { tipo: 'insumo', descripcion: ESCENARIO.insumo, supplyId: s.argolla, cantidadMilli: 1000, unidad: 'u', costoUnitarioCentavos: PESOS(ESCENARIO.argollaPesos), aplicaA: 'pieza' });
        const est = await recetas.estimarCosto(version.id, cantidad);
        const total = est.totalCentavos ?? est.costoTotalCentavos ?? null;
        return { notas: [`Receta: ${GRAMOS_PLACA} g y ${MIN_PLACA} min por placa, ${PIEZAS_PLACA} llaveros por placa, 1 argolla por pieza.`, total != null ? `Costo estimado de ${cantidad} llaveros: ${formatARS(total)}.` : null].filter(Boolean) };
      }
    },
    {
      titulo: 'Armar y emitir el presupuesto',
      donde: { ruta: '#/presupuestos', texto: 'Presupuestos' },
      explica: ['El presupuesto calcula el costo y el precio (por margen, recargo o precio manual). Cotizar no toca el inventario: es solo una propuesta.', 'Antes de emitirlo, el indicador de disponibilidad te dice si con lo que tenés alcanza para fabricarlo, contando lo que ya está comprometido en otros pedidos. Al emitir se congelan precios y tarifas de ese momento.'],
      async ejecutar() {
        const q = await presupuestos.crear({ clienteNombre: ESCENARIO.cliente }, clave());
        s.presupuesto = q.id;
        const entrada = await presupuestos.entradaDesdeReceta(s.version, cantidad);
        const item = { id: 'i1', descripcion: `${ESCENARIO.producto} ×${cantidad}`, entrada, productId: s.producto, recipeVersionId: s.version };
        const disp = await disponibilidad.evaluar([item]);
        const precio = precioManual ? { metodo: 'manual', manualCentavos: PESOS(precioManual) } : { metodo: 'margen', margenPct: 50 };
        await presupuestos.agregarItem(q.id, { descripcion: item.descripcion, productId: s.producto, recipeVersionId: s.version, entrada, precio });
        await presupuestos.emitir(q.id, { confirmaBajoCosto: true }, clave());
        const e = (await presupuestos.obtener(q.id));
        return { notas: [`Presupuesto ${e.cotizacion.numero} emitido por ${formatARS(e.cotizacion.totales.totalCentavos)} (${formatARS(e.items[0].calculado.linea.precioUnitarioCentavos)} por llavero${precioManual ? ', precio pactado a mano' : ', calculado con un margen del 50 %'}).`,
          ...(e.items[0].calculado.linea.bajoCosto ? ['⚠ El precio pactado queda POR DEBAJO del costo: en el sistema real te pediría confirmar la emisión.'] : []), 'El inventario no cambió: solo se cotizó.'], disponibilidad: { ...disp.porItem.i1, lineas: disp.lineas } };
      }
    },
    {
      titulo: 'El cliente acepta: nace el pedido',
      donde: { ruta: '#/presupuestos', texto: 'Presupuesto › Convertir en pedido' },
      explica: ['Cuando el cliente acepta, el presupuesto se convierte en pedido con los importes congelados y el presupuesto queda como aceptado.', 'Todavía no se reserva nada: el pedido nace "presupuestado".'],
      async ejecutar() {
        const o = await pedidos.crearDesdePresupuesto(s.presupuesto, { cliente: { nuevo: { nombre: ESCENARIO.cliente } } }, clave());
        s.pedido = o.id;
        return { notas: [`Pedido ${o.numero} creado a partir del presupuesto.`] };
      }
    },
    {
      titulo: 'Confirmar el pedido y cobrar la seña',
      donde: { ruta: '#/pedidos', texto: 'Pedidos y ventas › Confirmar / Registrar cobro' },
      explica: ['Al confirmar, el sistema reserva el producto terminado que ya tengas. Si no hay, te muestra cuánto falta fabricar. Acá no hay llaveros hechos, así que hay que producir todos.', 'La seña es un cobro registrado contra el pedido (queda el saldo pendiente). Las ventas y la caja se miran en Estadísticas.'],
      async ejecutar() {
        await pedidos.cambiarEstado(s.pedido, 'confirmado', {}, clave());
        const d = await pedidos.obtener(s.pedido);
        const sena = Math.round(d.pedido.totales.totalCentavos / 2);
        await pedidos.registrarPago(s.pedido, { importeCentavos: sena, medio: 'Transferencia' }, clave());
        const d2 = await pedidos.obtener(s.pedido);
        return { notas: [`Reservados ${d2.items[0].reservado} de ${cantidad}; falta fabricar ${d2.items[0].faltaFabricar}.`, `Seña de ${formatARS(sena)} cobrada; saldo ${formatARS(d2.saldoCentavos)}.`] };
      }
    },
    {
      titulo: 'Planificar la producción',
      donde: { ruta: '#/trabajos', texto: 'Trabajos › Cola de producción' },
      explica: ['Lo que falta fabricar aparece en la cola de producción. Con un clic se planifica un trabajo con la receta vigente y las piezas que faltan.', 'Ahora el material queda comprometido: si cotizás otro pedido, el indicador ya descuenta estos gramos y estas argollas aunque todavía no se hayan usado.'],
      async ejecutar() {
        const cola = await pedidos.colaProduccion();
        const it = (await pedidos.obtener(s.pedido)).items[0];
        const job = await pedidos.planificarTrabajo(it.id, clave());
        s.trabajo = job.id;
        return { notas: [`En la cola había ${cola.length} ítem (faltaban ${cola[0]?.faltan ?? 0}).`, `Trabajo ${job.numero} planificado: ${job.piezasPrevistas} piezas.`] };
      }
    },
    {
      titulo: 'Producir y cerrar el trabajo',
      donde: { ruta: '#/trabajos', texto: 'Trabajos › Iniciar / Cerrar' },
      explica: ['Al cerrar el trabajo cargás las piezas buenas, el tiempo real y los gramos que gastó cada bobina (con la purga). Recién ahí se descuentan el filamento y las argollas.', 'Las piezas buenas ingresan como producto terminado y quedan reservadas para este pedido. Si la bobina no alcanza, el sistema te obliga a explicar la diferencia con un ajuste.'],
      async ejecutar() {
        await pedidos.cambiarEstado(s.pedido, 'en_produccion', {}, clave());
        await trabajos.iniciar(s.trabajo, s.maquina);
        const placas = Math.ceil(cantidad / PIEZAS_PLACA);
        const gramos = placas * GRAMOS_PLACA + PURGA_G;
        await trabajos.cerrar(s.trabajo, { resultado: 'ok', piezasBuenas: cantidad, minutosReales: placas * MIN_PLACA, minutosManuales: cantidad * 2, consumos: [{ spoolId: s.bobina, gramosCg: G(gramos) }] }, clave());
        const costo = await trabajos.costoReal(s.trabajo);
        return { notas: [`${placas} placas impresas: ${cantidad} llaveros buenos, ${gramos} g de filamento y ${cantidad} argollas.`, `Costo real del trabajo: ${formatARS(costo.totalCentavos)}.`] };
      }
    },
    {
      titulo: 'Control de calidad y terminado',
      donde: { ruta: '#/pedidos', texto: 'Pedidos y ventas › cambiar estado' },
      explica: ['El pedido avanza por control de calidad hasta "terminado". Son cambios de estado que quedan en el historial del pedido; el inventario no se mueve.'],
      async ejecutar() {
        for (const est of ['control_calidad', 'terminado']) await pedidos.cambiarEstado(s.pedido, est, {}, clave());
        return { notas: ['Pedido terminado, listo para entregar.'] };
      }
    },
    {
      titulo: 'Entregar el pedido',
      donde: { ruta: '#/pedidos', texto: 'Pedidos y ventas › Registrar entrega' },
      explica: ['La entrega descuenta del producto terminado las piezas entregadas y libera la reserva. Se puede entregar en partes; el pedido pasa a "entregado" cuando se completó.'],
      async ejecutar() {
        const it = (await pedidos.obtener(s.pedido)).items[0];
        const r = await pedidos.entregar(s.pedido, { items: [{ orderItemId: it.id, cantidad: it.porEntregar }] }, clave());
        return { notas: [r.completo ? `Se entregaron ${it.porEntregar} llaveros: pedido completo.` : 'Entrega parcial registrada.'] };
      }
    },
    {
      titulo: 'Cobrar el saldo y ver la ganancia',
      donde: { ruta: '#/pedidos', texto: 'Pedidos y ventas › Cobros y Rentabilidad' },
      explica: ['Se cobra lo que falta. Con el trabajo cerrado, la rentabilidad usa el costo REAL (no el estimado): es la ganancia que de verdad quedó.', 'Todo esto alimenta Estadísticas: ventas, cobrado, saldo por cobrar y ganancia del mes.'],
      async ejecutar() {
        const d = await pedidos.obtener(s.pedido);
        if (d.saldoCentavos > 0) await pedidos.registrarPago(s.pedido, { importeCentavos: d.saldoCentavos, medio: 'Efectivo' }, clave());
        const r = await pedidos.rentabilidad(s.pedido);
        const g = r.gananciaConCostosRealesCentavos ?? r.gananciaEstimadaCentavos;
        return { notas: [`Vendido ${formatARS(r.vendidoCentavos)} · costo ${formatARS(r.costoRealCentavos ?? r.costoEstimadoCentavos)} · ${r.etiqueta.toLowerCase()} ${formatARS(g)}${r.margenBp != null ? ` (${(r.margenBp / 100).toFixed(1).replace('.', ',')} %)` : ''}.`, 'Pedido entregado y cobrado por completo.'] };
      }
    }
  ];

  return { cantidad, precioPactado: precioManual, pasos, foto, store, escenario: ESCENARIO };
}
