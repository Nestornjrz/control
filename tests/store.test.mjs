// Ejecutar con: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Store, DataError } from '../js/store.js';

const require = createRequire(import.meta.url);
const vendor = fileURLToPath(new URL('../vendor/sqljs/', import.meta.url));
const initSqlJs = require(`${vendor}sql-wasm.js`);
const SQL = await initSqlJs({ locateFile: (f) => vendor + f });

function nuevo() {
  const store = Store.open(SQL);
  let t = 0;
  // Reloj de prueba: cada cambio es un segundo más tarde que el anterior.
  store.now = () => new Date(Date.UTC(2026, 11, 7, 12, 0, t++)).toISOString();
  return store;
}

function conDatos() {
  const s = nuevo();
  const juan = s.guardarCliente({ cedula: '1.234.567', nombre: 'Juan Pérez' });
  const corolla = s.guardarAuto({ clienteId: juan, marca: 'Toyota', modelo: 'Corolla', anio: 2015, chapa: 'abc 123' });
  const s1 = s.guardarServicio({
    clienteId: juan, autoId: corolla, fecha: '2026-12-01', descripcion: 'Cambio de aceite', monto: 150000, pagado: true,
  });
  const s2 = s.guardarServicio({
    clienteId: juan, autoId: corolla, fecha: '2026-11-15', descripcion: 'Frenos delanteros', monto: 300000, pagado: false,
  });
  return { s, juan, corolla, s1, s2 };
}

test('la cédula y la chapa se guardan limpias y no se pueden repetir', () => {
  const { s, juan } = conDatos();
  assert.equal(s.cliente(juan).cedula, '1234567');
  assert.equal(s.autoPorChapa('ABC-123').chapa, 'ABC123');

  assert.throws(() => s.guardarCliente({ cedula: '1234567', nombre: 'Otro' }),
    (e) => e instanceof DataError && e.field === 'cedula' && /Juan Pérez/.test(e.message));
  const maria = s.guardarCliente({ cedula: '7654321', nombre: 'María' });
  assert.throws(() => s.guardarAuto({ clienteId: maria, marca: 'Kia', modelo: 'Rio', anio: 2020, chapa: 'ABC123' }),
    (e) => e instanceof DataError && e.field === 'chapa' && e.info.auto.cliente_id === juan);
});

test('la base también impide repetir cédula o chapa aunque se salte la app', () => {
  const { s } = conDatos();
  assert.throws(() => s.run("INSERT INTO cliente VALUES ('x', '1234567', 'X', 'a', 'a')"), /UNIQUE/);
});

test('el nombre repetido solo se detecta, no se bloquea', () => {
  const { s, juan } = conDatos();
  assert.equal(s.mismoNombre('  JOSE  perez ').length, 0);
  assert.deepEqual(s.mismoNombre('juan  PEREZ').map((c) => c.id), [juan]);
  assert.equal(s.mismoNombre('Juan Pérez', juan).length, 0, 'no se compara consigo mismo');
  const otro = s.guardarCliente({ cedula: '999', nombre: 'Juan Perez' });
  assert.ok(otro);
});

test('validaciones con mensajes claros', () => {
  const { s, juan, corolla } = conDatos();
  assert.throws(() => s.guardarCliente({ cedula: '', nombre: 'A' }), (e) => e.field === 'cedula');
  assert.throws(() => s.guardarAuto({ clienteId: juan, marca: 'Kia', modelo: 'Rio', anio: 1800, chapa: 'XYZ999' }),
    (e) => e.field === 'anio');
  assert.throws(() => s.guardarServicio({
    clienteId: juan, autoId: corolla, fecha: '2026-02-30', descripcion: 'x', monto: 1, pagado: true,
  }), (e) => e.field === 'fecha');
  assert.throws(() => s.guardarServicio({
    clienteId: juan, autoId: corolla, fecha: '2026-02-03', descripcion: 'x', monto: 1, pagado: null,
  }), (e) => e.field === 'pagado');
  const maria = s.guardarCliente({ cedula: '7654321', nombre: 'María' });
  assert.throws(() => s.guardarServicio({
    clienteId: maria, autoId: corolla, fecha: '2026-02-03', descripcion: 'x', monto: 1, pagado: true,
  }), (e) => e.field === 'auto');
});

test('búsqueda sin acentos, por cédula con puntos, por chapa y por descripción', () => {
  const { s } = conDatos();
  s.guardarCliente({ cedula: '555', nombre: 'Ana Gómez' });
  assert.deepEqual(s.clientes({ q: 'perez' }).map((c) => c.nombre), ['Juan Pérez']);
  assert.deepEqual(s.clientes({ q: '1.234' }).map((c) => c.nombre), ['Juan Pérez']);
  assert.deepEqual(s.clientes({ q: 'abc-123' }).map((c) => c.nombre), ['Juan Pérez']);
  assert.deepEqual(s.clientes({ q: 'corolla' }).map((c) => c.nombre), ['Juan Pérez']);
  assert.deepEqual(s.clientes().map((c) => c.nombre), ['Ana Gómez', 'Juan Pérez']);
  assert.equal(s.servicios({ q: 'ACEITE juan' }).rows.length, 1);
  assert.equal(s.servicios({ q: '100%' }).rows.length, 0, 'el % no actúa como comodín');
});

test('lista de servicios: orden, filtros y totales', () => {
  const { s, juan } = conDatos();
  const todos = s.servicios();
  assert.deepEqual(todos.rows.map((r) => r.fecha), ['2026-12-01', '2026-11-15']);
  assert.deepEqual(todos.totals, { cantidad: 2, monto: 450000, pendiente: 300000 });
  assert.equal(s.servicios({ estado: 'pendiente' }).rows[0].descripcion, 'Frenos delanteros');
  assert.equal(s.servicios({ limit: 1 }).rows.length, 1);
  assert.equal(s.servicios({ limit: 1 }).totals.cantidad, 2, 'el total no depende del límite');
  assert.equal(s.clientes()[0].pendiente, 300000);
  assert.deepEqual(s.resumen({ desde: '2026-12-01', hasta: '2026-12-31' }),
    { cantidad: 1, monto: 150000, cobrado: 150000, pendiente: 0 });
  assert.deepEqual(s.porMes('2026-01').map((m) => m.mes), ['2026-12', '2026-11']);
  assert.deepEqual(s.pendientesPorCliente().map((p) => [p.id, p.pendiente]), [[juan, 300000]]);
});

test('marcar pagado y editar un servicio', () => {
  const { s, s2 } = conDatos();
  s.marcarPagado(s2, true);
  assert.equal(s.servicio(s2).pagado, 1);
  assert.equal(s.servicios({ estado: 'pendiente' }).rows.length, 0);
});

test('pasar un auto a otro dueño conserva el historial y permite editarlo', () => {
  const { s, corolla, s1, juan } = conDatos();
  const maria = s.guardarCliente({ cedula: '7654321', nombre: 'María' });
  s.transferirAuto(corolla, maria);
  assert.equal(s.auto(corolla).cliente_id, maria);
  assert.equal(s.servicio(s1).cliente_id, juan, 'el servicio viejo sigue siendo de Juan');
  const sv = s.servicio(s1);
  s.guardarServicio({
    id: s1, clienteId: juan, autoId: corolla, fecha: sv.fecha, descripcion: 'Cambio de aceite y filtro', monto: 160000, pagado: true,
  });
  assert.equal(s.servicio(s1).monto, 160000);
});

test('borrar cliente borra sus autos y servicios; borrar auto borra sus servicios', () => {
  const { s, juan, corolla } = conDatos();
  assert.deepEqual(s.borrarAutoResumen(corolla), { servicios: 2 });
  assert.deepEqual(s.borrarClienteResumen(juan), { autos: 1, servicios: 2 });
  s.borrarCliente(juan);
  assert.deepEqual(s.counts(), { clientes: 0, autos: 0, servicios: 0 });
});

test('exportar y abrir el archivo conserva todo, con las reglas activas', () => {
  const { s } = conDatos();
  const bytes = s.export();
  s.guardarCliente({ cedula: '1', nombre: 'Después de exportar' }); // la base sigue funcionando
  const copia = Store.fromFile(SQL, bytes);
  assert.deepEqual(copia.counts(), { clientes: 1, autos: 1, servicios: 2 });
  assert.equal(copia.db.exec('PRAGMA foreign_keys')[0].values[0][0], 1);
  assert.throws(() => copia.run("INSERT INTO auto VALUES ('x', 'no-existe', 'a', 'b', 2000, 'ZZZ1', 'a', 'a')"), /FOREIGN KEY/);
  assert.equal(copia.clientes({ q: 'juan' }).length, 1, 'la función de búsqueda existe');
});

test('rechaza archivos que no son de la app', () => {
  assert.throws(() => Store.fromFile(SQL, new TextEncoder().encode('hola, esto es texto')), DataError);
  const ajena = new SQL.Database();
  ajena.run('CREATE TABLE x (a)');
  assert.throws(() => Store.fromFile(SQL, ajena.export()), /no es una base de datos/);
  const bytes = conDatos().s.export();
  const rota = bytes.slice(0, 2000);
  assert.throws(() => Store.fromFile(SQL, rota), DataError);
});

test('combinar: suma lo nuevo, une por cédula y chapa, y gana lo más reciente', () => {
  const a = conDatos();
  const b = Store.fromFile(SQL, a.s.export());
  b.now = () => '2026-12-08T00:00:00.000Z';

  // En B: se corrige un servicio, se agrega un cliente nuevo y un servicio nuevo.
  b.marcarPagado(a.s2, true);
  const pedro = b.guardarCliente({ cedula: '888', nombre: 'Pedro' });
  const hilux = b.guardarAuto({ clienteId: pedro, marca: 'Toyota', modelo: 'Hilux', anio: 2022, chapa: 'HIL222' });
  b.guardarServicio({ clienteId: pedro, autoId: hilux, fecha: '2026-12-08', descripcion: 'Alineación', monto: 80000, pagado: false });

  // En A, por separado, se cargó "el mismo" cliente con otro id (misma cédula) y el mismo auto (misma chapa).
  const otraBase = nuevo();
  const pedroA = otraBase.guardarCliente({ cedula: '888', nombre: 'Pedro A.' });
  otraBase.guardarAuto({ clienteId: pedroA, marca: 'Toyota', modelo: 'Hilux', anio: 2022, chapa: 'HIL222' });

  const st1 = otraBase.combinar(b);
  assert.equal(st1.clientes.nuevos, 1, 'solo Juan es nuevo; Pedro ya estaba por cédula');
  assert.equal(st1.autos.nuevos, 1, 'solo el Corolla; la Hilux ya estaba por chapa');
  assert.equal(st1.servicios.nuevos, 3);
  assert.equal(otraBase.cliente(pedroA).nombre, 'Pedro A.', 'se conserva el cliente local');
  assert.equal(otraBase.servicios({ q: 'alineacion' }).rows[0].cliente_id, pedroA);

  const st2 = a.s.combinar(b);
  assert.equal(st2.servicios.actualizados, 1);
  assert.equal(a.s.servicio(a.s2).pagado, 1, 'gana el cambio más reciente');
  assert.equal(st2.clientes.nuevos, 1);

  const st3 = a.s.combinar(b);
  assert.deepEqual(st3.servicios, { nuevos: 0, actualizados: 0 }, 'combinar dos veces no duplica');
  assert.deepEqual(a.s.counts(), { clientes: 2, autos: 2, servicios: 3 });
});

test('combinar no pisa un cambio local más reciente', () => {
  const a = conDatos();
  const b = Store.fromFile(SQL, a.s.export());
  b.now = () => '2026-12-07T00:00:00.000Z'; // más viejo que los cambios de A
  b.marcarPagado(a.s2, true);
  a.s.combinar(b);
  assert.equal(a.s.servicio(a.s2).pagado, 0);
});
