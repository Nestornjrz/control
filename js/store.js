// Base de datos SQLite (sql.js). Aquí están las tablas, las reglas y las consultas.
// No usa nada del navegador, así se puede probar con Node.

import {
  APP_ID, newId, norm, searchTokens, likeEscape, cleanText, cleanName, cleanCedula, cleanChapa,
  fmtCedula, isValidIsoDate, minYear, maxYear,
} from './data.js';

export const SCHEMA_VERSION = 1;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS meta (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
INSERT OR IGNORE INTO meta (clave, valor) VALUES ('app', '${APP_ID}');

CREATE TABLE IF NOT EXISTS cliente (
  id         TEXT PRIMARY KEY,
  cedula     TEXT NOT NULL UNIQUE,
  nombre     TEXT NOT NULL,
  creado     TEXT NOT NULL,
  modificado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auto (
  id         TEXT PRIMARY KEY,
  cliente_id TEXT NOT NULL REFERENCES cliente(id),
  marca      TEXT NOT NULL,
  modelo     TEXT NOT NULL,
  anio       INTEGER NOT NULL,
  chapa      TEXT NOT NULL UNIQUE,
  creado     TEXT NOT NULL,
  modificado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auto_cliente ON auto(cliente_id);

CREATE TABLE IF NOT EXISTS servicio (
  id          TEXT PRIMARY KEY,
  cliente_id  TEXT NOT NULL REFERENCES cliente(id),
  auto_id     TEXT NOT NULL REFERENCES auto(id),
  fecha       TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  monto       INTEGER NOT NULL CHECK (monto >= 0),
  pagado      INTEGER NOT NULL DEFAULT 0 CHECK (pagado IN (0, 1)),
  creado      TEXT NOT NULL,
  modificado  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS servicio_cliente ON servicio(cliente_id);
CREATE INDEX IF NOT EXISTS servicio_auto ON servicio(auto_id);
CREATE INDEX IF NOT EXISTS servicio_fecha ON servicio(fecha);
`;

const NOT_OURS = 'El archivo no es una base de datos de Control de Servicios.';

// Error con un mensaje para mostrar al usuario. `field` indica qué campo corregir.
export class DataError extends Error {
  constructor(message, { field = null, info = null } = {}) {
    super(message);
    this.name = 'DataError';
    this.field = field;
    this.info = info;
  }
}

function isSqliteFile(bytes) {
  if (!bytes || bytes.length < 100) return false;
  const head = 'SQLite format 3\0';
  for (let i = 0; i < head.length; i++) if (bytes[i] !== head.charCodeAt(i)) return false;
  return true;
}

export class Store {
  constructor(db) {
    this.db = db;
    this.now = () => new Date().toISOString();
    this.prepare();
    this.migrate();
  }

  // Base nueva (sin bytes) o la guardada en el celular.
  static open(SQL, bytes = null) {
    return new Store(bytes ? new SQL.Database(bytes) : new SQL.Database());
  }

  // Abre un archivo recibido y comprueba que sea de esta app y que esté sano.
  static fromFile(SQL, bytes) {
    if (!isSqliteFile(bytes)) throw new DataError(NOT_OURS);
    let db;
    try {
      db = new SQL.Database(bytes);
      const ok = db.exec('PRAGMA integrity_check')[0]?.values?.[0]?.[0];
      if (ok !== 'ok') throw new DataError('El archivo está dañado.');
      const hasMeta = db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").length > 0;
      const app = hasMeta ? db.exec("SELECT valor FROM meta WHERE clave = 'app'")[0]?.values?.[0]?.[0] : null;
      if (app !== APP_ID) throw new DataError(NOT_OURS);
      return new Store(db);
    } catch (e) {
      db?.close();
      if (e instanceof DataError) throw e;
      throw new DataError(NOT_OURS);
    }
  }

  prepare() {
    this.db.run('PRAGMA foreign_keys = ON');
    this.db.create_function('norm', (s) => norm(s));
  }

  migrate() {
    const version = this.db.exec('PRAGMA user_version')[0].values[0][0];
    if (version > SCHEMA_VERSION) {
      throw new DataError('Los datos son de una versión más nueva de la app. Actualiza la app.');
    }
    if (version < 1) {
      this.db.exec(`BEGIN; ${SCHEMA_V1} PRAGMA user_version = 1; COMMIT;`);
    }
  }

  close() {
    this.db.close();
  }

  // Bytes del archivo SQLite completo, para guardar o compartir.
  export() {
    const bytes = this.db.export();
    this.prepare();
    return bytes;
  }

  /* ---------- Ayudas de SQL ---------- */

  all(sql, params = []) {
    const st = this.db.prepare(sql);
    try {
      st.bind(params);
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      return rows;
    } finally {
      st.free();
    }
  }

  get(sql, params = []) {
    return this.all(sql, params)[0] ?? null;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    return this.db.getRowsModified();
  }

  tx(fn) {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  counts() {
    return this.get(`SELECT
      (SELECT count(*) FROM cliente) AS clientes,
      (SELECT count(*) FROM auto) AS autos,
      (SELECT count(*) FROM servicio) AS servicios`);
  }

  // Fecha y hora (ISO) del último dato agregado o cambiado.
  ultimoCambio() {
    return this.get(`SELECT max(m) AS m FROM (
      SELECT max(modificado) AS m FROM cliente
      UNION ALL SELECT max(modificado) FROM auto
      UNION ALL SELECT max(modificado) FROM servicio)`)?.m ?? null;
  }

  marcas() {
    return this.all('SELECT DISTINCT marca FROM auto ORDER BY marca').map((r) => r.marca);
  }

  /* ---------- Clientes ---------- */

  clientes({ q = '', limit = -1 } = {}) {
    const tokens = searchTokens(q);
    const params = [];
    let filter = '';
    if (tokens.length) {
      filter = `WHERE ${tokens.map(() => "hay LIKE ? ESCAPE '\\'").join(' AND ')}`;
      for (const t of tokens) params.push(`%${likeEscape(t)}%`);
    }
    const rows = this.all(`SELECT * FROM (
      SELECT c.id, c.cedula, c.nombre,
        (SELECT count(*) FROM auto a WHERE a.cliente_id = c.id) AS autos,
        (SELECT group_concat(a.chapa, ', ') FROM auto a WHERE a.cliente_id = c.id) AS chapas,
        (SELECT count(*) FROM servicio s WHERE s.cliente_id = c.id) AS servicios,
        (SELECT ifnull(sum(s.monto), 0) FROM servicio s WHERE s.cliente_id = c.id AND s.pagado = 0) AS pendiente,
        ${tokens.length ? `norm(c.nombre || ' ' || c.cedula || ' ' || ifnull((SELECT group_concat(a.chapa || ' ' || a.marca || ' ' || a.modelo, ' ') FROM auto a WHERE a.cliente_id = c.id), '')) AS hay` : "'' AS hay"}
      FROM cliente c
    ) ${filter}`, params);
    rows.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    return limit > 0 ? rows.slice(0, limit) : rows;
  }

  cliente(id) {
    return this.get('SELECT * FROM cliente WHERE id = ?', [id]);
  }

  clientePorCedula(cedula) {
    return this.get('SELECT * FROM cliente WHERE cedula = ?', [cleanCedula(cedula)]);
  }

  // Otros clientes con el mismo nombre (sin importar mayúsculas, acentos ni espacios).
  mismoNombre(nombre, exceptId = null) {
    return this.all('SELECT id, cedula, nombre FROM cliente WHERE norm(nombre) = ? AND id IS NOT ?',
      [norm(nombre), exceptId]);
  }

  guardarCliente({ id = null, cedula, nombre }) {
    const ced = cleanCedula(cedula);
    const nom = cleanName(nombre);
    if (!ced) throw new DataError('Escribe el número de cédula.', { field: 'cedula' });
    if (!nom) throw new DataError('Escribe el nombre.', { field: 'nombre' });
    const otro = this.get('SELECT id, nombre FROM cliente WHERE cedula = ? AND id IS NOT ?', [ced, id]);
    if (otro) {
      throw new DataError(`Ya existe un cliente con la cédula ${fmtCedula(ced)}: ${otro.nombre}.`, {
        field: 'cedula', info: { cliente: otro },
      });
    }
    const now = this.now();
    if (id) {
      if (!this.cliente(id)) throw new DataError('El cliente ya no existe.');
      this.run('UPDATE cliente SET cedula = ?, nombre = ?, modificado = ? WHERE id = ?', [ced, nom, now, id]);
      return id;
    }
    const newIdValue = newId();
    this.run('INSERT INTO cliente (id, cedula, nombre, creado, modificado) VALUES (?, ?, ?, ?, ?)',
      [newIdValue, ced, nom, now, now]);
    return newIdValue;
  }

  // Lo que se borra junto con el cliente: sus autos y todos los servicios relacionados.
  borrarClienteResumen(id) {
    return this.get(`SELECT
      (SELECT count(*) FROM auto WHERE cliente_id = ?1) AS autos,
      (SELECT count(*) FROM servicio WHERE cliente_id = ?1
         OR auto_id IN (SELECT id FROM auto WHERE cliente_id = ?1)) AS servicios`, [id]);
  }

  borrarCliente(id) {
    this.tx(() => {
      this.run(`DELETE FROM servicio WHERE cliente_id = ?1
        OR auto_id IN (SELECT id FROM auto WHERE cliente_id = ?1)`, [id]);
      this.run('DELETE FROM auto WHERE cliente_id = ?', [id]);
      this.run('DELETE FROM cliente WHERE id = ?', [id]);
    });
  }

  /* ---------- Autos ---------- */

  autosDe(clienteId) {
    const rows = this.all(`SELECT a.*,
        (SELECT count(*) FROM servicio s WHERE s.auto_id = a.id) AS servicios,
        (SELECT max(s.fecha) FROM servicio s WHERE s.auto_id = a.id) AS ultimo
      FROM auto a WHERE a.cliente_id = ?`, [clienteId]);
    rows.sort((a, b) => `${a.marca} ${a.modelo}`.localeCompare(`${b.marca} ${b.modelo}`, 'es', { sensitivity: 'base' }));
    return rows;
  }

  auto(id) {
    return this.get('SELECT * FROM auto WHERE id = ?', [id]);
  }

  autoPorChapa(chapa) {
    const c = cleanChapa(chapa);
    if (!c) return null;
    return this.get(`SELECT a.*, c.nombre AS cliente_nombre, c.cedula AS cliente_cedula
      FROM auto a JOIN cliente c ON c.id = a.cliente_id WHERE a.chapa = ?`, [c]);
  }

  guardarAuto({ id = null, clienteId, marca, modelo, anio, chapa }, now = new Date()) {
    const ch = cleanChapa(chapa);
    const ma = cleanText(marca, 40);
    const mo = cleanText(modelo, 60);
    const year = Number(String(anio ?? '').trim());
    if (!ma) throw new DataError('Escribe la marca.', { field: 'marca' });
    if (!mo) throw new DataError('Escribe el modelo.', { field: 'modelo' });
    if (!Number.isInteger(year) || year < minYear() || year > maxYear(now)) {
      throw new DataError(`Escribe un año entre ${minYear()} y ${maxYear(now)}.`, { field: 'anio' });
    }
    if (ch.length < 3) throw new DataError('Escribe el número de chapa.', { field: 'chapa' });
    if (!this.cliente(clienteId)) throw new DataError('El cliente ya no existe.');
    const otro = this.get(`SELECT a.*, c.nombre AS cliente_nombre FROM auto a
      JOIN cliente c ON c.id = a.cliente_id WHERE a.chapa = ? AND a.id IS NOT ?`, [ch, id]);
    if (otro) {
      throw new DataError(`La chapa ${ch} ya está registrada: ${otro.marca} ${otro.modelo} de ${otro.cliente_nombre}.`, {
        field: 'chapa', info: { auto: otro },
      });
    }
    const ts = this.now();
    if (id) {
      if (!this.auto(id)) throw new DataError('El auto ya no existe.');
      this.run('UPDATE auto SET marca = ?, modelo = ?, anio = ?, chapa = ?, modificado = ? WHERE id = ?',
        [ma, mo, year, ch, ts, id]);
      return id;
    }
    const newIdValue = newId();
    this.run(`INSERT INTO auto (id, cliente_id, marca, modelo, anio, chapa, creado, modificado)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [newIdValue, clienteId, ma, mo, year, ch, ts, ts]);
    return newIdValue;
  }

  // El auto pasa a otro dueño. Sus servicios anteriores siguen a nombre de quien los pidió.
  transferirAuto(autoId, clienteId) {
    if (!this.cliente(clienteId)) throw new DataError('El cliente ya no existe.');
    const n = this.run('UPDATE auto SET cliente_id = ?, modificado = ? WHERE id = ?', [clienteId, this.now(), autoId]);
    if (!n) throw new DataError('El auto ya no existe.');
  }

  borrarAutoResumen(id) {
    return this.get('SELECT count(*) AS servicios FROM servicio WHERE auto_id = ?', [id]);
  }

  borrarAuto(id) {
    this.tx(() => {
      this.run('DELETE FROM servicio WHERE auto_id = ?', [id]);
      this.run('DELETE FROM auto WHERE id = ?', [id]);
    });
  }

  /* ---------- Servicios ---------- */

  servicios({ q = '', estado = 'todos', clienteId = null, autoId = null, desde = null, hasta = null, limit = -1, offset = 0 } = {}) {
    const tokens = searchTokens(q);
    const where = [];
    const params = [];
    if (estado === 'pendiente') where.push('s.pagado = 0');
    if (estado === 'pagado') where.push('s.pagado = 1');
    if (clienteId) { where.push('s.cliente_id = ?'); params.push(clienteId); }
    if (autoId) { where.push('s.auto_id = ?'); params.push(autoId); }
    if (desde) { where.push('s.fecha >= ?'); params.push(desde); }
    if (hasta) { where.push('s.fecha <= ?'); params.push(hasta); }
    const hay = tokens.length
      ? ", norm(c.nombre || ' ' || c.cedula || ' ' || a.chapa || ' ' || a.marca || ' ' || a.modelo || ' ' || s.descripcion) AS hay"
      : '';
    let base = `SELECT s.id, s.fecha, s.descripcion, s.monto, s.pagado, s.cliente_id, s.auto_id, s.creado,
        c.nombre, c.cedula, a.marca, a.modelo, a.anio, a.chapa ${hay}
      FROM servicio s
      JOIN cliente c ON c.id = s.cliente_id
      JOIN auto a ON a.id = s.auto_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    if (tokens.length) {
      base = `SELECT * FROM (${base}) WHERE ${tokens.map(() => "hay LIKE ? ESCAPE '\\'").join(' AND ')}`;
      for (const t of tokens) params.push(`%${likeEscape(t)}%`);
    }
    const totals = this.get(`SELECT count(*) AS cantidad, ifnull(sum(monto), 0) AS monto,
      ifnull(sum(CASE WHEN pagado = 0 THEN monto ELSE 0 END), 0) AS pendiente FROM (${base})`, params);
    const rows = this.all(`SELECT * FROM (${base}) ORDER BY fecha DESC, creado DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]);
    return { rows, totals };
  }

  servicio(id) {
    return this.get(`SELECT s.*, c.nombre, c.cedula, a.marca, a.modelo, a.anio, a.chapa
      FROM servicio s JOIN cliente c ON c.id = s.cliente_id JOIN auto a ON a.id = s.auto_id
      WHERE s.id = ?`, [id]);
  }

  guardarServicio({ id = null, clienteId, autoId, fecha, descripcion, monto, pagado }) {
    const desc = cleanText(descripcion, 1000);
    const cliente = clienteId ? this.cliente(clienteId) : null;
    if (!cliente) throw new DataError('Elige el cliente.', { field: 'cliente' });
    const auto = autoId ? this.auto(autoId) : null;
    if (!auto) throw new DataError('Elige el auto.', { field: 'auto' });
    if (!isValidIsoDate(fecha)) throw new DataError('Elige la fecha.', { field: 'fecha' });
    if (!desc) throw new DataError('Escribe la descripción del servicio.', { field: 'descripcion' });
    if (!Number.isSafeInteger(monto) || monto < 0) throw new DataError('Escribe el monto.', { field: 'monto' });
    if (pagado !== true && pagado !== false) {
      throw new DataError('Elige si está pagado o pendiente.', { field: 'pagado' });
    }
    const previo = id ? this.servicio(id) : null;
    if (id && !previo) throw new DataError('El servicio ya no existe.');
    // El auto tiene que ser del cliente. Al editar se permite dejar el auto original,
    // aunque después haya pasado a otro dueño.
    const mismoDeAntes = previo && previo.auto_id === autoId && previo.cliente_id === clienteId;
    if (auto.cliente_id !== clienteId && !mismoDeAntes) {
      throw new DataError('Ese auto no es de este cliente.', { field: 'auto' });
    }
    const ts = this.now();
    const values = [clienteId, autoId, fecha, desc, monto, pagado ? 1 : 0];
    if (id) {
      this.run(`UPDATE servicio SET cliente_id = ?, auto_id = ?, fecha = ?, descripcion = ?, monto = ?,
        pagado = ?, modificado = ? WHERE id = ?`, [...values, ts, id]);
      return id;
    }
    const newIdValue = newId();
    this.run(`INSERT INTO servicio (cliente_id, auto_id, fecha, descripcion, monto, pagado, id, creado, modificado)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, newIdValue, ts, ts]);
    return newIdValue;
  }

  marcarPagado(id, pagado) {
    const n = this.run('UPDATE servicio SET pagado = ?, modificado = ? WHERE id = ?', [pagado ? 1 : 0, this.now(), id]);
    if (!n) throw new DataError('El servicio ya no existe.');
  }

  borrarServicio(id) {
    this.run('DELETE FROM servicio WHERE id = ?', [id]);
  }

  /* ---------- Resumen ---------- */

  resumen({ desde = null, hasta = null } = {}) {
    const where = [];
    const params = [];
    if (desde) { where.push('fecha >= ?'); params.push(desde); }
    if (hasta) { where.push('fecha <= ?'); params.push(hasta); }
    return this.get(`SELECT count(*) AS cantidad, ifnull(sum(monto), 0) AS monto,
        ifnull(sum(CASE WHEN pagado = 1 THEN monto ELSE 0 END), 0) AS cobrado,
        ifnull(sum(CASE WHEN pagado = 0 THEN monto ELSE 0 END), 0) AS pendiente
      FROM servicio ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`, params);
  }

  // Totales por mes ("AAAA-MM") desde el mes indicado.
  porMes(desdeMes) {
    return this.all(`SELECT substr(fecha, 1, 7) AS mes, count(*) AS cantidad, sum(monto) AS monto,
        sum(CASE WHEN pagado = 0 THEN monto ELSE 0 END) AS pendiente
      FROM servicio WHERE fecha >= ? GROUP BY mes ORDER BY mes DESC`, [`${desdeMes}-01`]);
  }

  pendientesPorCliente() {
    return this.all(`SELECT c.id, c.nombre, c.cedula, count(*) AS servicios, sum(s.monto) AS pendiente,
        min(s.fecha) AS desde
      FROM servicio s JOIN cliente c ON c.id = s.cliente_id
      WHERE s.pagado = 0 GROUP BY c.id ORDER BY pendiente DESC`);
  }

  filasCsv() {
    return this.all(`SELECT s.fecha, c.nombre, c.cedula, a.marca, a.modelo, a.anio, a.chapa,
        s.descripcion, s.monto, s.pagado
      FROM servicio s JOIN cliente c ON c.id = s.cliente_id JOIN auto a ON a.id = s.auto_id
      ORDER BY s.fecha, s.creado`);
  }

  /* ---------- Combinar con otra base ---------- */

  // Suma a esta base lo que trae `otra`:
  // - mismo id: se queda la versión modificada más recientemente;
  // - misma cédula o misma chapa con otro id: se toma como el mismo cliente o auto (se conserva el de aquí);
  // - lo que no existe se agrega. Nada se borra.
  combinar(otra) {
    const stats = {
      clientes: { nuevos: 0, actualizados: 0 },
      autos: { nuevos: 0, actualizados: 0 },
      servicios: { nuevos: 0, actualizados: 0 },
      omitidos: 0,
    };
    return this.tx(() => {
      const mapC = new Map();
      for (const c of otra.all('SELECT * FROM cliente')) {
        const local = this.cliente(c.id);
        if (local) {
          mapC.set(c.id, c.id);
          if (c.modificado > local.modificado && (c.cedula !== local.cedula || c.nombre !== local.nombre)) {
            const choque = this.get('SELECT 1 FROM cliente WHERE cedula = ? AND id <> ?', [c.cedula, c.id]);
            if (choque) stats.omitidos++;
            else {
              this.run('UPDATE cliente SET cedula = ?, nombre = ?, modificado = ? WHERE id = ?',
                [c.cedula, c.nombre, c.modificado, c.id]);
              stats.clientes.actualizados++;
            }
          }
          continue;
        }
        const mismo = this.get('SELECT id FROM cliente WHERE cedula = ?', [c.cedula]);
        if (mismo) {
          mapC.set(c.id, mismo.id);
          continue;
        }
        this.run('INSERT INTO cliente (id, cedula, nombre, creado, modificado) VALUES (?, ?, ?, ?, ?)',
          [c.id, c.cedula, c.nombre, c.creado, c.modificado]);
        mapC.set(c.id, c.id);
        stats.clientes.nuevos++;
      }

      const mapA = new Map();
      for (const a of otra.all('SELECT * FROM auto')) {
        const clienteId = mapC.get(a.cliente_id);
        const local = this.auto(a.id);
        if (local) {
          mapA.set(a.id, a.id);
          const cambio = a.marca !== local.marca || a.modelo !== local.modelo || a.anio !== local.anio
            || a.chapa !== local.chapa || (clienteId && clienteId !== local.cliente_id);
          if (a.modificado > local.modificado && cambio) {
            const choque = this.get('SELECT 1 FROM auto WHERE chapa = ? AND id <> ?', [a.chapa, a.id]);
            if (choque || !clienteId) stats.omitidos++;
            else {
              this.run(`UPDATE auto SET cliente_id = ?, marca = ?, modelo = ?, anio = ?, chapa = ?, modificado = ?
                WHERE id = ?`, [clienteId, a.marca, a.modelo, a.anio, a.chapa, a.modificado, a.id]);
              stats.autos.actualizados++;
            }
          }
          continue;
        }
        const mismo = this.get('SELECT id FROM auto WHERE chapa = ?', [a.chapa]);
        if (mismo) {
          mapA.set(a.id, mismo.id);
          continue;
        }
        if (!clienteId) {
          stats.omitidos++;
          continue;
        }
        this.run(`INSERT INTO auto (id, cliente_id, marca, modelo, anio, chapa, creado, modificado)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [a.id, clienteId, a.marca, a.modelo, a.anio, a.chapa, a.creado, a.modificado]);
        mapA.set(a.id, a.id);
        stats.autos.nuevos++;
      }

      for (const s of otra.all('SELECT * FROM servicio')) {
        const clienteId = mapC.get(s.cliente_id);
        const autoId = mapA.get(s.auto_id);
        if (!clienteId || !autoId) {
          stats.omitidos++;
          continue;
        }
        const values = [clienteId, autoId, s.fecha, s.descripcion, s.monto, s.pagado, s.modificado];
        const local = this.get('SELECT modificado FROM servicio WHERE id = ?', [s.id]);
        if (local) {
          if (s.modificado > local.modificado) {
            this.run(`UPDATE servicio SET cliente_id = ?, auto_id = ?, fecha = ?, descripcion = ?, monto = ?,
              pagado = ?, modificado = ? WHERE id = ?`, [...values, s.id]);
            stats.servicios.actualizados++;
          }
          continue;
        }
        this.run(`INSERT INTO servicio (cliente_id, auto_id, fecha, descripcion, monto, pagado, modificado, id, creado)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...values, s.id, s.creado]);
        stats.servicios.nuevos++;
      }
      return stats;
    });
  }
}
