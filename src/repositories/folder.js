// Adaptadores de "carpeta de datos" (la carpeta de OneDrive). Interfaz común:
//
//   name                         nombre de la carpeta (solo informativo)
//   await readText(nombre)       -> string | null si no existe
//   await writeText(nombre, texto)
//   await readBytes(nombre)      -> Uint8Array | null
//   await writeBytes(nombre, bytes)
//   await list()                 -> nombres de archivos de esta carpeta (no incluye subcarpetas)
//   await remove(nombre)         -> solo se usa para rotar respaldos automáticos y liberar el bloqueo
//   await sub(nombre)            -> Folder (la crea si no existe)
//
// FsaFolder usa File System Access API (Chrome/Edge). MemoryFolder se usa en pruebas.

export class MemoryFolder {
  constructor(name = 'memoria') {
    this.name = name;
    this.files = new Map();
    this.subs = new Map();
    this.failWrites = false; // para simular fallos en pruebas
  }
  async readText(n) { const v = this.files.get(n); return v === undefined ? null : new TextDecoder().decode(v); }
  async readBytes(n) { const v = this.files.get(n); return v === undefined ? null : new Uint8Array(v); }
  async writeText(n, t) { if (this.failWrites) throw new Error('Escritura simulada fallida'); this.files.set(n, new TextEncoder().encode(t)); }
  async writeBytes(n, b) { if (this.failWrites) throw new Error('Escritura simulada fallida'); this.files.set(n, new Uint8Array(b)); }
  async list() { return [...this.files.keys()]; }
  async remove(n) { this.files.delete(n); }
  async sub(n) { if (!this.subs.has(n)) this.subs.set(n, new MemoryFolder(n)); return this.subs.get(n); }
}

export class FsaFolder {
  constructor(handle) {
    this.handle = handle;
    this.name = handle.name;
  }
  async readBytes(n) {
    try {
      const fh = await this.handle.getFileHandle(n);
      const f = await fh.getFile();
      return new Uint8Array(await f.arrayBuffer());
    } catch (e) {
      if (e && e.name === 'NotFoundError') return null;
      throw e;
    }
  }
  async readText(n) {
    const b = await this.readBytes(n);
    return b === null ? null : new TextDecoder().decode(b);
  }
  async writeBytes(n, bytes) {
    const fh = await this.handle.getFileHandle(n, { create: true });
    const w = await fh.createWritable(); // Chrome escribe en un archivo temporal y lo reemplaza al cerrar
    try { await w.write(bytes); await w.close(); } catch (e) { try { await w.abort(); } catch { /* ya cerrado */ } throw e; }
  }
  async writeText(n, t) { return this.writeBytes(n, new TextEncoder().encode(t)); }
  async list() {
    const out = [];
    for await (const [nombre, h] of this.handle.entries()) if (h.kind === 'file') out.push(nombre);
    return out;
  }
  async remove(n) {
    try { await this.handle.removeEntry(n); } catch (e) { if (!e || e.name !== 'NotFoundError') throw e; }
  }
  async sub(n) { return new FsaFolder(await this.handle.getDirectoryHandle(n, { create: true })); }
}

/** Pide (o verifica) permiso de lectura/escritura sobre un handle guardado. Debe llamarse desde un gesto del usuario si hace falta pedirlo. */
export async function ensurePermission(handle, pedir = false) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return 'granted';
  if (!pedir) return 'prompt';
  return handle.requestPermission(opts);
}
