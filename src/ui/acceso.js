// Pantalla de acceso del modo nube: inicio de sesión, verificación del permiso y, si el sistema es nuevo, alta del dueño.

import { h, poner } from './dom.js';
import { logoA3D } from './iconos.js';
import { SupabaseTransport } from '../repositories/remoto/supabaseTransport.js';

/** Devuelve { transporte, perfil } cuando hay una sesión válida con permiso; mientras tanto muestra la pantalla de acceso. */
export async function acceder(config, contenedor) {
  const transporte = new SupabaseTransport({ url: config.supabaseUrl, anonKey: config.supabaseAnonKey }, { almacen: window.localStorage });
  contenedor.hidden = false;

  async function perfilDe() {
    let perfil = await transporte.rpc('mi_perfil');
    if (!perfil) {
      try { perfil = await transporte.rpc('reclamar_dueno'); } catch (e) { if (e.codigo !== 'YA_HAY_DUENO') throw e; }
    }
    return perfil;
  }

  return new Promise((resolver) => {
    const mensaje = h('p', { class: 'lista-errores', role: 'alert', id: 'acceso-error' });
    const email = h('input', { id: 'acceso-email', type: 'email', autocomplete: 'username', required: true, value: transporte.email || '' });
    const clave = h('input', { id: 'acceso-clave', type: 'password', autocomplete: 'current-password', required: true });
    const boton = h('button', { type: 'submit', class: 'primario', id: 'acceso-entrar' }, 'Entrar');

    async function terminar() {
      try {
        const perfil = await perfilDe();
        if (!perfil) {
          poner(mensaje, 'Tu usuario todavía no tiene acceso al sistema. Pedile al dueño que te lo habilite y volvé a entrar.');
          await transporte.cerrarSesion(); formulario(); return;
        }
        contenedor.hidden = true;
        resolver({ transporte, perfil: { email: perfil.email, rol: perfil.rol } });
      } catch (e) {
        poner(mensaje, e.message);
        if (e.estado === 401) { await transporte.cerrarSesion().catch(() => {}); formulario(); } else reintento();
      }
    }
    function reintento() {
      poner(contenedor, h('div', { class: 'acceso-caja' }, h('div', { class: 'fila' }, logoA3D(), h('h1', { style: 'margin:0' }, 'A3D')), mensaje,
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', onclick: () => { poner(mensaje, ''); terminar(); } }, 'Reintentar'),
          h('button', { type: 'button', onclick: async () => { await transporte.cerrarSesion(); formulario(); } }, 'Cambiar de usuario'))));
    }
    function formulario() {
      poner(contenedor, h('form', { class: 'acceso-caja', novalidate: true, onsubmit: async (ev) => {
        ev.preventDefault(); boton.disabled = true; poner(mensaje, '');
        try { await transporte.iniciarSesion(email.value, clave.value); clave.value = ''; await terminar(); } catch (e) { poner(mensaje, e.message); }
        boton.disabled = false;
      } },
      h('div', { class: 'fila' }, logoA3D(), h('h1', { style: 'margin:0' }, 'A3D')), h('p', { class: 'meta' }, 'Iniciá sesión para entrar al sistema.'),
      h('div', { class: 'campo' }, h('label', { for: 'acceso-email' }, 'Correo'), email),
      h('div', { class: 'campo' }, h('label', { for: 'acceso-clave' }, 'Contraseña'), clave),
      mensaje, h('div', { class: 'acciones' }, boton)));
      email.focus();
    }
    if (transporte.haySesion()) { poner(contenedor, h('div', { class: 'acceso-caja', role: 'status' }, 'Entrando…')); terminar(); } else formulario();
  });
}
