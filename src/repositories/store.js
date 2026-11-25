// Contrato de almacenamiento (interfaz de repositorio). Ver documentacion/01-arquitectura.md, capas.
//
// Cualquier adaptador (memoria para pruebas, IndexedDB hoy, API REST en la versión web) debe cumplir:
//
//   await store.init()
//   await store.getAll(col)                        -> registros (copias)
//   await store.get(col, id)                       -> registro o undefined
//   await store.exportAll()                        -> { coleccion: [registros] } (sin imágenes)
//   await store.replaceAll(data)                   -> reemplaza TODO de forma atómica
//   await store.transaction(cols, 'rw'|'r', fn)    -> fn(tx); si fn lanza, no se aplica nada
//        tx.get(col, id) / tx.getAll(col)
//        tx.add(col, rec)    falla si el id ya existe
//        tx.put(col, rec)    falla si la colección es inmutable y el id ya existe
//   await store.getMeta(key) / store.setMeta(key, value)     (metadatos locales de esta PC; no viajan en el respaldo)
//   await store.putBlob(hash, blob) / getBlob(hash) / listBlobHashes() / removeBlob(hash)
//   store.onChange(listener) -> función para desuscribir; listener({ colecciones })
//
// Dentro de fn solo se debe esperar (await) a métodos de tx; cualquier otra espera puede cerrar la transacción en IndexedDB.
// No hay borrado físico de registros: los maestros se marcan con deletedAt y los movimientos son inmutables.

import { COLLECTIONS, IMMUTABLE_COLLECTIONS } from '../domain/schema.js';
import { AppError } from '../domain/errors.js';

export function assertCollection(col) {
  if (!COLLECTIONS.includes(col)) throw new AppError(`Colección desconocida: ${col}`, 'COLECCION');
}

export function assertWritable(col, existente) {
  if (IMMUTABLE_COLLECTIONS.has(col) && existente) {
    throw new AppError(`Los registros de "${col}" son inmutables. Registrá una reversión o ajuste en lugar de modificarlos.`, 'INMUTABLE', { col });
  }
}

export function clone(v) {
  return v === undefined ? v : structuredClone(v);
}

export class Emitter {
  constructor() { this.listeners = new Set(); }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(evento) { for (const l of [...this.listeners]) { try { l(evento); } catch (e) { console.error('Error en listener de almacenamiento', e); } } }
}
