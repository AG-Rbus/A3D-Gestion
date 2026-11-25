import test from 'node:test';
import assert from 'node:assert/strict';
import { crearSimulacion } from '../src/services/simuladorService.js';
import { checkIntegrity } from '../src/domain/integrity.js';

test('simulador: recorre todo el circuito en memoria y el inventario queda coherente', async () => {
  const sim = await crearSimulacion({ cantidad: 20 });
  const valor = (f, k) => f.find((x) => x.clave === k).valor;
  assert.equal(valor(await sim.foto(), 'pedido'), '—');
  const disp = [];
  for (const paso of sim.pasos) { const r = await paso.ejecutar(); assert.ok(r.notas.length, paso.titulo); if (r.disponibilidad) disp.push(r.disponibilidad); }
  assert.equal(disp.length, 1); assert.equal(disp[0].estado, 'ok');
  const f = await sim.foto();
  assert.match(valor(f, 'pedido'), /entregado/); assert.match(valor(f, 'saldo'), /0,00/);
  assert.equal(valor(f, 'disponible'), '0'); assert.equal(valor(f, 'comprometido'), '0,00 g');
  assert.equal(valor(f, 'argollas'), '80 u');
  assert.deepEqual(checkIntegrity(await sim.store.exportAll()).hallazgos.filter((h) => h.severidad === 'error'), []);
});

test('simulador: cantidades distintas y límites', async () => {
  const sim = await crearSimulacion({ cantidad: 7 });
  for (const p of sim.pasos) await p.ejecutar();
  assert.equal((await sim.foto()).find((x) => x.clave === 'argollas').valor, '93 u');
  assert.equal((await crearSimulacion({ cantidad: -4 })).cantidad, 20);
  assert.equal((await crearSimulacion({ cantidad: 9999 })).cantidad, 500);
});

test('simulador: con precio pactado el total y la rentabilidad usan ese precio', async () => {
  const sim = await crearSimulacion({ cantidad: 20, precioPactado: '900' });
  assert.equal(sim.precioPactado, 900);
  const notas = [];
  for (const p of sim.pasos) notas.push(...(await p.ejecutar()).notas);
  assert.ok(notas.some((n) => /18\.000,00/.test(n) && /900,00/.test(n) && /pactado/.test(n)), notas.join('\n'));
  assert.ok(notas.some((n) => /Vendido .*18\.000,00/.test(n)), notas.join('\n'));
  assert.match((await sim.foto()).find((x) => x.clave === 'pedido').valor, /entregado/);
  const bajo = await crearSimulacion({ cantidad: 5, precioPactado: '1' });
  const n2 = []; for (const p of bajo.pasos) n2.push(...(await p.ejecutar()).notas);
  assert.ok(n2.some((n) => /POR DEBAJO del costo/.test(n)));
  assert.equal((await crearSimulacion({ precioPactado: 'abc' })).precioPactado, null);
});
