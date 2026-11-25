// Adaptador IndexedDB: almacenamiento operativo local de cada PC. Cumple el contrato de ../store.js.

import { COLLECTIONS } from '../../domain/schema.js';
import { AppError } from '../../domain/errors.js';
import { assertCollection, assertWritable, clone, Emitter } from '../store.js';

const DB_VERSION = 1;
const META = '_meta';
const BLOBS = '_blobs';

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new AppError('La transacción fue cancelada.', 'TX'));
  });
}

export class IdbStore {
  constructor(nombre = '3d-gestion') {
    this.nombre = nombre;
    this.db = null;
    this.emitter = new Emitter();
  }

  async init() {
    if (this.db) return this;
    if (typeof indexedDB === 'undefined') throw new AppError('Este navegador no ofrece IndexedDB.', 'SIN_IDB');
    this.db = await new Promise((resolve, reject) => {
      const open = indexedDB.open(this.nombre, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        for (const c of COLLECTIONS) if (!db.objectStoreNames.contains(c)) db.createObjectStore(c, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
        if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new AppError('La base de datos está bloqueada por otra pestaña. Cerrá las demás pestañas de la aplicación.', 'IDB_BLOQUEADA'));
    });
    this.db.onversionchange = () => { this.db.close(); };
    return this;
  }

  onChange(fn) { return this.emitter.on(fn); }

  async getAll(col) { assertCollection(col); return req(this.db.transaction(col, 'readonly').objectStore(col).getAll()); }
  async get(col, id) { assertCollection(col); return req(this.db.transaction(col, 'readonly').objectStore(col).get(id)); }

  async exportAll() {
    const tx = this.db.transaction(COLLECTIONS, 'readonly');
    const partes = await Promise.all(COLLECTIONS.map((c) => req(tx.objectStore(c).getAll())));
    const out = {};
    COLLECTIONS.forEach((c, i) => { out[c] = partes[i]; });
    return out;
  }

  async replaceAll(data) {
    const tx = this.db.transaction(COLLECTIONS, 'readwrite');
    for (const c of COLLECTIONS) {
      const os = tx.objectStore(c);
      os.clear();
      for (const r of data[c] || []) os.put(clone(r));
    }
    await txDone(tx); // si algo falla, IndexedDB revierte todo
    this.emitter.emit({ colecciones: [...COLLECTIONS], reemplazo: true });
  }

  async transaction(cols, modo, fn) {
    cols.forEach(assertCollection);
    const tx = this.db.transaction(cols, modo === 'rw' ? 'readwrite' : 'readonly');
    const escritas = new Set();
    const asegurar = (col) => {
      if (!cols.includes(col)) throw new AppError(`La colección ${col} no fue declarada en la transacción.`, 'TX');
      return tx.objectStore(col);
    };
    const api = {
      get: (col, id) => req(asegurar(col).get(id)),
      getAll: (col) => req(asegurar(col).getAll()),
      add: async (col, rec) => {
        if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
        escritas.add(col);
        await req(asegurar(col).add(clone(rec)));
      },
      put: async (col, rec) => {
        if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
        const os = asegurar(col);
        const existente = await req(os.get(rec.id));
        assertWritable(col, !!existente);
        escritas.add(col);
        await req(os.put(clone(rec)));
      }
    };
    let resultado;
    try {
      resultado = await fn(api);
    } catch (e) {
      try { tx.abort(); } catch { /* ya cerrada */ }
      await txDone(tx).catch(() => {});
      throw e;
    }
    await txDone(tx);
    if (escritas.size) this.emitter.emit({ colecciones: [...escritas] });
    return resultado;
  }

  async getMeta(key) { return req(this.db.transaction(META, 'readonly').objectStore(META).get(key)); }
  async setMeta(key, value) {
    const tx = this.db.transaction(META, 'readwrite');
    tx.objectStore(META).put(clone(value), key);
    await txDone(tx);
  }

  async putBlob(hash, blob) {
    const tx = this.db.transaction(BLOBS, 'readwrite');
    tx.objectStore(BLOBS).put(blob, hash);
    await txDone(tx);
  }
  async getBlob(hash) { return req(this.db.transaction(BLOBS, 'readonly').objectStore(BLOBS).get(hash)); }
  async removeBlob(hash) {
    const tx = this.db.transaction(BLOBS, 'readwrite');
    tx.objectStore(BLOBS).delete(hash);
    await txDone(tx);
  }
  async listBlobHashes() { return req(this.db.transaction(BLOBS, 'readonly').objectStore(BLOBS).getAllKeys()); }
}
