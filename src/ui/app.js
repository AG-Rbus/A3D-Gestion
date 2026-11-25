// Arranque de la aplicación: arma el almacenamiento, los servicios y la conexión con la carpeta de OneDrive.

import { IdbStore } from '../repositories/local/idbStore.js';
import { ApiStore } from '../repositories/remoto/apiStore.js';
import { NubeSync } from '../services/nubeSync.js';
import { FsaFolder, ensurePermission } from '../repositories/folder.js';
import { SettingsService } from '../services/settingsService.js';
import { SyncService } from '../services/syncService.js';
import { ProductService } from '../services/productService.js';
import { InventoryService } from '../services/inventoryService.js';
import { MachineService } from '../services/machineService.js';
import { JobService } from '../services/jobService.js';
import { RecipeService } from '../services/recipeService.js';
import { StatsService } from '../services/statsService.js';
import { CatalogService } from '../services/catalogService.js';
import { StockService } from '../services/stockService.js';
import { CustomerService } from '../services/customerService.js';
import { OrderService } from '../services/orderService.js';
import { QuoteService } from '../services/quoteService.js';
import { TierService } from '../services/tierService.js';
import { ImportService } from '../services/importService.js';
import { ImageService } from '../services/imageService.js';
import { AvailabilityService } from '../services/availabilityService.js';
import { ConsumoService } from '../services/consumoService.js';
import { newId } from '../domain/hash.js';

const LS_ID = '3dg.deviceId';
const LS_NAME = '3dg.deviceName';
const META_HANDLE = 'folderHandle';
const META_BACKUP_MANUAL = 'ultimoRespaldoManual';

function ls(op, k, v) {
  try { return op === 'get' ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; }
}

/** Identidad de esta PC (no es un usuario: se usa para auditoría y para el bloqueo de edición). */
function identidad() {
  let deviceId = ls('get', LS_ID);
  if (!deviceId) { deviceId = newId(); ls('set', LS_ID, deviceId); }
  let deviceName = ls('get', LS_NAME);
  if (!deviceName) { deviceName = `PC-${deviceId.slice(0, 4).toUpperCase()}`; ls('set', LS_NAME, deviceName); }
  return { deviceId, deviceName };
}

/** Metadatos de este dispositivo en modo nube (no viajan al servidor). */
const metaLocal = {
  get: async (k) => { try { const v = localStorage.getItem(`3dg.meta.${k}`); return v == null ? undefined : JSON.parse(v); } catch { return undefined; } },
  set: async (k, v) => { try { localStorage.setItem(`3dg.meta.${k}`, JSON.stringify(v)); } catch { /* sin almacenamiento */ } }
};

/** @param {{nube?: {transporte: object, perfil: {email:string, rol:string}}}} opciones  Con "nube" usa el servidor; sin ella, IndexedDB + carpeta de OneDrive. */
export async function createApp({ nube = null } = {}) {
  const store = nube ? await new ApiStore(nube.transporte, { meta: metaLocal }).init() : await new IdbStore().init();
  const ctx = identidad();
  if (nube) ctx.deviceName = nube.perfil.email; // en la nube cada cambio queda a nombre de la persona
  const settings = new SettingsService(store, ctx);
  const sync = nube ? new NubeSync({ store, transporte: nube.transporte, perfil: nube.perfil }) : new SyncService({ store, ctx, getSettings: () => settings.get() });
  const recetas = new RecipeService(store, ctx, settings);
  const trabajos = new JobService(store, ctx, settings);
  const pedidos = new OrderService(store, ctx, settings, trabajos);
  const presupuestos = new QuoteService(store, ctx, settings, recetas);
  presupuestos.pedidos = pedidos;
  const productos = new ProductService(store, ctx, settings);
  const stock = new StockService(store, ctx, settings);
  const clientes = new CustomerService(store, ctx, settings);
  const inventario = new InventoryService(store, ctx, settings);
  const app = {
    store, ctx, settings, sync,
    productos,
    importacion: new ImportService({ store, ctx, productos, clientes, stock, inventario }),
    imagenes: new ImageService(store, ctx, settings),
    inventario,
    disponibilidad: new AvailabilityService({ store, settings, stock, pedidos }),
    consumo: new ConsumoService({ store, ctx, productos, recetas, trabajos, inventario }),
    recetas,
    presupuestos,
    escalas: new TierService(store, ctx),
    maquinas: new MachineService(store, ctx, settings),
    trabajos,
    stock,
    catalogos: new CatalogService(store, ctx, settings),
    estadisticas: new StatsService(store, ctx, settings, pedidos, trabajos),
    clientes,
    pedidos,
    permisoPendiente: false,       // hay una carpeta recordada pero Chrome pide reconfirmar el permiso
    almacenamientoPersistente: null,
    soportaCarpeta: !nube && typeof window.showDirectoryPicker === 'function',
    nube: nube ? { email: nube.perfil.email, rol: nube.perfil.rol, transporte: nube.transporte } : null,

    async cerrarSesion() { await nube?.transporte.cerrarSesion(); location.reload(); },

    /** Ejecuta una escritura solo si esta PC tiene el control de edición (modo solo lectura la bloquea). */
    async escribir(fn) { sync.assertCanEdit(); return fn(); },

    setDeviceName(nombre) {
      if (nube) throw new Error('En modo nube los cambios quedan a nombre de tu usuario.');
      const limpio = String(nombre || '').trim();
      if (!limpio) throw new Error('El nombre de la PC no puede estar vacío.');
      ctx.deviceName = limpio;
      ls('set', LS_NAME, limpio);
    },

    /** Elige una carpeta nueva (debe llamarse desde un clic del usuario). */
    async elegirCarpeta() {
      const handle = await window.showDirectoryPicker({ id: '3d-gestion-datos', mode: 'readwrite' });
      await store.setMeta(META_HANDLE, handle);
      app.permisoPendiente = false;
      return sync.attach(new FsaFolder(handle));
    },

    /** Reconfirma el permiso de la carpeta recordada (clic del usuario). */
    async reconfirmarCarpeta() {
      const handle = await store.getMeta(META_HANDLE);
      if (!handle) return sync.status();
      const permiso = await ensurePermission(handle, true);
      if (permiso !== 'granted') return sync.status();
      app.permisoPendiente = false;
      return sync.attach(new FsaFolder(handle));
    },

    async desconectarCarpeta() {
      await sync.release();
      sync.detach();
      await store.setMeta(META_HANDLE, null);
      app.permisoPendiente = false;
    },

    async registrarRespaldoManual() { await store.setMeta(META_BACKUP_MANUAL, new Date().toISOString()); },
    async ultimoRespaldoManual() { return store.getMeta(META_BACKUP_MANUAL); }
  };

  if (nube) { window.addEventListener('beforeunload', () => store.detener?.()); return app; }

  try {
    if (navigator.storage && navigator.storage.persist) app.almacenamientoPersistente = await navigator.storage.persist();
  } catch { app.almacenamientoPersistente = null; }

  // Reconectar con la carpeta recordada, si hay una y Chrome mantiene el permiso.
  try {
    const handle = await store.getMeta(META_HANDLE);
    if (handle) {
      if ((await ensurePermission(handle, false)) === 'granted') await sync.attach(new FsaFolder(handle));
      else app.permisoPendiente = true;
    }
  } catch (e) {
    console.error('No se pudo reabrir la carpeta recordada', e);
    app.permisoPendiente = true;
  }

  // Liberar el bloqueo al cerrar la pestaña (si no llega a ejecutarse, el bloqueo vence solo).
  window.addEventListener('pagehide', () => { sync.release().catch(() => {}); });
  return app;
}
