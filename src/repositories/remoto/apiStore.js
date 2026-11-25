// Adaptador remoto: guarda los datos en un servidor (Supabase / PostgreSQL) y cumple el mismo contrato que los demás (ver ../store.js).
//
// Cómo funciona:
//  - Al abrir se descarga una copia local (caché) de todos los documentos; las lecturas salen de la caché (rápidas).
//  - Cada transacción corre sobre la caché y anota qué leyó. Al terminar se envía al servidor (confirmar_tx), que la aplica
//    de forma atómica SOLO si nada de lo leído cambió. Si otro dispositivo cambió algo en el medio, el servidor responde
//    CONFLICT: se actualiza la caché y la transacción se repite desde cero (hasta MAX_REINTENTOS).
//  - Cada tanto se piden al servidor los cambios nuevos (docs_desde) para ver lo que hicieron otros dispositivos.
//
// "transporte" es el que habla con el servidor: { rpc(nombre, args) -> Promise<resultado> } y, para imágenes,
// { blobs: { put(hash, blob), get(hash), list(), remove(hash) } }.

import { COLLECTIONS } from '../../domain/schema.js';
import { AppError } from '../../domain/errors.js';
import { assertCollection, assertWritable, clone, Emitter } from '../store.js';

const MAX_REINTENTOS = 8;

function traducirError(e) {
  const msg = String(e?.message || e);
  if (/CONFLICT/.test(msg)) return { conflicto: true };
  const m = /(EXISTE|INMUTABLE|COLECCION):?([^\s]*)/.exec(msg);
  if (m) return { error: new AppError(m[1] === 'EXISTE' ? `Ya existe ${m[2]}.` : m[1] === 'INMUTABLE' ? `Los registros de "${m[2]}" son inmutables.` : `Colección desconocida: ${m[2]}`, m[1], { remoto: true }) };
  return { error: e instanceof Error ? e : new AppError(msg, 'SERVIDOR') };
}

export class ApiStore {
  constructor(transporte, { meta = null, intervaloMs = 5000 } = {}) {
    this.t = transporte;
    this.cols = new Map(COLLECTIONS.map((c) => [c, new Map()])); // col -> id -> { data, seq }
    this.hasta = null;   // mayor seq ya descargado (null = todavía no se descargó nada)
    this.epoca = null;
    this.emitter = new Emitter();
    this.cola = Promise.resolve();
    this.metaLocal = meta || memoriaMeta();
    this.intervaloMs = intervaloMs;
    this.temporizador = null;
    this.ultimoError = null;
  }

  async init() {
    await this.actualizar(true);
    if (this.intervaloMs > 0 && typeof setInterval === 'function') {
      this.temporizador = setInterval(() => { this.actualizar().catch(() => {}); }, this.intervaloMs);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.actualizar().catch(() => {}); });
    }
    return this;
  }

  detener() { if (this.temporizador) clearInterval(this.temporizador); this.temporizador = null; }
  onChange(fn) { return this.emitter.on(fn); }

  /** Trae del servidor lo que cambió desde la última vez y lo aplica a la caché. Devuelve las colecciones tocadas. */
  async actualizar(inicial = false) {
    try {
      const r = await this.t.rpc('docs_desde', { p_desde: this.hasta, p_epoca: this.epoca });
      this.ultimoError = null;
      const tocadas = new Set(); const epocaAntes = this.epoca; let cambiosReales = 0;
      if (r.completo) {
        for (const c of COLLECTIONS) this.cols.get(c).clear();
        COLLECTIONS.forEach((c) => tocadas.add(c));
      }
      for (const d of r.docs) {
        if (!this.cols.has(d.col)) continue;
        const previo = this.cols.get(d.col).get(d.id);
        this.cols.get(d.col).set(d.id, { data: d.data, seq: d.seq });
        if (previo?.seq !== d.seq) { tocadas.add(d.col); cambiosReales++; }
      }
      this.hasta = r.hasta; this.epoca = r.epoca;
      const hayCambios = cambiosReales > 0 || (r.completo && epocaAntes !== null && epocaAntes !== r.epoca);
      if (!inicial && hayCambios) this.emitter.emit({ colecciones: [...tocadas], reemplazo: !!r.completo, remoto: true });
      return [...tocadas];
    } catch (e) {
      this.ultimoError = e;
      if (inicial) throw e;
      return [];
    }
  }

  async getAll(col) { assertCollection(col); return [...this.cols.get(col).values()].map((x) => clone(x.data)); }
  async get(col, id) { assertCollection(col); return clone(this.cols.get(col).get(id)?.data); }

  async exportAll() {
    await this.actualizar();
    const out = {};
    for (const c of COLLECTIONS) out[c] = await this.getAll(c);
    return out;
  }

  async replaceAll(data) {
    await this.t.rpc('reemplazar_todo', { p_datos: data });
    this.epoca = null; this.hasta = null;
    await this.actualizar(true);
    this.emitter.emit({ colecciones: [...COLLECTIONS], reemplazo: true });
  }

  transaction(cols, modo, fn) {
    const ejecutar = async () => {
      cols.forEach(assertCollection);
      for (let intento = 0; ; intento++) {
        const base = this.hasta;
        const staging = new Map(cols.map((c) => [c, new Map([...this.cols.get(c)].map(([id, x]) => [id, { data: x.data, seq: x.seq }]))]));
        const lecturas = new Map();   // "col/id" -> { col, id, seq }
        const colsLeidas = new Set();
        const escrituras = new Map(); // "col/id" -> { op, col, id, data }
        const leer = (col) => {
          if (!staging.has(col)) throw new AppError(`La colección ${col} no fue declarada en la transacción.`, 'TX');
          return staging.get(col);
        };
        const anotar = (col, id, doc) => { const k = `${col}/${id}`; if (!escrituras.has(k) && !lecturas.has(k)) lecturas.set(k, { col, id, seq: doc?.seq ?? 0 }); };
        const tx = {
          get: async (col, id) => { const m = leer(col); const d = m.get(id); anotar(col, id, d); return clone(d?.data); },
          getAll: async (col) => {
            const m = leer(col);
            if (![...escrituras.values()].some((w) => w.col === col)) colsLeidas.add(col);
            return [...m.values()].map((x) => clone(x.data));
          },
          add: async (col, rec) => {
            const m = leer(col);
            if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
            if (m.has(rec.id)) throw new AppError(`Ya existe ${col}/${rec.id}.`, 'EXISTE');
            anotar(col, rec.id, undefined);
            m.set(rec.id, { data: clone(rec), seq: -1 }); escrituras.set(`${col}/${rec.id}`, { op: 'add', col, id: rec.id, data: clone(rec) });
          },
          put: async (col, rec) => {
            const m = leer(col);
            if (modo !== 'rw') throw new AppError('Transacción de solo lectura.', 'TX');
            assertWritable(col, m.has(rec.id));
            m.set(rec.id, { data: clone(rec), seq: -1 }); escrituras.set(`${col}/${rec.id}`, { op: 'put', col, id: rec.id, data: clone(rec) });
          }
        };
        const resultado = await fn(tx);
        if (!escrituras.size) return resultado;
        try {
          const aplicadas = await this.t.rpc('confirmar_tx', {
            p_lecturas: [...lecturas.values()],
            p_cols: [...colsLeidas].map((col) => ({ col, seq: base })),
            p_escrituras: [...escrituras.values()]
          });
          const tocadas = new Set();
          for (const a of aplicadas) { this.cols.get(a.col).set(a.id, { data: escrituras.get(`${a.col}/${a.id}`).data, seq: a.seq }); tocadas.add(a.col); }
          // No se mueve "hasta": la próxima actualización traerá estos mismos cambios (idempotente) junto con los de otros.
          this.emitter.emit({ colecciones: [...tocadas] });
          return resultado;
        } catch (e) {
          const t = traducirError(e);
          if (!t.conflicto) throw t.error;
          if (intento >= MAX_REINTENTOS) throw new AppError('Otro dispositivo está modificando los mismos datos. Probá de nuevo en unos segundos.', 'CONFLICTO');
          await this.actualizar();
        }
      }
    };
    const p = this.cola.then(ejecutar, ejecutar);
    this.cola = p.catch(() => {});
    return p;
  }

  // ---- Metadatos de ESTE dispositivo (no viajan al servidor)
  async getMeta(key) { return this.metaLocal.get(key); }
  async setMeta(key, value) { return this.metaLocal.set(key, value); }

  // ---- Imágenes (almacenamiento de archivos del servidor)
  async putBlob(hash, blob) { return this.t.blobs.put(hash, blob); }
  async getBlob(hash) { return this.t.blobs.get(hash); }
  async removeBlob(hash) { return this.t.blobs.remove(hash); }
  async listBlobHashes() { return this.t.blobs.list(); }
}

function memoriaMeta() {
  const m = new Map();
  return { get: async (k) => clone(m.get(k)), set: async (k, v) => { m.set(k, clone(v)); } };
}
