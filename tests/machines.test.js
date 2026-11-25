import test from 'node:test';
import assert from 'node:assert/strict';
import { nuevoStore, ctxA } from './helpers.js';
import { SettingsService } from '../src/services/settingsService.js';
import { MachineService, minutosAcumulados } from '../src/services/machineService.js';
import { newRecord } from '../src/services/records.js';
import { checkIntegrity } from '../src/domain/integrity.js';
import { validateMachine, maquinaVacia, costoHoraMaquina, validateMaintenance } from '../src/domain/machineRules.js';

async function entorno() {
  const store = await nuevoStore();
  const maquinas = new MachineService(store, ctxA, new SettingsService(store, ctxA));
  let n = 0;
  return { store, maquinas, clave: () => `op-${++n}`, datos: (x = {}) => ({ nombre: 'Bambu A1', marca: 'Bambu Lab', modelo: 'A1', potenciaW: 150, costoAdquisicionCentavos: 80000000, vidaUtilHoras: 4000, mantenimientoHoraCentavos: 500, ...x }) };
}
const cerrarJob = (store, machineId, minutos, extra = {}) => store.transaction(['productionJobs'], 'rw', (tx) => tx.add('productionJobs', newRecord({ machineId, estado: 'cerrado', minutosReales: minutos, ...extra }, ctxA)));

test('validateMachine y costoHoraMaquina (la tarifa manual reemplaza al desgaste)', () => {
  const ok = { ...maquinaVacia(), id: 'a', codigo: 'M-01', nombre: 'X' };
  assert.deepEqual(validateMachine(ok), []);
  assert.ok(validateMachine({ ...ok, nombre: '' }).some((m) => /nombre/.test(m)));
  assert.ok(validateMachine({ ...ok, vidaUtilHoras: 0 }).some((m) => /vida útil/.test(m)));
  assert.ok(validateMachine({ ...ok, codigo: 'm-01' }, [{ id: 'b', codigo: 'M-01' }]).some((m) => /Ya existe/.test(m)));
  assert.deepEqual(costoHoraMaquina({ costoAdquisicionCentavos: 80000000, vidaUtilHoras: 4000, mantenimientoHoraCentavos: 500 }), { centavos: 20500, origen: 'calculado' }); // $800.000/4000 h = $200 + $5
  assert.deepEqual(costoHoraMaquina({ costoAdquisicionCentavos: 80000000, vidaUtilHoras: 4000, mantenimientoHoraCentavos: 500, tarifaUsoHoraCentavos: 30000 }), { centavos: 30000, origen: 'manual' });
  assert.deepEqual(costoHoraMaquina({}), { centavos: 0, origen: 'sin_datos' });
  assert.ok(validateMaintenance({ tipo: 'x', descripcion: '', fecha: 'ayer' }).length === 3);
});

test('crear máquina: código automático, único; el estado inicial es operativa', async () => {
  const { maquinas, clave, datos } = await entorno();
  const a = await maquinas.crear(datos(), clave());
  const b = await maquinas.crear(datos({ nombre: 'Elegoo' }), clave());
  assert.deepEqual([a.codigo, b.codigo], ['M-01', 'M-02']);
  assert.equal(a.estado, 'operativa');
  await assert.rejects(() => maquinas.crear(datos({ codigo: 'M-01' }), clave()), (e) => e.detalle.some((d) => /Ya existe/.test(d)));
  await assert.rejects(() => maquinas.crear(datos({ nombre: '' }), clave()), (e) => e.detalle.some((d) => /nombre/.test(d)));
  assert.equal((await maquinas.listar()).length, 2);
  await assert.rejects(() => maquinas.crear(datos(), 'op-1'), (e) => e.codigo === 'DUPLICADA');
});

test('horas acumuladas: derivadas de trabajos cerrados + horas previas', async () => {
  const { maquinas, store, clave, datos } = await entorno();
  const m = await maquinas.crear(datos({ minutosIniciales: 600 }), clave());
  await cerrarJob(store, m.id, 120);
  await cerrarJob(store, m.id, 30, { resultado: 'fallido' });
  await store.transaction(['productionJobs'], 'rw', (tx) => tx.add('productionJobs', newRecord({ machineId: m.id, estado: 'en_curso', minutosReales: 999 }, ctxA)));
  assert.equal((await maquinas.obtener(m.id)).maquina.minutosAcumulados, 750);
  assert.equal(minutosAcumulados(m, []), 600);
});

test('mantenimiento: registro inmutable con las horas de la máquina al momento', async () => {
  const { maquinas, store, clave, datos } = await entorno();
  const m = await maquinas.crear(datos(), clave());
  await cerrarJob(store, m.id, 90);
  const l = await maquinas.registrarMantenimiento(m.id, { tipo: 'preventivo', descripcion: 'Lubricación de ejes', fecha: '2026-10-15', costoCentavos: 150000 }, clave());
  assert.equal(l.minutosMaquinaAlMomento, 90);
  await assert.rejects(() => maquinas.registrarMantenimiento(m.id, { tipo: 'preventivo', descripcion: '', fecha: '2026-10-15' }, clave()), (e) => e.detalle.length > 0);
  assert.equal((await maquinas.obtener(m.id)).mantenimientos.length, 1);
  await assert.rejects(() => store.transaction(['maintenanceLogs'], 'rw', (tx) => tx.put('maintenanceLogs', { ...l, descripcion: 'cambiada' })), /inmutable|immutable|No se puede/i);
  assert.deepEqual(checkIntegrity(await store.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});

test('estado: no se saca de servicio con un trabajo en curso; eliminar solo sin historial', async () => {
  const { maquinas, store, clave, datos } = await entorno();
  const m = await maquinas.crear(datos(), clave());
  await store.transaction(['productionJobs'], 'rw', (tx) => tx.add('productionJobs', newRecord({ machineId: m.id, estado: 'en_curso' }, ctxA)));
  await assert.rejects(() => maquinas.cambiarEstado(m.id, 'mantenimiento'), /trabajo en curso/);
  await assert.rejects(() => maquinas.cambiarEstado(m.id, 'operativa'), /ya está/);
  await assert.rejects(() => maquinas.eliminar(m.id), /trabajos/);
  const libre = await maquinas.crear(datos({ nombre: 'Otra' }), clave());
  assert.equal((await maquinas.cambiarEstado(libre.id, 'fuera_de_servicio', 'Rota')).estado, 'fuera_de_servicio');
  await maquinas.eliminar(libre.id);
  assert.equal((await maquinas.listar()).length, 1);
});
