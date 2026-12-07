// Ejecutar con: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  norm, searchTokens, cleanCedula, fmtCedula, cleanChapa, fmtGs, parseMonto, isoDate, isValidIsoDate,
  fmtFecha, fmtMes, monthRange, lastMonths, initials, buildCsv, csvSettings, likeEscape,
} from '../js/data.js';

test('normalizar para comparar y buscar', () => {
  assert.equal(norm('  José   PÉREZ '), 'jose perez');
  assert.equal(norm('1.234.567'), '1234567');
  assert.equal(norm('ABC-123'), 'abc123');
  assert.deepEqual(searchTokens(' Muñoz  abc-123 '), ['munoz', 'abc123']);
  assert.equal(likeEscape('50%_\\'), '50\\%\\_\\\\');
});

test('cédula y chapa', () => {
  assert.equal(cleanCedula(' 1.234.567 '), '1234567');
  assert.equal(fmtCedula('1234567'), '1.234.567');
  assert.equal(fmtCedula('E12345'), 'E12345');
  assert.equal(cleanChapa('abc 123'), 'ABC123');
  assert.equal(cleanChapa('aa-bb 123'), 'AABB123');
});

test('montos en guaraníes', () => {
  assert.equal(fmtGs(1500000), 'Gs. 1.500.000');
  assert.equal(fmtGs(0), 'Gs. 0');
  assert.equal(parseMonto('Gs. 150.000'), 150000);
  assert.equal(parseMonto(''), null);
  assert.equal(parseMonto('abc'), null);
});

test('fechas', () => {
  assert.equal(isoDate(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.ok(isValidIsoDate('2024-02-29'));
  assert.ok(!isValidIsoDate('2026-02-29'));
  assert.equal(fmtFecha('2026-12-07'), '07/12/2026');
  assert.equal(fmtMes('2026-12'), 'diciembre 2026');
  assert.deepEqual(monthRange('2026-02'), { desde: '2026-02-01', hasta: '2026-02-28' });
  assert.deepEqual(lastMonths(3, new Date(2026, 0, 15)), ['2026-01', '2025-12', '2025-11']);
});

test('iniciales para el avatar', () => {
  assert.equal(initials('juan carlos pérez'), 'JP');
  assert.equal(initials('Ana'), 'A');
});

test('CSV para Excel en español', () => {
  assert.equal(csvSettings('es-PY').sep, ';');
  assert.equal(csvSettings('en-US').sep, ',');
  const csv = buildCsv([{
    fecha: '2026-12-07', nombre: 'Juan; "el Turco"', cedula: '123', marca: 'Toyota', modelo: 'Corolla',
    anio: 2015, chapa: 'ABC123', descripcion: 'Aceite', monto: 150000, pagado: 0,
  }], ';');
  assert.ok(csv.startsWith('﻿Fecha;Cliente;Cédula;'));
  assert.ok(csv.includes('07/12/2026;"Juan; ""el Turco""";123;Toyota;Corolla;2015;ABC123;Aceite;150000;Pendiente\r\n'));
});
