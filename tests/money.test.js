import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmountToCents, formatARS, centsToInputString, roundToStep, divRound, mulDivRound, formatGrams, pctToBp } from '../src/domain/money.js';

test('parseAmountToCents: formatos argentinos y simples', () => {
  const casos = [
    ['1234,56', 123456],
    ['1.234,56', 123456],
    ['$ 1.234,56', 123456],
    ['1,234.56', 123456],
    ['1234.56', 123456],
    ['1.234', 123400],       // punto de miles
    ['1234', 123400],
    ['0,5', 50],
    ['0,05', 5],
    ['10,999', 1100],        // 3er decimal 9 -> redondeo half-up
    ['10,994', 1099],
    ['-25,10', -2510],
    ['1.234.567,89', 123456789]
  ];
  for (const [entrada, esperado] of casos) assert.equal(parseAmountToCents(entrada), esperado, `entrada ${entrada}`);
  assert.equal(parseAmountToCents(19.99), 1999);
  assert.equal(parseAmountToCents(0.1 + 0.2), 30); // el clásico error de coma flotante no se traslada
});

test('parseAmountToCents: rechaza entradas inválidas', () => {
  assert.equal(parseAmountToCents('1,234,567'), 123456700);
  for (const mala of ['', 'abc', '12,3,4', '1..2', '1..2,50', '12.34.567', null, undefined, NaN]) {
    assert.throws(() => parseAmountToCents(mala), /Importe|importe|formato|caracteres/i, `debería fallar: ${mala}`);
  }
});

test('formatARS e inversa', () => {
  assert.equal(formatARS(123456), '$ 1.234,56');
  assert.equal(formatARS(5), '$ 0,05');
  assert.equal(formatARS(0), '$ 0,00');
  assert.equal(formatARS(-2510), '-$ 25,10');
  assert.equal(formatARS(123456789), '$ 1.234.567,89');
  assert.equal(centsToInputString(123456), '1234,56');
  assert.equal(parseAmountToCents(centsToInputString(98765)), 98765);
  assert.throws(() => formatARS(12.5));
});

test('roundToStep: modos y paso', () => {
  assert.equal(roundToStep(12349, { modo: 'cercano', paso: 100 }), 12300);
  assert.equal(roundToStep(12350, { modo: 'cercano', paso: 100 }), 12400); // empate sube
  assert.equal(roundToStep(12301, { modo: 'arriba', paso: 100 }), 12400);
  assert.equal(roundToStep(12300, { modo: 'arriba', paso: 100 }), 12300);
  assert.equal(roundToStep(12399, { modo: 'abajo', paso: 100 }), 12300);
  assert.equal(roundToStep(12345, { paso: 1 }), 12345);
  assert.throws(() => roundToStep(100, { paso: 0 }));
  assert.throws(() => roundToStep(100, { modo: 'raro', paso: 10 }));
});

test('divRound y mulDivRound: half away from zero', () => {
  assert.equal(divRound(5, 2), 3);
  assert.equal(divRound(-5, 2), -3);
  assert.equal(divRound(4, 3), 1);
  assert.equal(divRound(7, 3), 2);
  assert.equal(mulDivRound(10000, 40, 100), 4000);
  assert.equal(mulDivRound(333, 1, 3), 111);
  assert.equal(mulDivRound(1, 1, 3), 0);
  assert.equal(mulDivRound(2, 1, 3), 1);
  assert.throws(() => divRound(1, 0));
  assert.throws(() => divRound(1.5, 2));
});

test('gramos y porcentajes', () => {
  assert.equal(formatGrams(1234), '12,34 g');
  assert.equal(formatGrams(100000), '1.000,00 g');
  assert.equal(pctToBp(12.5), 1250);
  assert.equal(pctToBp(40), 4000);
  assert.throws(() => pctToBp(NaN));
});
