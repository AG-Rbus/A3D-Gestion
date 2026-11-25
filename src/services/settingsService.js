// Configuración centralizada. Los cambios solo afectan cálculos nuevos (regla R-09): los presupuestos
// y pedidos guardan su propia instantánea (SettingsSnapshot) y nunca releen esta configuración.

import { cloneDefaults, SETTINGS_ID } from '../config/defaults.js';
import { assertValidSettings } from '../domain/settingsRules.js';
import { newRecord, touch, audit } from './records.js';
import { nowIso } from '../domain/hash.js';

function mergeDefaults(defaults, guardado) {
  if (Array.isArray(defaults)) return Array.isArray(guardado) ? guardado : defaults;
  if (defaults && typeof defaults === 'object') {
    const out = {};
    for (const k of Object.keys(defaults)) out[k] = mergeDefaults(defaults[k], guardado ? guardado[k] : undefined);
    if (guardado && typeof guardado === 'object') {
      for (const k of Object.keys(guardado)) if (!(k in out)) out[k] = guardado[k];
    }
    return out;
  }
  return guardado === undefined ? defaults : guardado;
}

export class SettingsService {
  constructor(store, ctx) { this.store = store; this.ctx = ctx; }

  /** Devuelve la configuración guardada completada con valores por defecto (sin escribir nada). */
  async get() {
    const guardado = await this.store.get('settings', SETTINGS_ID);
    return mergeDefaults(cloneDefaults(), guardado);
  }

  async isConfigured() {
    return !!(await this.store.get('settings', SETTINGS_ID));
  }

  /** Valida y guarda. Lanza ValidationError con la lista de problemas si algo no es válido. */
  async save(nueva) {
    const completa = mergeDefaults(cloneDefaults(), nueva);
    completa.id = SETTINGS_ID;
    assertValidSettings(completa);
    return this.store.transaction(['settings', 'auditLog'], 'rw', async (tx) => {
      const actual = await tx.get('settings', SETTINGS_ID);
      const registro = actual
        ? touch(actual, completa, this.ctx)
        : { ...newRecord({}, this.ctx), ...completa, id: SETTINGS_ID };
      registro.id = SETTINGS_ID;
      registro.updatedAt = nowIso();
      await tx.put('settings', registro);
      await audit(tx, this.ctx, actual ? 'configuracion_actualizada' : 'configuracion_creada', 'settings', SETTINGS_ID, 'Configuración guardada');
      return registro;
    });
  }
}
