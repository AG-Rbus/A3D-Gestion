// Casos de uso de máquinas y mantenimiento (tramo 3E). Las horas acumuladas se DERIVAN de los trabajos cerrados
// (más las horas previas de uso declaradas): no se guardan, así no pueden quedar desactualizadas.

import { assertValidMachine, maquinaVacia, validateMaintenance, costoHoraMaquina, ESTADOS_MAQUINA } from '../domain/machineRules.js';
import { ValidationError, NotFoundError } from '../domain/errors.js';
import { newRecord, touch, audit, nextNumber, runOnce } from './records.js';
import { nowIso } from '../domain/hash.js';

const CAMPOS = ['codigo', 'nombre', 'marca', 'modelo', 'fechaAdquisicion', 'costoAdquisicionCentavos', 'vidaUtilHoras', 'mantenimientoHoraCentavos',
  'potenciaW', 'tarifaUsoHoraCentavos', 'minutosIniciales', 'observaciones', 'esDemo'];
const pick = (d) => { const o = {}; for (const k of CAMPOS) if (k in d) o[k] = typeof d[k] === 'string' ? d[k].trim() : d[k]; return o; };

/** Minutos de uso acumulados: previos + minutos reales de los trabajos cerrados en esa máquina (incluye fallidos: la máquina trabajó). */
export function minutosAcumulados(maquina, trabajos) {
  return (maquina.minutosIniciales || 0) + trabajos.filter((j) => j.machineId === maquina.id && j.estado === 'cerrado').reduce((a, j) => a + (j.minutosReales || 0), 0);
}

export class MachineService {
  constructor(store, ctx, settings) { this.store = store; this.ctx = ctx; this.settings = settings; }

  async listar() {
    const [ms, js] = await Promise.all([this.store.getAll('machines'), this.store.getAll('productionJobs')]);
    return ms.filter((m) => !m.deletedAt).map((m) => ({ ...m, minutosAcumulados: minutosAcumulados(m, js), costoHora: costoHoraMaquina(m) }))
      .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'es', { numeric: true }));
  }

  async obtener(id) {
    const m = await this.store.get('machines', id);
    if (!m || m.deletedAt) throw new NotFoundError('machines', id);
    const [js, logs] = await Promise.all([this.store.getAll('productionJobs'), this.store.getAll('maintenanceLogs')]);
    return {
      maquina: { ...m, minutosAcumulados: minutosAcumulados(m, js), costoHora: costoHoraMaquina(m) },
      mantenimientos: logs.filter((l) => l.machineId === id).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.createdAt.localeCompare(a.createdAt))
    };
  }

  async crear(datos, clave) {
    const settings = await this.settings.get();
    return runOnce(this.store, ['machines', 'counters'], clave, this.ctx, async (tx) => {
      const existentes = await tx.getAll('machines');
      const base = { ...maquinaVacia(), ...pick(datos) };
      if (!base.codigo) {
        const usados = new Set(existentes.filter((m) => !m.deletedAt).map((m) => String(m.codigo).toLowerCase()));
        for (let i = 0; i < 1000 && !base.codigo; i++) { const c = await nextNumber(tx, 'maquina', settings, this.ctx); if (!usados.has(c.toLowerCase())) base.codigo = c; }
      }
      const rec = newRecord({ ...base, estado: 'operativa' }, this.ctx);
      assertValidMachine(rec, existentes);
      await tx.add('machines', rec);
      await audit(tx, this.ctx, 'maquina_creada', 'machines', rec.id, `Máquina ${rec.codigo} (${rec.nombre}) creada`);
      return rec;
    });
  }

  async actualizar(id, cambios) {
    return this.store.transaction(['machines', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('machines', id);
      if (!a || a.deletedAt) throw new NotFoundError('machines', id);
      const n = touch(a, pick(cambios), this.ctx);
      assertValidMachine(n, await tx.getAll('machines'));
      await tx.put('machines', n);
      await audit(tx, this.ctx, 'maquina_actualizada', 'machines', id, `Máquina ${n.codigo} actualizada`);
      return n;
    });
  }

  async cambiarEstado(id, estado, motivo = '') {
    if (!ESTADOS_MAQUINA.includes(estado)) throw new ValidationError('El estado de la máquina no es válido.');
    return this.store.transaction(['machines', 'productionJobs', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('machines', id);
      if (!a || a.deletedAt) throw new NotFoundError('machines', id);
      if (a.estado === estado) throw new ValidationError('La máquina ya está en ese estado.');
      if (estado !== 'operativa' && (await tx.getAll('productionJobs')).some((j) => j.machineId === id && j.estado === 'en_curso')) {
        throw new ValidationError(`${a.codigo} tiene un trabajo en curso: cerralo o cancelalo antes de cambiar su estado.`);
      }
      const n = touch(a, { estado }, this.ctx);
      await tx.put('machines', n);
      await audit(tx, this.ctx, 'maquina_estado', 'machines', id, `Máquina ${a.codigo}: ${a.estado} → ${estado}${motivo ? ` (${String(motivo).trim()})` : ''}`);
      return n;
    });
  }

  /** Solo sin trabajos ni mantenimientos asociados. */
  async eliminar(id) {
    return this.store.transaction(['machines', 'productionJobs', 'maintenanceLogs', 'recipeVersions', 'auditLog'], 'rw', async (tx) => {
      const a = await tx.get('machines', id);
      if (!a || a.deletedAt) throw new NotFoundError('machines', id);
      const usos = [];
      if ((await tx.getAll('productionJobs')).some((j) => j.machineId === id)) usos.push('trabajos');
      if ((await tx.getAll('maintenanceLogs')).some((l) => l.machineId === id)) usos.push('mantenimientos');
      if ((await tx.getAll('recipeVersions')).some((v) => v.machineId === id && !v.deletedAt)) usos.push('recetas');
      if (usos.length) throw new ValidationError(`No se puede eliminar ${a.codigo}: tiene ${usos.join(', ')}. Pasala a "fuera de servicio" para conservar el historial.`);
      await tx.put('machines', touch(a, { deletedAt: nowIso() }, this.ctx));
      await audit(tx, this.ctx, 'maquina_eliminada', 'machines', id, `Máquina ${a.codigo} eliminada`);
    });
  }

  /** El registro es inmutable (R-11): un error se corrige con un nuevo registro que lo aclare. */
  async registrarMantenimiento(machineId, datos, clave) {
    return runOnce(this.store, ['machines', 'productionJobs', 'maintenanceLogs'], clave, this.ctx, async (tx) => {
      const m = await tx.get('machines', machineId);
      if (!m || m.deletedAt) throw new NotFoundError('machines', machineId);
      const problemas = validateMaintenance(datos);
      if (problemas.length) throw new ValidationError('El mantenimiento tiene errores.', problemas);
      const minutos = minutosAcumulados(m, await tx.getAll('productionJobs'));
      const rec = newRecord({
        machineId, fecha: datos.fecha, tipo: datos.tipo, descripcion: String(datos.descripcion).trim(),
        costoCentavos: datos.costoCentavos ?? 0, minutosMaquinaAlMomento: minutos
      }, this.ctx);
      await tx.add('maintenanceLogs', rec);
      await audit(tx, this.ctx, 'mantenimiento_registrado', 'maintenanceLogs', rec.id, `Mantenimiento ${rec.tipo} en ${m.codigo}: ${rec.descripcion}`);
      return rec;
    });
  }
}
