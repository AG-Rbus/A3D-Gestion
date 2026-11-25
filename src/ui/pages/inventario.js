// Pantalla Inventario: bobinas con saldo, valor y alertas; ficha con acciones y libro de movimientos.
// Rutas: #/inventario (lista), #/inventario/nueva, #/inventario/<id>

import { h, poner, toast, confirmar, mensajeDeError, fechaHora } from '../dom.js';
import { dialogoForm } from '../componentes/dialogo.js';
import { parseAmountToCents, centsToInputString, formatARS, parseGramsToCg, formatGrams } from '../../domain/money.js';
import { ESTADOS_BOBINA, TIPOS_MATERIAL, bobinaVacia, nivelAlerta, valorMaterial } from '../../domain/inventoryRules.js';
import { newId } from '../../domain/hash.js';
import { imagen, marcadorSinFoto } from '../imagenes.js';
import { procesarImagen } from '../../infra/images.js';
import { pestanas, insumos, terminados } from './inventarioStock.js';
import { muestraBobina } from './consumo.js';
import { parseColorHex, colorSugerido, MUESTRAS } from '../../domain/colorRules.js';

const ETQ_ESTADO = { disponible: 'Disponible', en_uso: 'En uso', agotada: 'Agotada', descartada: 'Descartada' };
const CLS_ESTADO = { disponible: 'ok', en_uso: '', agotada: 'error', descartada: 'aviso' };
const ETQ_TIPO = {
  compra: 'Compra', consumo_produccion: 'Consumo de producción', ajuste_pesaje: 'Ajuste por pesaje', ajuste_inventario: 'Ajuste de inventario',
  merma: 'Merma', devolucion: 'Devolución a proveedor', transferencia: 'Cambio de ubicación', baja_descarte: 'Descarte', reversion: 'Reversión'
};
const g = (cg) => formatGrams(cg);

export default async function inventario(app, cont, { partes = [] } = {}) {
  const [sub] = partes;
  if (!sub) { await lista(app, cont); cont.prepend(pestanas('bobinas')); return; }
  if (sub === 'insumos') return insumos(app, cont);
  if (sub === 'terminados') return terminados(app, cont);
  return ficha(app, cont, sub === 'nueva' ? null : sub);
}

async function umbral(app) {
  try { return Number((await app.settings.get()).inventario?.alertaBobinaGramos) || 0; } catch { return 0; }
}

// ---------------------------------------------------------------- Lista (tarjetas con muestra de color y barra de saldo)
async function lista(app, cont) {
  const [bobinas, resumen, alertaG] = await Promise.all([app.inventario.listarBobinas(), app.inventario.resumen(), umbral(app)]);
  const filas = bobinas.map((s) => ({ ...s, _alerta: nivelAlerta(s, alertaG || 150), _valor: valorMaterial(s.saldoCache ?? 0, s) }))
    .sort((a, b) => (a.estado === 'descartada') - (b.estado === 'descartada') || (a._alerta === 'casi_vacia' ? 0 : 1) - (b._alerta === 'casi_vacia' ? 0 : 1) || String(a.codigo).localeCompare(String(b.codigo)));
  const puede = app.sync.canEdit();
  if (!bobinas.length) {
    poner(cont, h('section', { class: 'tarjeta vacio' }, h('h2', null, 'Todavía no cargaste bobinas'),
      h('p', null, 'Cada bobina lleva marca, material y color, su peso y su costo de compra. El saldo se calcula con los movimientos y nunca se edita a mano.'),
      puede ? h('p', null, h('a', { class: 'boton primario', href: '#/inventario/nueva' }, 'Cargar la primera bobina')) : null));
    return;
  }
  const estado = { texto: '', filtro: 'activas' };
  const buscar = h('input', { type: 'search', id: 'inv-buscar', placeholder: 'Buscar color, marca o código', 'aria-label': 'Buscar bobina' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrar bobinas' });
  const listaEl = h('div', { class: 'lista-tarjetas', id: 'inv-lista' });
  const FILTROS = [['activas', 'Con saldo', (f) => !['agotada', 'descartada'].includes(f.estado)], ['casi', 'Casi vacías', (f) => f._alerta === 'casi_vacia'], ['todas', 'Todas', () => true]];
  const tarjetaBobina = (f) => {
    const saldo = f.saldoCache ?? 0;
    const pct = f.pesoInicialCg > 0 ? Math.max(0, Math.min(100, Math.round((saldo / f.pesoInicialCg) * 100))) : 0;
    const casi = f._alerta === 'casi_vacia';
    return h('a', { class: `item-tarjeta${casi ? ' aviso' : ''}`, href: `#/inventario/${f.id}` },
      muestraBobina(f, 'muestra'),
      h('div', { class: 'cuerpo' },
        h('div', { class: 'entre' }, h('span', { class: 'titulo' }, f.color), h('b', { style: casi ? 'color:var(--aviso)' : null }, g(saldo))),
        h('div', { class: `barra-progreso${casi ? ' aviso' : ''}`, role: 'img', 'aria-label': `Queda el ${pct} %` }, h('span', { style: `width:${pct}%` })),
        h('div', { class: 'chico suave' }, `${f.codigo} · ${f.marca} ${f.material}`, casi ? ' · casi vacía' : '', f.estado === 'agotada' ? ' · agotada' : '', f.estado === 'descartada' ? ' · descartada' : '')),
      f.fotoHash ? imagen(app, f.fotoHash, { alt: '', clase: 'miniatura' }) : null);
  };
  const pintar = () => {
    const q = estado.texto.trim().toLowerCase();
    const cond = FILTROS.find(([k]) => k === estado.filtro)[2];
    const r = filas.filter((f) => cond(f) && (!q || `${f.codigo} ${f.marca} ${f.material} ${f.color} ${f.ubicacion}`.toLowerCase().includes(q)));
    poner(chips, FILTROS.map(([k, t, c]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(estado.filtro === k), onclick: () => { estado.filtro = k; pintar(); } }, `${t} · ${filas.filter(c).length}`)));
    poner(listaEl, r.length ? r.map(tarjetaBobina) : h('p', { class: 'suave' }, 'No hay bobinas que coincidan.'));
  };
  buscar.addEventListener('input', () => { estado.texto = buscar.value; pintar(); });
  const kpi = (et, va) => h('div', { class: 'kpi' }, h('div', { class: 'et' }, et), h('div', { class: 'va', style: 'font-size:1.25rem' }, va));
  poner(cont,
    h('div', { class: 'kpis', style: 'grid-template-columns:repeat(3,minmax(0,1fr));gap:8px' }, kpi('Bobinas', String(resumen.bobinas)), kpi('Filamento', `${(resumen.saldoTotalCg / 100000).toFixed(1).replace('.', ',')} kg`), kpi('Valor', `$${Math.round(resumen.valorCentavos / 100000)}k`)),
    h('div', { class: 'fila', style: 'margin-bottom:10px' }, buscar, puede ? h('a', { class: 'boton primario', href: '#/inventario/nueva', style: 'flex:none' }, '+ Bobina') : null),
    h('div', { style: 'margin-bottom:12px' }, chips), listaEl);
  pintar();
}

// ---------------------------------------------------------------- Ficha
const gramos = (txt, nombre) => {
  const t = String(txt).trim();
  if (t === '') return null;
  try { return parseGramsToCg(t); } catch { throw new Error(`"${nombre}" no es un número válido de gramos.`); }
};

async function ficha(app, cont, id) {
  let det = null;
  if (id) {
    try { det = await app.inventario.obtenerBobina(id); } catch (e) {
      poner(cont, h('section', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, e.message), h('p', null, h('a', { href: '#/inventario' }, 'Volver a la lista'))));
      return;
    }
  }
  const base = det ? det.spool : bobinaVacia();
  const ro = !app.sync.canEdit();
  const materiales = await app.inventario.listarMateriales();
  const claveForm = newId();
  const campos = {};
  const errores = h('div', { 'aria-live': 'assertive' });
  const mostrar = (l) => poner(errores, l.length ? h('ul', { class: 'lista-errores' }, l.map((m) => h('li', null, m))) : null);
  const ctl = (n, v, extra = {}) => { const el = h('input', { id: `bob-${n}`, type: 'text', value: v ?? '', ...extra }); if (ro) el.disabled = true; campos[n] = el; return el; };
  const campo = (n, et, el, ayuda) => h('div', { class: 'campo' }, h('label', { for: `bob-${n}` }, et), el, ayuda ? h('span', { class: 'ayuda' }, ayuda) : null);
  const g2 = (cg) => (cg == null ? '' : g(cg).replace(' g', ''));

  const selMat = h('select', { id: 'bob-materialId', disabled: ro }, h('option', { value: '' }, '— sin catálogo (cargar a mano) —'),
    materiales.map((m) => h('option', { value: m.id, selected: m.id === base.materialId }, `${m.marca} · ${m.tipo} · ${m.color}`)));
  campos.materialId = selMat;
  const listaMat = h('datalist', { id: 'tipos-material' }, TIPOS_MATERIAL.map((t) => h('option', { value: t })));
  selMat.addEventListener('change', () => {
    const m = materiales.find((x) => x.id === selMat.value);
    if (m) { campos.marca.value = m.marca; campos.material.value = m.tipo; campos.color.value = m.color; if (m.diametroMm) campos.diametro.value = m.diametroMm; }
  });

  // ---- Muestra de color: paleta rápida, selector libre o automática según el nombre del color.
  let colorHex = parseColorHex(base.colorHex);
  const libre = h('input', { type: 'color', id: 'bob-colorHex', 'aria-label': 'Elegir otro color', value: colorHex || colorSugerido(base.color) || '#888888', disabled: ro });
  const vista = h('span', { class: 'muestra', style: 'width:44px;height:44px' });
  const leyenda = h('span', { class: 'chico suave', 'aria-live': 'polite' });
  const paleta = h('div', { class: 'paleta', role: 'group', 'aria-label': 'Colores rápidos' });
  function pintarColor() {
    const efectivo = colorHex || colorSugerido(campos.color?.value ?? base.color);
    vista.className = efectivo ? 'muestra' : 'muestra sin-color'; vista.style.background = efectivo || '';
    leyenda.textContent = colorHex ? `Elegido: ${colorHex}` : efectivo ? 'Automático según el nombre del color' : 'Sin muestra: elegí uno o dejá la foto';
    poner(paleta, h('button', { type: 'button', class: 'chip', 'aria-pressed': String(!colorHex), disabled: ro, onclick: () => { colorHex = null; pintarColor(); } }, 'Auto'),
      MUESTRAS.map((m) => h('button', { type: 'button', class: 'muestra-boton', 'aria-label': m.nombre, 'aria-pressed': String(colorHex === m.hex), disabled: ro, style: `background:${m.hex}`, onclick: () => { colorHex = m.hex; libre.value = m.hex; pintarColor(); } })));
  }
  libre.addEventListener('input', () => { colorHex = parseColorHex(libre.value); pintarColor(); });
  const selectorColor = h('div', { class: 'campo ancho' }, h('span', { class: 'etiqueta' }, 'Muestra de color'),
    h('div', { class: 'fila' }, vista, leyenda, h('label', { class: 'boton', style: 'margin-left:auto;display:inline-flex;align-items:center;gap:8px' }, 'Otro', libre)), paleta);

  function leer() {
    const problemas = [];
    const intento = (fn) => { try { return fn(); } catch (e) { problemas.push(e.message); return null; } };
    const datos = {
      codigo: campos.codigo.value, materialId: selMat.value || null, marca: campos.marca.value, material: campos.material.value, color: campos.color.value,
      diametroMm: intento(() => { const t = campos.diametro.value.trim().replace(',', '.'); return t === '' ? null : Number(t); }),
      taraCg: intento(() => gramos(campos.tara.value, 'Tara')),
      costoCentavos: intento(() => (campos.costo.value.trim() === '' ? null : parseAmountToCents(campos.costo.value))),
      proveedor: campos.proveedor.value, fechaCompra: campos.fechaCompra.value, lote: campos.lote.value,
      ubicacion: campos.ubicacion.value, observaciones: campos.obs.value, colorHex
    };
    if (!id) datos.pesoInicialCg = intento(() => gramos(campos.peso.value, 'Peso neto inicial'));
    return { datos, problemas };
  }

  // ---- Foto del filamento
  const fotoNueva = h('input', { id: 'bob-foto', type: 'file', accept: 'image/png,image/jpeg,image/webp', disabled: ro });
  const fotoActual = id && det ? det.spool.fotoHash : null;
  const fotoArchivo = h('input', { id: 'bob-foto-archivo', 'aria-label': 'Archivo de la foto del filamento', type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  async function subirFoto(spoolId, archivo) {
    const p = await procesarImagen(archivo);
    await app.escribir(() => app.imagenes.asignarFotoBobina(spoolId, { bytes: p.bytes, mime: p.mime }));
  }
  function tarjetaFoto() {
    fotoArchivo.addEventListener('change', async () => {
      const f = fotoArchivo.files[0]; if (!f) return;
      try { await subirFoto(id, f); toast('Foto guardada.', 'ok'); await ficha(app, cont, id); } catch (e) { toast(mensajeDeError(e), 'error'); }
    });
    return h('div', null,
      fotoActual ? imagen(app, fotoActual, { alt: 'Foto del filamento', clase: 'foto-bobina' }) : h('p', { class: 'meta' }, 'Todavía no hay foto de esta bobina.'),
      ro ? null : h('div', { class: 'acciones' },
        h('button', { type: 'button', id: 'bob-foto-elegir', onclick: () => fotoArchivo.click() }, fotoActual ? 'Cambiar foto' : 'Adjuntar foto'),
        fotoActual ? h('button', { type: 'button', id: 'bob-foto-quitar', onclick: async () => { try { await app.escribir(() => app.imagenes.quitarFotoBobina(id)); toast('Foto quitada.', 'ok'); await ficha(app, cont, id); } catch (e) { toast(mensajeDeError(e), 'error'); } } }, 'Quitar foto') : null), fotoArchivo);
  }

  async function guardar(ev) {
    ev.preventDefault();
    const { datos, problemas } = leer();
    if (problemas.length) { mostrar(problemas); return; }
    try {
      if (id) {
        await app.escribir(() => app.inventario.actualizarBobina(id, datos));
        toast('Bobina guardada.', 'ok');
        await ficha(app, cont, id);
      } else {
        const { spool } = await app.escribir(() => app.inventario.crearBobina(datos, claveForm));
        toast(`Bobina ${spool.codigo} cargada.`, 'ok');
        if (fotoNueva.files[0]) { try { await subirFoto(spool.id, fotoNueva.files[0]); } catch (e) { toast(`La bobina se cargó, pero la foto no: ${mensajeDeError(e)}`, 'error'); } }
        location.hash = `#/inventario/${spool.id}`;
      }
    } catch (e) { mostrar([mensajeDeError(e)]); }
  }

  const form = h('form', { onsubmit: guardar, novalidate: true },
    h('section', { class: 'tarjeta' }, h('h2', null, id ? 'Datos de la bobina' : 'Nueva bobina'),
      h('div', { class: 'rejilla' },
        campo('marca', 'Marca *', ctl('marca', base.marca)),
        campo('material', 'Material *', ctl('material', base.material, { list: 'tipos-material' }), 'PLA, PETG, ABS, TPU…'),
        campo('color', 'Color *', ctl('color', base.color)),
        selectorColor,
        id ? null : campo('peso', 'Peso neto inicial (g) *', ctl('peso', '', { inputmode: 'decimal' }), 'Solo el filamento, sin la bobina vacía.'),
        campo('costo', 'Costo de compra ($)', ctl('costo', base.costoCentavos == null ? '' : centsToInputString(base.costoCentavos), { inputmode: 'decimal' }), 'Valoriza el material de esta bobina.')),
      h('details', { class: 'detalle', style: 'margin-top:14px' }, h('summary', null, 'Más datos (código, tara, proveedor, ubicación…)'),
        h('div', { class: 'rejilla' },
          campo('materialId', 'Material del catálogo (opcional)', selMat, 'Completa marca, material y color; igual se pueden editar.'),
          campo('codigo', 'Código', ctl('codigo', base.codigo, { placeholder: 'Automático si lo dejás vacío' })),
          campo('diametro', 'Diámetro (mm)', ctl('diametro', base.diametroMm ?? '', { inputmode: 'decimal' })),
          campo('tara', 'Tara (g)', ctl('tara', g2(base.taraCg), { inputmode: 'decimal' }), 'Peso de la bobina vacía. Permite ajustar por pesaje.'),
          campo('proveedor', 'Proveedor', ctl('proveedor', base.proveedor)),
          campo('fechaCompra', 'Fecha de compra', ctl('fechaCompra', base.fechaCompra, { placeholder: 'AAAA-MM-DD' })),
          campo('lote', 'Lote', ctl('lote', base.lote)),
          campo('ubicacion', 'Ubicación', ctl('ubicacion', base.ubicacion), id ? 'Para cambiarla con registro usá "Cambiar ubicación".' : null),
          campo('obs', 'Observaciones', ctl('obs', base.observaciones)))),
      listaMat),
    h('section', { class: 'tarjeta' }, h('h2', null, 'Foto (opcional)'), h('p', { class: 'chico suave' }, 'Útil para colores especiales que no se pueden representar con una muestra.'),
      id ? tarjetaFoto() : h('div', { class: 'campo' }, h('label', { for: 'bob-foto' }, 'Foto (opcional)'), fotoNueva, h('span', { class: 'ayuda' }, 'Una foto de la bobina para reconocerla. Se reduce automáticamente.'))),
    errores,
    h('div', { class: 'acciones' },
      ro ? null : h('button', { type: 'submit', class: 'primario' }, id ? 'Guardar cambios' : 'Cargar bobina'),
      h('a', { class: 'boton', href: '#/inventario' }, 'Volver')));

  campos.color.addEventListener('input', pintarColor); pintarColor();
  if (!id) { poner(cont, form); return; }

  // ---- Acciones sobre el saldo (todas generan movimientos) ----
  const s = det.spool;
  const cerrada = s.estado === 'descartada';
  const refrescar = () => ficha(app, cont, id);
  const accion = async (fn, ok) => {
    try { await app.escribir(fn); toast(ok, 'ok'); await refrescar(); } catch (e) { toast(mensajeDeError(e), 'error'); }
  };
  const peso = (v, n) => { const cg = gramos(v, n); if (cg === null) throw new Error(`Indicá ${n}.`); return cg; };

  async function consumir() {
    const v = await dialogoForm({ titulo: `Registrar consumo · ${s.codigo}`, textoOk: 'Registrar consumo',
      texto: `Saldo actual: ${g(s.saldoCache)}.`,
      campos: [
        { nombre: 'g', etiqueta: 'Gramos consumidos', inputmode: 'decimal', obligatorio: true },
        { nombre: 'motivo', etiqueta: 'Detalle', valor: 'Consumo de producción' }],
      validar: (x) => { try { return peso(x.g, 'los gramos') > 0 ? [] : ['Los gramos deben ser mayores que cero.']; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const cg = peso(v.g, 'los gramos');
    const clave = newId();
    try {
      await app.escribir(() => app.inventario.registrarConsumo(s.id, cg, { motivo: v.motivo }, clave));
      toast('Consumo registrado.', 'ok'); await refrescar();
    } catch (e) {
      if (e.codigo !== 'FALTANTE') { toast(mensajeDeError(e), 'error'); return; }
      // Regla del faltante: no se bloquea, pero se exige un ajuste con motivo, en la misma operación.
      const a = await dialogoForm({ titulo: 'Falta material en la bobina', textoOk: 'Ajustar y registrar consumo',
        texto: [e.message, `Se va a sumar un ajuste de inventario de ${g(e.detalle.diferenciaCg)} y después se registra el consumo, quedando la bobina en cero.`],
        campos: [{ nombre: 'motivo', etiqueta: 'Motivo del ajuste', tipo: 'textarea', obligatorio: true, ayuda: 'Ej.: la bobina traía más material que el declarado.' }] });
      if (!a) return;
      await accion(() => app.inventario.registrarConsumo(s.id, cg, { motivo: v.motivo, ajuste: { motivo: a.motivo } }, clave), 'Consumo registrado con su ajuste.');
    }
  }

  async function pesar() {
    if (s.taraCg == null) { toast('Cargá primero la tara de la bobina (en sus datos) para ajustar por pesaje.', 'error'); return; }
    const v = await dialogoForm({ titulo: `Ajuste por pesaje · ${s.codigo}`, textoOk: 'Calcular y ajustar',
      texto: [`Tara: ${g(s.taraCg)}. Saldo registrado: ${g(s.saldoCache)}.`, 'Pesá la bobina con el filamento y escribí el peso total (bruto).'],
      campos: [{ nombre: 'bruto', etiqueta: 'Peso medido, bobina incluida (g)', inputmode: 'decimal', obligatorio: true }],
      validar: (x) => { try { const n = peso(x.bruto, 'el peso'); if (n < s.taraCg) return ['El peso medido es menor que la tara.']; return []; } catch (e) { return [e.message]; } } });
    if (!v) return;
    const bruto = peso(v.bruto, 'el peso');
    const neto = bruto - s.taraCg; const dif = neto - s.saldoCache;
    if (dif === 0) { await accion(() => app.inventario.ajustarPorPesaje(s.id, bruto, {}, newId()), 'Pesaje guardado: no hay diferencia.'); return; }
    const ok = await confirmar({ titulo: 'Confirmar ajuste', textoOk: 'Ajustar',
      mensaje: [`Material medido: ${g(neto)}. Saldo registrado: ${g(s.saldoCache)}.`, `Se registrará un ajuste de ${g(dif)}.`] });
    if (ok) await accion(() => app.inventario.ajustarPorPesaje(s.id, bruto, {}, newId()), 'Ajuste por pesaje registrado.');
  }

  async function ajustar() {
    const v = await dialogoForm({ titulo: `Ajuste de inventario · ${s.codigo}`, textoOk: 'Registrar ajuste',
      texto: [`Saldo actual: ${g(s.saldoCache)}.`, 'Usá un número positivo para sumar material y negativo para restar.'],
      campos: [{ nombre: 'g', etiqueta: 'Diferencia (g)', inputmode: 'decimal', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo', tipo: 'textarea', obligatorio: true }],
      validar: (x) => { try { const n = peso(x.g, 'la diferencia'); if (n === 0) return ['La diferencia debe ser distinta de cero.']; return n + s.saldoCache < 0 ? ['El ajuste dejaría el saldo negativo.'] : []; } catch (e) { return [e.message]; } } });
    if (v) await accion(() => app.inventario.ajustarInventario(s.id, peso(v.g, 'la diferencia'), v.motivo, newId()), 'Ajuste registrado.');
  }

  async function salida(tipo) {
    const merma = tipo === 'merma';
    const v = await dialogoForm({ titulo: `${merma ? 'Registrar merma' : 'Devolución a proveedor'} · ${s.codigo}`, textoOk: 'Registrar',
      texto: `Saldo actual: ${g(s.saldoCache)}.`,
      campos: [{ nombre: 'g', etiqueta: 'Gramos', inputmode: 'decimal', obligatorio: true }, { nombre: 'motivo', etiqueta: 'Motivo', obligatorio: true, ayuda: merma ? 'Ej.: purga, soportes descartados, fallo de impresión.' : 'Ej.: bobina defectuosa.' }],
      validar: (x) => { try { const n = peso(x.g, 'los gramos'); return n <= 0 ? ['Los gramos deben ser mayores que cero.'] : n > s.saldoCache ? ['No puede superar el saldo.'] : []; } catch (e) { return [e.message]; } } });
    if (v) await accion(() => (merma ? app.inventario.registrarMerma : app.inventario.devolverAProveedor).call(app.inventario, s.id, peso(v.g, 'los gramos'), v.motivo, newId()), 'Movimiento registrado.');
  }

  async function ubicar() {
    const v = await dialogoForm({ titulo: `Cambiar ubicación · ${s.codigo}`, campos: [{ nombre: 'u', etiqueta: 'Nueva ubicación', valor: s.ubicacion || '' }], textoOk: 'Mover' });
    if (v) await accion(() => app.inventario.cambiarUbicacion(s.id, v.u, newId()), 'Ubicación actualizada.');
  }

  async function descartar() {
    const v = await dialogoForm({ titulo: `Descartar bobina ${s.codigo}`, peligro: true, textoOk: 'Descartar',
      texto: [`Se da de baja el saldo restante (${g(s.saldoCache)}) y la bobina queda descartada. El historial se conserva.`],
      campos: [{ nombre: 'motivo', etiqueta: 'Motivo', obligatorio: true }] });
    if (v) await accion(() => app.inventario.descartar(s.id, v.motivo, newId()), 'Bobina descartada.');
  }

  async function revertir(m) {
    const v = await dialogoForm({ titulo: `Revertir movimiento #${m.secuencia}`, textoOk: 'Revertir',
      texto: [`${ETQ_TIPO[m.tipo] || m.tipo}: ${g(m.cantidad)}.`, 'Se agrega un movimiento inverso; el original no se borra.'],
      campos: [{ nombre: 'motivo', etiqueta: 'Motivo', obligatorio: true }] });
    if (v) await accion(() => app.inventario.revertirMovimiento(m.id, v.motivo, newId()), 'Movimiento revertido.');
  }

  const alertaG = await umbral(app);
  const alerta = nivelAlerta(s, alertaG);
  const revertidos = await app.inventario.idsRevertidos(id);
  const btn = (texto, fn, extra = {}) => h('button', { type: 'button', onclick: fn, disabled: ro || cerrada, ...extra }, texto);

  const movs = det.movimientos;
  const tablaMov = h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'movimientos de la bobina' },
    h('thead', null, h('tr', null, ['#', 'Fecha', 'Tipo', 'Cantidad', 'Saldo', 'Valor', 'Motivo', 'PC', ''].map((t, i) => h('th', { scope: 'col', class: [3, 4, 5].includes(i) ? 'num' : false }, t)))),
    h('tbody', null, movs.map((m) => h('tr', null,
      h('td', null, String(m.secuencia)), h('td', null, fechaHora(m.fecha)), h('td', null, ETQ_TIPO[m.tipo] || m.tipo),
      h('td', { class: `num ${m.cantidad < 0 ? 'neg' : m.cantidad > 0 ? 'pos' : ''}` }, `${m.cantidad > 0 ? '+' : ''}${g(m.cantidad)}`),
      h('td', { class: 'num' }, g(m.saldoResultante)), h('td', { class: 'num' }, m.valorCentavos ? formatARS(m.valorCentavos) : '—'),
      h('td', null, m.motivo || '', m.reversaDeId ? ' (reversión)' : '', revertidos.has(m.id) ? ' · revertido' : ''), h('td', null, m.createdBy || ''),
      h('td', null, (!ro && !cerrada && m.tipo !== 'reversion' && m.cantidad !== 0 && !revertidos.has(m.id)) ? h('button', { type: 'button', onclick: () => revertir(m) }, 'Revertir') : null))))));

  poner(cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'meta' }, `${s.codigo} · ${s.marca} · ${s.material} · ${s.color}`),
      h('div', { class: 'saldo-grande' }, g(s.saldoCache ?? 0)),
      h('p', null, h('span', { class: `estado ${CLS_ESTADO[s.estado]}` }, ETQ_ESTADO[s.estado]), ' ',
        alerta === 'casi_vacia' ? h('span', { class: 'estado aviso' }, 'Casi vacía') : null, ' ',
        h('span', { class: 'meta' }, `Valor: ${formatARS(valorMaterial(s.saldoCache ?? 0, s))} · Saldo = suma de movimientos (no se edita a mano)`)),
      h('div', { class: 'acciones' },
        btn('Registrar consumo', consumir, { class: 'primario' }), btn('Ajustar por pesaje', pesar), btn('Ajuste de inventario', ajustar),
        btn('Merma', () => salida('merma')), btn('Devolver a proveedor', () => salida('devolucion')),
        btn('Cambiar ubicación', ubicar), btn('Descartar', descartar, { class: 'peligro' }))),
    form,
    h('section', { class: 'tarjeta' }, h('h2', null, 'Movimientos'), h('p', { class: 'meta' }, 'El libro no se modifica: los errores se corrigen con una reversión.'), tablaMov));
}
