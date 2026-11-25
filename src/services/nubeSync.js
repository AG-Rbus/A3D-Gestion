// Sincronización en modo nube: la base de datos del servidor es la única fuente de verdad y todos los dispositivos
// la comparten. Reemplaza a SyncService (carpeta de OneDrive) con la misma interfaz que usa la pantalla.

export const MODOS_NUBE = Object.freeze({ EDICION: 'nube', SOLO_LECTURA: 'nube_lectura', ERROR: 'nube_error' });
import { ReadOnlyError } from '../domain/errors.js';

export class NubeSync {
  /** @param {object} p  { store: ApiStore, transporte, perfil: {email, rol} } */
  constructor({ store, transporte, perfil }) {
    this.store = store; this.t = transporte; this.perfil = perfil;
    this.listeners = new Set();
    this.error = null;
    this.ultimaActualizacion = Date.now();
    store.onChange(() => { this.ultimaActualizacion = Date.now(); this.#emit(); });
    this.vigilante = setInterval(() => {
      const err = store.ultimoError ? 'Sin conexión con el servidor: se reintenta solo. Mientras tanto no se guardan cambios.' : null;
      if (err !== this.error) { this.error = err; this.#emit(); }
    }, 3000);
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #emit() { for (const l of [...this.listeners]) { try { l(this.status()); } catch (e) { console.error(e); } } }

  get nube() { return true; }
  canEdit() { return this.perfil.rol === 'dueno' || this.perfil.rol === 'colaborador'; }
  assertCanEdit() { if (!this.canEdit()) throw new ReadOnlyError('Tu usuario es de solo lectura: no puede modificar datos.'); }
  esDueno() { return this.perfil.rol === 'dueno'; }

  status() {
    return {
      modo: this.error ? MODOS_NUBE.ERROR : this.canEdit() ? MODOS_NUBE.EDICION : MODOS_NUBE.SOLO_LECTURA,
      carpeta: null, holder: null, pendiente: null, advertencias: [], error: this.error, folderInfo: null, ultimoVolcado: this.ultimaActualizacion,
      usuario: this.perfil.email, rol: this.perfil.rol
    };
  }

  // Compatibilidad con la pantalla de carpeta: en la nube no hay nada que abrir, tomar ni volcar.
  async open() { return this.status(); }
  async attach() { return this.status(); }
  async release() {}
  detach() {}
  async flush() { await this.store.actualizar(); }
  async takeControl() { return this.status(); }
}
