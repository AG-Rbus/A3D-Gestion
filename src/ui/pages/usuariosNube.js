// Gestión de usuarios del modo nube (solo para el dueño): quién entra y con qué permiso.
import { h, poner, toast, confirmar, mensajeDeError } from '../dom.js';

const ROLES = [['dueno', 'Dueño (todo, incluye usuarios y restaurar)'], ['colaborador', 'Colaborador (carga y edita)'], ['lectura', 'Solo lectura (consulta)']];
const ETQ = Object.fromEntries(ROLES.map(([k, t]) => [k, t.split(' (')[0]]));

export async function tarjetaUsuarios(app) {
  const t = app.nube.transporte;
  const cont = h('section', { class: 'tarjeta', id: 'usuarios-nube' });
  const email = h('input', { id: 'usr-email', type: 'email', autocomplete: 'off' });
  const rol = h('select', { id: 'usr-rol' }, ROLES.map(([v, tx]) => h('option', { value: v, selected: v === 'colaborador' }, tx)));

  async function pintar() {
    let lista = [];
    try { lista = await t.rpc('listar_usuarios'); } catch (e) { return poner(cont, h('h2', null, 'Usuarios y permisos'), h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
    async function cambiar(u, nuevo) {
      try { await t.rpc('asignar_rol', { p_email: u.email, p_rol: nuevo }); toast('Permiso actualizado.', 'ok'); } catch (e) { toast(mensajeDeError(e), 'error'); }
      pintar();
    }
    async function quitar(u) {
      if (!(await confirmar({ titulo: 'Quitar acceso', mensaje: `${u.email} ya no podrá entrar al sistema. Sus cambios anteriores se conservan.`, textoOk: 'Quitar acceso', peligro: true }))) return;
      try { await t.rpc('quitar_usuario', { p_email: u.email }); toast('Acceso quitado.', 'ok'); } catch (e) { toast(mensajeDeError(e), 'error'); }
      pintar();
    }
    poner(cont, h('h2', null, 'Usuarios y permisos'),
      h('p', { class: 'meta' }, 'Para sumar a alguien: primero creá su usuario en Supabase (Authentication › Users, con correo y contraseña) y después dale permiso acá con el mismo correo.'),
      h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'usuarios' },
        h('thead', null, h('tr', null, ['Correo', 'Permiso', ''].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', null, lista.map((u) => h('tr', null, h('td', null, u.email),
          h('td', null, h('select', { 'aria-label': `Permiso de ${u.email}`, onchange: (ev) => cambiar(u, ev.target.value) }, ROLES.map(([v]) => h('option', { value: v, selected: v === u.rol }, ETQ[v])))),
          h('td', null, u.email === app.nube.email ? h('span', { class: 'meta' }, 'Vos') : h('button', { type: 'button', onclick: () => quitar(u) }, 'Quitar acceso'))))))),
      h('form', { class: 'rejilla', novalidate: true, onsubmit: async (ev) => {
        ev.preventDefault();
        try { await t.rpc('asignar_rol', { p_email: email.value, p_rol: rol.value }); email.value = ''; toast('Usuario habilitado.', 'ok'); } catch (e) { toast(mensajeDeError(e), 'error'); }
        pintar();
      } },
      h('div', { class: 'campo' }, h('label', { for: 'usr-email' }, 'Correo del usuario'), email),
      h('div', { class: 'campo' }, h('label', { for: 'usr-rol' }, 'Permiso'), rol),
      h('div', { class: 'acciones' }, h('button', { type: 'submit' }, 'Dar acceso'))));
  }
  await pintar();
  return cont;
}
