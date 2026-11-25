// Registrar consumo: atajo que crea, inicia y cierra un trabajo de impresión en un solo paso (receta → trabajo → cierre),
// para que el consumo suelto quede en el historial, en el costo real, en las horas de la impresora y en las estadísticas.
// Orígenes: un producto existente, un producto nuevo (crea producto y receta mínima) o sin producto (pruebas, calibración).
// Resultados: bueno (entra a stock), falla, regalo, muestra o prueba (estos tres últimos son pérdidas con motivo).

import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, audit } from './records.js';
import { productoVacio } from '../domain/productRules.js';
import { coloresDeVersion } from '../domain/recipeRules.js';
import { norm } from '../domain/importRules.js';
import { formatGrams } from '../domain/money.js';

export const ORIGENES = ['producto', 'nuevo', 'sin'];
export const RESULTADOS_CONSUMO = ['bueno', 'falla', 'regalo', 'muestra', 'prueba'];
export const MAX_BOBINAS = 6;
const CODIGO_SISTEMA = 'SIN-PRODUCTO';

/** Cómo se traduce cada resultado al cierre del trabajo. */
const CIERRE = {
  bueno: { resultado: 'ok', destino: 'stock', conPiezas: true },
  falla: { resultado: 'fallido', destino: 'falla', conPiezas: false },
  regalo: { resultado: 'ok', destino: 'regalo', conPiezas: true },
  muestra: { resultado: 'ok', destino: 'muestra', conPiezas: true },
  prueba: { resultado: 'fallido', destino: 'prueba', conPiezas: false }
};
export const ETIQUETA_RESULTADO = { bueno: 'Piezas buenas (entran a stock)', falla: 'Falla (pérdida)', regalo: 'Regalo (pérdida)', muestra: 'Muestra (pérdida)', prueba: 'Prueba o calibración' };

export class ConsumoService {
  /** @param deps { store, ctx, settings, productos, recetas, trabajos, inventario, maquinas } */
  constructor({ store, ctx, productos, recetas, trabajos, inventario }) { Object.assign(this, { store, ctx, productos, recetas, trabajos, inventario }); }

  /** Receta y versión con la que se fabrica un producto (la primera receta activa con versión vigente, o la indicada). */
  async #versionDe(productId, recipeVersionId = null) {
    const [recetas, versiones] = await Promise.all([this.store.getAll('recipes'), this.store.getAll('recipeVersions')]);
    if (recipeVersionId) {
      const v = versiones.find((x) => x.id === recipeVersionId && !x.deletedAt);
      const r = v && recetas.find((x) => x.id === v.recipeId && !x.deletedAt);
      if (!v || !r || r.productId !== productId) throw new ValidationError('La receta elegida no es del producto.');
      return v;
    }
    const r = recetas.find((x) => !x.deletedAt && x.estado !== 'descontinuada' && x.productId === productId && x.versionVigenteId);
    const v = r && versiones.find((x) => x.id === r.versionVigenteId && !x.deletedAt);
    if (!v) throw new ValidationError('Este producto no tiene una receta con versión vigente: elegí "Producto nuevo" o creá su receta en Recetas.');
    return v;
  }

  /** Producto interno (oculto en las listas) que agrupa los consumos sin producto. */
  async #productoSistema(clave) {
    let p = (await this.store.getAll('products')).find((x) => x.sistema && !x.deletedAt);
    if (!p) {
      p = newRecord({ ...productoVacio(), code: CODIGO_SISTEMA, nombre: 'Pruebas y consumos sin producto', descripcion: 'Uso interno: agrupa los consumos registrados sin producto.', sistema: true }, this.ctx);
      await this.store.transaction(['products', 'auditLog'], 'rw', async (tx) => { await tx.add('products', p); await audit(tx, this.ctx, 'producto_sistema', 'products', p.id, 'Producto interno para consumos sin producto'); });
    }
    const rec = (await this.store.getAll('recipes')).find((r) => r.productId === p.id && !r.deletedAt);
    if (rec) return { productId: p.id, versionId: rec.versionVigenteId };
    const { version } = await this.recetas.crear(p.id, { nombre: 'Consumo libre' }, { materialTipo: 'Otro', gramosPlacaCg: 100, minImpresionPlaca: 60, piezasPorPlaca: 1, minPreparacion: 0, minManualUnidad: 0 }, `${clave}:sistema`);
    return { productId: p.id, versionId: version.id };
  }

  /** Receta mínima de un producto nuevo a partir de lo que se imprimió (una placa con todas las piezas). */
  #datosReceta(bobinas, spools, piezas, minutos, machineId) {
    const filas = bobinas.map((b) => ({ s: spools.get(b.spoolId), b }));
    const multi = filas.length > 1;
    const base = { materialTipo: filas[0].s.material || '', piezasPorPlaca: Math.max(1, piezas), minImpresionPlaca: minutos, minPreparacion: 0, minManualUnidad: 0, machineId: machineId || null };
    if (!multi) return { ...base, tipoImpresion: 'unico', color: filas[0].s.color || '', gramosPlacaCg: filas[0].b.piezaCg, gramosSoporteCg: filas[0].b.soporteCg || 0 };
    return { ...base, tipoImpresion: 'multicolor', gramosPlacaCg: 1, colores: filas.map(({ s, b }) => ({ color: s.color || '', gramosCg: b.piezaCg, soporteCg: b.soporteCg || 0 })) };
  }

  /**
   * Sugerencias para completar el formulario: una fila por color de la receta, con la bobina que mejor calza (mismo material y
   * color, con saldo suficiente; primero la de menos saldo) y los gramos de pieza y de soportes previstos para esas piezas.
   */
  async sugerir({ productId, recipeVersionId = null, piezas }) {
    const v = await this.#versionDe(productId, recipeVersionId);
    const q = Math.max(1, Math.trunc(piezas) || 1);
    const placas = Math.ceil(q / v.piezasPorPlaca);
    const spools = (await this.inventario.listarBobinas({ incluirDescartadas: false })).filter((s) => s.estado !== 'agotada');
    const usadas = new Set();
    const filas = coloresDeVersion(v).map((c) => {
      const piezaCg = placas * c.gramosCg; const soporteCg = placas * c.soporteCg;
      const cand = spools.filter((s) => !usadas.has(s.id) && norm(s.material) === norm(v.materialTipo) && (!c.color || norm(s.color) === norm(c.color))).sort((a, b) => (a.saldoCache ?? 0) - (b.saldoCache ?? 0));
      const spool = cand.find((s) => (s.saldoCache ?? 0) >= piezaCg + soporteCg) || cand[0] || null;
      if (spool) usadas.add(spool.id);
      return { color: c.color, material: v.materialTipo, spoolId: spool ? spool.id : null, piezaCg, soporteCg };
    });
    return { recipeVersionId: v.id, machineId: v.machineId || null, minutos: placas * v.minImpresionPlaca, placas, filas };
  }

  /**
   * @param datos { origen, productId?, recipeVersionId?, nombreNuevo?, resultado, piezas, machineId, minutosReales,
   *   bobinas:[{spoolId, piezaCg, soporteCg}], motivo?, ajustar? }  ajustar=true corrige saldos que no alcanzan (con motivo automático).
   */
  async registrar(datos, clave) {
    const problemas = this.validar(datos);
    if (problemas.length) throw new ValidationError('El consumo tiene errores.', problemas);
    const cierre = CIERRE[datos.resultado];
    const piezas = cierre.conPiezas ? datos.piezas : (Number.isSafeInteger(datos.piezas) && datos.piezas > 0 ? datos.piezas : 1);
    const spools = new Map((await this.inventario.listarBobinas({})).map((s) => [s.id, s]));
    for (const b of datos.bobinas) if (!spools.get(b.spoolId)) throw new NotFoundError('spools', b.spoolId);

    let productId; let versionId; let ajustes = null; let producto = null;
    if (datos.origen === 'producto') {
      productId = datos.productId; versionId = (await this.#versionDe(productId, datos.recipeVersionId || null)).id;
    } else if (datos.origen === 'nuevo') {
      producto = await this.productos.crear({ nombre: datos.nombreNuevo }, `${clave}:producto`);
      productId = producto.id;
      const { version } = await this.recetas.crear(productId, { nombre: 'Estándar' }, this.#datosReceta(datos.bobinas, spools, piezas, datos.minutosReales, datos.machineId), `${clave}:receta`);
      versionId = version.id;
    } else {
      const sis = await this.#productoSistema(clave); productId = sis.productId; versionId = sis.versionId;
      ajustes = { piezasPorPlaca: piezas, gramosPlacaCg: Math.max(1, datos.bobinas.reduce((a, b) => a + b.piezaCg, 0)), gramosSoporteCg: datos.bobinas.reduce((a, b) => a + (b.soporteCg || 0), 0), minImpresionPlaca: datos.minutosReales };
    }

    const job = await this.trabajos.planificar({ recipeVersionId: versionId, piezasPrevistas: piezas, machineId: datos.machineId, notas: `Consumo registrado${datos.motivo ? `: ${datos.motivo}` : ''}`, ajustes }, `${clave}:plan`);
    try {
      await this.trabajos.iniciar(job.id, datos.machineId, { retroactivo: true });
      const piezasBuenas = cierre.conPiezas ? piezas : 0;
      const motivo = String(datos.motivo ?? '').trim() || (datos.resultado === 'prueba' ? 'Prueba o calibración' : '');
      const motivoAjuste = 'Saldo corregido al registrar un consumo';
      const insumos = datos.ajustar && piezasBuenas > 0 ? (await this.trabajos.insumosDelCierre(job.id, piezasBuenas)).map((i) => ({ supplyId: i.supplyId, ajusteMotivo: motivoAjuste })) : [];
      const cerrado = await this.trabajos.cerrar(job.id, {
        resultado: cierre.resultado, destino: cierre.destino, piezasBuenas, minutosReales: datos.minutosReales, minutosManuales: 0, motivoFalla: motivo,
        consumos: datos.bobinas.map((b) => ({ spoolId: b.spoolId, gramosCg: b.piezaCg + (b.soporteCg || 0), ...(datos.ajustar ? { ajusteMotivo: motivoAjuste } : {}) })), insumos
      }, `${clave}:cierre`);
      return { trabajo: cerrado, productId, producto, gramosCg: datos.bobinas.reduce((a, b) => a + b.piezaCg + (b.soporteCg || 0), 0), resumen: `${formatGrams(datos.bobinas.reduce((a, b) => a + b.piezaCg + (b.soporteCg || 0), 0))} descontados · ${datos.minutosReales} min de impresión` };
    } catch (e) {
      // Si no se pudo cerrar (por ejemplo, saldo insuficiente), el trabajo creado no queda pendiente.
      try { await this.trabajos.cancelar(job.id, 'No se pudo registrar el consumo'); } catch { /* ya no estaba abierto */ }
      throw e;
    }
  }

  validar(d) {
    const e = [];
    if (!ORIGENES.includes(d?.origen)) e.push('Indicá si el consumo es de un producto, de un producto nuevo o sin producto.');
    if (!RESULTADOS_CONSUMO.includes(d?.resultado)) e.push('Indicá el resultado (piezas buenas, falla, regalo, muestra o prueba).');
    if (d?.origen === 'producto' && !d.productId) e.push('Elegí el producto.');
    if (d?.origen === 'nuevo' && !String(d.nombreNuevo ?? '').trim()) e.push('Escribí el nombre del producto nuevo.');
    if (d?.origen === 'sin' && ['bueno', 'regalo', 'muestra'].includes(d.resultado)) e.push('Sin producto solo se puede registrar una falla o una prueba.');
    if (CIERRE[d?.resultado]?.conPiezas && !(Number.isSafeInteger(d.piezas) && d.piezas >= 1)) e.push('Indicá cuántas piezas son (un entero de 1 o más).');
    if (!d?.machineId) e.push('Elegí la impresora.');
    if (!Number.isSafeInteger(d?.minutosReales) || d.minutosReales <= 0) e.push('Indicá el tiempo de impresión (mayor que cero).');
    if (['falla', 'regalo', 'muestra'].includes(d?.resultado) && !String(d.motivo ?? '').trim()) e.push(d.resultado === 'falla' ? 'Indicá qué pasó en la falla.' : 'Indicá el motivo (para quién o para qué).');
    const bs = Array.isArray(d?.bobinas) ? d.bobinas : [];
    if (!bs.length) e.push('Cargá al menos una bobina con los gramos usados.');
    if (bs.length > MAX_BOBINAS) e.push(`Como máximo ${MAX_BOBINAS} bobinas.`);
    const vistas = new Set();
    bs.forEach((b, i) => {
      if (!b.spoolId) e.push(`Elegí la bobina ${i + 1}.`); else if (vistas.has(b.spoolId)) e.push('Una misma bobina aparece dos veces: sumá los gramos en una sola fila.'); else vistas.add(b.spoolId);
      const p = b.piezaCg ?? 0; const s = b.soporteCg ?? 0;
      if (!Number.isSafeInteger(p) || p < 0 || !Number.isSafeInteger(s) || s < 0 || p + s <= 0) e.push(`Los gramos de la bobina ${i + 1} deben ser mayores que cero.`);
      else if (d?.origen === 'nuevo' && p <= 0) e.push(`Para crear el producto nuevo cargá los gramos de pieza de la bobina ${i + 1}.`);
    });
    return e;
  }
}
