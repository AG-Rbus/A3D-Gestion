// Punto de entrada: arma el menú, el router por hash y el aviso de sincronización.

import { modoGuardado, aplicarModo, selectorModo } from './modo.js';
import { createApp } from './app.js';
import { RUTAS } from './routes.js';
import { h, vaciar, poner, agregar } from './dom.js';
import { MODOS } from '../services/syncService.js';
import { acceder } from './acceso.js';
import { icono, logoA3D } from './iconos.js';

let limpiar = null;
let versionPantalla = 0;

function partesRuta() {
  return (location.hash.replace(/^#\/?/, '') || 'inicio').split('?')[0].split('/').filter(Boolean);
}

function rutaActual() {
  const [id] = partesRuta();
  return RUTAS.find((r) => r.id === id) || RUTAS[0];
}

function pintarMenu() {
  const ruta = rutaActual();
  const partes = partesRuta();
  // Pestaña activa abajo: la propia, o la de la sección de la que depende (Productos → Más).
  const activa = ruta.inferior ? ruta.id : (ruta.padre && RUTAS.find((r) => r.id === ruta.padre)?.inferior ? ruta.padre : 'mas');
  const menu = document.getElementById('menu');
  const grupos = [...new Set(RUTAS.map((r) => r.grupo).filter(Boolean))];
  poner(menu, ...grupos.map((g) => [h('div', { class: 'grupo' }, g),
    ...RUTAS.filter((r) => r.grupo === g).map((r) => h('a', { href: `#/${r.id}`, 'aria-current': r.id === ruta.id || r.id === activa ? 'page' : false }, r.titulo))]));
  poner(document.getElementById('nav-inferior'), ...RUTAS.filter((r) => r.inferior).map((r) => h('a', {
    href: `#/${r.id}`, class: r.inferior.central ? 'mas-central' : null, 'aria-current': r.id === activa ? 'page' : false,
    'aria-label': r.inferior.central ? r.inferior.texto : null
  }, icono(r.inferior.icono, { tam: r.inferior.central ? 28 : 24, grosor: r.inferior.central ? 2.6 : 2 }), r.inferior.central ? null : r.inferior.texto)));
  // Volver: dentro de una ficha vuelve a la lista; en una sección secundaria, a su sección padre.
  const volver = document.getElementById('btn-volver');
  const destino = ruta.id === 'pedidos' ? '#/inicio' : partes.length > 1 ? `#/${ruta.id}` : (ruta.padre ? `#/${ruta.padre}` : null);
  volver.hidden = !destino;
  if (destino) volver.href = destino;
}

function pintarAviso(app) {
  const st = app.sync.status();
  const cont = document.getElementById('aviso-sync');
  vaciar(cont);
  const ir = h('a', { href: '#/importexport' }, 'Ver detalle');
  let b = null;
  if (st.modo === MODOS.SOLO_LECTURA) {
    b = h('div', { class: 'banner aviso' }, h('span', { class: 'texto' }, `Solo lectura: ${st.holder ? `"${st.holder.deviceName}"` : 'otra PC'} tiene el control de edición.`), ir);
  } else if (st.modo === 'nube_lectura') {
    b = h('div', { class: 'banner aviso' }, h('span', { class: 'texto' }, 'Tu usuario es de solo lectura: podés mirar todo pero no modificar datos.'));
  } else if (st.modo === 'nube_error') {
    b = h('div', { class: 'banner error' }, h('span', { class: 'texto' }, st.error));
  } else if (st.modo === MODOS.DECISION) {
    b = h('div', { class: 'banner error' }, h('span', { class: 'texto' }, 'La carpeta y esta PC tienen datos distintos. Hace falta que decidas cuáles conservar.'), ir);
  } else if (st.modo === MODOS.ERROR) {
    b = h('div', { class: 'banner error' }, h('span', { class: 'texto' }, `Problema con la carpeta: ${st.error}`), ir);
  } else if (app.permisoPendiente && st.modo === MODOS.SIN_CARPETA) {
    b = h('div', { class: 'banner aviso' }, h('span', { class: 'texto' }, 'Chrome pide reautorizar la carpeta de OneDrive. Mientras tanto los cambios quedan solo en esta PC.'), ir);
  } else if (st.error) {
    b = h('div', { class: 'banner error' }, h('span', { class: 'texto' }, st.error), ir);
  } else if (st.advertencias.length) {
    b = h('div', { class: 'banner aviso' }, h('span', { class: 'texto' }, st.advertencias[0]), ir);
  }
  if (b) cont.append(b);
}

async function mostrar(app) {
  if (limpiar) { try { limpiar(); } catch { /* nada */ } limpiar = null; }
  const ruta = rutaActual();
  pintarMenu();
  document.getElementById('lateral').classList.remove('abierto');
  document.getElementById('btn-menu').setAttribute('aria-expanded', 'false');
  const titulo = document.getElementById('titulo-pagina');
  titulo.textContent = ruta.titulo;
  document.title = `${ruta.titulo} · A3D`;
  const cont = document.getElementById('contenido');
  // Cada pantalla se arma en un contenedor aparte y solo se muestra si sigue siendo la actual:
  // evita que una pantalla lenta pise a otra abierta después al navegar rápido.
  const mia = ++versionPantalla;
  const nuevo = h('div');
  try {
    const r = await ruta.pagina(app, nuevo, { partes: partesRuta().slice(1) });
    if (mia !== versionPantalla) { if (typeof r === 'function') { try { r(); } catch { /* nada */ } } return; }
    poner(cont, nuevo);
    if (typeof r === 'function') limpiar = r;
  } catch (e) {
    console.error(e);
    if (mia !== versionPantalla) return;
    poner(cont, h('div', { class: 'tarjeta' }, h('p', { class: 'lista-errores' }, `No se pudo mostrar la pantalla: ${e.message}`)));
  }
}

async function iniciar() {
  const arranque = document.getElementById('arranque');
  let app;
  try {
    const cfg = window.CONFIG_3DG || {};
    const nube = cfg.supabaseUrl && cfg.supabaseAnonKey ? await acceder(cfg, document.getElementById('acceso')) : null;
    arranque.hidden = false;
    app = await createApp({ nube });
  } catch (e) {
    console.error(e);
    arranque.textContent = `No se pudo iniciar la aplicación: ${e.message}`;
    arranque.className = 'arranque lista-errores';
    return;
  }
  window.__app = app; // útil para depuración y pruebas
  const cfg = await app.settings.get();
  document.getElementById('marca-nombre').textContent = cfg.negocio.nombre || 'A3D';
  document.getElementById('marca').prepend(logoA3D());
  document.querySelector('.barra').prepend(logoA3D());
  document.getElementById('btn-volver').append(icono('volver', { tam: 20 }));
  arranque.hidden = true;
  document.getElementById('app').hidden = false;

  if (app.nube) {
    const sesion = h('div', { class: 'sesion' }, h('span', { class: 'meta' }, `${app.nube.email} · ${{ dueno: 'Dueño', colaborador: 'Colaborador', lectura: 'Solo lectura' }[app.nube.rol]}`),
      h('button', { type: 'button', id: 'cerrar-sesion', onclick: () => app.cerrarSesion() }, 'Cerrar sesión'));
    document.getElementById('lateral').append(sesion);
  }
  document.getElementById('btn-menu').addEventListener('click', () => {
    const lat = document.getElementById('lateral');
    const abierto = lat.classList.toggle('abierto');
    document.getElementById('btn-menu').setAttribute('aria-expanded', String(abierto));
  });
  { const modo = modoGuardado(app.nube?.rol); aplicarModo(modo); document.getElementById('lateral').append(selectorModo(modo)); }
  // Nube: si otro dispositivo cambia datos, la pantalla abierta se actualiza sola, salvo que estés escribiendo o haya un diálogo abierto.
  let sucio = false; let refresco = null;
  for (const ev of ['input', 'change']) document.getElementById('contenido').addEventListener(ev, () => { sucio = true; }, true);
  app.store.onChange?.((ev) => {
    if (!ev.remoto) return;
    clearTimeout(refresco);
    refresco = setTimeout(() => { if (!sucio && !['importexport', 'simulador', 'consumo'].includes(rutaActual().id) && !document.querySelector('dialog[open]')) mostrar(app); }, 400);
  });
  window.addEventListener('hashchange', () => { sucio = false; mostrar(app); document.getElementById('titulo-pagina').focus(); });
  app.sync.onChange(() => pintarAviso(app));
  pintarAviso(app);
  await mostrar(app);
}

// Instalable en el celular (solo por https o localhost; con file:// no se registra).
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

iniciar();
