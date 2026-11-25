// Simulador del circuito de venta: guía paso a paso que ejecuta el flujo real en una base temporal (no guarda nada).

import { h, poner, mensajeDeError } from '../dom.js';
import { crearSimulacion } from '../../services/simuladorService.js';
import { insignia, listaDisponibilidad } from '../componentes/disponibilidad.js';

let sim = null; // { s, actual, resultados[], foto }  (vive hasta reiniciar o recargar la página)

const cambiosEntre = (antes, despues) => despues.filter((f, i) => f.valor !== antes[i].valor).map((f) => ({ etiqueta: f.etiqueta, antes: antes.find((x) => x.clave === f.clave).valor, despues: f.valor }));

export default async function simulador(app, cont) {
  const avisoBase = h('section', { class: 'tarjeta sim-aviso', id: 'sim-aviso' },
    h('h2', null, 'Simulación: no se guarda nada'),
    h('p', null, 'Esta guía hace el recorrido completo de una venta con datos de ejemplo, en una base temporal que se descarta al reiniciar o recargar. Tus productos, stock, pedidos y cobros reales no se tocan ni se modifican.'));

  async function empezar(cantidad, precioPactado) { const s = await crearSimulacion({ cantidad, precioPactado }); sim = { s, actual: 0, resultados: [], foto: await s.foto(), error: null }; pintar(); }

  async function ejecutar() {
    const paso = sim.s.pasos[sim.actual];
    try {
      const antes = sim.foto;
      const r = await paso.ejecutar();
      const despues = await sim.s.foto();
      sim.resultados.push({ ...r, cambios: cambiosEntre(antes, despues) });
      sim.foto = despues; sim.actual += 1; sim.error = null;
    } catch (e) { sim.error = mensajeDeError(e); }
    pintar();
  }

  function pintar() {
    if (!sim) {
      const cant = h('input', { id: 'sim-cantidad', type: 'number', min: '1', max: '500', value: '20', inputmode: 'numeric' });
      const precio = h('input', { id: 'sim-precio', type: 'text', inputmode: 'decimal', placeholder: 'Vacío = calcular con margen del 50 %' });
      return poner(cont, avisoBase,
        h('section', { class: 'tarjeta' }, h('h2', null, 'Ejemplo: una venta de llaveros personalizados'),
          h('p', null, 'Vas a recorrer, en 10 pasos: cargar material, crear el producto y la receta, presupuestar, aceptar el pedido, cobrar una seña, producir, entregar y cobrar. En cada paso ves qué hace el sistema, cómo cambia el inventario y en qué pantalla real se hace.'),
          h('div', { class: 'campo' }, h('label', { for: 'sim-cantidad' }, 'Cantidad de llaveros del pedido'), cant),
          h('div', { class: 'campo' }, h('label', { for: 'sim-precio' }, 'Precio pactado por unidad ($, opcional)'), precio, h('p', { class: 'meta' }, 'Si ya acordaste un precio con el cliente (por ejemplo 900), el presupuesto lo usa tal cual y vas a ver en el último paso cuánto te queda de ganancia.')),
          h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', id: 'sim-empezar', onclick: () => empezar(cant.value, precio.value) }, 'Empezar la simulación'))));
    }
    const { s } = sim; const total = s.pasos.length; const fin = sim.actual >= total;
    const lista = h('ol', { class: 'sim-pasos', 'aria-label': 'Pasos de la simulación' }, s.pasos.map((p, i) =>
      h('li', { 'aria-current': i === sim.actual && !fin ? 'step' : false }, h('span', null, i < sim.actual ? '✔' : i === sim.actual && !fin ? '▶' : `${i + 1}.`), h('span', null, p.titulo))));

    const hechos = sim.resultados.map((r, i) => h('details', { class: 'tarjeta sim-hecho', open: i === sim.resultados.length - 1 },
      h('summary', null, h('strong', null, `Paso ${i + 1}: ${s.pasos[i].titulo}`)),
      h('ul', null, r.notas.map((n) => h('li', null, n))),
      r.disponibilidad ? h('div', { class: 'sim-disp' }, h('p', null, h('strong', null, 'Indicador de disponibilidad: '), insignia(r.disponibilidad.estado)), listaDisponibilidad(r.disponibilidad)) : null,
      r.cambios.length ? h('div', null, h('p', { class: 'meta' }, 'Qué cambió en el taller:'), h('ul', { class: 'sim-cambio' }, r.cambios.map((c) => h('li', null, `${c.etiqueta}: `, h('span', { class: 'antes' }, c.antes), ' → ', h('strong', null, c.despues))))) : h('p', { class: 'meta' }, 'Sin cambios en inventario ni en la venta.'),
      h('p', { class: 'meta' }, 'En el sistema real: ', h('a', { href: s.pasos[i].donde.ruta }, s.pasos[i].donde.texto))));

    let actual = null;
    if (!fin) {
      const p = s.pasos[sim.actual];
      actual = h('section', { class: 'tarjeta', id: 'sim-paso' }, h('h2', null, `Paso ${sim.actual + 1} de ${total}: ${p.titulo}`),
        p.explica.map((t) => h('p', null, t)),
        h('p', { class: 'meta' }, 'Dónde se hace en el sistema real: ', h('a', { href: p.donde.ruta }, p.donde.texto)),
        sim.error ? h('p', { class: 'lista-errores' }, sim.error) : null,
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', id: 'sim-ejecutar', onclick: ejecutar }, sim.actual === 0 ? 'Hacer este paso' : 'Hacer este paso')));
    } else {
      actual = h('section', { class: 'tarjeta', id: 'sim-fin' }, h('h2', null, 'Listo: así se recorre una venta completa'),
        h('p', null, 'Podés repetirla con otra cantidad. Cuando quieras hacerlo de verdad, seguí el mismo orden con tus datos: Inventario → Productos y Recetas → Presupuestos → Pedidos → Trabajos.'),
        h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'sim-reiniciar', onclick: () => { sim = null; pintar(); } }, 'Empezar otra simulación'), h('a', { class: 'boton primario', href: '#/inicio' }, 'Volver al inicio')));
    }

    const grupos = [...new Set(sim.foto.map((f) => f.grupo))];
    const estado = h('section', { class: 'tarjeta', id: 'sim-estado' }, h('h2', null, 'Estado del taller (simulado)'),
      h('table', { class: 'tabla sim-estado' }, h('caption', { class: 'meta' }, 'Valores actuales de la base temporal'),
        h('tbody', null, grupos.map((g) => [h('tr', null, h('th', { colspan: 2, scope: 'colgroup' }, g)), ...sim.foto.filter((f) => f.grupo === g).map((f) => h('tr', null, h('td', null, f.etiqueta), h('td', null, f.valor)))]))));

    poner(cont, avisoBase, h('p', { class: 'meta', id: 'sim-progreso' }, `Simulando ${s.cantidad} llaveros${s.precioPactado ? ` a $${s.precioPactado} c/u (precio pactado)` : ''} · ${Math.min(sim.actual, total)} de ${total} pasos hechos`), lista, ...hechos, actual, estado,
      sim.actual > 0 && !fin ? h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => { sim = null; pintar(); } }, 'Reiniciar simulación')) : null);
  }
  pintar();
}
