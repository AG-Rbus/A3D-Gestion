// Utilidades comunes de servicios: sellado de registros, auditoría, numeración e idempotencia.

import { newId, nowIso } from '../domain/hash.js';
import { SCHEMA_VERSION } from '../domain/schema.js';
import { DuplicateOperationError, ValidationError } from '../domain/errors.js';

/** ctx = { deviceId, deviceName }: identifica qué PC hizo el cambio (preparado para multiusuario). */

export function newRecord(campos, ctx) {
  const ahora = nowIso();
  return { id: newId(), ...campos, createdAt: ahora, updatedAt: ahora, createdBy: ctx.deviceName, schemaVersion: SCHEMA_VERSION };
}

export function touch(registro, cambios, ctx) {
  return { ...registro, ...cambios, updatedAt: nowIso(), updatedBy: ctx.deviceName };
}

export async function audit(tx, ctx, accion, coleccion, id, resumen) {
  await tx.add('auditLog', newRecord({ fecha: nowIso(), dispositivo: ctx.deviceName, accion, entidad: coleccion, entidadId: id, resumen }, ctx));
}

/** Próximo número legible (P-0001, PED-0001...) dentro de una transacción que incluya 'counters'. */
export async function nextNumber(tx, tipo, settings, ctx) {
  const cfg = settings.numeracion?.[tipo];
  if (!cfg) throw new ValidationError(`No hay numeración configurada para "${tipo}".`);
  const id = `counter:${tipo}`;
  const actual = await tx.get('counters', id);
  const valor = (actual?.valor ?? 0) + 1;
  const registro = actual
    ? touch(actual, { valor }, ctx)
    : newRecord({ tipo, valor }, ctx);
  registro.id = id;
  await tx.put('counters', registro);
  return `${cfg.prefijo}${String(valor).padStart(cfg.digitos, '0')}`;
}

/**
 * Ejecuta un caso de uso una sola vez por clave de operación (regla R-12: anti doble clic).
 * La comprobación de la clave y los cambios van en la MISMA transacción: o se aplican juntos o ninguno.
 * La clave la genera la pantalla al abrir el formulario y se reutiliza si el usuario hace doble clic.
 */
export async function runOnce(store, colecciones, clave, ctx, fn) {
  if (typeof clave !== 'string' || clave === '') throw new ValidationError('Falta la clave de operación.');
  const cols = [...new Set([...colecciones, 'operationKeys', 'auditLog'])];
  return store.transaction(cols, 'rw', async (tx) => {
    const previa = await tx.get('operationKeys', clave);
    if (previa) throw new DuplicateOperationError(clave);
    const resultado = await fn(tx);
    await tx.add('operationKeys', { id: clave, fecha: nowIso(), dispositivo: ctx.deviceName });
    return resultado;
  });
}
