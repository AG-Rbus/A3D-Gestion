// Inicio: pedidos en un tablero de 5 columnas (deslizable en el celular) y avisos de lo urgente.
// Cada tarjeta avanza un paso; la entrega abre el pedido porque exige registrar qué se entrega.

import { h, poner, toast, mensajeDeError } from '../dom.js';
import { icono } from '../iconos.js';
import { COLUMNAS_KANBAN, columnaDe, siguientePaso } from '../../domain/kanban.js';
import { formatARS } from '../../domain/money.js';
import { nivelAlerta } from '../../domain/inventoryRules.js';
import { newId } from '../../domain/hash.js';

const fechaCorta = (iso) => (iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : null);

async function datos(app) {
  const [pedidos, clientes, items, pagos, trabajos, bobinas, cfg, cola] = await Promise.all([
    app.pedidos.listar(), app.clientes.listar({ incluirArchivados: true }),
    app.store.getAll('orderItems'), app.store.getAll('payments'), app.trabajos.listar(),
    app.inventario.listarBobinas({ incluirDescartadas: false }), app.settings.get(), app.pedidos.colaProduccion()
  ]);
  return { pedidos, clientes: new Map(clientes.map((c) => [c.id, c])), items, pagos, trabajos, bobinas, cfg, cola };
}

function cobradoDe(pagos, orderId) {
  return pagos.filter((p) => p.orderId === orderId).reduce((a, p) => a + (p.tipo === 'reembolso' ? -p.importeCentavos : p.importeCentavos), 0);
}

function avisos(d) {
  const out = [];
  const hace7 = Date.now() - 7 * 864e5;
  const fallidos = d.trabajos.filter((t) => t.estado === 'cerrado' && (t.resultado === 'fallido' || t.resultado === 'parcial' || (t.piezasMalas ?? 0) > 0) && Date.parse(t.fin || t.updatedAt || 0) > hace7 && t.destino !== 'prueba');
  if (fallidos.length) {
    const t = fallidos[0];
    out.push(h('a', { class: 'aviso-linea error', href: '#/trabajos' }, icono('alerta', { tam: 20 }),
      h('span', { class: 'texto' }, h('b', null, fallidos.length === 1 ? `${t.numero} con falla` : `${fallidos.length} trabajos con falla`), ' esta semana'), h('b', null, 'Ver')));
  }
  const umbral = d.cfg.inventario?.alertaBobinaGramos || 150; // sin umbral configurado se avisa por debajo de 150 g
  const casi = d.bobinas.filter((b) => nivelAlerta(b, umbral) === 'casi_vacia');
  if (casi.length) out.push(h('a', { class: 'aviso-linea aviso', href: '#/inventario' }, icono('inventario', { tam: 20 }),
    h('span', { class: 'texto' }, h('b', null, casi.length === 1 ? '1 bobina' : `${casi.length} bobinas`), ` con menos de ${umbral} g`), h('b', null, 'Ver')));
  return out;
}

// Planifica los trabajos de todo el pedido y lo pasa a «En producción». Si hay ítems libres (sin producto), abre el pedido
// para asociarles uno: sin producto no hay receta con qué fabricarlos.
async function planificar(app, p, boton, refrescar) {
  boton.disabled = true;
  try {
    const r = await app.escribir(() => app.pedidos.planificarPedido(p.id, newId()));
    const partes = [];
    if (r.creados.length) partes.push(`${r.creados.length === 1 ? 'trabajo' : 'trabajos'} ${r.creados.map((j) => j.numero).join(', ')} planificado${r.creados.length === 1 ? '' : 's'}`);
    if (r.sinReceta.length) partes.push(`${r.sinReceta.map((i) => i.descripcion).join(', ')} sin receta`);
    if (r.sinProducto.length) {
      toast(`${p.numero}: ${partes.length ? partes.join(' · ') + ' · ' : ''}falta asociar producto a ${r.sinProducto.map((i) => `"${i.descripcion}"`).join(', ')}.`, 'error');
      location.hash = `#/pedidos/${p.id}`; return;
    }
    toast(`${p.numero}: ${partes.length ? partes.join(' · ') : 'no había nada por fabricar'}${r.estado === 'en_produccion' ? ' → En producción' : ''}.`, r.sinReceta.length ? 'error' : 'ok');
    refrescar();
  } catch (err) { toast(mensajeDeError(err), 'error'); boton.disabled = false; }
}

function tarjeta(app, d, p, refrescar) {
  const cli = d.clientes.get(p.customerId);
  const its = d.items.filter((i) => i.orderId === p.id && !i.deletedAt);
  const total = p.totales?.totalCentavos ?? 0;
  const saldo = total - cobradoDe(d.pagos, p.id);
  const paso = siguientePaso(p.estado);
  const etiquetas = [];
  const pendientes = d.cola.filter((c) => c.orderId === p.id).reduce((a, c) => a + c.faltan, 0);
  const libres = its.filter((i) => !i.productId && i.cantidad - (i.cantidadEntregada || 0) > 0).length;
  if (libres && !['entregado', 'cancelado'].includes(p.estado)) etiquetas.push(h('span', { class: 'insignia error' }, libres === 1 ? 'Ítem sin producto' : `${libres} ítems sin producto`));
  if (pendientes && !['presupuestado', 'borrador'].includes(p.estado)) etiquetas.push(h('span', { class: 'insignia aviso' }, `Sin planificar · ${pendientes} u.`));
  if (p.estado === 'pendiente_materiales') etiquetas.push(h('span', { class: 'insignia aviso' }, 'Falta material'));
  if (p.estado === 'control_calidad') etiquetas.push(h('span', { class: 'insignia' }, 'Control de calidad'));
  if (saldo > 0 && saldo < total) etiquetas.push(h('span', { class: 'insignia' }, `Saldo ${formatARS(saldo)}`));
  if (saldo <= 0 && total > 0) etiquetas.push(h('span', { class: 'insignia ok' }, 'Pagado'));
  let boton = null;
  if (paso && app.sync.canEdit()) {
    boton = paso.accion === 'entregar'
      ? h('a', { class: 'boton primario', href: `#/pedidos/${p.id}` }, `${paso.etiqueta} →`)
      : paso.accion === 'planificar'
      ? h('button', { type: 'button', class: 'primario', onclick: (e) => planificar(app, p, e.currentTarget, refrescar) }, `${paso.etiqueta} →`)
      : h('button', { type: 'button', class: 'primario', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { await app.escribir(() => app.pedidos.cambiarEstado(p.id, paso.estado, {}, newId())); toast(`${p.numero}: ${paso.etiqueta.toLowerCase()} ✓`, 'ok'); refrescar(); } catch (err) { toast(mensajeDeError(err), 'error'); e.currentTarget.disabled = false; }
      } }, `${paso.etiqueta} →`);
  }
  const entrega = fechaCorta(p.fechaEntregaPrevista);
  return h('article', { class: 'pedido-tarjeta' },
    h('div', { class: 'entre chico suave' }, h('span', null, p.numero), h('span', null, entrega ? `entrega ${entrega}` : 'sin fecha')),
    h('a', { class: 'cliente', href: `#/pedidos/${p.id}` }, cli?.nombre || 'Sin cliente'),
    its.length ? h('div', { class: 'chico' }, its.slice(0, 2).map((i) => h('div', null, `${i.cantidad} × ${i.descripcion}`)), its.length > 2 ? h('div', { class: 'suave' }, `y ${its.length - 2} más`) : null) : null,
    etiquetas.length ? h('div', { class: 'fila', style: 'flex-wrap:wrap;gap:6px' }, etiquetas) : null,
    h('div', { class: 'entre' }, h('span', { class: 'num-grande', style: 'font-size:1.15rem' }, formatARS(total)), boton));
}

export default async function tablero(app, cont) {
  const pintar = async () => {
    const d = await datos(app);
    const vivos = d.pedidos.filter((p) => columnaDe(p.estado));
    const hace30 = Date.now() - 30 * 864e5;
    const porCol = Object.fromEntries(COLUMNAS_KANBAN.map((c) => [c.id, []]));
    for (const p of vivos) {
      const col = columnaDe(p.estado);
      if (col === 'entregado' && Date.parse(p.fechaEntrega || p.updatedAt || 0) < hace30) continue; // entregados: solo los últimos 30 días
      porCol[col].push(p);
    }
    const activos = vivos.filter((p) => columnaDe(p.estado) !== 'entregado');
    const porCobrar = activos.reduce((a, p) => a + Math.max(0, (p.totales?.totalCentavos ?? 0) - cobradoDe(d.pagos, p.id)), 0);
    const kanban = h('div', { class: 'kanban', id: 'kanban' });
    const chips = h('nav', { class: 'chips', 'aria-label': 'Columnas del tablero', style: 'margin-bottom:12px' });
    for (const c of COLUMNAS_KANBAN) {
      const lista = porCol[c.id].sort((a, b) => String(a.fechaEntregaPrevista || '9').localeCompare(String(b.fechaEntregaPrevista || '9')));
      const suma = lista.reduce((a, p) => a + (p.totales?.totalCentavos ?? 0), 0);
      const col = h('section', { class: 'kanban-col', id: `col-${c.id}`, 'aria-labelledby': `t-${c.id}` },
        h('div', { class: 'entre' }, h('h2', { id: `t-${c.id}` }, c.titulo), h('span', { class: 'chico suave' }, formatARS(suma))),
        lista.length ? lista.map((p) => tarjeta(app, d, p, pintar)) : h('p', { class: 'chico suave' }, 'Nada por acá.'));
      kanban.append(col);
      chips.append(h('button', { type: 'button', class: 'chip', onclick: () => col.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' }) }, `${c.titulo} · ${lista.length}`));
    }
    poner(cont,
      h('p', { class: 'suave', style: 'margin:0 0 12px' }, `${activos.length} activos · ${formatARS(porCobrar)} por cobrar`),
      avisos(d), chips, kanban,
      app.sync.canEdit() ? h('div', { class: 'acciones' }, h('a', { class: 'boton', href: '#/presupuestos' }, 'Nuevo presupuesto'), h('a', { class: 'boton', href: '#/pedidos/nuevo' }, 'Pedido sin presupuesto')) : null);
  };
  await pintar();
}
