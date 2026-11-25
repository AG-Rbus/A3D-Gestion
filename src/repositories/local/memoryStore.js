// Adaptador en memoria. Se usa en las pruebas automáticas y como referencia del contrato (ver ../store.js).

import { COLLECTIONS } from '../../domain/schema.js';
import { AppError } from '../../domain/errors.js';
import { assertCollection, assertWritable, clone, Emitter } from '../store.js';

export class MemoryStore {
  constructor() {
    this.cols = new Map(COLLECTIONS.map((c) => [c, new Map()]));
    this.meta = new Map();
    this.blobs = new Map();
    this.emitter = new Emitter();
    this.cola = Promise.resolve(); // serializa transacciones
  }

  async init() { return this; }

  onChange(fn) { return this.emitter.on(fn); }

  async getAll(col) { assertCollection(col); return [...this.cols.get(col).values()].map(clone); }
  async get(col, id) { assertCollection(col); return clone(this.cols.get(col).get(id)); }

  async exportAll() {
    const out = {};
    for (const c of COLLECTIONS) out[c] = await this.getAll(c);
    return out;
  }

  async replaceAll(data) {
    const nuevo = new Map();
    for (const c of COLLECTIONS) {
      const m = new Map();
      for (const r of data[c] || []) m.set(r.id, clone(r));
      nuevo.set(c, m);
    }
    this.cols = nuevo; // reemplazo atómico: o se cambia todo o nada
    this.emitter.emit({ colecciones: [...COLLECTIONS], reemplazo: true });
  }

  transaction(cols, modo, fn) {
    const ejecutar = async () => {
      cols.forEach(assertCollection);
      const staging = new Map(cols.map((c) => [c, new Map(this.cols.get(c))]));
      const escritas = new Set();
      const leer = (col) => {
        if (!staging.has(col)) throw new AppError(`La colección ${col} no fue declarada en la transacción.`, 'TX');
        return staging.get(col);
      };
      const tx = {
        get: async (col, id) => clone(leer(col).get(id)),
        getAll: async (col) => [...leer(col).values()].map(clone),
        add: async (col, rec) => {
          const m = leer(col);
          if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
          if (m.has(rec.id)) throw new AppError(`Ya existe ${col}/${rec.id}.`, 'EXISTE');
          m.set(rec.id, clone(rec)); escritas.add(col);
        },
        put: async (col, rec) => {
          const m = leer(col);
          if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
          assertWritable(col, m.has(rec.id));
          m.set(rec.id, clone(rec)); escritas.add(col);
        }
      };
      const resultado = await fn(tx);
      for (const c of escritas) this.cols.set(c, staging.get(c));
      if (escritas.size) this.emitter.emit({ colecciones: [...escritas] });
      return resultado;
    };
    const p = this.cola.then(ejecutar, ejecutar);
    this.cola = p.catch(() => {});
    return p;
  }

  async getMeta(key) { return clone(this.meta.get(key)); }
  async setMeta(key, value) { this.meta.set(key, clone(value)); }

  async putBlob(hash, blob) { this.blobs.set(hash, blob); }
  async getBlob(hash) { return this.blobs.get(hash); }
  async removeBlob(hash) { this.blobs.delete(hash); }
  async listBlobHashes() { return [...this.blobs.keys()]; }
}
