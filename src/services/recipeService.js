// Casos de uso de recetas versionadas (tramo 3D). Ver documentacion/02 (Recipe, RecipeVersion, RecipeLine) y documentacion/03 (R-09).
// Reglas: una versión es inmutable una vez usada (en un trabajo, presupuesto o pedido): para cambiarla se crea una versión nueva,
// así los costos históricos no se alteran. Las versiones sin uso se pueden editar. La estimación de costo no se guarda.

import {
  assertValidRecipe, assertValidVersion, assertValidLine, versionVacia, lineaVacia, estimarCosto, referenciaDeBobinas
} from '../domain/recipeRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';
import { costoHoraMaquina } from '../domain/machineRules.js';

const CAMPOS_VERSION = Object.keys(versionVacia());
const CAMPOS_LINEA = ['tipo', 'descripcion', 'supplyId', 'cantidadMilli', 'unidad', 'costoUnitarioCentavos', 'aplicaA'];
const COLS_USO = ['productionJobs', 'quoteItems', 'orderItems'];
const COLS = ['recipes', 'recipeVersions', 'recipeLines'];

/** Multicolor: el total por placa siempre es la suma de los colores (lo demás del sistema usa ese total). Un solo color: sin lista de colores. */
function normalizarVersion(v) {
  if (v.tipoImpresion === 'multicolor' && Array.isArray(v.colores)) {
    // Una receta multicolor con soportes propios por color: el soporte total de la versión es la suma. Si ningún color trae soporte
    // (datos anteriores o carga mínima), se conserva el total de la versión, que se asigna al primer color.
    const conSoporte = v.colores.some((c) => c?.soporteCg !== undefined && c?.soporteCg !== null);
    v.colores = v.colores.map((c) => ({ color: String(c?.color ?? '').trim(), gramosCg: c?.gramosCg, ...(conSoporte ? { soporteCg: c?.soporteCg ?? 0 } : {}) }));
    if (v.colores.every((c) => Number.isSafeInteger(c.gramosCg))) v.gramosPlacaCg = v.colores.reduce((a, c) => a + c.gramosCg, 0);
    if (conSoporte && v.colores.every((c) => Number.isSafeInteger(c.soporteCg ?? 0))) v.gramosSoporteCg = v.colores.reduce((a, c) => a + (c.soporteCg || 0), 0);
  } else if (v.tipoImpresion !== 'multicolor') { v.tipoImpresion = 'unico'; v.colores = []; }
  return v;
}
const pick = (d, claves) => { const o = {}; for (const k of claves) if (k in d) o[k] = typeof d[k] === 'string' ? d[k].trim() : d[k]; return o; };
const sinMeta = ({ id, createdAt, updatedAt, createdBy, updatedBy, schemaVersion, ...resto }) => resto; // eslint-disable-line no-unused-vars

/** ¿Alguna versión de esta lista está referenciada por trabajos, presupuestos o pedidos? */
async function versionesUsadas(tx) {
  const usadas = new Set();
  for (const c of COLS_USO) for (const x of await tx.getAll(c)) if (x.recipeVersionId) usadas.add(x.recipeVersionId);
  return usadas;
}

/**
 * Copia la versión vigente de una receta (con sus líneas) como versión 1 de una receta nueva.
 * Se usa al duplicar una receta y al duplicar un producto. Debe correr dentro de una transacción con COLS.
 */
export async function clonarReceta(tx, ctx, receta, { productId, variantId = null, nombre }) {
  const vigente = receta.versionVigenteId ? await tx.get('recipeVersions', receta.versionVigenteId) : null;
  const nueva = newRecord({ productId, variantId, nombre, versionVigenteId: null }, ctx);
  await tx.add('recipes', nueva);
  let v1 = null;
  if (vigente) {
    v1 = newRecord({ ...sinMeta(vigente), recipeId: nueva.id, numero: 1, deletedAt: undefined }, ctx);
    delete v1.deletedAt;
    await tx.add('recipeVersions', v1);
    for (const l of (await tx.getAll('recipeLines')).filter((x) => x.recipeVersionId === vigente.id && !x.deletedAt)) {
      await tx.add('recipeLines', newRecord({ ...sinMeta(l), recipeVersionId: v1.id }, ctx));
    }
    await tx.put('recipes', touch(nueva, { versionVigenteId: v1.id }, ctx));
  }
  return { receta: nueva, version: v1 };
}

export class RecipeService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  // ---------- Consulta ----------
  async listar() {
    const [recetas, versiones, productos] = await Promise.all([this.store.getAll('recipes'), this.store.getAll('recipeVersions'), this.store.getAll('products')]);
    const prod = new Map(productos.map((p) => [p.id, p]));
    return recetas.filter((r) => !r.deletedAt && prod.get(r.productId) && !prod.get(r.productId).deletedAt && !prod.get(r.productId).sistema).map((r) => ({
      ...r, estado: r.estado ?? 'activa', producto: prod.get(r.productId),
      vigente: versiones.find((v) => v.id === r.versionVigenteId) || null,
      nVersiones: versiones.filter((v) => v.recipeId === r.id && !v.deletedAt).length
    }));
  }

  async listarPorProducto(productId) {
    return (await this.listar()).filter((r) => r.productId === productId);
  }

  async obtener(id) {
    const receta = await this.store.get('recipes', id);
    if (!receta || receta.deletedAt) throw new NotFoundError('recipes', id);
    const [producto, versiones, lineas] = await Promise.all([this.store.get('products', receta.productId), this.store.getAll('recipeVersions'), this.store.getAll('recipeLines')]);
    const vs = versiones.filter((v) => v.recipeId === id && !v.deletedAt).sort((a, b) => a.numero - b.numero);
    const usadas = await this.store.transaction(COLS_USO, 'r', (tx) => versionesUsadas(tx));
    return {
      receta, producto, versiones: vs.map((v) => ({ ...v, usada: usadas.has(v.id) })),
      lineas: Object.fromEntries(vs.map((v) => [v.id, lineas.filter((l) => l.recipeVersionId === v.id && !l.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt))]))
    };
  }

  async versionEnUso(versionId) {
    return this.store.transaction(COLS_USO, 'r', async (tx) => (await versionesUsadas(tx)).has(versionId));
  }

  // ---------- Recetas ----------
  /** Crea la receta con su versión 1 (que queda vigente). */
  async crear(productId, { nombre, variantId = null } = {}, datosVersion, clave) {
    return runOnce(this.store, [...COLS, 'products', 'productVariants'], clave, this.ctx, async (tx) => {
      const p = await tx.get('products', productId);
      if (!p || p.deletedAt) throw new NotFoundError('products', productId);
      if (variantId) {
        const v = await tx.get('productVariants', variantId);
        if (!v || v.deletedAt || v.productId !== productId) throw new ValidationError('La variante no pertenece al producto.');
      }
      const rec = newRecord({ productId, variantId, nombre: String(nombre ?? '').trim(), versionVigenteId: null }, this.ctx);
      assertValidRecipe(rec, await tx.getAll('recipes'));
      const ver = newRecord({ ...versionVacia(), ...pick(datosVersion || {}, CAMPOS_VERSION), recipeId: rec.id, numero: 1 }, this.ctx);
      normalizarVersion(ver);
      assertValidVersion(ver);
      await tx.add('recipes', { ...rec, versionVigenteId: ver.id });
      await tx.add('recipeVersions', ver);
      await audit(tx, this.ctx, 'receta_creada', 'recipes', rec.id, `Receta "${rec.nombre}" de ${p.code} creada`);
      return { receta: { ...rec, versionVigenteId: ver.id }, version: ver };
    });
  }

  async renombrar(id, nombre) {
    return this.store.transaction(['recipes', 'auditLog'], 'rw', async (tx) => {
      const r = await tx.get('recipes', id);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', id);
      const n = touch(r, { nombre: String(nombre ?? '').trim() }, this.ctx);
      assertValidRecipe(n, await tx.getAll('recipes'));
      await tx.put('recipes', n);
      await audit(tx, this.ctx, 'receta_renombrada', 'recipes', id, `Receta renombrada a "${n.nombre}"`);
      return n;
    });
  }

  /** Solo si ninguna de sus versiones fue usada. */
  async eliminar(id) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const r = await tx.get('recipes', id);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', id);
      const vs = (await tx.getAll('recipeVersions')).filter((v) => v.recipeId === id && !v.deletedAt);
      const usadas = await versionesUsadas(tx);
      if (vs.some((v) => usadas.has(v.id))) throw new ValidationError(`No se puede eliminar "${r.nombre}": alguna versión ya se usó en trabajos, presupuestos o pedidos y borrarla haría perder ese historial. Usá «Descontinuar receta»: deja de ofrecerse pero se conserva todo.`);
      const ahora = nowIso();
      for (const v of vs) {
        await tx.put('recipeVersions', touch(v, { deletedAt: ahora }, this.ctx));
        for (const l of (await tx.getAll('recipeLines')).filter((x) => x.recipeVersionId === v.id && !x.deletedAt)) await tx.put('recipeLines', touch(l, { deletedAt: ahora }, this.ctx));
      }
      await tx.put('recipes', touch(r, { deletedAt: ahora }, this.ctx));
      await audit(tx, this.ctx, 'receta_eliminada', 'recipes', id, `Receta "${r.nombre}" eliminada`);
    });
  }

  /** Copia la versión vigente como receta nueva (versión 1). Si se indica otro producto, la copia queda en él. */
  async duplicar(id, clave, { productId = null, nombre = null } = {}) {
    return runOnce(this.store, [...COLS, 'products'], clave, this.ctx, async (tx) => {
      const r = await tx.get('recipes', id);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', id);
      const destino = productId || r.productId;
      const p = await tx.get('products', destino);
      if (!p || p.deletedAt) throw new NotFoundError('products', destino);
      const todas = await tx.getAll('recipes');
      let nom = (nombre || `${r.nombre} (copia)`).trim();
      for (let i = 2; todas.some((x) => !x.deletedAt && x.productId === destino && x.nombre.toLowerCase() === nom.toLowerCase()); i++) nom = `${(nombre || r.nombre)} (copia ${i})`;
      const res = await clonarReceta(tx, this.ctx, r, { productId: destino, variantId: destino === r.productId ? r.variantId : null, nombre: nom });
      await audit(tx, this.ctx, 'receta_duplicada', 'recipes', res.receta.id, `Receta "${r.nombre}" duplicada como "${nom}"`);
      return res;
    });
  }

  /**
   * Guardado desde la ficha del producto: cambios de la versión + lista completa de líneas (insumos/otros costos).
   * Si la versión vigente nunca se usó se edita; si ya se usó se crea la siguiente (vigente) y la usada queda intacta.
   * Todo en una transacción e idempotente por clave.
   */
  async guardarDesdeFicha(recipeId, { cambios, lineas = [] }, clave) {
    return runOnce(this.store, [...COLS, ...COLS_USO], clave, this.ctx, async (tx) => {
      const r = await tx.get('recipes', recipeId);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', recipeId);
      const vig = await tx.get('recipeVersions', r.versionVigenteId);
      if (!vig || vig.deletedAt) throw new NotFoundError('recipeVersions', r.versionVigenteId);
      const nueva = (await versionesUsadas(tx)).has(vig.id);
      let destino;
      if (nueva) {
        const numero = Math.max(0, ...(await tx.getAll('recipeVersions')).filter((v) => v.recipeId === recipeId && !v.deletedAt).map((v) => v.numero)) + 1;
        destino = normalizarVersion(newRecord({ ...sinMeta(vig), ...pick(cambios, CAMPOS_VERSION), numero }, this.ctx));
      } else destino = normalizarVersion(touch(vig, pick(cambios, CAMPOS_VERSION), this.ctx));
      assertValidVersion(destino);
      const nuevas = lineas.map((d) => newRecord({ ...lineaVacia(), ...pick(d, CAMPOS_LINEA), recipeVersionId: destino.id }, this.ctx));
      nuevas.forEach((l) => assertValidLine(l));
      if (nueva) { await tx.add('recipeVersions', destino); await tx.put('recipes', touch(r, { versionVigenteId: destino.id }, this.ctx)); }
      else {
        await tx.put('recipeVersions', destino);
        for (const l of (await tx.getAll('recipeLines')).filter((x) => x.recipeVersionId === destino.id && !x.deletedAt)) await tx.put('recipeLines', touch(l, { deletedAt: nowIso() }, this.ctx));
      }
      for (const l of nuevas) await tx.add('recipeLines', l);
      await audit(tx, this.ctx, nueva ? 'version_creada' : 'version_actualizada', 'recipeVersions', destino.id, nueva ? `Versión ${destino.numero} de "${r.nombre}" creada desde la ficha (la ${vig.numero} ya se usó)` : `Versión ${destino.numero} de "${r.nombre}" actualizada desde la ficha`);
      return { version: destino, nueva };
    });
  }

  // ---------- Versiones ----------
  /** Edita una versión SIN uso. Si ya se usó hay que crear una versión nueva. */
  async actualizarVersion(versionId, cambios) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const v = await tx.get('recipeVersions', versionId);
      if (!v || v.deletedAt) throw new NotFoundError('recipeVersions', versionId);
      if ((await versionesUsadas(tx)).has(versionId)) throw new ValidationError(`La versión ${v.numero} ya se usó y no se puede modificar: creá una versión nueva para que los costos históricos no cambien.`);
      const n = touch(v, pick(cambios, CAMPOS_VERSION), this.ctx);
      normalizarVersion(n);
      assertValidVersion(n);
      await tx.put('recipeVersions', n);
      await audit(tx, this.ctx, 'version_actualizada', 'recipeVersions', versionId, `Versión ${v.numero} actualizada`);
      return n;
    });
  }

  /** Crea la versión siguiente copiando otra (por defecto la vigente) y la deja vigente. */
  async crearNuevaVersion(recipeId, desdeVersionId, clave) {
    return runOnce(this.store, COLS, clave, this.ctx, async (tx) => {
      const r = await tx.get('recipes', recipeId);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', recipeId);
      const vs = (await tx.getAll('recipeVersions')).filter((v) => v.recipeId === recipeId && !v.deletedAt);
      const origen = vs.find((v) => v.id === (desdeVersionId || r.versionVigenteId));
      if (!origen) throw new NotFoundError('recipeVersions', desdeVersionId || r.versionVigenteId);
      const numero = Math.max(0, ...vs.map((v) => v.numero)) + 1;
      const nueva = newRecord({ ...sinMeta(origen), numero }, this.ctx);
      await tx.add('recipeVersions', nueva);
      for (const l of (await tx.getAll('recipeLines')).filter((x) => x.recipeVersionId === origen.id && !x.deletedAt)) {
        await tx.add('recipeLines', newRecord({ ...sinMeta(l), recipeVersionId: nueva.id }, this.ctx));
      }
      await tx.put('recipes', touch(r, { versionVigenteId: nueva.id }, this.ctx));
      await audit(tx, this.ctx, 'version_creada', 'recipeVersions', nueva.id, `Versión ${numero} de "${r.nombre}" creada a partir de la ${origen.numero}`);
      return nueva;
    });
  }

  async establecerVigente(recipeId, versionId) {
    return this.store.transaction(['recipes', 'recipeVersions', 'auditLog'], 'rw', async (tx) => {
      const r = await tx.get('recipes', recipeId);
      const v = await tx.get('recipeVersions', versionId);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', recipeId);
      if (!v || v.deletedAt || v.recipeId !== recipeId) throw new ValidationError('La versión no pertenece a la receta.');
      await tx.put('recipes', touch(r, { versionVigenteId: versionId }, this.ctx));
      await audit(tx, this.ctx, 'version_vigente', 'recipes', recipeId, `Versión ${v.numero} de "${r.nombre}" pasó a ser la vigente`);
    });
  }

  /**
   * Elimina UNA versión que nunca se usó (por ejemplo, una creada por error). No se puede eliminar la única versión
   * (para eso se elimina la receta) ni una versión usada en trabajos, presupuestos o pedidos. Si era la vigente,
   * pasa a serlo la última que queda.
   */
  async eliminarVersion(versionId) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const v = await tx.get('recipeVersions', versionId);
      if (!v || v.deletedAt) throw new NotFoundError('recipeVersions', versionId);
      const r = await tx.get('recipes', v.recipeId);
      const hermanas = (await tx.getAll('recipeVersions')).filter((x) => x.recipeId === v.recipeId && !x.deletedAt && x.id !== versionId);
      if (!hermanas.length) throw new ValidationError('Es la única versión de la receta: para quitarla eliminá la receta completa.');
      if ((await versionesUsadas(tx)).has(versionId)) throw new ValidationError(`La versión ${v.numero} ya se usó en trabajos, presupuestos o pedidos y no se puede eliminar (se conserva el historial). Si ya no querés usarla, hacé vigente otra versión.`);
      const ahora = nowIso();
      for (const l of (await tx.getAll('recipeLines')).filter((x) => x.recipeVersionId === versionId && !x.deletedAt)) await tx.put('recipeLines', touch(l, { deletedAt: ahora }, this.ctx));
      await tx.put('recipeVersions', touch(v, { deletedAt: ahora }, this.ctx));
      if (r.versionVigenteId === versionId) {
        const nueva = hermanas.sort((a, b) => b.numero - a.numero)[0];
        await tx.put('recipes', touch(r, { versionVigenteId: nueva.id }, this.ctx));
      }
      await audit(tx, this.ctx, 'version_eliminada', 'recipeVersions', versionId, `Versión ${v.numero} de "${r.nombre}" eliminada`);
    });
  }

  /** Receta descontinuada: conserva todo su historial (trabajos, presupuestos, estadísticas) pero ya no se ofrece para producir ni cotizar. */
  async descontinuar(id, motivo = '') {
    return this.#cambiarEstado(id, 'descontinuada', String(motivo ?? '').trim());
  }
  async reactivar(id) { return this.#cambiarEstado(id, 'activa', ''); }
  async #cambiarEstado(id, estado, motivo) {
    return this.store.transaction(['recipes', 'auditLog'], 'rw', async (tx) => {
      const r = await tx.get('recipes', id);
      if (!r || r.deletedAt) throw new NotFoundError('recipes', id);
      if ((r.estado ?? 'activa') === estado) throw new ValidationError(`La receta ya está ${estado === 'activa' ? 'activa' : 'descontinuada'}.`);
      const n = touch(r, { estado, motivoDescontinuada: estado === 'descontinuada' ? motivo : '' }, this.ctx);
      await tx.put('recipes', n);
      await audit(tx, this.ctx, estado === 'activa' ? 'receta_reactivada' : 'receta_descontinuada', 'recipes', id, `Receta "${r.nombre}" ${estado === 'activa' ? 'reactivada' : `descontinuada${motivo ? `: ${motivo}` : ''}`}`);
      return n;
    });
  }

  // ---------- Líneas (insumos, postprocesado, otros costos) ----------
  async #versionEditable(tx, versionId) {
    const v = await tx.get('recipeVersions', versionId);
    if (!v || v.deletedAt) throw new NotFoundError('recipeVersions', versionId);
    if ((await versionesUsadas(tx)).has(versionId)) throw new ValidationError(`La versión ${v.numero} ya se usó y no se puede modificar: creá una versión nueva.`);
    return v;
  }

  async agregarLinea(versionId, datos) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const v = await this.#versionEditable(tx, versionId);
      const rec = newRecord({ ...lineaVacia(), ...pick(datos, CAMPOS_LINEA), recipeVersionId: versionId }, this.ctx);
      assertValidLine(rec);
      await tx.add('recipeLines', rec);
      await audit(tx, this.ctx, 'linea_agregada', 'recipeLines', rec.id, `Línea "${rec.descripcion}" en la versión ${v.numero}`);
      return rec;
    });
  }

  async actualizarLinea(lineaId, cambios) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const l = await tx.get('recipeLines', lineaId);
      if (!l || l.deletedAt) throw new NotFoundError('recipeLines', lineaId);
      await this.#versionEditable(tx, l.recipeVersionId);
      const n = touch(l, pick(cambios, CAMPOS_LINEA), this.ctx);
      assertValidLine(n);
      await tx.put('recipeLines', n);
      await audit(tx, this.ctx, 'linea_actualizada', 'recipeLines', lineaId, `Línea "${n.descripcion}" actualizada`);
      return n;
    });
  }

  async eliminarLinea(lineaId) {
    return this.store.transaction([...COLS, ...COLS_USO, 'auditLog'], 'rw', async (tx) => {
      const l = await tx.get('recipeLines', lineaId);
      if (!l || l.deletedAt) throw new NotFoundError('recipeLines', lineaId);
      await this.#versionEditable(tx, l.recipeVersionId);
      await tx.put('recipeLines', touch(l, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'linea_eliminada', 'recipeLines', lineaId, `Línea "${l.descripcion}" eliminada`);
    });
  }

  // ---------- Costo estimado ----------
  /** Costo de referencia del material de una versión, a partir de las bobinas cargadas (promedio ponderado). */
  async referenciaMaterial(version) {
    const bobinas = await this.store.getAll('spools');
    const t = (s) => String(s ?? '').trim().toLowerCase();
    const coinciden = bobinas.filter((s) => (version.materialId && s.materialId === version.materialId)
      || (!version.materialId && version.materialTipo && t(s.material) === t(version.materialTipo) && (!version.color || t(s.color) === t(version.color))));
    return referenciaDeBobinas(coinciden);
  }

  async estimarCosto(versionId, cantidad) {
    const version = await this.store.get('recipeVersions', versionId);
    if (!version || version.deletedAt) throw new NotFoundError('recipeVersions', versionId);
    const [settings, lineas, ref] = await Promise.all([
      this.settings.get(), this.store.getAll('recipeLines'), this.referenciaMaterial(version)
    ]);
    // Si la versión tiene impresora asignada, aporta la potencia y el costo por hora (salvo que la versión los fije a mano).
    const maquina = version.machineId ? await this.store.get('machines', version.machineId) : null;
    const efectiva = maquina && !maquina.deletedAt ? {
      ...version,
      potenciaW: version.potenciaW ?? maquina.potenciaW ?? null,
      usoMaquinaHoraCentavos: version.usoMaquinaHoraCentavos ?? (costoHoraMaquina(maquina).origen === 'sin_datos' ? null : costoHoraMaquina(maquina).centavos)
    } : version;
    return estimarCosto({
      version: efectiva, cantidad, refMaterial: ref, tarifas: settings.tarifas, ultimaPlacaCompleta: settings.precios.ultimaPlacaCompleta,
      lineas: lineas.filter((l) => l.recipeVersionId === versionId && !l.deletedAt)
    });
  }
}
