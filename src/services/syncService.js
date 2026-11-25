// Sincronización entre PC mediante una carpeta de OneDrive. Ver documentacion/01-arquitectura.md sección 4
// y documentacion/03-reglas-de-negocio.md regla I.
//
// Principios:
//  - Un solo editor a la vez: bloqueo (lock.json) con vencimiento. La otra PC queda en solo lectura.
//  - Nunca se sobrescribe sin comprobar la revisión de la carpeta. Si hay duda, se detiene y se pregunta.
//  - Antes de reemplazar datos (de la carpeta o locales) se guarda una copia de seguridad.
//  - El bloqueo es "mejor esfuerzo": OneDrive es de sincronización eventual. La verificación de revisión
//    al volcar es la protección real contra pisar cambios.

import { decideSync, ACCIONES } from '../domain/syncDecision.js';
import { SCHEMA_VERSION, COLLECTIONS, validateDataShape, migrateData } from '../domain/schema.js';
import { sha256Hex, newId, nowIso } from '../domain/hash.js';
import { SyncConflictError, ReadOnlyError, BackupError } from '../domain/errors.js';
import { createBackup, stampForFilename, APP_VERSION } from './backupService.js';

export const MODOS = Object.freeze({
  SIN_CARPETA: 'sin_carpeta',
  EDICION: 'edicion',
  SOLO_LECTURA: 'solo_lectura',
  DECISION: 'pendiente_decision',
  ERROR: 'error'
});

const DATOS = 'datos.json';
const LOCK = 'lock.json';
const RESPALDOS = 'respaldos';
const IMAGES = 'images';
const META_KEY = 'sync';

export class SyncService {
  /**
   * @param {object} p
   * @param {object} p.store       almacenamiento local
   * @param {object} p.ctx         { deviceId, deviceName }
   * @param {() => Promise<object>} p.getSettings  para leer retención e intervalo de respaldos
   */
  constructor({ store, ctx, getSettings, now = () => Date.now(), lockTtlMs = 120000, debounceMs = 1500, verifyDelayMs = 250 }) {
    this.store = store;
    this.ctx = ctx;
    this.getSettings = getSettings;
    this.now = now;
    this.lockTtlMs = lockTtlMs;
    this.debounceMs = debounceMs;
    this.verifyDelayMs = verifyDelayMs;
    this.folder = null;
    this.modo = MODOS.SIN_CARPETA;
    this.pendiente = null;        // decisión que espera al usuario
    this.advertencias = [];
    this.error = null;
    this.lock = null;             // nuestro bloqueo vigente
    this.holder = null;           // quién tiene el bloqueo si no somos nosotros
    this.folderInfo = null;       // { datasetId, revision, savedAt, savedByDevice }
    this.ultimoVolcado = null;
    this.listeners = new Set();
    this.suspendido = false;      // evita marcar "sucio" mientras se aplica un snapshot de la carpeta
    this.contadorCambios = 0;
    this.timer = null;
    this.heartbeat = null;
    this.flushEnCurso = null;
    store.onChange(() => this.#onLocalChange());
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #emit() { for (const l of [...this.listeners]) { try { l(this.status()); } catch (e) { console.error(e); } } }

  /** ¿Se puede escribir en la caché local? Sin carpeta: sí (solo local). Con carpeta: solo si tenemos el control. */
  canEdit() { return this.modo === MODOS.SIN_CARPETA || this.modo === MODOS.EDICION; }
  assertCanEdit() { if (!this.canEdit()) throw new ReadOnlyError(); }

  status() {
    return {
      modo: this.modo,
      carpeta: this.folder ? this.folder.name : null,
      holder: this.holder,
      pendiente: this.pendiente,
      advertencias: [...this.advertencias],
      error: this.error,
      folderInfo: this.folderInfo,
      ultimoVolcado: this.ultimoVolcado
    };
  }

  // ---------- Metadatos locales ----------
  async #leerLocalCrudo() {
    return (await this.store.getMeta(META_KEY)) || { datasetId: null, baseRevision: 0, dirty: false, ultimoCambio: null };
  }
  async #getLocal() {
    await (this.metaCola || Promise.resolve()); // espera las escrituras de metadatos pendientes
    return this.#leerLocalCrudo();
  }
  // Las escrituras de metadatos se encadenan para que un cambio local y un volcado no se pisen entre sí.
  #setLocal(parcial) {
    const paso = (this.metaCola || Promise.resolve()).then(async () => {
      await this.store.setMeta(META_KEY, { ...(await this.#leerLocalCrudo()), ...parcial });
    });
    this.metaCola = paso.catch(() => {});
    return paso;
  }

  async #hasLocalData() {
    for (const c of COLLECTIONS) if ((await this.store.getAll(c)).length) return true;
    return false;
  }

  #onLocalChange() {
    if (this.suspendido) return;
    this.contadorCambios++;
    this.#setLocal({ dirty: true, ultimoCambio: nowIso() }).catch((e) => console.error(e));
    this.#programarVolcado();
  }

  #programarVolcado() {
    if (this.modo !== MODOS.EDICION || !this.folder) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.flush().catch((e) => { this.error = e.message; this.#emit(); }); }, this.debounceMs);
    if (this.timer && this.timer.unref) this.timer.unref(); // en Node no mantiene vivo el proceso; en el navegador no existe
  }

  // ---------- Carpeta ----------
  async attach(folder) {
    this.detach(false);
    this.folder = folder;
    return this.open();
  }

  detach(emitir = true) {
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    this.timer = null; this.heartbeat = null;
    this.folder = null; this.lock = null; this.holder = null;
    this.pendiente = null; this.advertencias = []; this.error = null; this.folderInfo = null;
    this.modo = MODOS.SIN_CARPETA;
    if (emitir) this.#emit();
  }

  async #readFolderSnapshot() {
    const texto = await this.folder.readText(DATOS);
    if (texto === null) return null;
    let snap;
    try { snap = JSON.parse(texto); } catch { throw new SyncConflictError('El archivo datos.json de la carpeta está dañado. No se modificó nada. Restaurá un respaldo de la carpeta "respaldos" o avisame.'); }
    if (snap.formato !== '3dgestion-datos' || !snap.data) throw new SyncConflictError('El archivo datos.json de la carpeta no tiene el formato esperado. No se modificó nada.');
    const checksum = await sha256Hex(JSON.stringify(snap.data));
    if (checksum !== snap.checksum) throw new SyncConflictError('La suma de verificación de datos.json no coincide (puede que OneDrive no haya terminado de sincronizar o que el archivo esté dañado). No se modificó nada.');
    return snap;
  }

  /** Abre/re-evalúa la sincronización según el estado de la carpeta y de la copia local. */
  async open() {
    if (!this.folder) { this.modo = MODOS.SIN_CARPETA; this.#emit(); return this.status(); }
    this.error = null; this.pendiente = null; this.advertencias = [];
    try {
      await this.#detectarConflictosOneDrive();
      const snap = await this.#readFolderSnapshot();
      this.folderInfo = snap ? { datasetId: snap.datasetId, revision: snap.revision, savedAt: snap.savedAt, savedByDevice: snap.savedByDevice } : null;
      const local = await this.#getLocal();
      const decision = decideSync({
        folder: snap ? { datasetId: snap.datasetId, revision: snap.revision } : null,
        local,
        hasLocalData: await this.#hasLocalData()
      });

      const tieneControl = await this.#acquireLock();
      this.modo = tieneControl ? MODOS.EDICION : MODOS.SOLO_LECTURA;

      if (decision.requiereDecision) {
        this.pendiente = decision;
        this.modo = MODOS.DECISION;
      } else if (decision.accion === ACCIONES.CARGAR_CARPETA) {
        await this.#aplicarSnapshot(snap);
      } else if (decision.accion === ACCIONES.PUBLICAR_LOCAL || decision.accion === ACCIONES.PUBLICAR_PENDIENTES) {
        if (tieneControl) await this.flush();
        else this.advertencias.push('Hay cambios locales sin volcar, pero otra PC tiene el control: se publicarán cuando esta PC tome el control.');
      }
    } catch (e) {
      this.error = e.message;
      this.modo = MODOS.ERROR;
    }
    this.#emit();
    return this.status();
  }

  async #detectarConflictosOneDrive() {
    const nombres = await this.folder.list();
    const raros = nombres.filter((n) => /^datos.*\.json$/i.test(n) && n !== DATOS);
    for (const n of raros) {
      this.advertencias.push(`OneDrive creó una copia en conflicto: "${n}". No se fusiona automáticamente. Revisala a mano o avisame antes de borrarla.`);
    }
  }

  // ---------- Bloqueo ----------
  async #readLock() {
    const t = await this.folder.readText(LOCK);
    if (t === null) return null;
    try { return JSON.parse(t); } catch { return null; }
  }

  async #acquireLock(forzar = false) {
    const actual = await this.#readLock();
    const vigente = actual && actual.deviceId !== this.ctx.deviceId && (this.now() - actual.heartbeatAt) < this.lockTtlMs;
    if (vigente && !forzar) {
      this.holder = { deviceName: actual.deviceName, heartbeatAt: actual.heartbeatAt, vencido: false };
      return false;
    }
    const nonce = newId();
    const nuevo = { deviceId: this.ctx.deviceId, deviceName: this.ctx.deviceName, nonce, acquiredAt: this.now(), heartbeatAt: this.now() };
    await this.folder.writeText(LOCK, JSON.stringify(nuevo));
    if (this.verifyDelayMs) await new Promise((r) => setTimeout(r, this.verifyDelayMs));
    const verificado = await this.#readLock();
    if (!verificado || verificado.nonce !== nonce) {
      this.holder = verificado ? { deviceName: verificado.deviceName, heartbeatAt: verificado.heartbeatAt, vencido: false } : null;
      return false;
    }
    this.lock = nuevo; this.holder = null;
    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => this.#latido().catch((e) => console.error(e)), Math.max(1000, Math.floor(this.lockTtlMs / 4)));
    if (this.heartbeat.unref) this.heartbeat.unref();
    return true;
  }

  async #latido() {
    if (!this.folder || !this.lock) return;
    const actual = await this.#readLock();
    if (!actual || actual.nonce !== this.lock.nonce) {
      // Otra PC tomó el control (p. ej. vencimos por suspensión de la PC).
      this.lock = null; clearInterval(this.heartbeat);
      this.holder = actual ? { deviceName: actual.deviceName, heartbeatAt: actual.heartbeatAt, vencido: false } : null;
      this.modo = MODOS.SOLO_LECTURA;
      this.advertencias.push('Otra PC tomó el control de edición. Esta PC pasó a solo lectura.');
      this.#emit();
      return;
    }
    this.lock = { ...this.lock, heartbeatAt: this.now() };
    await this.folder.writeText(LOCK, JSON.stringify(this.lock));
  }

  /** El usuario pide tomar el control. Si el bloqueo ajeno sigue vigente, requiere forzar=true (confirmación explícita). */
  async takeControl({ forzar = false } = {}) {
    if (!this.folder) return this.status();
    const ok = await this.#acquireLock(forzar);
    if (ok) {
      this.modo = this.pendiente ? MODOS.DECISION : MODOS.EDICION;
      await this.open();
    } else {
      this.#emit();
    }
    return this.status();
  }

  async release() {
    clearTimeout(this.timer); clearInterval(this.heartbeat);
    if (this.folder && this.lock) {
      const actual = await this.#readLock();
      if (actual && actual.nonce === this.lock.nonce) await this.folder.remove(LOCK);
    }
    this.lock = null;
  }

  // ---------- Aplicar y publicar ----------
  async #aplicarSnapshot(snap) {
    const forma = validateDataShape(snap.data);
    if (forma.errores.length) throw new SyncConflictError('Los datos de la carpeta no pasaron la validación; no se cargó nada.', forma.errores);
    const data = migrateData(snap.data, snap.schemaVersion);
    this.suspendido = true;
    try {
      await this.#traerImagenes();
      await this.store.replaceAll(data);
      await this.#setLocal({ datasetId: snap.datasetId, baseRevision: snap.revision, dirty: false, ultimoCambio: snap.savedAt });
    } finally { this.suspendido = false; }
  }

  async #traerImagenes() {
    const dir = await this.folder.sub(IMAGES);
    const locales = new Set(await this.store.listBlobHashes());
    for (const nombre of await dir.list()) {
      if (locales.has(nombre)) continue;
      const bytes = await dir.readBytes(nombre);
      if (bytes && (await sha256Hex(bytes)) === nombre) await this.store.putBlob(nombre, new Blob([bytes]));
    }
  }

  async #subirImagenes() {
    const dir = await this.folder.sub(IMAGES);
    const enCarpeta = new Set(await dir.list());
    for (const hash of await this.store.listBlobHashes()) {
      if (enCarpeta.has(hash)) continue;
      const blob = await this.store.getBlob(hash);
      if (blob) await dir.writeBytes(hash, new Uint8Array(await blob.arrayBuffer()));
    }
  }

  async #guardarCopiaEnCarpeta(nombre, texto) {
    const dir = await this.folder.sub(RESPALDOS);
    await dir.writeText(nombre, texto);
  }

  async #rotarRespaldos(retencion) {
    const dir = await this.folder.sub(RESPALDOS);
    const autos = (await dir.list()).filter((n) => /^datos-\d{8}-\d{6}-rev\d+\.json$/.test(n)).sort();
    const sobran = autos.length - retencion;
    for (let i = 0; i < sobran; i++) await dir.remove(autos[i]); // solo copias automáticas, nunca datos.json ni respaldos manuales
  }

  /** Vuelca la caché local a la carpeta. Exige tener el control y que la carpeta no haya cambiado por otro lado. */
  async flush({ forzarSobre = null } = {}) {
    if (this.flushEnCurso) return this.flushEnCurso;
    this.flushEnCurso = this.#flush(forzarSobre).finally(() => { this.flushEnCurso = null; });
    return this.flushEnCurso;
  }

  async #flush(forzarSobre) {
    if (!this.folder) return;
    if (this.modo !== MODOS.EDICION && !forzarSobre) throw new ReadOnlyError();
    const settings = await this.getSettings();
    const snapActual = await this.#readFolderSnapshot();
    const local = await this.#getLocal();

    let datasetId = local.datasetId;
    let revisionNueva;
    if (!snapActual) {
      datasetId = datasetId || newId();
      revisionNueva = 1;
    } else if (forzarSobre) {
      datasetId = snapActual.datasetId; // continuidad para las demás PC (decisión explícita del usuario)
      revisionNueva = snapActual.revision + 1;
    } else {
      if (snapActual.datasetId !== local.datasetId || snapActual.revision !== local.baseRevision) {
        const d = decideSync({ folder: snapActual, local, hasLocalData: true });
        this.pendiente = d.requiereDecision ? d : null;
        this.modo = d.requiereDecision ? MODOS.DECISION : this.modo;
        this.folderInfo = { datasetId: snapActual.datasetId, revision: snapActual.revision, savedAt: snapActual.savedAt, savedByDevice: snapActual.savedByDevice };
        this.#emit();
        throw new SyncConflictError('La carpeta cambió desde la última sincronización. No se sobrescribió nada.');
      }
      datasetId = snapActual.datasetId;
      revisionNueva = snapActual.revision + 1;
    }

    const cambiosAlExportar = this.contadorCambios;
    const data = await this.store.exportAll();
    const dataJson = JSON.stringify(data);
    const snapshot = {
      formato: '3dgestion-datos', schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
      datasetId, revision: revisionNueva, savedAt: nowIso(), savedByDevice: this.ctx.deviceName,
      checksum: await sha256Hex(dataJson), data
    };

    // Copia automática de la versión anterior (si pasó el intervalo configurado)
    if (snapActual) {
      const ultimoAuto = (await this.store.getMeta('ultimoRespaldoAuto')) || 0;
      if (forzarSobre || this.now() - ultimoAuto >= settings.respaldos.intervaloMinutos * 60000) {
        const textoAnterior = await this.folder.readText(DATOS);
        await this.#guardarCopiaEnCarpeta(`datos-${stampForFilename(new Date(this.now()))}-rev${snapActual.revision}.json`, textoAnterior);
        await this.store.setMeta('ultimoRespaldoAuto', this.now());
        await this.#rotarRespaldos(settings.respaldos.retencion);
      }
    }

    await this.#subirImagenes();
    await this.folder.writeText(DATOS, JSON.stringify(snapshot));
    const verif = await this.#readFolderSnapshot(); // relectura: comprueba que quedó escrito y íntegro
    if (!verif || verif.revision !== revisionNueva || verif.checksum !== snapshot.checksum) {
      throw new SyncConflictError('No se pudo verificar la escritura en la carpeta. Los datos locales siguen intactos; reintentá.');
    }

    const huboCambiosDurante = this.contadorCambios !== cambiosAlExportar;
    await this.#setLocal({ datasetId, baseRevision: revisionNueva, dirty: huboCambiosDurante });
    this.folderInfo = { datasetId, revision: revisionNueva, savedAt: snapshot.savedAt, savedByDevice: snapshot.savedByDevice };
    this.ultimoVolcado = snapshot.savedAt;
    this.error = null;
    if (forzarSobre) { this.pendiente = null; this.modo = MODOS.EDICION; }
    this.#emit();
    if (huboCambiosDurante) this.#programarVolcado();
  }

  // ---------- Resolución de decisiones ----------
  /** opcion: 'usar_carpeta' | 'publicar_local' | 'reintentar' */
  async resolve(opcion) {
    if (!this.folder || !this.pendiente) return this.status();
    if (opcion === 'reintentar') return this.open();
    if (!this.pendiente.opciones.includes(opcion)) throw new SyncConflictError('Opción no válida para esta situación.');

    if (opcion === 'usar_carpeta') {
      // Copia de seguridad de lo local ANTES de reemplazarlo
      const previa = await createBackup(this.store, { dispositivo: this.ctx.deviceName, datasetId: (await this.#getLocal()).datasetId });
      const dir = await this.folder.sub(RESPALDOS);
      await dir.writeBytes(previa.nombreArchivo.replace('respaldo-', 'antes-de-cargar-carpeta-'), previa.bytes);
      const snap = await this.#readFolderSnapshot();
      if (!snap) throw new SyncConflictError('La carpeta ya no contiene datos.json.');
      await this.#aplicarSnapshot(snap);
      this.pendiente = null;
      this.modo = this.lock ? MODOS.EDICION : MODOS.SOLO_LECTURA;
      this.#emit();
      return this.status();
    }

    if (opcion === 'publicar_local') {
      if (!this.lock) {
        const ok = await this.#acquireLock();
        if (!ok) throw new ReadOnlyError();
      }
      await this.flush({ forzarSobre: true }); // guarda antes una copia de la versión que se reemplaza
      return this.status();
    }
    return this.status();
  }
}
