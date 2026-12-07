// Funciones puras (sin navegador ni base de datos): formatos, limpieza de datos y CSV.

export const APP_ID = 'control-servicios';
export const APP_NAME = 'Control de Servicios';

export function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

// Texto limpio: sin espacios de más y con largo máximo.
export function cleanText(s, max = 500) {
  return String(s ?? '').trim().replace(/[ \t]+/g, ' ').slice(0, max);
}

export function cleanName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
}

// Para comparar y buscar: minúsculas, sin acentos, sin puntos ni guiones.
// "José Pérez" = "jose perez"; "1.234.567" = "1234567"; "ABC-123" = "abc123".
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.\-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Palabras de búsqueda ya normalizadas.
export function searchTokens(q) {
  return norm(q).split(' ').filter(Boolean).slice(0, 8);
}

export function likeEscape(s) {
  return String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Cédula: solo letras y números, en mayúsculas ("1.234.567" → "1234567").
export function cleanCedula(s) {
  return String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20);
}

export function fmtCedula(c) {
  const s = String(c ?? '');
  return /^\d+$/.test(s) ? fmtMiles(Number(s)) : s;
}

// Chapa: solo letras y números, en mayúsculas ("abc 123" → "ABC123").
export function cleanChapa(s) {
  return String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 12);
}

export function fmtMiles(n) {
  const v = Math.trunc(Number(n) || 0);
  const sign = v < 0 ? '-' : '';
  return sign + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// Guaraníes, sin decimales.
export function fmtGs(n) {
  return `Gs. ${fmtMiles(n)}`;
}

// "150.000" o "Gs 150000" → 150000. Vacío o sin números → null.
export function parseMonto(s) {
  const digits = String(s ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return Number(digits.slice(0, 13));
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Fecha local (no UTC) en formato AAAA-MM-DD.
export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fileDate(d = new Date()) {
  return isoDate(d);
}

export function isValidIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function fmtFecha(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function fmtMes(key) {
  const [y, m] = String(key).split('-').map(Number);
  if (!y || !m) return '';
  return `${MESES[m - 1]} ${y}`;
}

// Primer y último día de un mes "AAAA-MM".
export function monthRange(key) {
  const [y, m] = String(key).split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { desde: `${y}-${pad(m)}-01`, hasta: `${y}-${pad(m)}-${pad(last)}` };
}

// Los últimos n meses, del más reciente al más antiguo.
export function lastMonths(n, now = new Date()) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return out;
}

export function daysBetween(fromIso, now = new Date()) {
  const t = new Date(fromIso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86400000);
}

export function plural(n, one, many) {
  return `${fmtMiles(n)} ${n === 1 ? one : many}`;
}

export function initials(name) {
  const parts = cleanName(name).split(' ').filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

export function minYear() {
  return 1900;
}

export function maxYear(now = new Date()) {
  return now.getFullYear() + 1;
}

/* ---------- CSV para Excel ---------- */

export function csvSettings(locale) {
  let decimal = '.';
  try {
    decimal = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value || '.';
  } catch { /* idioma desconocido */ }
  return { sep: decimal === ',' ? ';' : ',' };
}

function csvCell(v, sep) {
  const s = String(v ?? '');
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_HEADERS = ['Fecha', 'Cliente', 'Cédula', 'Marca', 'Modelo', 'Año', 'Chapa',
  'Descripción', 'Monto (Gs.)', 'Estado'];

// Una fila por servicio. Empieza con BOM para que Excel lea bien los acentos.
export function buildCsv(rows, sep = ',') {
  const lines = [CSV_HEADERS.map((h) => csvCell(h, sep)).join(sep)];
  for (const r of rows) {
    lines.push([
      fmtFecha(r.fecha), r.nombre, r.cedula, r.marca, r.modelo, r.anio, r.chapa,
      r.descripcion, r.monto, r.pagado ? 'Pagado' : 'Pendiente',
    ].map((v) => csvCell(v, sep)).join(sep));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
