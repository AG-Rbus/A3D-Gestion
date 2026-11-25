import { MemoryStore } from '../src/repositories/local/memoryStore.js';
import { newRecord } from '../src/services/records.js';

export const ctxA = { deviceId: 'dev-A', deviceName: 'PC-A' };
export const ctxB = { deviceId: 'dev-B', deviceName: 'PC-B' };

export async function nuevoStoreLocal() { return new MemoryStore().init(); }

// STORE=remoto ejecuta TODAS las pruebas de los servicios contra el almacenamiento remoto (PostgreSQL en memoria).
export async function nuevoStore() {
  if (process.env.STORE === 'remoto') { const { nuevoServidor } = await import('./servidorPrueba.js'); return (await nuevoServidor()).dispositivo(); }
  return new MemoryStore().init();
}

/** Crea una bobina de prueba y un movimiento de compra consistente. */
export async function sembrarBobina(store, ctx = ctxA, { codigo = 'B-0001', gramos = 100000 } = {}) {
  const spool = { ...newRecord({ codigo, marca: 'Marca', material: 'PLA', color: 'Rojo', pesoInicialCg: gramos, saldoCache: gramos }, ctx) };
  const mov = { ...newRecord({ fecha: new Date().toISOString(), tipo: 'compra', itemTipo: 'bobina', itemId: spool.id, cantidad: gramos, saldoResultante: gramos, motivo: 'Compra inicial', secuencia: 1 }, ctx) };
  await store.transaction(['spools', 'stockMovements'], 'rw', async (tx) => {
    await tx.add('spools', spool);
    await tx.add('stockMovements', mov);
  });
  return { spool, mov };
}

export async function sembrarImagen(store, contenido = 'imagen-de-prueba') {
  const { sha256Hex } = await import('../src/domain/hash.js');
  const bytes = new TextEncoder().encode(contenido);
  const hash = await sha256Hex(bytes);
  await store.putBlob(hash, new Blob([bytes]));
  return hash;
}
