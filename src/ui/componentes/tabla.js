// Tabla con búsqueda, filtros, ordenamiento y paginación (requisito 6 del documento original).
// Accesible: encabezados ordenables con botones y aria-sort, controles con etiqueta, navegación por teclado.

import { h, poner } from '../dom.js';

const colador = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

/**
 * @param {object} o
 * @param {Array<{clave:string,titulo:string,valor?:(f)=>any,render?:(f)=>any,num?:boolean,sinOrden?:boolean}>} o.columnas
 * @param {object[]} o.filas
 * @param {(f)=>string} o.textoBusqueda texto sobre el que busca el cuadro de búsqueda
 * @param {Array<{clave:string,etiqueta:string,opciones:Array<[string,string]>,coincide:(f,valor:string)=>boolean}>} [o.filtros]
 * @param {number} [o.tamPagina]
 * @param {string} o.etiqueta nombre accesible de la tabla
 * @param {Node} [o.vacio] se muestra si no hay filas en absoluto
 * @param {string} [o.ordenInicial] clave de columna
 */
export function crearTabla({ columnas, filas, textoBusqueda, filtros = [], tamPagina = 10, etiqueta, vacio, ordenInicial }) {
  const estado = { texto: '', filtros: Object.fromEntries(filtros.map((f) => [f.clave, ''])), orden: ordenInicial || null, dir: 1, pagina: 0 };
  const cuerpo = h('tbody');
  const info = h('span', { class: 'meta', 'aria-live': 'polite' });
  const anterior = h('button', { type: 'button' }, 'Anterior');
  const siguiente = h('button', { type: 'button' }, 'Siguiente');
  const encabezados = new Map();

  function filtradas() {
    const q = estado.texto.trim().toLowerCase();
    let r = filas.filter((f) => (!q || textoBusqueda(f).toLowerCase().includes(q))
      && filtros.every((flt) => !estado.filtros[flt.clave] || flt.coincide(f, estado.filtros[flt.clave])));
    if (estado.orden) {
      const col = columnas.find((c) => c.clave === estado.orden);
      const val = col.valor || ((f) => f[col.clave]);
      r = [...r].sort((a, b) => {
        const x = val(a); const y = val(b);
        if (x === y) return 0;
        if (x === null || x === undefined || x === '') return 1;
        if (y === null || y === undefined || y === '') return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : colador.compare(String(x), String(y))) * estado.dir;
      });
    }
    return r;
  }

  function pintar() {
    const todas = filtradas();
    const paginas = Math.max(1, Math.ceil(todas.length / tamPagina));
    if (estado.pagina >= paginas) estado.pagina = paginas - 1;
    const ini = estado.pagina * tamPagina;
    const visibles = todas.slice(ini, ini + tamPagina);
    poner(cuerpo, visibles.length
      ? visibles.map((f) => h('tr', null, columnas.map((c) => h('td', { class: c.num ? 'num' : false }, c.render ? c.render(f) : String(f[c.clave] ?? '')))))
      : h('tr', null, h('td', { colspan: columnas.length, class: 'meta' }, 'Ningún resultado con estos filtros.')));
    for (const [clave, th] of encabezados) th.setAttribute('aria-sort', estado.orden === clave ? (estado.dir === 1 ? 'ascending' : 'descending') : 'none');
    info.textContent = todas.length ? `${ini + 1}–${ini + visibles.length} de ${todas.length}` : '0 resultados';
    anterior.disabled = estado.pagina === 0;
    siguiente.disabled = estado.pagina >= paginas - 1;
  }

  anterior.addEventListener('click', () => { estado.pagina--; pintar(); });
  siguiente.addEventListener('click', () => { estado.pagina++; pintar(); });

  const buscador = h('input', { type: 'search', 'aria-label': `Buscar en ${etiqueta}`, placeholder: 'Buscar…', oninput: (e) => { estado.texto = e.target.value; estado.pagina = 0; pintar(); } });
  const selectores = filtros.map((flt) => h('select', {
    'aria-label': flt.etiqueta, onchange: (e) => { estado.filtros[flt.clave] = e.target.value; estado.pagina = 0; pintar(); }
  }, h('option', { value: '' }, flt.etiqueta + ': todos'), flt.opciones.map(([v, t]) => h('option', { value: v }, t))));

  const cabecera = h('tr', null, columnas.map((c) => {
    const th = h('th', { scope: 'col', 'aria-sort': 'none', class: c.num ? 'num' : false });
    if (c.sinOrden) th.append(c.titulo);
    else th.append(h('button', { type: 'button', class: 'orden', onclick: () => {
      if (estado.orden === c.clave) estado.dir *= -1; else { estado.orden = c.clave; estado.dir = 1; }
      pintar();
    } }, c.titulo));
    encabezados.set(c.clave, th);
    return th;
  }));

  const el = filas.length === 0 && vacio ? vacio : h('div', { class: 'tabla-contenedor' },
    h('div', { class: 'tabla-herramientas' }, buscador, selectores),
    h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': etiqueta }, h('thead', null, cabecera), cuerpo)),
    h('div', { class: 'paginacion' }, info, h('span', { class: 'acciones' }, anterior, siguiente)));
  if (!(filas.length === 0 && vacio)) pintar();
  return el;
}
