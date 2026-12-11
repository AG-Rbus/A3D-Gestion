// Menú «Más» del celular: el resto de las secciones, la sesión y el modo de uso.

import { h, poner } from '../dom.js';
import { icono } from '../iconos.js';

export default async function mas(app, cont) {
  const trabajos = await app.trabajos.listar();
  const hace7 = Date.now() - 7 * 864e5;
  const fallas = trabajos.filter((t) => t.estado === 'cerrado' && (['fallido', 'parcial'].includes(t.resultado) || (t.piezasMalas ?? 0) > 0) && t.destino !== 'prueba' && Date.parse(t.fin || 0) > hace7).length;
  const caja = (href, ic, texto, extra = null) => h('a', { href }, icono(ic, { tam: 26 }), h('span', null, texto, extra));
  const rol = app.nube ? { dueno: 'Dueño', colaborador: 'Colaborador', lectura: 'Solo lectura' }[app.nube.rol] : null;
  poner(cont,
    h('nav', { class: 'mosaico', 'aria-label': 'Secciones' },
      caja('#/productos', 'producto', 'Productos'),
      caja('#/trabajos', 'trabajo', 'Trabajos', fallas ? h('span', { class: 'chico', style: 'color:var(--error)' }, ` · ${fallas} con falla`) : null),
      caja('#/maquinas', 'maquina', 'Máquinas'),
      caja('#/estadisticas', 'estadisticas', 'Estadísticas'),
      h('a', { href: '#/calculadora', id: 'mas-calculadora', style: 'grid-column:1/-1;flex-direction:row;align-items:center;min-height:0' }, icono('calculadora', { tam: 26 }),
        h('span', null, 'Calculadora', h('span', { class: 'chico suave', style: 'display:block;font-weight:400' }, 'Costo y precio de una impresión, sin registrar nada.')))),
    h('nav', { class: 'lista-enlaces', 'aria-label': 'Más opciones' },
      ...[['#/catalogo', 'Catálogo PDF'], ['#/clientes', 'Clientes'], ['#/pedidos', 'Lista de pedidos'], ['#/configuracion', 'Configuración'], ['#/importexport', 'Respaldos e importar'], ['#/simulador', 'Simular una venta']]
        .map(([href, t]) => h('a', { href }, t, h('span', { class: 'suave', 'aria-hidden': 'true' }, '›')))),
    app.nube ? h('div', { class: 'tarjeta', style: 'margin-top:16px' },
      h('div', { class: 'entre' }, h('span', { class: 'chico suave' }, `${app.nube.email} · ${rol}`),
        h('button', { type: 'button', id: 'cerrar-sesion-mas', onclick: () => app.cerrarSesion() }, 'Cerrar sesión'))) : null);
}
