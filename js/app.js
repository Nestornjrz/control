import { Store, DataError } from './store.js';
import * as persist from './persist.js';
import {
  APP_NAME, fmtGs, fmtMiles, fmtCedula, fmtFecha, fmtMes, monthKey, monthRange, lastMonths, isoDate,
  fileDate, parseMonto, plural, initials, daysBetween, csvSettings, buildCsv, cleanCedula,
} from './data.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const PAGE = 50;
const BACKUP_DAYS = 7;
const TITLES = {
  servicios: 'Servicios', clientes: 'Clientes', resumen: 'Resumen', ajustes: 'Ajustes', acerca: 'Acerca de',
};
const MARCAS = ['Audi', 'BMW', 'BYD', 'Changan', 'Chery', 'Chevrolet', 'Citroën', 'Daihatsu', 'Fiat', 'Ford',
  'Geely', 'Great Wall', 'Honda', 'Hyundai', 'Isuzu', 'JAC', 'Jeep', 'Kia', 'Land Rover', 'Mazda',
  'Mercedes-Benz', 'Mitsubishi', 'Nissan', 'Peugeot', 'Renault', 'Subaru', 'Suzuki', 'Toyota', 'Volkswagen', 'Volvo'];
// Colores de avatar de la paleta de Fluent (fondo, texto).
const AVATAR_COLORS = [
  ['#a9d3f2', '#004377'], ['#c6b1de', '#401b6c'], ['#a8f0cd', '#00723b'], ['#fdcfb4', '#712d09'],
  ['#f7c0e3', '#80215d'], ['#a6e9ed', '#00666d'], ['#c8d1fa', '#2c3c85'], ['#ffddb3', '#8f4e00'],
  ['#bdd99b', '#294903'], ['#cdd6d8', '#3b4447'],
];

let SQL = null;
let store = null;

const state = {
  view: 'servicios',
  qServicios: '',
  estado: 'todos',
  limiteServicios: PAGE,
  qClientes: '',
  limiteClientes: PAGE,
  mes: monthKey(),
  ficha: { id: null, autoId: null },
};

/* ---------- Utilidades ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function icon(name, cls = '') {
  return `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function avatarStyle(key) {
  let h = 0;
  for (const ch of String(key)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const [bg, fg] = AVATAR_COLORS[h % AVATAR_COLORS.length];
  return `--av-bg:${bg};--av-fg:${fg}`;
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function debounce(fn, ms = 150) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

let toastTimer;
function toast(msg, { intent = 'info', ms = 3000 } = {}) {
  const el = $('#toast');
  // Un diálogo abierto tapa todo lo demás: el aviso tiene que ir dentro de él.
  const open = $$('dialog[open]');
  const host = open[open.length - 1] || document.body;
  if (el.parentElement !== host) host.append(el);
  const icons = { info: 'info-f', success: 'check-f', warning: 'warning-f', error: 'error-f' };
  $('#toastIcon').setAttribute('href', `#i-${icons[intent] || 'info-f'}`);
  $('#toastText').textContent = msg;
  el.className = `toast ${intent}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function estadoBadge(pagado) {
  return pagado
    ? `<span class="badge badge-success">${icon('check-f')}Pagado</span>`
    : `<span class="badge badge-warning">${icon('clock-f')}Pendiente</span>`;
}

/* ---------- Guardar ---------- */

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('control-servicios') : null;
let saving = Promise.resolve();
let persistAsked = false;

function persistNow() {
  const bytes = store.export();
  saving = saving
    .then(() => persist.save(bytes))
    .then(() => channel?.postMessage('cambio'))
    .catch((e) => toast(`No se pudieron guardar los datos: ${e.message}`, { intent: 'error', ms: 8000 }));
  return saving;
}

// Ejecuta un cambio en la base, lo guarda en el celular y actualiza la pantalla.
async function change(fn) {
  const out = fn();
  const saved = persistNow();
  render();
  await saved;
  askPersist();
  return out;
}

async function askPersist() {
  if (persistAsked || !navigator.storage?.persist) return;
  persistAsked = true;
  try {
    await navigator.storage.persist();
  } catch { /* sin soporte */ }
}

// Si la app está abierta en otra ventana y allí se guardó algo, se recargan los datos.
channel?.addEventListener('message', async () => {
  try {
    const bytes = await persist.load();
    if (!bytes) return;
    const next = Store.open(SQL, bytes);
    store.close();
    store = next;
    render();
  } catch (e) {
    console.warn('No se pudieron recargar los datos', e);
  }
});

/* ---------- Vistas ---------- */

function switchView(view) {
  state.view = view;
  for (const tab of $$('.tabbar-item')) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  for (const sec of $$('main .view')) sec.hidden = sec.id !== `view-${view}`;
  $('#viewTitle').textContent = TITLES[view];
  const fab = { servicios: 'Nuevo servicio', clientes: 'Nuevo cliente' }[view];
  $('#fab').hidden = !fab;
  if (fab) $('#fabLabel').textContent = fab;
  renderView(view);
}

function render() {
  renderView(state.view);
  if ($('#dlgFicha').open) renderFicha();
  renderBackupBar();
}

function renderView(view) {
  ({
    servicios: renderServicios,
    clientes: renderClientes,
    resumen: renderResumen,
    ajustes: renderAjustes,
    acerca: () => {}, // contenido fijo
  })[view]();
}

function servicioItem(r, { conCliente = true } = {}) {
  const auto = `${r.marca} ${r.modelo} ${r.anio}`;
  return `<li><button class="card card-btn" type="button" data-servicio="${esc(r.id)}">
    <span class="svc-top"><span class="svc-title">${esc(conCliente ? r.nombre : auto)}</span><span class="svc-amount">${fmtGs(r.monto)}</span></span>
    <span class="svc-meta">${icon('car')}<span>${esc(conCliente ? `${auto} · ${r.chapa}` : r.chapa)}</span></span>
    <span class="svc-desc">${esc(r.descripcion)}</span>
    <span class="svc-bottom"><span class="svc-date">${icon('calendar')}${fmtFecha(r.fecha)}</span>${estadoBadge(r.pagado)}</span>
  </button></li>`;
}

function renderServicios() {
  const { rows, totals } = store.servicios({ q: state.qServicios, estado: state.estado, limit: state.limiteServicios });
  $('#listaServicios').innerHTML = rows.map((r) => servicioItem(r)).join('');
  const parts = [];
  if (totals.cantidad) {
    parts.push(plural(totals.cantidad, 'servicio', 'servicios'), `Total ${fmtGs(totals.monto)}`);
    if (totals.pendiente && state.estado !== 'pagado') parts.push(`Pendiente ${fmtGs(totals.pendiente)}`);
  }
  $('#serviciosResumen').textContent = parts.join(' · ');
  $('#masServicios').hidden = rows.length >= totals.cantidad;
  const vacio = !totals.cantidad;
  $('#serviciosVacio').hidden = !vacio;
  if (vacio) {
    const filtrado = state.qServicios.trim() || state.estado !== 'todos';
    $('#serviciosVacioTitulo').textContent = filtrado ? 'No hay servicios que coincidan' : 'Todavía no hay servicios';
    $('#serviciosVacioTexto').textContent = filtrado
      ? 'Prueba con otra búsqueda o con otro filtro.'
      : 'Toca “Nuevo servicio” para cargar el primero.';
  }
}

function clienteItem(c) {
  const detalle = [`CI ${fmtCedula(c.cedula)}`, c.chapas || 'Sin autos'].join(' · ');
  return `<li><button class="card card-btn person-row" type="button" data-cliente="${esc(c.id)}">
    <span class="avatar" style="${avatarStyle(c.id)}" aria-hidden="true">${esc(initials(c.nombre))}</span>
    <span class="person-info"><span class="person-name">${esc(c.nombre)}</span><span class="caption">${esc(detalle)}</span></span>
    ${c.pendiente ? `<span class="badge badge-warning" title="Pendiente">${icon('clock-f')}${fmtGs(c.pendiente)}</span>` : ''}
    ${icon('chevron-right', 'chev')}
  </button></li>`;
}

function renderClientes() {
  const rows = store.clientes({ q: state.qClientes });
  const visibles = rows.slice(0, state.limiteClientes);
  $('#listaClientes').innerHTML = visibles.map(clienteItem).join('');
  $('#clientesResumen').textContent = rows.length ? plural(rows.length, 'cliente', 'clientes') : '';
  $('#masClientes').hidden = visibles.length >= rows.length;
  $('#clientesVacio').hidden = rows.length > 0;
  if (!rows.length) {
    const filtrado = state.qClientes.trim();
    $('#clientesVacioTitulo').textContent = filtrado ? 'No se encontró ningún cliente' : 'Todavía no hay clientes';
    $('#clientesVacioTexto').textContent = filtrado
      ? 'Busca por nombre, cédula o chapa.'
      : 'Toca “Nuevo cliente” para cargar el primero.';
  }
}

function renderResumen() {
  const actual = monthKey();
  $('#mesLabel').textContent = capitalize(fmtMes(state.mes));
  $('#mesNext').disabled = state.mes >= actual;
  const r = store.resumen(monthRange(state.mes));
  $('#stCantidad').textContent = fmtMiles(r.cantidad);
  $('#stTotal').textContent = fmtGs(r.monto);
  $('#stCobrado').textContent = fmtGs(r.cobrado);
  $('#stPendiente').textContent = fmtGs(r.pendiente);

  const pendientes = store.pendientesPorCliente();
  const total = pendientes.reduce((sum, p) => sum + p.pendiente, 0);
  $('#pendienteTotal').textContent = fmtGs(total);
  $('#listaPendientes').innerHTML = pendientes.length
    ? pendientes.map((p) => `<li><button class="row-btn" type="button" data-cliente="${esc(p.id)}">
        <span class="avatar" style="${avatarStyle(p.id)}" aria-hidden="true">${esc(initials(p.nombre))}</span>
        <span class="person-info"><span class="person-name">${esc(p.nombre)}</span>
          <span class="caption">${plural(p.servicios, 'servicio', 'servicios')} · desde ${fmtFecha(p.desde)}</span></span>
        <span class="row-amount">${fmtGs(p.pendiente)}</span>
      </button></li>`).join('')
    : '<li class="empty-sm">No hay nada pendiente de cobro.</li>';

  const meses = lastMonths(12);
  const datos = new Map(store.porMes(meses[meses.length - 1]).map((m) => [m.mes, m]));
  $('#tablaMeses').innerHTML = meses.map((m) => {
    const d = datos.get(m) || { cantidad: 0, monto: 0, pendiente: 0 };
    const y = m.slice(0, 4);
    const corto = `${capitalize(fmtMes(m).slice(0, 3))} ${y}`;
    const cls = [d.cantidad ? '' : 'zero', m === actual ? 'current' : ''].join(' ').trim();
    return `<tr class="${cls}" data-mes="${m}" title="${esc(capitalize(fmtMes(m)))}">
      <td>${corto}</td><td class="n">${fmtMiles(d.cantidad)}</td>
      <td class="n">${fmtMiles(d.monto)}</td><td class="n">${fmtMiles(d.pendiente)}</td></tr>`;
  }).join('');
}

async function renderAjustes() {
  const c = store.counts();
  $('#dbInfo').textContent = `${plural(c.clientes, 'cliente', 'clientes')} · ${plural(c.autos, 'auto', 'autos')} · ${plural(c.servicios, 'servicio', 'servicios')}`;
  const last = localStorage.getItem('ultimoRespaldo');
  const dias = last ? daysBetween(last) : null;
  $('#backupInfo').textContent = last
    ? `Último respaldo: ${fmtFecha(isoDate(new Date(last)))}${dias === 0 ? ' (hoy)' : dias === 1 ? ' (ayer)' : ` (hace ${dias} días)`}`
    : 'Todavía no compartiste ni descargaste un respaldo.';
  let info = 'Los datos se guardan solo en este celular.';
  try {
    const persisted = await navigator.storage?.persisted?.();
    if (persisted) info += ' El navegador los guarda de forma permanente.';
  } catch { /* sin soporte */ }
  $('#storageInfo').textContent = `${info} · ${APP_NAME} · Hecho por Nestor`;
}

function renderBackupBar() {
  const bar = $('#backupBar');
  const ultimo = store.ultimoCambio();
  const last = localStorage.getItem('ultimoRespaldo');
  const oculto = localStorage.getItem('avisoRespaldoOcultoHasta');
  const dias = last ? daysBetween(last) : null;
  const pendiente = ultimo && (!last || (ultimo > last && dias >= BACKUP_DAYS));
  bar.hidden = !pendiente || (oculto && oculto >= isoDate());
  if (!bar.hidden) {
    $('#backupText').textContent = last
      ? `Tu último respaldo fue hace ${dias} días. Comparte la base de datos para no perder los cambios.`
      : 'Tus datos están solo en este celular. Comparte la base de datos para tener un respaldo.';
  }
}

/* ---------- Ficha del cliente ---------- */

function openFicha(id) {
  state.ficha = { id, autoId: null };
  renderFicha();
  const dlg = $('#dlgFicha');
  if (!dlg.open) {
    dlg.showModal();
    $('.dialog-body', dlg).scrollTop = 0;
  }
}

function renderFicha() {
  const c = store.cliente(state.ficha.id);
  if (!c) {
    $('#dlgFicha').close();
    return;
  }
  const av = $('#fichaAvatar');
  av.textContent = initials(c.nombre);
  av.setAttribute('style', avatarStyle(c.id));
  $('#fichaNombre').textContent = c.nombre;
  $('#fichaCedula').textContent = `CI ${fmtCedula(c.cedula)}`;

  const totales = store.servicios({ clienteId: c.id, limit: 0 }).totals;
  $('#fichaCantidad').textContent = fmtMiles(totales.cantidad);
  $('#fichaTotal').textContent = fmtGs(totales.monto);
  $('#fichaPendiente').textContent = fmtGs(totales.pendiente);

  const autos = store.autosDe(c.id);
  if (state.ficha.autoId && !autos.some((a) => a.id === state.ficha.autoId)) state.ficha.autoId = null;
  $('#fichaAutos').innerHTML = autos.map((a) => `<li class="card auto-row${a.id === state.ficha.autoId ? ' selected' : ''}">
      <button class="auto-main" type="button" data-filtrar-auto="${esc(a.id)}" aria-pressed="${a.id === state.ficha.autoId}"
        title="Ver solo los servicios de este auto">
        <span class="avatar avatar-car" aria-hidden="true">${icon('car')}</span>
        <span class="person-info"><span class="person-name">${esc(`${a.marca} ${a.modelo} ${a.anio}`)}</span>
          <span class="caption">${esc(a.chapa)} · ${plural(a.servicios, 'servicio', 'servicios')}</span></span>
      </button>
      <button class="btn-icon" type="button" data-editar-auto="${esc(a.id)}" aria-label="Editar ${esc(a.chapa)}" title="Editar auto">${icon('edit')}</button>
    </li>`).join('');
  $('#fichaSinAutos').hidden = autos.length > 0;

  const { rows } = store.servicios({ clienteId: c.id, autoId: state.ficha.autoId });
  $('#fichaServicios').innerHTML = rows.map((r) => servicioItem(r, { conCliente: false })).join('');
  $('#fichaSinServicios').hidden = rows.length > 0;
  const filtro = state.ficha.autoId && autos.find((a) => a.id === state.ficha.autoId);
  $('#fichaServTitulo').textContent = filtro ? `Servicios de ${filtro.chapa}` : 'Servicios';
  $('#fichaVerTodos').hidden = !filtro;
}

async function borrarCliente() {
  const c = store.cliente(state.ficha.id);
  if (!c) return;
  const r = store.borrarClienteResumen(c.id);
  const extra = r.autos || r.servicios
    ? `\nTambién se borrarán ${plural(r.autos, 'auto', 'autos')} y ${plural(r.servicios, 'servicio', 'servicios')}.`
    : '';
  const ok = await confirmar({
    titulo: '¿Eliminar cliente?',
    mensaje: `Se eliminará a ${c.nombre} (CI ${fmtCedula(c.cedula)}).${extra}\nNo se puede deshacer.`,
    ok: 'Eliminar',
    peligro: true,
  });
  if (!ok) return;
  await change(() => store.borrarCliente(c.id));
  $('#dlgFicha').close();
  toast('Cliente eliminado', { intent: 'success' });
}

/* ---------- Formularios: errores ---------- */

function clearErrors(root) {
  for (const f of $$('.field.invalid', root)) f.classList.remove('invalid');
  for (const m of $$('.field-msg', root)) m.hidden = true;
}

function showFieldError(root, field, msg) {
  const f = $(`[data-field="${field}"]`, root);
  if (!f) return false;
  f.classList.add('invalid');
  const m = $('.field-msg', f);
  m.innerHTML = `${icon('error-f')}<span>${esc(msg)}</span>`;
  m.hidden = false;
  f.scrollIntoView({ block: 'nearest' });
  $('input:not([type="radio"]), textarea, .picker', f)?.focus({ preventScroll: true });
  return true;
}

function handleError(e, root) {
  if (e instanceof DataError) {
    if (!(e.field && root && showFieldError(root, e.field, e.message))) toast(e.message, { intent: 'error', ms: 5000 });
    return;
  }
  console.error(e);
  toast(`Algo salió mal: ${e.message}`, { intent: 'error', ms: 6000 });
}

/* ---------- Confirmar ---------- */

function confirmar({ titulo, mensaje, ok = 'Aceptar', cancelar = 'Cancelar', peligro = false }) {
  const dlg = $('#dlgConfirmar');
  $('#confTitulo').textContent = titulo;
  $('#confMensaje').textContent = mensaje;
  $('#confSi').textContent = ok;
  $('#confNo').textContent = cancelar;
  $('#confSi').className = `btn ${peligro ? 'btn-danger' : 'btn-primary'}`;
  dlg.returnValue = '';
  dlg.showModal();
  $('#confNo').focus();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'si'), { once: true });
  });
}

/* ---------- Servicio ---------- */

const sf = { id: null, clienteId: null, autoId: null };

function openServicio({ id = null, clienteId = null, autoId = null } = {}) {
  const form = $('#formServicio');
  clearErrors(form);
  form.reset();
  if (id) {
    const s = store.servicio(id);
    if (!s) return;
    Object.assign(sf, { id, clienteId: s.cliente_id, autoId: s.auto_id });
    $('#servicioFecha').value = s.fecha;
    $('#servicioDescripcion').value = s.descripcion;
    $('#servicioMonto').value = fmtMiles(s.monto);
    $(`input[name="pagado"][value="${s.pagado}"]`, form).checked = true;
  } else {
    Object.assign(sf, { id: null, clienteId, autoId });
    $('#servicioFecha').value = isoDate();
    $('input[name="pagado"][value="0"]', form).checked = true; // Pendiente por defecto
  }
  $('#servicioTitulo').textContent = id ? 'Editar servicio' : 'Nuevo servicio';
  $('#servicioBorrar').hidden = !id;
  renderServicioCliente();
  const dlg = $('#dlgServicio');
  dlg.showModal();
  $('.dialog-body', dlg).scrollTop = 0;
  if (!id && !clienteId) elegirClienteParaServicio();
}

function renderServicioCliente() {
  const c = sf.clienteId ? store.cliente(sf.clienteId) : null;
  if (!c) sf.clienteId = null;
  const txt = $('#servicioClienteTxt');
  txt.textContent = c ? `${c.nombre} · CI ${fmtCedula(c.cedula)}` : 'Elegir cliente';
  txt.classList.toggle('placeholder', !c);

  const autos = c ? store.autosDe(c.id) : [];
  // Al editar, el auto original se mantiene aunque ahora sea de otro dueño.
  if (sf.id && sf.autoId && !autos.some((a) => a.id === sf.autoId)) {
    const a = store.auto(sf.autoId);
    if (a) autos.push({ ...a, otroDueno: true });
  }
  if (!autos.some((a) => a.id === sf.autoId)) sf.autoId = null;
  if (!sf.autoId && autos.length === 1) sf.autoId = autos[0].id;

  $('#servicioAutos').innerHTML = autos.map((a) => `<label class="radio-card">
      <input type="radio" name="auto" value="${esc(a.id)}"${a.id === sf.autoId ? ' checked' : ''}>
      <span class="radio-dot"></span>
      <span class="radio-card-text"><strong>${esc(`${a.marca} ${a.modelo} ${a.anio}`)}</strong>
        <span class="radio-hint">${esc(a.chapa)}${a.otroDueno ? ' · ahora es de otro cliente' : ''}</span></span>
    </label>`).join('');
  const hint = $('#servicioAutosHint');
  hint.hidden = Boolean(autos.length);
  hint.textContent = c ? 'Este cliente todavía no tiene autos.' : 'Primero elige el cliente.';
  $('#servicioAgregarAuto').disabled = !c;
}

function elegirClienteParaServicio() {
  openElegir((clienteId, autoId, esNuevo) => {
    if (clienteId !== sf.clienteId) sf.autoId = null;
    sf.clienteId = clienteId;
    if (autoId) sf.autoId = autoId;
    clearFieldError('cliente');
    renderServicioCliente();
    if (esNuevo) agregarAutoParaServicio();
  });
}

function agregarAutoParaServicio() {
  if (!sf.clienteId) return;
  openAuto({
    clienteId: sf.clienteId,
    onSaved: (autoId) => {
      sf.autoId = autoId;
      clearFieldError('auto');
      renderServicioCliente();
    },
  });
}

function clearFieldError(field) {
  const f = $(`#formServicio [data-field="${field}"]`);
  if (!f) return;
  f.classList.remove('invalid');
  $('.field-msg', f).hidden = true;
}

async function guardarServicio() {
  const form = $('#formServicio');
  clearErrors(form);
  const pagado = $('input[name="pagado"]:checked', form)?.value;
  const monto = parseMonto($('#servicioMonto').value);
  const datos = {
    id: sf.id,
    clienteId: sf.clienteId,
    autoId: $('input[name="auto"]:checked', form)?.value || null,
    fecha: $('#servicioFecha').value,
    descripcion: $('#servicioDescripcion').value,
    monto: monto ?? NaN,
    pagado: pagado == null ? null : pagado === '1',
  };
  try {
    await change(() => store.guardarServicio(datos));
    $('#dlgServicio').close();
    toast(sf.id ? 'Servicio guardado' : 'Servicio agregado', { intent: 'success' });
  } catch (e) {
    handleError(e, form);
  }
}

async function borrarServicio() {
  const s = store.servicio(sf.id);
  if (!s) return;
  const ok = await confirmar({
    titulo: '¿Eliminar servicio?',
    mensaje: `${fmtFecha(s.fecha)} · ${s.nombre} · ${s.chapa}\n${s.descripcion}\n${fmtGs(s.monto)}\n\nNo se puede deshacer.`,
    ok: 'Eliminar',
    peligro: true,
  });
  if (!ok) return;
  await change(() => store.borrarServicio(s.id));
  $('#dlgServicio').close();
  toast('Servicio eliminado', { intent: 'success' });
}

/* ---------- Elegir cliente ---------- */

let onElegir = null;

function openElegir(callback) {
  onElegir = callback;
  const input = $('#qElegir');
  input.value = '';
  syncClear(input);
  renderElegir();
  $('#dlgElegir').showModal();
  input.focus();
}

function renderElegir() {
  const q = $('#qElegir').value;
  const porChapa = q.trim() ? store.autoPorChapa(q) : null;
  const rows = store.clientes({ q, limit: 60 });
  let html = '';
  if (porChapa) {
    html += `<li><button class="card card-btn person-row" type="button" data-elegir="${esc(porChapa.cliente_id)}" data-auto="${esc(porChapa.id)}">
      <span class="avatar avatar-car" aria-hidden="true">${icon('car')}</span>
      <span class="person-info"><span class="person-name">${esc(porChapa.chapa)} · ${esc(`${porChapa.marca} ${porChapa.modelo} ${porChapa.anio}`)}</span>
        <span class="caption">${esc(porChapa.cliente_nombre)} · CI ${esc(fmtCedula(porChapa.cliente_cedula))}</span></span>
      ${icon('chevron-right', 'chev')}</button></li>`;
  }
  html += rows.map((c) => `<li><button class="card card-btn person-row" type="button" data-elegir="${esc(c.id)}">
      <span class="avatar" style="${avatarStyle(c.id)}" aria-hidden="true">${esc(initials(c.nombre))}</span>
      <span class="person-info"><span class="person-name">${esc(c.nombre)}</span>
        <span class="caption">${esc(`CI ${fmtCedula(c.cedula)} · ${c.chapas || 'Sin autos'}`)}</span></span>
      ${icon('chevron-right', 'chev')}</button></li>`).join('');
  $('#listaElegir').innerHTML = html;
  const vacio = $('#elegirVacio');
  vacio.hidden = Boolean(html);
  vacio.textContent = q.trim()
    ? 'No se encontró ningún cliente. Puedes crearlo con “Nuevo cliente”.'
    : 'Todavía no hay clientes. Crea el primero con “Nuevo cliente”.';
}

function elegir(clienteId, autoId = null, esNuevo = false) {
  $('#dlgElegir').close();
  const cb = onElegir;
  onElegir = null;
  cb?.(clienteId, autoId, esNuevo);
}

function nuevoClienteDesdeElegir() {
  const q = $('#qElegir').value.trim();
  // Si escribió números, seguramente es la cédula; si no, el nombre.
  const pareceCedula = q && /^[\d.\s-]+$/.test(q);
  openCliente({
    cedula: pareceCedula ? q : '',
    nombre: pareceCedula ? '' : q,
    onSaved: (id) => elegir(id, null, true),
  });
}

/* ---------- Cliente ---------- */

let clienteCtx = { id: null, onSaved: null };

function openCliente({ id = null, cedula = '', nombre = '', onSaved = null } = {}) {
  clienteCtx = { id, onSaved };
  const form = $('#formCliente');
  clearErrors(form);
  const c = id ? store.cliente(id) : null;
  $('#clienteTitulo').textContent = c ? 'Editar cliente' : 'Nuevo cliente';
  $('#clienteCedula').value = c ? fmtCedula(c.cedula) : cedula;
  $('#clienteNombre').value = c ? c.nombre : nombre;
  $('#dlgCliente').showModal();
  (c || !cedula ? $('#clienteCedula') : $('#clienteNombre')).focus();
}

async function guardarCliente() {
  const form = $('#formCliente');
  clearErrors(form);
  const datos = { id: clienteCtx.id, cedula: $('#clienteCedula').value, nombre: $('#clienteNombre').value };
  try {
    const ced = cleanCedula(datos.cedula);
    const otro = ced ? store.clientePorCedula(ced) : null;
    if (otro && otro.id !== datos.id) {
      showFieldError(form, 'cedula', `Ya existe un cliente con la cédula ${fmtCedula(ced)}: ${otro.nombre}.`);
      return;
    }
    if (ced && datos.nombre.trim()) {
      const iguales = store.mismoNombre(datos.nombre, datos.id);
      if (iguales.length) {
        const lista = iguales.map((o) => `• ${o.nombre} (CI ${fmtCedula(o.cedula)})`).join('\n');
        const seguir = await confirmar({
          titulo: 'Nombre repetido',
          mensaje: `Ya hay ${iguales.length === 1 ? 'un cliente' : `${iguales.length} clientes`} con ese nombre:\n${lista}\n\nSi es otra persona, puedes guardarlo igual.`,
          ok: 'Guardar igual',
        });
        if (!seguir) return;
      }
    }
    const id = await change(() => store.guardarCliente(datos));
    $('#dlgCliente').close();
    toast(datos.id ? 'Cliente guardado' : 'Cliente agregado', { intent: 'success' });
    clienteCtx.onSaved?.(id);
  } catch (e) {
    handleError(e, form);
  }
}

/* ---------- Auto ---------- */

let autoCtx = { id: null, clienteId: null, onSaved: null };

function openAuto({ id = null, clienteId = null, onSaved = null } = {}) {
  const a = id ? store.auto(id) : null;
  autoCtx = { id, clienteId: a ? a.cliente_id : clienteId, onSaved };
  const form = $('#formAuto');
  clearErrors(form);
  const dueno = store.cliente(autoCtx.clienteId);
  $('#autoTitulo').textContent = a ? 'Editar auto' : 'Nuevo auto';
  $('#autoDueno').textContent = dueno ? `Cliente: ${dueno.nombre} · CI ${fmtCedula(dueno.cedula)}` : '';
  $('#autoMarca').value = a?.marca ?? '';
  $('#autoModelo').value = a?.modelo ?? '';
  $('#autoAnio').value = a?.anio ?? '';
  $('#autoChapa').value = a?.chapa ?? '';
  $('#autoBorrar').hidden = !a;
  const marcas = [...new Set([...MARCAS, ...store.marcas()])].sort((x, y) => x.localeCompare(y, 'es'));
  $('#marcas').innerHTML = marcas.map((m) => `<option value="${esc(m)}">`).join('');
  $('#dlgAuto').showModal();
  $('#autoMarca').focus();
}

async function guardarAuto() {
  const form = $('#formAuto');
  clearErrors(form);
  const datos = {
    id: autoCtx.id,
    clienteId: autoCtx.clienteId,
    marca: $('#autoMarca').value,
    modelo: $('#autoModelo').value,
    anio: $('#autoAnio').value,
    chapa: $('#autoChapa').value,
  };
  try {
    const id = await change(() => store.guardarAuto(datos));
    $('#dlgAuto').close();
    toast(datos.id ? 'Auto guardado' : 'Auto agregado', { intent: 'success' });
    autoCtx.onSaved?.(id);
  } catch (e) {
    const a = e instanceof DataError && e.field === 'chapa' ? e.info?.auto : null;
    if (a && !datos.id && a.cliente_id !== datos.clienteId) {
      await ofrecerTransferencia(a, datos.clienteId);
      return;
    }
    handleError(e, form);
  }
}

// La chapa ya es de otro cliente: quizás vendió el auto.
async function ofrecerTransferencia(auto, clienteId) {
  const nuevo = store.cliente(clienteId);
  const ok = await confirmar({
    titulo: 'Esa chapa ya está registrada',
    mensaje: `${auto.chapa} es el ${auto.marca} ${auto.modelo} ${auto.anio} de ${auto.cliente_nombre}.\n\n`
      + `Si lo vendió, puedes pasar el auto a ${nuevo.nombre}. Los servicios anteriores siguen a nombre de ${auto.cliente_nombre}.`,
    ok: 'Pasar el auto',
  });
  if (!ok) return;
  try {
    await change(() => store.transferirAuto(auto.id, clienteId));
    $('#dlgAuto').close();
    toast(`El auto ${auto.chapa} ahora es de ${nuevo.nombre}`, { intent: 'success' });
    autoCtx.onSaved?.(auto.id);
  } catch (e) {
    handleError(e, $('#formAuto'));
  }
}

async function borrarAuto() {
  const a = store.auto(autoCtx.id);
  if (!a) return;
  const { servicios } = store.borrarAutoResumen(a.id);
  const ok = await confirmar({
    titulo: '¿Eliminar auto?',
    mensaje: `Se eliminará el ${a.marca} ${a.modelo} ${a.anio} (${a.chapa}).`
      + `${servicios ? `\nTambién se borrarán sus ${plural(servicios, 'servicio', 'servicios')}.` : ''}\nNo se puede deshacer.`,
    ok: 'Eliminar',
    peligro: true,
  });
  if (!ok) return;
  await change(() => store.borrarAuto(a.id));
  $('#dlgAuto').close();
  toast('Auto eliminado', { intent: 'success' });
}

/* ---------- Compartir y respaldar ---------- */

function marcarRespaldo() {
  localStorage.setItem('ultimoRespaldo', new Date().toISOString());
  render();
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Abre "Compartir" del celular con el archivo. Si no se puede, lo descarga.
// Devuelve false si el usuario canceló.
async function shareFile(file, title) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  download(file);
  toast('Archivo descargado. Lo encuentras en la carpeta Descargas.', { intent: 'success', ms: 4000 });
  return true;
}

function hayDatos() {
  const c = store.counts();
  if (c.clientes) return true;
  toast('Todavía no hay datos para compartir.', { intent: 'warning' });
  return false;
}

async function compartirBase() {
  if (!hayDatos()) return;
  // Se envía como .txt porque es el tipo de archivo que Android y iPhone dejan compartir
  // por WhatsApp. Por dentro es el archivo SQLite completo.
  const file = new File([store.export()], `control-servicios-${fileDate()}.txt`, { type: 'text/plain' });
  if (await shareFile(file, 'Base de datos de Control de Servicios')) marcarRespaldo();
}

function descargarSqlite() {
  if (!hayDatos()) return;
  download(new File([store.export()], `control-servicios-${fileDate()}.sqlite`, { type: 'application/vnd.sqlite3' }));
  toast('Archivo descargado. Lo encuentras en la carpeta Descargas.', { intent: 'success', ms: 4000 });
  marcarRespaldo();
}

function exportarCsv() {
  const rows = store.filasCsv();
  if (!rows.length) {
    toast('Todavía no hay servicios.', { intent: 'warning' });
    return;
  }
  const { sep } = csvSettings(navigator.language);
  const file = new File([buildCsv(rows, sep)], `servicios-${fileDate()}.csv`, { type: 'text/csv' });
  shareFile(file, 'Servicios (CSV)');
}

/* ---------- Importar ---------- */

let porImportar = null;

async function importarArchivo(file) {
  if (!file) return;
  let otra;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    otra = Store.fromFile(SQL, bytes);
  } catch (e) {
    toast(e instanceof DataError ? e.message : `No se pudo leer el archivo: ${e.message}`, { intent: 'error', ms: 6000 });
    return;
  }
  porImportar?.close();
  porImportar = otra;
  const c = otra.counts();
  const mios = store.counts();
  const resumen = (x) => `${plural(x.clientes, 'cliente', 'clientes')}, ${plural(x.autos, 'auto', 'autos')} y ${plural(x.servicios, 'servicio', 'servicios')}`;
  $('#importInfo').innerHTML = `El archivo${file.name ? ` <strong>${esc(file.name)}</strong>` : ''} tiene ${resumen(c)}.<br>`
    + `En este celular hay ${resumen(mios)}.`;
  for (const d of $$('dialog[open]')) if (d.id !== 'dlgImportar') d.close();
  switchView('ajustes');
  $('#dlgImportar').showModal();
}

async function importarCombinar() {
  if (!porImportar) return;
  try {
    const st = await change(() => store.combinar(porImportar));
    $('#dlgImportar').close();
    const partes = [];
    const nuevos = st.clientes.nuevos + st.autos.nuevos + st.servicios.nuevos;
    const act = st.clientes.actualizados + st.autos.actualizados + st.servicios.actualizados;
    if (st.clientes.nuevos) partes.push(plural(st.clientes.nuevos, 'cliente nuevo', 'clientes nuevos'));
    if (st.autos.nuevos) partes.push(plural(st.autos.nuevos, 'auto nuevo', 'autos nuevos'));
    if (st.servicios.nuevos) partes.push(plural(st.servicios.nuevos, 'servicio nuevo', 'servicios nuevos'));
    if (act) partes.push(plural(act, 'dato actualizado', 'datos actualizados'));
    if (st.omitidos) partes.push(plural(st.omitidos, 'dato omitido por conflicto', 'datos omitidos por conflicto'));
    toast(nuevos || act ? `Combinado: ${partes.join(', ')}.` : 'No había nada nuevo: ya tenías todos esos datos.',
      { intent: 'success', ms: 6000 });
  } catch (e) {
    handleError(e);
  }
}

async function importarReemplazar() {
  if (!porImportar) return;
  const ok = await confirmar({
    titulo: '¿Reemplazar todos los datos?',
    mensaje: 'Se borrarán los clientes, autos y servicios de este celular y quedarán solo los del archivo.\nNo se puede deshacer.',
    ok: 'Reemplazar',
    peligro: true,
  });
  if (!ok || !porImportar) return;
  const anterior = store;
  store = porImportar;
  porImportar = null;
  anterior.close();
  $('#dlgImportar').close();
  await persistNow();
  render();
  const c = store.counts();
  toast(`Datos reemplazados: ${plural(c.clientes, 'cliente', 'clientes')} y ${plural(c.servicios, 'servicio', 'servicios')}.`,
    { intent: 'success', ms: 5000 });
}

// Android: la app se abrió desde "Compartir" de WhatsApp con un archivo.
// El service worker lo dejó guardado en la caché 'share-inbox'.
async function importarCompartidos() {
  if (!new URLSearchParams(location.search).has('compartido')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const inbox = await caches.open('share-inbox');
    const keys = await inbox.keys();
    if (!keys.length) {
      toast('No se recibió ningún archivo. En WhatsApp comparte el archivo, no el mensaje.', { intent: 'warning', ms: 6000 });
      return;
    }
    const res = await inbox.match(keys[0]);
    const name = decodeURIComponent(res?.headers.get('X-Filename') || 'archivo');
    const blob = res ? await res.blob() : null;
    for (const key of keys) await inbox.delete(key);
    if (blob) await importarArchivo(new File([blob], name));
  } catch (e) {
    toast(`No se pudo leer el archivo compartido: ${e.message}`, { intent: 'error', ms: 6000 });
  }
}

/* ---------- Compartir la app y código QR ---------- */

function appUrl() {
  return new URL('./', location.href).href;
}

// Quién hizo la app: va en el mensaje de invitación y en la imagen del QR.
const CREDITO = 'Hecho por Nestor · +595 984 263 723';

function appInviteText() {
  return [
    `Te comparto la app *${APP_NAME}*: sirve para llevar los clientes, sus autos y los servicios que se les hacen, aun sin internet.`,
    '',
    appUrl(),
    '',
    'Para instalarla:',
    '• Android: ábrela en Chrome y toca "Instalar" (o menú ⋮ → "Agregar a la pantalla principal").',
    '• iPhone: ábrela en Safari, toca Compartir → "Agregar a inicio".',
    '',
    `_${CREDITO}_`,
  ].join('\n');
}

const QR_QUIET = 4; // margen blanco estándar alrededor del código, en módulos

function makeQr(text) {
  const qrcode = window.qrcode;
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr;
}

function qrSvg(qr, label) {
  const n = qr.getModuleCount();
  const size = n + QR_QUIET * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + QR_QUIET} ${r + QR_QUIET}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}">
    <rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// Imagen PNG con el nombre de la app, el QR, el enlace y quién la hizo, lista para enviar o imprimir.
function qrPng(qr, url) {
  const W = 900;
  const n = qr.getModuleCount();
  const scale = Math.floor(760 / (n + QR_QUIET * 2));
  const qrSize = scale * (n + QR_QUIET * 2);
  const x0 = Math.round((W - qrSize) / 2);
  const y0 = 140;
  const bandTop = y0 + qrSize + 150;
  const BAND = 110;
  const H = bandTop + BAND;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#0f6cbd';
  ctx.textAlign = 'center';
  ctx.font = '600 56px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(APP_NAME, W / 2, 95);

  // Franja de abajo con el crédito y el teléfono.
  ctx.fillStyle = '#0f6cbd';
  ctx.fillRect(0, bandTop, W, BAND);
  ctx.fillStyle = '#fff';
  ctx.font = '600 36px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(CREDITO, W / 2, bandTop + 68, W - 40);

  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(x0 + (c + QR_QUIET) * scale, y0 + (r + QR_QUIET) * scale, scale, scale);
    }
  }
  ctx.fillStyle = '#242424';
  ctx.font = '34px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Escanea con la cámara del celular', W / 2, y0 + qrSize + 60);
  ctx.fillStyle = '#616161';
  ctx.font = '28px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(url, W / 2, y0 + qrSize + 110);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

function openQr() {
  if (!window.qrcode) {
    toast('No se pudo generar el código QR.', { intent: 'error' });
    return;
  }
  const url = appUrl();
  $('#qrBox').innerHTML = qrSvg(makeQr(url), `Código QR para abrir ${url}`);
  $('#qrUrl').textContent = url;
  $('#dlgQr').showModal();
}

async function shareQrImage() {
  const url = appUrl();
  const blob = await qrPng(makeQr(url), url);
  if (!blob) {
    toast('No se pudo crear la imagen.', { intent: 'error' });
    return;
  }
  shareFile(new File([blob], 'qr-control-de-servicios.png', { type: 'image/png' }), `Código QR de ${APP_NAME}`);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Texto copiado. Pégalo en WhatsApp.', { intent: 'success' });
  } catch {
    toast('No se pudo copiar el texto.', { intent: 'error' });
  }
}

function setupShareApp() {
  $('#shareAppWhatsapp').href = `https://wa.me/?text=${encodeURIComponent(appInviteText())}`;
  $('#shareAppOtherBtn span').textContent = navigator.share ? 'Otras apps' : 'Copiar enlace';
  $('#shareAppOtherBtn').addEventListener('click', async () => {
    const text = appInviteText();
    if (navigator.share) {
      try {
        await navigator.share({ title: APP_NAME, text });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    copyText(text);
  });
  $('#qrBtn').addEventListener('click', openQr);
  $('#qrShareBtn').addEventListener('click', shareQrImage);
}

/* ---------- Instalación y actualizaciones ---------- */

// Chrome y Edge ofrecen el botón "Instalar" (beforeinstallprompt). En iPhone, o si Chrome
// todavía no lo ofrece (por ejemplo, si se abrió desde WhatsApp), se muestran los pasos.
let installPrompt = null;
let installed = false;
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /android/i.test(navigator.userAgent);

function isStandalone() {
  return installed || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function installGuide() {
  if (IS_IOS) {
    return {
      title: 'En iPhone o iPad:',
      steps: [
        'Abre este enlace en <strong>Safari</strong>.',
        'Toca el botón <strong>Compartir</strong> (el cuadrado con una flecha hacia arriba).',
        'Elige <strong>Agregar a inicio</strong> y toca <strong>Agregar</strong>.',
      ],
    };
  }
  if (IS_ANDROID) {
    return {
      title: 'En Android:',
      steps: [
        'Si la abriste desde WhatsApp, toca <strong>⋮</strong> (arriba a la derecha) y elige <strong>Abrir en Chrome</strong>.',
        'En Chrome, toca <strong>⋮</strong> y elige <strong>Instalar app</strong> (o <strong>Agregar a la pantalla principal</strong>).',
        'Toca <strong>Instalar</strong>. La app queda en la pantalla de inicio como <strong>Control</strong>.',
      ],
    };
  }
  return {
    title: 'En la computadora:',
    steps: [
      'Ábrela en <strong>Chrome</strong> o <strong>Edge</strong>.',
      'Haz clic en el ícono de <strong>instalar</strong>, a la derecha de la barra de direcciones (o busca <strong>Instalar</strong> en el menú ⋮).',
      'Confirma con <strong>Instalar</strong>.',
    ],
  };
}

function renderInstall() {
  const done = isStandalone();
  const can = Boolean(installPrompt);
  const guide = installGuide();
  const steps = guide.steps.map((s) => `<li><span>${s}</span></li>`).join('');
  $('#installTopBtn').hidden = done || !can;
  $('#installBar').hidden = done || localStorage.getItem('avisoInstalarOculto') === '1';
  $('#installBarBtn').textContent = can ? 'Instalar' : 'Cómo instalar';
  $('#installCard').hidden = done;
  $('#installBtn').hidden = !can;
  $('#installStepsTitle').textContent = can ? `O a mano, ${guide.title.toLowerCase()}` : guide.title;
  $('#installSteps').innerHTML = steps;
  $('#instalarIntro').textContent = guide.title;
  $('#instalarSteps').innerHTML = steps;
}

async function instalar() {
  if (!installPrompt) {
    $('#dlgInstalar').showModal();
    return;
  }
  const prompt = installPrompt;
  installPrompt = null; // cada aviso de Chrome se puede usar una sola vez
  prompt.prompt();
  const { outcome } = await prompt.userChoice;
  if (outcome === 'accepted') localStorage.setItem('avisoInstalarOculto', '1');
  renderInstall();
}

function setupInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    renderInstall();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    installPrompt = null;
    renderInstall();
    toast('App instalada. Ya la tienes en la pantalla de inicio.', { intent: 'success', ms: 5000 });
  });
  for (const id of ['#installTopBtn', '#installBarBtn', '#installBtn']) $(id).addEventListener('click', instalar);
  $('#installBarClose').addEventListener('click', () => {
    localStorage.setItem('avisoInstalarOculto', '1');
    renderInstall();
    toast('Puedes instalarla cuando quieras desde Ajustes.', { ms: 4000 });
  });
  $('#dlgInstalar').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  renderInstall();
}

async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  let userAskedUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!userAskedUpdate || reloading) return;
    reloading = true;
    location.reload();
  });
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    const showUpdate = () => {
      $('#updateBar').hidden = false;
      $('#updateBtn').onclick = () => {
        userAskedUpdate = true;
        reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
      };
    };
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdate();
      });
    });
    // Buscar versión nueva cuando la app vuelve a primer plano.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => {});
    });
  } catch (e) {
    console.warn('Service worker no registrado', e);
  }
}

function setupOnlineBadge() {
  const update = () => { $('#offlineBadge').hidden = navigator.onLine; };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

/* ---------- Eventos ---------- */

function syncClear(input) {
  const btn = $('.searchbox-clear', input.closest('.searchbox'));
  if (btn) btn.hidden = !input.value;
}

function setupSearch(input, onChange) {
  const run = debounce(onChange, 120);
  input.addEventListener('input', () => {
    syncClear(input);
    run();
  });
  $('.searchbox-clear', input.closest('.searchbox')).addEventListener('click', () => {
    input.value = '';
    syncClear(input);
    onChange();
    input.focus();
  });
}

function bindEvents() {
  for (const tab of $$('.tabbar-item')) tab.addEventListener('click', () => switchView(tab.dataset.view));
  $('#fab').addEventListener('click', () => {
    if (state.view === 'clientes') openCliente({ onSaved: (id) => openFicha(id) });
    else openServicio();
  });

  for (const btn of $$('[data-close]')) btn.addEventListener('click', () => btn.closest('dialog').close());
  $('#dlgQr').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  // Servicios
  setupSearch($('#qServicios'), () => {
    state.qServicios = $('#qServicios').value;
    state.limiteServicios = PAGE;
    renderServicios();
  });
  $('#estadoTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-estado]');
    if (!tab) return;
    state.estado = tab.dataset.estado;
    state.limiteServicios = PAGE;
    for (const t of $$('#estadoTabs .tab')) t.setAttribute('aria-selected', String(t === tab));
    renderServicios();
  });
  $('#masServicios').addEventListener('click', () => {
    state.limiteServicios += PAGE;
    renderServicios();
  });
  document.addEventListener('click', (e) => {
    const s = e.target.closest('[data-servicio]');
    if (s) openServicio({ id: s.dataset.servicio });
    const c = e.target.closest('[data-cliente]');
    if (c) openFicha(c.dataset.cliente);
  });

  // Clientes
  setupSearch($('#qClientes'), () => {
    state.qClientes = $('#qClientes').value;
    state.limiteClientes = PAGE;
    renderClientes();
  });
  $('#masClientes').addEventListener('click', () => {
    state.limiteClientes += PAGE;
    renderClientes();
  });

  // Resumen
  $('#mesPrev').addEventListener('click', () => {
    const [y, m] = state.mes.split('-').map(Number);
    state.mes = monthKey(new Date(y, m - 2, 1));
    renderResumen();
  });
  $('#mesNext').addEventListener('click', () => {
    const [y, m] = state.mes.split('-').map(Number);
    state.mes = monthKey(new Date(y, m, 1));
    renderResumen();
  });
  $('#tablaMeses').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-mes]');
    if (!tr) return;
    state.mes = tr.dataset.mes;
    renderResumen();
    $('#view-resumen').scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Ficha
  $('#fichaEditar').addEventListener('click', () => openCliente({ id: state.ficha.id }));
  $('#fichaBorrar').addEventListener('click', borrarCliente);
  $('#fichaNuevoServicio').addEventListener('click', () => openServicio({ clienteId: state.ficha.id, autoId: state.ficha.autoId }));
  $('#fichaAgregarAuto').addEventListener('click', () => openAuto({ clienteId: state.ficha.id }));
  $('#fichaVerTodos').addEventListener('click', () => {
    state.ficha.autoId = null;
    renderFicha();
  });
  $('#fichaAutos').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-editar-auto]');
    if (edit) {
      openAuto({ id: edit.dataset.editarAuto });
      return;
    }
    const filtro = e.target.closest('[data-filtrar-auto]');
    if (filtro) {
      const id = filtro.dataset.filtrarAuto;
      state.ficha.autoId = state.ficha.autoId === id ? null : id;
      renderFicha();
    }
  });

  // Formulario de servicio
  $('#formServicio').addEventListener('submit', (e) => {
    e.preventDefault();
    guardarServicio();
  });
  $('#servicioClienteBtn').addEventListener('click', elegirClienteParaServicio);
  $('#servicioAgregarAuto').addEventListener('click', agregarAutoParaServicio);
  $('#servicioAutos').addEventListener('change', (e) => {
    sf.autoId = e.target.value;
    clearFieldError('auto');
  });
  $('#servicioBorrar').addEventListener('click', borrarServicio);
  $('#servicioMonto').addEventListener('input', (e) => {
    const n = parseMonto(e.target.value);
    e.target.value = n === null ? '' : fmtMiles(n);
  });
  for (const el of $$('#formServicio input, #formServicio textarea')) {
    el.addEventListener('input', () => clearFieldError(el.closest('[data-field]')?.dataset.field));
  }

  // Elegir cliente
  setupSearch($('#qElegir'), renderElegir);
  $('#listaElegir').addEventListener('click', (e) => {
    const b = e.target.closest('[data-elegir]');
    if (b) elegir(b.dataset.elegir, b.dataset.auto || null);
  });
  $('#elegirNuevo').addEventListener('click', nuevoClienteDesdeElegir);

  // Cliente y auto
  $('#formCliente').addEventListener('submit', (e) => {
    e.preventDefault();
    guardarCliente();
  });
  $('#formAuto').addEventListener('submit', (e) => {
    e.preventDefault();
    guardarAuto();
  });
  $('#autoBorrar').addEventListener('click', borrarAuto);
  $('#autoChapa').addEventListener('blur', (e) => { e.target.value = e.target.value.toUpperCase(); });
  for (const form of [$('#formCliente'), $('#formAuto')]) {
    form.addEventListener('input', (e) => {
      const f = e.target.closest('[data-field]');
      if (f) {
        f.classList.remove('invalid');
        $('.field-msg', f).hidden = true;
      }
    });
  }

  // Base de datos
  $('#shareDbTopBtn').addEventListener('click', compartirBase);
  $('#shareDbBtn').addEventListener('click', compartirBase);
  $('#backupNowBtn').addEventListener('click', compartirBase);
  $('#backupLaterBtn').addEventListener('click', () => {
    localStorage.setItem('avisoRespaldoOcultoHasta', isoDate());
    renderBackupBar();
  });
  $('#downloadDbBtn').addEventListener('click', descargarSqlite);
  $('#csvBtn').addEventListener('click', exportarCsv);
  $('#importInput').addEventListener('change', (e) => {
    importarArchivo(e.target.files[0]);
    e.target.value = '';
  });
  $('#importCombinar').addEventListener('click', importarCombinar);
  $('#importReemplazar').addEventListener('click', importarReemplazar);
  $('#dlgImportar').addEventListener('close', () => {
    porImportar?.close();
    porImportar = null;
  });
}

/* ---------- Inicio ---------- */

function loadSqlJs() {
  if (typeof window.initSqlJs !== 'function') throw new Error('No se cargó SQLite.');
  return window.initSqlJs({ locateFile: (f) => `vendor/sqljs/${f}` });
}

async function init() {
  bindEvents();
  setupOnlineBadge();
  setupInstall();
  setupShareApp();
  try {
    SQL = await loadSqlJs();
    store = Store.open(SQL, await persist.load());
  } catch (e) {
    console.error(e);
    const splash = $('#splash');
    splash.classList.add('error');
    $('#splashText').textContent = `No se pudo abrir la base de datos: ${e.message}`;
    setupServiceWorker();
    return;
  }
  switchView('servicios');
  renderBackupBar();
  $('#splash').hidden = true;
  await importarCompartidos();
  setupServiceWorker();
}

init();
