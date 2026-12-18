// Disponibilidad de lo que hace falta para fabricar y entregar los ítems de un presupuesto:
// producto terminado, filamento (por bobina elegida o por material y color) e insumos de la receta.
// Solo lee: no reserva ni cambia nada. Descuenta lo que otros pedidos y trabajos ya necesitan (demanda pendiente).

import { calcularCosto } from '../domain/pricing.js';
import { coloresDeVersion } from '../domain/recipeRules.js';
import { ajustesDeEntrada, versionEfectiva, repartoPendiente } from '../domain/jobRules.js';
import { estadoDisponibilidad, peorEstado } from '../domain/availabilityRules.js';
import { norm } from '../domain/importRules.js';

export class AvailabilityService {
  constructor({ store, settings, stock, pedidos }) { this.store = store; this.settings = settings; this.stock = stock; this.pedidos = pedidos; }

  /**
   * @param {Array<{id:string, descripcion?:string, entrada:object, productId?:string|null, variantId?:string|null, recipeVersionId?:string|null}>} items
   * @returns {{ estado, lineas:[...], porItem: Record<string, {estado, lineas}> }}
   */
  async evaluar(items) {
    const [settings, spools, insumos, terminados, demanda, versiones] = await Promise.all([
      this.settings.get(), this.store.getAll('spools'), this.stock.listarInsumos(), this.stock.listarTerminados(), this.pedidos.demandaPendiente(), this.store.getAll('recipeVersions')
    ]);
    const bobinasVivas = spools.filter((s) => !s.deletedAt && s.estado !== 'descartada' && s.estado !== 'agotada');
    const necesidades = new Map(); // clave -> { tipo, etiqueta, unidad, necesita, items:Set }
    const porItem = {};
    const sumar = (itemId, clave, datos, cantidad) => {
      if (!(cantidad > 0)) return;
      const n = necesidades.get(clave) || { ...datos, clave, necesita: 0, items: new Set() };
      n.necesita += cantidad; n.items.add(itemId); necesidades.set(clave, n);
    };

    for (const it of items) {
      const en = it.entrada; const cantidad = en.cantidad;
      const linea = { terminado: null, aFabricar: cantidad };
      porItem[it.id] = linea;
      if (it.productId) {
        const hay = terminados.filter((f) => f.productId === it.productId && (!it.variantId || f.variantId === it.variantId)).reduce((a, f) => a + f.disponible, 0);
        linea.terminado = { hay, necesita: cantidad };
        linea.aFabricar = Math.max(0, cantidad - hay);
      }
      if (linea.aFabricar <= 0) continue;
      const q = linea.aFabricar;
      // --- filamento
      const ver = it.recipeVersionId ? versiones.find((v) => v.id === it.recipeVersionId) : null;
      const partes = Array.isArray(en.reparto) && en.reparto.length
        ? repartoPendiente(en.reparto, cantidad, q).map((l) => ({ q: l.unidades, colores: l.colores }))
        : [{ q, colores: null }];
      for (const parte of partes) {
      const placas = en.piezasPorPlaca > 0 ? Math.ceil(parte.q / en.piezasPorPlaca) : 0;
      let porColor;
      if ((ver && ver.tipoImpresion === 'multicolor') || en.coloresDef?.length > 1) {
        // Manda lo cargado en el ítem: se parte de la receta con los parámetros cotizados (gramos y soportes repartidos entre los colores).
        const baseVer = ver || { tipoImpresion: 'unico', materialTipo: en.materialTipo, color: en.color || '', piezasPorPlaca: en.piezasPorPlaca, gramosPlacaCg: en.gramosPlacaCg, gramosSoporteCg: en.gramosSoporteCg, minImpresionPlaca: en.minImpresionPlaca };
        const aj = ajustesDeEntrada(en, spools) || {};
        const vef = versionEfectiva(baseVer, { ...aj, colores: parte.colores || aj.colores });
        porColor = coloresDeVersion(vef).map((c) => ({ color: c.color, cg: placas * c.totalCg }));
      } else {
        let total = placas * ((en.gramosPlacaCg || 0) + (en.gramosSoporteCg || 0));
        try { total = calcularCosto({ ...en, cantidad: parte.q }, { tarifas: settings.tarifas, precios: settings.precios }).gramosTotalesCg; } catch { /* entrada incompleta: se usa el cálculo simple */ }
        porColor = [{ color: parte.colores?.[0] || en.color || '', cg: total }];
      }
      for (const c of porColor) {
        if (en.spoolId && porColor.length === 1 && !parte.colores) {
          const b = spools.find((s) => s.id === en.spoolId);
          sumar(it.id, `bobina:${en.spoolId}`, { tipo: 'filamento', etiqueta: b ? `Bobina ${b.codigo} (${b.material} ${b.color})` : 'Bobina elegida', unidad: 'g', hay: b ? Math.max(0, b.saldoCache ?? 0) : 0, comprometido: 0 }, c.cg);
        } else if (!en.materialTipo) {
          sumar(it.id, 'sin-material', { tipo: 'filamento', etiqueta: 'Material sin indicar', unidad: 'g', sinDatos: true, hay: 0, comprometido: 0 }, c.cg);
        } else {
          const t = (x) => norm(x);
          const mat = t(en.materialTipo); const col = t(c.color);
          const hay = bobinasVivas.filter((b) => t(b.material) === mat && (!col || t(b.color) === col)).reduce((a, b) => a + Math.max(0, b.saldoCache ?? 0), 0);
          const comp = Object.entries(demanda.filamento).filter(([k]) => { const [m, cc] = k.split('|'); return m === mat && (!col || cc === col); }).reduce((a, [, v]) => a + v, 0);
          sumar(it.id, `${mat}|${col}`, { tipo: 'filamento', etiqueta: `${en.materialTipo}${c.color ? ` ${c.color}` : ' (cualquier color)'}`, unidad: 'g', hay, comprometido: comp }, c.cg);
        }
      }
      }
      // --- insumos de la receta (solo los vinculados a un insumo del inventario)
      for (const l of en.lineas || []) {
        if (l.tipo !== 'insumo' || !l.supplyId) continue;
        const s = insumos.find((x) => x.id === l.supplyId);
        sumar(it.id, `insumo:${l.supplyId}`, { tipo: 'insumo', etiqueta: s?.nombre || l.descripcion || 'Insumo', unidad: s?.unidad || l.unidad || 'u', hay: s?.stockMilli ?? 0, comprometido: demanda.insumos[l.supplyId] || 0 },
          l.aplicaA === 'pieza' ? l.cantidadMilli * q : l.cantidadMilli);
      }
    }

    const lineas = [...necesidades.values()].map((n) => {
      if (n.sinDatos) return { ...n, items: [...n.items], estado: 'sin_datos', faltante: 0, libre: 0 };
      return { ...n, items: [...n.items], ...estadoDisponibilidad(n.necesita, n.hay, n.comprometido) };
    });
    for (const it of items) {
      const propias = lineas.filter((l) => l.items.includes(it.id));
      porItem[it.id] = { ...porItem[it.id], lineas: propias, estado: peorEstado(propias.map((l) => l.estado)) };
    }
    return { estado: peorEstado(lineas.map((l) => l.estado)), lineas, porItem };
  }
}
