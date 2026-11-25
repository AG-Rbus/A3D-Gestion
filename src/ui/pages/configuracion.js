import { h, vaciar, poner, agregar, toast, mensajeDeError } from '../dom.js';
import { parseAmountToCents, centsToInputString } from '../../domain/money.js';
import { MEDIOS_REDONDEO } from '../../config/defaults.js';
import { missingRates } from '../../domain/settingsRules.js';
import { ReadOnlyError } from '../../domain/errors.js';
import { imagen } from '../imagenes.js';
import { tarjetaUsuarios } from './usuariosNube.js';
import { procesarImagen } from '../../infra/images.js';

const PASOS_REDONDEO = [
  [1, 'Sin redondeo adicional (centavos)'],
  [100, 'Al peso'],
  [500, 'A 5 pesos'],
  [1000, 'A 10 pesos'],
  [5000, 'A 50 pesos'],
  [10000, 'A 100 pesos']
];

function getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); }
function setPath(o, p, v) {
  const ks = p.split('.');
  const ultimo = ks.pop();
  const dest = ks.reduce((a, k) => a[k], o);
  dest[ultimo] = v;
}

function parseNumero(txt, etiqueta) {
  const t = String(txt).trim().replace(',', '.');
  if (t === '') throw new Error(`"${etiqueta}" está vacío.`);
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`"${etiqueta}" no es un número válido.`);
  return n;
}

// Descripción declarativa de la pantalla. tipo: text | email | tel | money | pct | int | bool | select | lines | textarea
const SECCIONES = [
  { titulo: 'Datos del emprendimiento', campos: [
    { path: 'negocio.nombre', etiqueta: 'Nombre del emprendimiento', tipo: 'text' },
    { path: 'negocio.telefono', etiqueta: 'Teléfono', tipo: 'tel' },
    { path: 'negocio.email', etiqueta: 'Correo electrónico', tipo: 'email' },
    { path: 'negocio.web', etiqueta: 'Sitio web o redes', tipo: 'text' },
    { path: 'negocio.direccion', etiqueta: 'Dirección', tipo: 'text', ancho: true },
    { path: 'negocio.textoPie', etiqueta: 'Texto al pie de los documentos', tipo: 'textarea', ancho: true, ayuda: 'Aparece en presupuestos y catálogos. El logotipo se carga en su propia sección, arriba.' }
  ] },
  { titulo: 'Tarifas de costo', campos: [
    { path: 'tarifas.kwhCentavos', etiqueta: 'Tarifa eléctrica por kWh ($)', tipo: 'money', ayuda: 'Se usa para el costo de electricidad (potencia × horas × tarifa).' },
    { path: 'tarifas.manoObraHoraCentavos', etiqueta: 'Mano de obra por hora ($)', tipo: 'money' },
    { path: 'tarifas.mermaPct', etiqueta: 'Merma operativa por defecto (%)', tipo: 'pct', ayuda: 'Porcentaje sobre filamento y soportes. No incluye fallas.' }
  ] },
  { titulo: 'Precios y márgenes', campos: [
    { path: 'precios.metodoPredeterminado', etiqueta: 'Método de precio por defecto', tipo: 'select', opciones: [['margen', 'Margen sobre el precio'], ['recargo', 'Recargo sobre el costo'], ['manual', 'Precio manual']] },
    { path: 'precios.margenObjetivoPct', etiqueta: 'Margen objetivo (%)', tipo: 'pct', ayuda: 'Precio = costo ÷ (1 − margen). Debe ser menor que 100 %.' },
    { path: 'precios.recargoPct', etiqueta: 'Recargo (%)', tipo: 'pct', ayuda: 'Precio = costo × (1 + recargo).' },
    { path: 'precios.ultimaPlacaCompleta', etiqueta: 'Costear completa la última placa parcial', tipo: 'bool' },
    { path: 'precios.provisionFallasActiva', etiqueta: 'Incluir provisión por fallas en presupuestos', tipo: 'bool' },
    { path: 'precios.provisionFallasPct', etiqueta: 'Provisión por fallas (% del filamento)', tipo: 'pct' },
    { path: 'redondeo.modo', etiqueta: 'Redondeo del precio final', tipo: 'select', opciones: MEDIOS_REDONDEO.map((m) => [m.valor, m.etiqueta]) },
    { path: 'redondeo.pasoCentavos', etiqueta: 'Múltiplo de redondeo', tipo: 'select-paso' }
  ] },
  { titulo: 'Impuestos', campos: [
    { path: 'impuestos.ivaActivo', etiqueta: 'Discriminar IVA en presupuestos', tipo: 'bool', ayuda: 'Desactivado por defecto. Se calcula una sola vez sobre el neto ya descontado.' },
    { path: 'impuestos.ivaPct', etiqueta: 'IVA (%)', tipo: 'pct' }
  ] },
  { titulo: 'Presupuestos', campos: [
    { path: 'presupuestos.vigenciaDias', etiqueta: 'Vigencia (días)', tipo: 'int' },
    { path: 'presupuestos.anticipoActivo', etiqueta: 'Solicitar anticipo', tipo: 'bool' },
    { path: 'presupuestos.anticipoPct', etiqueta: 'Anticipo (%)', tipo: 'pct' },
    { path: 'presupuestos.condicionesPago', etiqueta: 'Condiciones de pago', tipo: 'textarea', ancho: true }
  ] },
  { titulo: 'Numeración', campos: ['presupuesto', 'pedido', 'trabajo', 'producto', 'bobina'].flatMap((t) => [
    { path: `numeracion.${t}.prefijo`, etiqueta: `Prefijo de ${t}s`, tipo: 'text' },
    { path: `numeracion.${t}.digitos`, etiqueta: `Dígitos de ${t}s`, tipo: 'int' }
  ]) },
  { titulo: 'Medios de pago', campos: [
    { path: 'mediosPago', etiqueta: 'Medios de pago (uno por línea)', tipo: 'lines', ancho: true }
  ] },
  { titulo: 'Inventario y alertas', campos: [
    { path: 'inventario.alertaBobinaGramos', etiqueta: 'Avisar cuando una bobina tenga menos de (g)', tipo: 'int', ayuda: '0 = sin alerta.' }
  ] },
  { titulo: 'Producción', campos: [
    { path: 'produccion.maquinaPredeterminadaId', etiqueta: 'Impresora predeterminada', tipo: 'maquina', ayuda: 'Se propone sola al registrar consumos.' },
    { path: 'produccion.purgaPorColorG', etiqueta: 'Soportes y purga estándar por color (g)', tipo: 'int', ayuda: 'Se propone en cada color de una receta multicolor; podés corregirlo por receta. 0 = sin valor propuesto.' }
  ] },
  { titulo: 'Respaldos automáticos', campos: [
    { path: 'respaldos.retencion', etiqueta: 'Cantidad de respaldos automáticos a conservar', tipo: 'int' },
    { path: 'respaldos.intervaloMinutos', etiqueta: 'Intervalo mínimo entre respaldos (min)', tipo: 'int' },
    { path: 'respaldos.recordatorioDias', etiqueta: 'Recordar exportar un respaldo manual cada (días)', tipo: 'int' }
  ] }
];

export default async function configuracion(app, cont) {
  const actual = await app.settings.get();
  const maquinasCfg = (await app.maquinas.listar().catch(() => [])).filter((m) => m.estado !== 'baja');
  const inputs = new Map();
  const errores = h('div', { 'aria-live': 'assertive' });
  const soloLectura = !app.sync.canEdit();

  function crearCampo(c) {
    const valor = getPath(actual, c.path);
    const id = `cfg-${c.path.replace(/\./g, '-')}`;
    let control;
    switch (c.tipo) {
      case 'bool':
        control = h('input', { type: 'checkbox', id, checked: !!valor });
        break;
      case 'select':
        control = h('select', { id }, c.opciones.map(([v, e]) => h('option', { value: v, selected: v === valor }, e)));
        break;
      case 'maquina':
        control = h('select', { id }, h('option', { value: '' }, '— ninguna —'), ...maquinasCfg.map((m) => h('option', { value: m.id, selected: m.id === valor }, `${m.codigo} · ${m.nombre}`)));
        break;
      case 'select-paso': {
        const opciones = PASOS_REDONDEO.some(([v]) => v === valor) ? PASOS_REDONDEO : [...PASOS_REDONDEO, [valor, `${valor} centavos (personalizado)`]];
        control = h('select', { id }, opciones.map(([v, e]) => h('option', { value: String(v), selected: v === valor }, e)));
        break;
      }
      case 'textarea':
        control = h('textarea', { id, value: valor ?? '' });
        break;
      case 'lines':
        control = h('textarea', { id, value: (valor || []).join('\n') });
        break;
      case 'money':
        control = h('input', { type: 'text', inputmode: 'decimal', id, value: centsToInputString(valor ?? 0) });
        break;
      case 'pct':
      case 'int':
        control = h('input', { type: 'text', inputmode: 'decimal', id, value: String(valor ?? 0).replace('.', ',') });
        break;
      default:
        control = h('input', { type: c.tipo, id, value: valor ?? '' });
    }
    if (soloLectura) control.disabled = true;
    inputs.set(c.path, { control, campo: c });
    if (c.tipo === 'bool') {
      return h('div', { class: `campo${c.ancho ? ' ancho' : ''}` },
        h('label', { class: 'casilla', for: id }, control, c.etiqueta),
        c.ayuda ? h('span', { class: 'ayuda' }, c.ayuda) : null);
    }
    return h('div', { class: `campo${c.ancho ? ' ancho' : ''}` },
      h('label', { for: id }, c.etiqueta), control,
      c.ayuda ? h('span', { class: 'ayuda' }, c.ayuda) : null);
  }

  function leer() {
    const nueva = structuredClone(actual);
    const problemas = [];
    for (const [path, { control, campo }] of inputs) {
      try {
        let v;
        switch (campo.tipo) {
          case 'bool': v = control.checked; break;
          case 'money': v = parseAmountToCents(control.value); break;
          case 'pct': v = parseNumero(control.value, campo.etiqueta); break;
          case 'int': {
            v = parseNumero(control.value, campo.etiqueta);
            if (!Number.isInteger(v)) throw new Error(`"${campo.etiqueta}" debe ser un número entero.`);
            break;
          }
          case 'select-paso': v = Number(control.value); break;
          case 'lines': v = control.value.split('\n').map((s) => s.trim()).filter(Boolean); break;
          default: v = control.value;
        }
        setPath(nueva, path, v);
      } catch (e) {
        control.setAttribute('aria-invalid', 'true');
        problemas.push(e.message.includes(campo.etiqueta) ? e.message : `${campo.etiqueta}: ${e.message}`);
      }
    }
    return { nueva, problemas };
  }

  function mostrarErrores(lista) {
    vaciar(errores);
    if (lista.length) agregar(errores, h('ul', { class: 'lista-errores' }, lista.map((p) => h('li', null, p))));
  }

  async function guardar(ev) {
    ev.preventDefault();
    for (const { control } of inputs.values()) control.removeAttribute('aria-invalid');
    const { nueva, problemas } = leer();
    if (problemas.length) { mostrarErrores(problemas); return; }
    try {
      app.sync.assertCanEdit();
      await app.settings.save(nueva);
      mostrarErrores([]);
      toast('Configuración guardada. Se aplica a los cálculos nuevos; no cambia presupuestos ni pedidos ya emitidos.', 'ok');
      document.getElementById('marca-nombre').textContent = nueva.negocio.nombre || 'Mi Taller 3D';
      await configuracion(app, cont);
    } catch (e) {
      if (e instanceof ReadOnlyError) mostrarErrores([e.message]);
      else mostrarErrores(e.detalle && Array.isArray(e.detalle) ? e.detalle : [mensajeDeError(e)]);
    }
  }

  function tarjetaLogo() {
    const entrada = h('input', { type: 'file', id: 'subir-logo', accept: 'image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif', disabled: soloLectura });
    entrada.addEventListener('change', async () => {
      const f = entrada.files[0];
      if (!f) return;
      try {
        const p = await procesarImagen(f, { max: 800 });
        await app.escribir(() => app.imagenes.guardarLogo({ bytes: p.bytes, mime: p.mime }));
        toast('Logotipo guardado.', 'ok');
        await configuracion(app, cont);
      } catch (e) { toast(mensajeDeError(e), 'error'); }
    });
    return h('section', { class: 'tarjeta' }, h('h2', null, 'Logotipo'),
      actual.negocio.logoHash ? imagen(app, actual.negocio.logoHash, { alt: 'Logotipo del emprendimiento', clase: 'logo-vista' }) : h('p', { class: 'meta' }, 'Todavía no cargaste un logotipo. Se usará en presupuestos y catálogos.'),
      h('div', { class: 'campo' }, h('label', { for: 'subir-logo' }, actual.negocio.logoHash ? 'Reemplazar logotipo' : 'Cargar logotipo'), entrada, h('span', { class: 'ayuda' }, 'Se reduce a 800 px como máximo y conserva la transparencia.')),
      actual.negocio.logoHash ? h('div', { class: 'acciones' }, h('button', { type: 'button', disabled: soloLectura, onclick: async () => {
        try { await app.escribir(() => app.imagenes.quitarLogo()); await configuracion(app, cont); } catch (e) { toast(mensajeDeError(e), 'error'); }
      } }, 'Quitar logotipo')) : null);
  }

  const faltan = missingRates(actual);
  const usuarios = app.nube && app.sync.esDueno() ? await tarjetaUsuarios(app) : null;
  poner(cont, 
    soloLectura ? h('div', { class: 'tarjeta' }, h('p', { class: 'estado aviso' }, app.nube ? 'Tu usuario es de solo lectura. Los campos están bloqueados.' : 'Modo solo lectura: otra PC tiene el control de edición. Los campos están bloqueados.')) : null,
    faltan.length ? h('div', { class: 'tarjeta' }, h('p', null, h('strong', null, 'Valores sin definir: '), faltan.join(', '), '. Los cálculos los tomarán como cero hasta que los completes. No se asume ninguna tarifa.')) : null,
    tarjetaLogo(),
    usuarios,
    h('form', { onsubmit: guardar, novalidate: true },
      SECCIONES.map((s) => h('section', { class: 'tarjeta' }, h('h2', null, s.titulo), h('div', { class: 'rejilla' }, s.campos.map(crearCampo)))),
      errores,
      h('div', { class: 'acciones' }, h('button', { type: 'submit', class: 'primario', disabled: soloLectura }, 'Guardar configuración'))));
}
