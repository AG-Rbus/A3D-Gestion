// Pantalla Trabajos de impresión: planificar, iniciar, cerrar con consumo real, cancelar y reimprimir.
// Rutas: #/trabajos, #/trabajos/nuevo, #/trabajos/<id>

import { h, poner, toast, confirmar, mensajeDeError, fechaHora } from '../dom.js';
import { crearTabla } from '../componentes/tabla.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { formatARS, formatGrams, parseGramsToCg } from '../../domain/money.js';
import { ESTADOS_TRABAJO, RESULTADOS, DEFECTOS, ETIQUETA_DEFECTO, previstoPorColor, versionEfectiva, tituloTrabajo } from '../../domain/jobRules.js';

const MAX_BOBINAS = 6;
import { newId } from '../../domain/hash.js';
import { horas } from './maquinas.js';

const ETQ_ESTADO = { planificado: 'Planificado', en_curso: 'En curso', cerrado: 'Cerrado', cancelado: 'Cancelado' };
const CLS_ESTADO = { planificado: '', en_curso: 'aviso', cerrado: 'ok', cancelado: 'error' };
const ETQ_RES = { ok: 'OK', parcial: 'Parcial', fallido: 'Fallido' };

export default async function trabajos(app, cont, { partes = [] } = {}) {
  const [sub] = partes;
  if (!sub) return lista(app, cont);
  if (sub === 'nuevo') return nuevo(app, cont);
  return ficha(app, cont, sub);
}

async function lista(app, cont) {
  const [filas, cola, maquinas] = await Promise.all([app.trabajos.listar(), app.pedidos.colaProduccion(), app.maquinas.listar()]);
  const puede = app.sync.canEdit();
  let vista = 'tablero';
  try { vista = sessionStorage.getItem('trabajos.vista') || 'tablero'; } catch { /* sin almacenamiento */ }
  const vacio = h('section', { class: 'tarjeta vacio' },
    h('h2', null, 'Todavía no hay trabajos de impresión'),
    h('p', null, 'Un trabajo es una tanda de impresión de una receta en una máquina. Al cerrarlo cargás lo que realmente salió y lo que realmente se consumió: ahí se descuenta el filamento de la bobina.'),
    puede ? h('p', null, h('a', { class: 'boton primario', href: '#/trabajos/nuevo' }, 'Planificar el primer trabajo')) : null);

  const tabla = () => crearTabla({
    etiqueta: 'trabajos', filas, vacio, ordenInicial: 'numero',
    textoBusqueda: (f) => `${f.numero} ${f.nombre || ''} ${f.pedido?.descripcion || ''} ${f.pedido?.numero || ''} ${f.pedido?.cliente || ''} ${f.producto?.nombre || ''} ${f.receta?.nombre || ''} ${f.maquina?.codigo || ''}`,
    filtros: [{ clave: 'estado', etiqueta: 'Estado', opciones: ESTADOS_TRABAJO.map((e) => [e, ETQ_ESTADO[e]]), coincide: (f, v) => f.estado === v }],
    columnas: [
      { clave: 'numero', titulo: 'N.º', valor: (f) => f.numero, render: (f) => h('a', { href: `#/trabajos/${f.id}` }, f.numero) },
      { clave: 'producto', titulo: 'Trabajo', valor: (f) => tituloTrabajo(f).titulo, render: (f) => { const t = tituloTrabajo(f); return h('span', null, t.titulo, t.detalle ? h('div', { class: 'chico suave' }, t.detalle) : null); } },
      { clave: 'piezas', titulo: 'Piezas', num: true, valor: (f) => f.piezasPrevistas, render: (f) => (f.estado === 'cerrado' ? `${f.piezasBuenas} de ${f.piezasPrevistas}` : String(f.piezasPrevistas)) },
      { clave: 'maquina', titulo: 'Máquina', valor: (f) => f.maquina?.codigo || '', render: (f) => f.maquina?.codigo || '—' },
      { clave: 'origen', titulo: 'Origen', valor: (f) => f.origen || '', render: (f) => (f.origen === 'pedido' ? 'Pedido' : 'Stock') },
      { clave: 'estado', titulo: 'Estado', render: (f) => h('span', { class: `estado ${CLS_ESTADO[f.estado]}` }, ETQ_ESTADO[f.estado] + (f.resultado && f.resultado !== 'ok' ? ` (${ETQ_RES[f.resultado].toLowerCase()})` : '')) }
    ]
  });

  // --- Cola de producción: lo que los pedidos confirmados todavía necesitan fabricar
  async function planificarDe(c) {
    try {
      const t = await app.escribir(() => app.pedidos.planificarTrabajo(c.orderItemId, newId()));
      toast(t.creados?.length > 1 ? `${t.creados.length} trabajos planificados para ${c.numero} (uno por combinación de colores).` : `Trabajo ${t.numero} planificado para ${c.numero}.`, 'ok'); lista(app, cont);
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  const seccionCola = cola.length ? h('section', { id: 'cola-produccion' },
    h('h2', { class: 'titulo-seccion' }, `Falta fabricar para pedidos (${cola.length})`),
    h('div', { class: 'lista-tarjetas' }, cola.map((c) => h('div', { class: 'item-tarjeta' },
      h('div', { class: 'cuerpo' }, h('span', { class: 'titulo' }, `${c.faltan} × ${c.descripcion || c.producto}`),
        h('span', { class: 'chico suave' }, h('a', { href: `#/pedidos/${c.orderId}` }, c.numero), ` · ${c.cliente || 'sin cliente'}${c.fechaEntregaPrevista ? ` · entrega ${c.fechaEntregaPrevista.slice(8, 10)}/${c.fechaEntregaPrevista.slice(5, 7)}` : ''}`)),
      puede && c.tieneReceta ? h('button', { type: 'button', onclick: () => planificarDe(c) }, 'Planificar') : h('span', { class: 'chico suave' }, c.tieneReceta ? '' : 'Sin receta'))))) : null;

  // --- Con falla: lo cerrado en los últimos 14 días con piezas malas, para revisar y reimprimir
  const hace14 = Date.now() - 14 * 864e5;
  const conFalla = filas.filter((j) => j.estado === 'cerrado' && j.destino !== 'prueba' && (['fallido', 'parcial'].includes(j.resultado) || (j.piezasMalas ?? 0) > 0) && Date.parse(j.fin || 0) > hace14);
  const yaRepuestos = new Set(filas.filter((j) => j.reimpresionDeId && j.estado !== 'cancelado').map((j) => j.reimpresionDeId));
  const seccionFallas = conFalla.length ? h('section', { id: 'trabajos-falla' },
    h('h2', { class: 'titulo-seccion', style: 'color:var(--error);font-weight:600' }, `Con falla · revisar (${conFalla.length})`),
    h('div', { class: 'lista-tarjetas' }, conFalla.map((j) => {
      const malas = j.piezasMalas || Math.max(0, (j.piezasPrevistas || 0) - (j.piezasBuenas || 0));
      return h('div', { class: 'item-tarjeta error', style: 'flex-direction:column;align-items:stretch' },
        h('div', { class: 'entre chico', style: 'color:#D9A6A0' }, h('a', { href: `#/trabajos/${j.id}`, style: 'color:inherit' }, `${j.numero} · ${fechaHora(j.fin)}`), h('span', null, ETQ_RES[j.resultado] || '')),
        h('span', { class: 'titulo' }, `${tituloTrabajo(j).titulo} · ${j.piezasPrevistas} previstas`), tituloTrabajo(j).detalle ? h('span', { class: 'chico', style: 'color:#D9A6A0' }, tituloTrabajo(j).detalle) : null,
        h('div', { class: 'fila', style: 'flex-wrap:wrap;gap:6px' }, h('span', { class: 'insignia ok' }, `${j.piezasBuenas ?? 0} buenas`), malas ? h('span', { class: 'insignia error' }, `${malas} con falla`) : null,
          j.defecto ? h('span', { class: 'insignia' }, ETIQUETA_DEFECTO[j.defecto] || j.defecto) : (j.motivoFalla ? h('span', { class: 'insignia' }, j.motivoFalla) : null)),
        puede && !yaRepuestos.has(j.id) ? h('button', { type: 'button', class: 'primario', onclick: async () => { try { const t = await app.escribir(() => app.trabajos.reimprimir(j.id, newId())); toast(`Reimpresión ${t.numero} planificada.`, 'ok'); lista(app, cont); } catch (e) { toast(mensajeDeError(e), 'error'); } } }, `Reimprimir las ${malas || ''} que faltan`.replace('  ', ' ')) : h('span', { class: 'chico suave' }, yaRepuestos.has(j.id) ? 'Reimpresión ya planificada.' : ''));
    }))) : null;

  // --- Tablero por estado
  const tarjetaJob = (j) => h('li', { class: 'tarjeta-trabajo' },
    h('a', { href: `#/trabajos/${j.id}` }, h('strong', null, j.numero)), ` ${tituloTrabajo(j).titulo} · ${j.piezasPrevistas} pieza${j.piezasPrevistas === 1 ? '' : 's'}`, tituloTrabajo(j).detalle ? h('div', { class: 'chico suave' }, tituloTrabajo(j).detalle) : null,
    h('br'), h('span', { class: 'meta' }, `${j.maquina?.codigo || 'Sin máquina'} · ${horas(j.minutosPrevistos || 0)} previstas${j.origen === 'pedido' ? ' · de pedido' : ''}${j.estado === 'en_curso' && j.inicio ? ` · terminaría ${fechaHora(new Date(Date.parse(j.inicio) + (j.minutosPrevistos || 0) * 60000).toISOString())}` : ''}${j.estado === 'cerrado' ? ` · ${j.piezasBuenas} buenas${j.resultado && j.resultado !== 'ok' ? ` (${ETQ_RES[j.resultado].toLowerCase()})` : ''}` : ''}`));
  const col = (titulo, js, vacioTxt) => h('section', { class: 'columna-tablero', 'aria-label': titulo },
    h('h3', null, `${titulo} (${js.length})`), js.length ? h('ul', { class: 'lista-simple' }, js.map(tarjetaJob)) : h('p', { class: 'meta' }, vacioTxt));
  const tablero = () => h('div', { class: 'tablero', id: 'tablero-trabajos' },
    col('Imprimiendo ahora', filas.filter((j) => j.estado === 'en_curso'), 'Ninguna máquina imprimiendo.'),
    col('Planificados', filas.filter((j) => j.estado === 'planificado').reverse(), 'Nada planificado.'),
    col('Cerrados (últimos 8)', filas.filter((j) => j.estado === 'cerrado').slice(0, 8), 'Todavía no cerraste trabajos.'));

  // --- Por máquina: qué está haciendo, cuánto falta y cómo le va
  const porMaquina = () => {
    const cerr = (m) => filas.filter((j) => j.machineId === m.id && j.estado === 'cerrado');
    return h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'trabajos por máquina' },
      h('thead', null, h('tr', null, ['Máquina', 'Ahora', 'Planificados', 'Cerrados', 'Con fallas', 'Previsto vs real'].map((t, i) => h('th', { scope: 'col', class: i > 1 ? 'num' : '' }, t)))),
      h('tbody', null, maquinas.filter((m) => !m.deletedAt).map((m) => {
        const en = filas.find((j) => j.machineId === m.id && j.estado === 'en_curso');
        const c = cerr(m); const fallas = c.filter((j) => j.resultado && j.resultado !== 'ok').length;
        const prev = c.reduce((a, j) => a + (j.minutosPrevistos || 0), 0); const real = c.reduce((a, j) => a + (j.minutosReales || 0), 0);
        return h('tr', null,
          h('td', null, `${m.codigo} · ${m.nombre}`),
          h('td', null, en ? h('span', null, h('a', { href: `#/trabajos/${en.id}` }, en.numero), ` · desde ${fechaHora(en.inicio)}`) : (m.estado === 'operativa' ? 'Libre' : 'No disponible')),
          h('td', { class: 'num' }, String(filas.filter((j) => j.machineId === m.id && j.estado === 'planificado').length)),
          h('td', { class: 'num' }, String(c.length)),
          h('td', { class: 'num' }, c.length ? `${fallas} (${Math.round((fallas * 100) / c.length)} %)` : '—'),
          h('td', { class: 'num' }, c.length ? `${horas(prev)} / ${horas(real)}` : '—'));
      }))));
  };

  const cuerpo = h('div');
  const pintar = () => {
    poner(cuerpo, vista === 'tablero' ? tablero() : vista === 'maquinas' ? porMaquina() : tabla());
    for (const b of barra.querySelectorAll('button[data-vista]')) b.setAttribute('aria-pressed', String(b.dataset.vista === vista));
  };
  const cambiar = (v) => { vista = v; try { sessionStorage.setItem('trabajos.vista', v); } catch { /* sin almacenamiento */ } pintar(); };
  const barra = h('div', { class: 'segmentado', role: 'group', 'aria-label': 'Vista de trabajos' },
    [['tablero', 'Tablero'], ['maquinas', 'Por máquina'], ['lista', 'Lista']].map(([v, t]) => h('button', { type: 'button', 'data-vista': v, onclick: () => cambiar(v) }, t)));
  if (!filas.length) { poner(cont, seccionCola, vacio); return; }
  poner(cont, puede ? h('a', { class: 'boton primario', href: '#/trabajos/nuevo', style: 'display:inline-flex;margin-bottom:12px' }, '+ Planificar trabajo') : null, seccionFallas, seccionCola,
    h('h2', { class: 'titulo-seccion' }, 'Todos los trabajos'), barra, cuerpo);
  pintar();
}

async function nuevo(app, cont) {
  const [recetas, maquinas] = await Promise.all([app.recetas.listar(), app.maquinas.listar()]);
  const usables = recetas.filter((r) => r.vigente && r.estado !== 'descontinuada');
  if (!usables.length) {
    poner(cont, h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Primero necesitás una receta'), h('p', null, 'Un trabajo fabrica piezas según una receta.'), h('p', null, h('a', { class: 'boton primario', href: '#/recetas/nueva' }, 'Crear una receta'))));
    return;
  }
  const claveForm = newId();
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const selRec = h('select', { id: 'trab-receta' }, usables.map((r) => h('option', { value: r.vigente.id }, `${r.producto.code} · ${r.producto.nombre} — ${r.nombre} (v${r.vigente.numero})`)));
  const piezas = h('input', { id: 'trab-piezas', type: 'text', inputmode: 'numeric', value: '1' });
  const selMaq = h('select', { id: 'trab-maquina' }, h('option', { value: '' }, '— elegir al iniciar —'), maquinas.filter((m) => m.estado !== 'fuera_de_servicio').map((m) => h('option', { value: m.id }, `${m.codigo} · ${m.nombre}`)));
  const notas = h('input', { id: 'trab-notas', type: 'text' });
  const previo = h('p', { class: 'meta', 'aria-live': 'polite' });
  const calc = async () => {
    const q = Number(piezas.value);
    const r = usables.find((x) => x.vigente.id === selRec.value);
    if (!Number.isInteger(q) || q < 1 || !r) { previo.textContent = ''; return; }
    const v = r.vigente; const placas = Math.ceil(q / v.piezasPorPlaca);
    previo.textContent = `Previsto: ${placas} placa${placas === 1 ? '' : 's'}, ${formatGrams(placas * ((v.gramosPlacaCg || 0) + (v.gramosSoporteCg || 0)))} de material, ${horas(placas * v.minImpresionPlaca)} de impresión.`
      + (v.tipoImpresion === 'multicolor' ? ` Por color: ${previstoPorColor(v, q).map((c) => `${c.etiqueta}${c.color ? ` (${c.color})` : ''} ${formatGrams(c.gramosPrevistosCg)}`).join(' · ')}.` : '');
  };
  piezas.addEventListener('input', calc); selRec.addEventListener('change', calc); await calc();
  async function guardar(ev) {
    ev.preventDefault();
    try {
      const q = Number(piezas.value);
      if (!Number.isInteger(q) || q < 1) { mostrar(['Las piezas deben ser un entero de 1 o más.']); return; }
      const t = await app.escribir(() => app.trabajos.planificar({ recipeVersionId: selRec.value, piezasPrevistas: q, machineId: selMaq.value || null, notas: notas.value }, claveForm));
      toast(`Trabajo ${t.numero} planificado.`, 'ok'); location.hash = `#/trabajos/${t.id}`;
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }
  poner(cont, h('form', { onsubmit: guardar, novalidate: true }, h('section', { class: 'tarjeta' }, h('h2', null, 'Planificar trabajo'),
    h('div', { class: 'rejilla' },
      h('div', { class: 'campo' }, h('label', { for: 'trab-receta' }, 'Receta *'), selRec, h('span', { class: 'ayuda' }, 'Se usa su versión vigente; al planificar queda congelada.')),
      h('div', { class: 'campo' }, h('label', { for: 'trab-piezas' }, 'Piezas a fabricar *'), piezas),
      h('div', { class: 'campo' }, h('label', { for: 'trab-maquina' }, 'Máquina'), selMaq),
      h('div', { class: 'campo' }, h('label', { for: 'trab-notas' }, 'Notas'), notas)), previo),
    errores, h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario' }, 'Planificar'), h('a', { class: 'boton', href: '#/trabajos' }, 'Cancelar'))));
}

async function ficha(app, cont, id) {
  let det;
  try { det = await app.trabajos.obtener(id); } catch (e) {
    poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/trabajos' }, 'Volver a la lista'))));
    return;
  }
  const { trabajo: j, consumos } = det;
  const ro = !app.sync.canEdit();
  const refrescar = () => ficha(app, cont, id);
  const accion = async (fn, ok, despues) => { try { const r = await app.escribir(fn); toast(ok, 'ok'); await (despues ? despues(r) : refrescar()); } catch (e) { toast(mensajeDeError(e), 'error'); } };
  const maquinas = (await app.maquinas.listar()).filter((m) => m.estado === 'operativa');

  async function iniciar() {
    let mid = j.machineId;
    if (!mid) {
      if (!maquinas.length) { toast('No hay máquinas operativas. Cargá una en Máquinas.', 'error'); return; }
      const v = await dialogoForm({ titulo: `Iniciar ${j.numero}`, textoOk: 'Iniciar', texto: 'Iniciar no descuenta material: el consumo se registra al cerrar.',
        campos: [{ nombre: 'm', etiqueta: 'Máquina', tipo: 'select', valor: maquinas[0].id, opciones: maquinas.map((m) => [m.id, `${m.codigo} · ${m.nombre}`]) }] });
      if (!v) return; mid = v.m;
    }
    await accion(() => app.trabajos.iniciar(id, mid), 'Trabajo iniciado.');
  }

  async function cerrar() {
    const bobinas = (await app.inventario.listarBobinas({ incluirDescartadas: false })).filter((s) => (s.saldoCache ?? 0) > 0 || s.estado !== 'agotada');
    const t = (x) => String(x ?? '').trim().toLowerCase();
    const ef = versionEfectiva(j.version, j.ajustes);
    const porColor = previstoPorColor(ef, j.piezasPrevistas);
    const multi = ef?.tipoImpresion === 'multicolor' && porColor.length > 1;
    const coincideCon = (s, c) => t(s.material) === t(ef?.materialTipo) && (!c || t(s.color) === t(c));
    const opciones = [['', '— ninguna —'], ...[...bobinas].sort((x, y) => `${x.material}${x.color}${x.codigo}`.localeCompare(`${y.material}${y.color}${y.codigo}`, 'es', { numeric: true }))
      .map((s) => [s.id, `${s.codigo} · ${s.marca} ${s.material} ${s.color} · saldo ${formatGrams(s.saldoCache ?? 0)}`])];
    const gram = (n) => String(n / 100).replace('.', ',');
    // Una bobina sugerida por color (que coincida con material y color sugerido, sin repetir bobina).
    const usadas = new Set();
    const sugerida = (c, k) => {
      // Primero la bobina que se eligió en el presupuesto, si sigue en uso.
      const elegida = j.ajustes?.spoolIds?.[k - 1] && bobinas.find((x) => x.id === j.ajustes.spoolIds[k - 1] && !usadas.has(x.id));
      if (elegida) { usadas.add(elegida.id); return elegida.id; }
      // Con un color definido solo se sugiere una bobina de ese color (nunca otra al azar); sin color, cualquiera del material.
      const s = c ? bobinas.find((x) => !usadas.has(x.id) && coincideCon(x, c) && (x.saldoCache ?? 0) > 0)
        : bobinas.find((x) => !usadas.has(x.id) && coincideCon(x, '') && (x.saldoCache ?? 0) > 0);
      if (s) usadas.add(s.id); return s?.id || '';
    };
    const filasBobina = [];
    const nSlots = Math.max(MAX_BOBINAS, multi ? porColor.length : 0);
    for (let k = 1; k <= nSlots; k++) {
      const col = multi ? porColor[k - 1] : (k === 1 ? { gramosPrevistosCg: j.gramosPrevistosCg, color: ef?.color || '' } : null);
      const etq = multi && col ? `${col.etiqueta}${col.color ? ` (${col.color})` : ''}` : (k === 1 ? 'Bobina 1' : `Bobina ${k} (opcional)`);
      filasBobina.push(
        { nombre: `s${k}`, etiqueta: multi && col ? `${etq}: bobina` : etq, tipo: 'select', valor: col ? sugerida(col.color, k) : '', opciones },
        { nombre: `g${k}`, etiqueta: multi && col ? `${etq}: gramos consumidos (previsto ${formatGrams(col.gramosPrevistosCg)})` : `Gramos consumidos de la bobina ${k}`, valor: col ? gram(col.gramosPrevistosCg) : '', inputmode: 'decimal' });
    }
    const campos = [
      { nombre: 'resultado', etiqueta: 'Resultado', tipo: 'select', valor: 'ok', opciones: RESULTADOS.map((r) => [r, ETQ_RES[r]]) },
      { nombre: 'buenas', etiqueta: 'Piezas buenas', valor: String(j.piezasPrevistas), inputmode: 'numeric', obligatorio: true,
        alCambiar: (val, refs) => { const b = Number(val); if (Number.isInteger(b) && b >= 0) refs.malas.value = String(Math.max(0, j.piezasPrevistas - b)); } },
      { nombre: 'malas', etiqueta: 'Piezas con falla (control de calidad)', valor: '0', inputmode: 'numeric', ayuda: 'Se completa solo con lo que falta para las previstas; corregilo si hace falta. Cuentan como pérdida.' },
      { nombre: 'defecto', etiqueta: 'Tipo de defecto (si hubo piezas con falla)', tipo: 'select', valor: '', opciones: [['', '— sin fallas —'], ...DEFECTOS] },
      { nombre: 'min', etiqueta: 'Minutos reales de impresión', valor: String(j.minutosPrevistos), inputmode: 'numeric', obligatorio: true },
      { nombre: 'manual', etiqueta: 'Minutos de trabajo manual', valor: '0', inputmode: 'numeric' },
      { nombre: 'falla', etiqueta: 'Motivo de la falla (si no salió todo bien)', tipo: 'textarea' },
      ...filasBobina];
    const armar = (v) => {
      const num = (x, n, ent) => { const s = String(x).trim().replace(',', '.'); const q = Number(s); if (s === '' || !Number.isFinite(q) || (ent && !Number.isInteger(q))) throw new Error(`"${n}" no es un número válido.`); return q; };
      const consumos = [];
      for (const k of Array.from({ length: nSlots }, (_, i) => String(i + 1))) {
        if (!v[`s${k}`] && !String(v[`g${k}`]).trim()) continue;
        if (!v[`s${k}`]) throw new Error(`Elegí la bobina ${k} o vaciá sus gramos.`);
        consumos.push({ spoolId: v[`s${k}`], gramosCg: parseGramsToCg(String(v[`g${k}`]).trim() || '0') });
      }
      return { resultado: v.resultado, piezasBuenas: num(v.buenas, 'Piezas buenas', true), minutosReales: num(v.min, 'Minutos reales', true), minutosManuales: num(v.manual || '0', 'Minutos manuales', true), motivoFalla: v.falla, piezasMalas: num(v.malas || '0', 'Piezas con falla', true), defecto: v.defecto || null, consumos };
    };
    const insPrev = await app.trabajos.insumosDelCierre(id, j.piezasPrevistas);
    const v = await dialogoForm({ titulo: `Cerrar ${j.numero}`, textoOk: 'Cerrar trabajo', campos,
      texto: [`Previsto: ${j.piezasPrevistas} piezas, ${formatGrams(j.gramosPrevistosCg)} de material, ${horas(j.minutosPrevistos)}.`, 'Cargá lo REAL: el consumo se descuenta de las bobinas al confirmar, una sola vez.',
        ...(multi ? ['Pieza multicolor: elegí la bobina que usaste para cada color (los soportes y la purga se suman al primer color por defecto; corregí los gramos si hace falta).'] : []),
        ...(insPrev.length ? [`También se descontarán los insumos de la receta: ${insPrev.map((x) => `${x.cantidadMilli / 1000} ${x.unidad} de ${x.nombre}`).join(', ')} (según piezas previstas; se recalcula con las piezas buenas).`] : [])],
      validar: (x) => { try { const d = armar(x); if (d.piezasMalas > 0 && !d.defecto) return ['Indicá el tipo de defecto de las piezas con falla.']; return d.consumos.some((c) => !c.gramosCg) ? ['Los gramos consumidos deben ser mayores que cero.'] : []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const datos = armar(v);
    const clave = newId();
    try {
      await app.escribir(() => app.trabajos.cerrar(id, datos, clave));
      toast('Trabajo cerrado y consumo registrado.', 'ok'); await refrescar();
    } catch (e) {
      if (e.codigo !== 'FALTANTE') { toast(mensajeDeError(e), 'error'); return; }
      const lista = e.detalle.faltantes || (e.detalle.spoolId ? [e.detalle] : []);
      const listaIns = e.detalle.faltantesInsumos || [];
      const a = await dialogoForm({ titulo: 'Falta material o insumos', textoOk: 'Ajustar y cerrar el trabajo',
        texto: [...listaIns.map((f) => `${f.nombre}: saldo ${f.saldoMilli / 1000} ${f.unidad}, consumo ${f.consumoMilli / 1000}, faltan ${f.diferenciaMilli / 1000}.`), ...lista.map((f) => `${f.codigo}: saldo ${formatGrams(f.saldoCg)}, consumo ${formatGrams(f.consumoCg)}, faltan ${formatGrams(f.diferenciaCg)}.`),
          'No se bloquea el trabajo: se registra un ajuste de inventario por la diferencia y después el consumo, todo junto.'],
        campos: [{ nombre: 'motivo', etiqueta: 'Motivo del ajuste', tipo: 'textarea', obligatorio: true, ayuda: 'Ej.: la bobina traía más material que el declarado.' }] });
      if (!a) return;
      const ids = new Set(lista.map((f) => f.spoolId));
      const conAjuste = { ...datos, insumos: listaIns.map((f) => ({ supplyId: f.supplyId, ajusteMotivo: a.motivo })), consumos: datos.consumos.map((c) => (ids.has(c.spoolId) ? { ...c, ajusteMotivo: a.motivo } : c)) };
      await accion(() => app.trabajos.cerrar(id, conAjuste, clave), 'Trabajo cerrado con su ajuste.');
    }
  }

  async function cancelar() {
    const v = await dialogoForm({ titulo: `Cancelar ${j.numero}`, peligro: true, textoOk: 'Cancelar trabajo', campos: [{ nombre: 'motivo', etiqueta: 'Motivo', obligatorio: true }] });
    if (v) await accion(() => app.trabajos.cancelar(id, v.motivo), 'Trabajo cancelado.');
  }
  async function editar() {
    const v = await dialogoForm({ titulo: `Modificar ${j.numero}`, textoOk: 'Guardar',
      campos: [{ nombre: 'piezas', etiqueta: 'Piezas a fabricar', valor: String(j.piezasPrevistas), inputmode: 'numeric', obligatorio: true },
        { nombre: 'm', etiqueta: 'Máquina', tipo: 'select', valor: j.machineId || '', opciones: [['', '— elegir al iniciar —'], ...maquinas.map((m) => [m.id, `${m.codigo} · ${m.nombre}`])] }, { nombre: 'notas', etiqueta: 'Notas', valor: j.notas || '' }],
      validar: (x) => (Number.isInteger(Number(x.piezas)) && Number(x.piezas) >= 1 ? [] : ['Las piezas deben ser un entero de 1 o más.']) });
    if (v) await accion(() => app.trabajos.actualizar(id, { piezasPrevistas: Number(v.piezas), machineId: v.m || null, notas: v.notas }), 'Trabajo actualizado.');
  }

  async function renombrar() {
    const v = await dialogoForm({ titulo: 'Nombre del trabajo', textoOk: 'Guardar',
      texto: 'Para distinguirlo en las listas (por ejemplo, dos pedidos del mismo producto). Si lo dejás vacío se usa la descripción del pedido o el producto.',
      campos: [{ nombre: 'nombre', etiqueta: 'Nombre', valor: j.nombre || '', ayuda: `Automático: ${j.pedido?.descripcion || j.producto?.nombre || '—'}` }],
      validar: (x) => (x.nombre.trim().length > 120 ? ['Hasta 120 caracteres.'] : []) });
    if (v) await accion(() => app.trabajos.renombrar(id, v.nombre), v.nombre.trim() ? 'Nombre actualizado.' : 'Vuelve al nombre automático.');
  }

  let costo = null;
  if (j.estado === 'cerrado') { try { costo = await app.trabajos.costoReal(id); } catch { costo = null; } }
  const fila = (t, v) => h('tr', null, h('th', { scope: 'row' }, t), h('td', null, v));
  poner(cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'meta' }, `Trabajo ${j.numero}`, tituloTrabajo(j).detalle ? ` · ` : '', j.pedido ? h('a', { href: `#/pedidos/${j.pedido.id}` }, tituloTrabajo(j).detalle) : null),
      h('div', { class: 'entre', style: 'align-items:flex-start' },
        h('h2', { style: 'margin:.2rem 0', id: 'trabajo-titulo' }, tituloTrabajo(j).titulo),
        ro ? null : h('button', { type: 'button', id: 'trabajo-renombrar', onclick: renombrar, 'aria-label': 'Cambiar el nombre del trabajo' }, 'Cambiar nombre')),
      h('div', { class: 'meta' }, j.producto ? `${j.producto.code} · ${j.producto.nombre} — ${j.receta?.nombre} v${j.version?.numero}` : 'Receta eliminada'),
      versionEfectiva(j.version, j.ajustes)?.tipoImpresion === 'multicolor' ? h('div', { class: 'meta', id: 'trabajo-colores' }, `Multicolor · previsto por color: ${previstoPorColor(versionEfectiva(j.version, j.ajustes), j.piezasPrevistas).map((c) => `${c.etiqueta}${c.color ? ` (${c.color})` : ''} ${formatGrams(c.gramosPrevistosCg)}`).join(' · ')}`) : null,
      (() => { const ef = versionEfectiva(j.version, j.ajustes); const cs = ef?.tipoImpresion === 'multicolor' ? [] : [ef?.color].filter(Boolean); return cs.length ? h('div', { class: 'meta', id: 'trabajo-color' }, `Filamento: ${[ef?.materialTipo, ...cs].filter(Boolean).join(' ')}`) : null; })(),
      h('p', null, h('span', { class: `estado ${CLS_ESTADO[j.estado]}` }, ETQ_ESTADO[j.estado]), ' ', j.resultado ? h('span', { class: `estado ${j.resultado === 'ok' ? 'ok' : 'error'}` }, ETQ_RES[j.resultado]) : null,
        j.reimpresionDeId ? h('span', { class: 'meta' }, ' · reimpresión de otro trabajo') : null),
      h('div', { class: 'acciones' },
        ro ? null : [
          j.estado === 'planificado' ? h('button', { type: 'button', class: 'primario', onclick: iniciar }, 'Iniciar') : null,
          j.estado === 'planificado' ? h('button', { type: 'button', onclick: editar }, 'Modificar') : null,
          j.estado === 'en_curso' ? h('button', { type: 'button', class: 'primario', onclick: cerrar }, 'Cerrar trabajo') : null,
          ['planificado', 'en_curso'].includes(j.estado) ? h('button', { type: 'button', class: 'peligro', onclick: cancelar }, 'Cancelar') : null,
          j.estado === 'cerrado' && j.resultado !== 'ok' ? h('button', { type: 'button', onclick: () => accion(() => app.trabajos.reimprimir(id, newId()), 'Reimpresión planificada.', (t) => { location.hash = `#/trabajos/${t.id}`; }) }, 'Planificar reimpresión') : null],
        h('a', { class: 'boton', href: '#/trabajos' }, 'Volver'))),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Datos'),
      h('table', { class: 'tabla', 'aria-label': 'datos del trabajo' }, h('tbody', null,
        fila('Máquina', j.maquina ? `${j.maquina.codigo} · ${j.maquina.nombre}` : '—'),
        fila('Previsto', `${j.piezasPrevistas} piezas · ${j.placas} placa${j.placas === 1 ? '' : 's'} · ${formatGrams(j.gramosPrevistosCg)} · ${horas(j.minutosPrevistos)}`),
        j.inicio ? fila('Inicio', fechaHora(j.inicio)) : null, j.fin ? fila('Fin', fechaHora(j.fin)) : null,
        j.estado === 'cerrado' ? fila('Real', `${j.piezasBuenas} piezas buenas · ${horas(j.minutosReales)} de impresión · ${j.minutosManuales} min manuales`) : null,
        j.piezasMalas > 0 ? fila('Piezas con falla', `${j.piezasMalas} · ${ETIQUETA_DEFECTO[j.defecto] || j.defecto || ''}`) : null,
        j.motivoFalla ? fila('Motivo de la falla', j.motivoFalla) : null, j.motivoCancelacion ? fila('Motivo de la cancelación', j.motivoCancelacion) : null,
        j.notas ? fila('Notas', j.notas) : null))),
    consumos.length ? h('section', { class: 'tarjeta' }, h('h2', null, 'Consumo real de material'),
      h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'consumos del trabajo' },
        h('thead', null, h('tr', null, ['Bobina', 'Previsto', 'Real', 'Valor', 'Ajuste'].map((t, i) => h('th', { scope: 'col', class: [1, 2, 3].includes(i) ? 'num' : false }, t)))),
        h('tbody', null, consumos.map((c) => h('tr', null,
          h('td', null, h('a', { href: `#/inventario/${c.spoolId}` }, c.spool ? `${c.spool.codigo} · ${c.spool.marca} ${c.spool.material} ${c.spool.color}` : c.spoolId)),
          h('td', { class: 'num' }, c.gramosPrevistosCg == null ? '—' : formatGrams(c.gramosPrevistosCg)), h('td', { class: 'num' }, formatGrams(c.gramosRealesCg)),
          h('td', { class: 'num' }, formatARS(-(c.movimiento?.valorCentavos || 0))), h('td', null, c.ajuste ? `+${formatGrams(c.ajuste.cantidad)}: ${c.ajuste.motivo}` : '—'))))))) : null,
    costo ? h('section', { class: 'tarjeta' }, h('h2', null, 'Costo real del trabajo'),
      h('table', { class: 'tabla', 'aria-label': 'costo real' }, h('tbody', null,
        fila('Material consumido', formatARS(costo.materialCentavos)), fila('Uso de máquina', formatARS(costo.usoMaquinaCentavos)), fila('Electricidad', formatARS(costo.electricidadCentavos || 0)), fila('Mano de obra', formatARS(costo.manoObraCentavos)),
        h('tr', null, h('th', { scope: 'row' }, 'Total real'), h('th', { class: 'num', id: 'costo-real-total' }, formatARS(costo.totalCentavos))))),
      h('p', { class: 'meta' }, 'Dato real del trabajo cerrado (no es una estimación). No incluye electricidad ni indirectos.')) : null);
}
