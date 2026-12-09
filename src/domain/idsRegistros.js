// src/domain/idsRegistros.js — REQ-IDS (AC-IDS-1..6). Lógica pura: sin React,
// sin IndexedDB, sin Supabase.
//
// Problema que resuelve: clientes y productos se daban de alta con el
// autoIncrement de IndexedDB. Dos equipos sincronizados generaban el MISMO
// próximo id y, como el upsert es por id, el segundo pisaba al primero en
// Supabase (el cliente "desaparecía" o quedaba con los datos de otro).
//
// Solución: id numérico grande derivado del reloj + azar (entra en bigint y
// en Number.isSafeInteger) y un `altaUuid` (crypto.randomUUID) que identifica
// el alta. El servidor (migración 031) rechaza un upsert que traiga el mismo
// id con OTRO alta_uuid: el dispositivo re-numera su registro y reintenta.
import { texto, nuevoId } from './validacion';
import { ACENTOS_DESDE, ACENTOS_HASTA } from './rubros';

// Ids viejos (autoIncrement) son chicos; los nuevos arrancan en ~1,8e14.
export const ID_MINIMO_NUEVO = 1e14;
// Las RPC del servidor (007/010/012 productos, 008/019 tienda) aceptan ids de hasta 15 dígitos.
export const ID_MAXIMO = 999_999_999_999_999;

/**
 * AC-IDS-1: id numérico para un alta nueva: segundos del reloj × 100.000 + azar (0..99.999).
 * Creciente en el tiempo, 15 dígitos (entra en las RPC y en bigint) y seguro en JS. Dos equipos
 * chocan solo si dan de alta en el mismo segundo y sale el mismo azar (1 en 100.000); para
 * clientes, igual lo frena la guarda del servidor (alta_uuid).
 */
export const nuevoIdRegistro = (now = Date.now(), rnd = Math.random) => {
  const ms = Math.floor(Number(now));
  const seg = Math.floor((Number.isFinite(ms) && ms > 0 ? ms : Date.now()) / 1000);
  const azar = Math.floor(Math.min(Math.max(Number(rnd()) || 0, 0), 0.9999999) * 100000);
  const id = seg * 100000 + azar;
  return id <= ID_MAXIMO ? id : Math.floor(Date.now() / 1000) * 100000 + azar;
};

export const nuevaAltaUuid = () => nuevoId();

export const esIdNuevo = (id) => Number.isSafeInteger(id) && id >= ID_MINIMO_NUEVO;

/** AC-IDS-2: el servidor rechazó el upsert porque ese id ya es de OTRO registro. */
export const esIdPisado = (error) => String(error?.code || '') === 'P0409' || /ID_PISADO/.test(String(error?.message || ''));

/** El servidor todavía no tiene la columna alta_uuid (migración 031 sin correr). */
export const faltaAltaUuid = (error) =>
  ['42703', 'PGRST204'].includes(String(error?.code || '')) && /alta_uuid/.test(String(error?.message || ''));

// ---------------------------------------------------------------------------
// Nombres de cliente comparables: sin tildes, mayúsculas, puntuación ni espacios dobles.
// ---------------------------------------------------------------------------
const MAPA = new Map([...ACENTOS_DESDE].map((c, i) => [c, ACENTOS_HASTA[i]]));
export const claveNombreCliente = (v) => [...texto(v, 200)]
  .map(c => MAPA.get(c) || c).join('')
  .toLowerCase()
  .replace(/[^a-z0-9ñ]+/g, ' ')
  .trim();

/**
 * AC-IDS-3: cliente pendiente de subir que NO tiene altaUuid (dado de alta antes de este
 * cambio). Se mira la fila del servidor con ese id para saber si es el mismo cliente.
 *   'nuevo'  — el servidor no tiene ese id: es un alta, se le pone altaUuid nuevo.
 *   'mismo'  — el servidor tiene ese id con el mismo nombre: es una edición, adopta el alta_uuid del servidor.
 *   'choque' — el servidor tiene ese id con OTRO cliente: hay que re-numerar el local.
 */
export const decidirPendienteSinUuid = (local, remoto) => {
  if (!remoto) return 'nuevo';
  const a = claveNombreCliente(local?.nombre);
  const b = claveNombreCliente(remoto?.nombre);
  if (a && a === b) return 'mismo';
  // El nombre cambió: si comparte otro dato fuerte (código, teléfono, CUIT), es una edición.
  const igual = (x, y) => { const s = texto(x, 64).toLowerCase(); return !!s && s === texto(y, 64).toLowerCase(); };
  if (igual(local?.codigo, remoto?.codigo) || igual(local?.cuit, remoto?.cuit)) return 'mismo';
  if (igual(String(local?.telefono || '').replace(/\D/g, ''), String(remoto?.telefono || '').replace(/\D/g, ''))) return 'mismo';
  return 'choque';
};

/** AC-IDS-5: busca en filas remotas un cliente con el mismo nombre (normalizado). */
export const coincidenciaRemota = (nombre, filas) => {
  const k = claveNombreCliente(nombre);
  if (!k) return null;
  return (Array.isArray(filas) ? filas : []).find(f => f && claveNombreCliente(f.nombre) === k) || null;
};

// ---------------------------------------------------------------------------
// AC-IDS-6: clientes duplicados y pedidos que apuntan a un cliente "pisado".
// ---------------------------------------------------------------------------
const visible = (p) => p && !p.deleted && !p.borrado && String(p.estado || '').toLowerCase() !== 'cancelado';

export const detectarClientesDuplicados = (clientes = [], pedidos = [], deudas = []) => {
  const lista = (Array.isArray(clientes) ? clientes : []).filter(c => c && c.id !== undefined && c.id !== null);
  const pedidosPor = new Map();
  for (const p of (Array.isArray(pedidos) ? pedidos : []).filter(visible)) {
    const k = String(p.clienteId ?? '');
    if (k) pedidosPor.set(k, (pedidosPor.get(k) || 0) + 1);
  }
  const deudasPor = new Map();
  for (const d of Array.isArray(deudas) ? deudas : []) {
    const k = String(d?.clienteId ?? '');
    if (k) deudasPor.set(k, (deudasPor.get(k) || 0) + 1);
  }
  const grupos = new Map();
  for (const c of lista) {
    const k = claveNombreCliente(c.nombre);
    if (!k) continue;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(c);
  }
  const duplicados = [...grupos.entries()]
    .filter(([, cs]) => cs.length > 1)
    .map(([clave, cs]) => ({
      clave,
      clientes: cs
        .map(c => ({
          id: c.id,
          nombre: texto(c.nombre, 120),
          direccion: texto(c.direccion, 160),
          codigo: texto(c.codigo, 40),
          pedidos: pedidosPor.get(String(c.id)) || 0,
          deudas: deudasPor.get(String(c.id)) || 0,
          pendiente: !!c.pendingSync,
        }))
        // El que tiene más historia primero: es el que conviene conservar.
        .sort((a, b) => (b.pedidos + b.deudas) - (a.pedidos + a.deudas) || String(a.id).localeCompare(String(b.id), 'es', { numeric: true })),
    }))
    .sort((a, b) => a.clave.localeCompare(b.clave, 'es'));

  // Pedidos cuyo nombre guardado no coincide con el cliente al que apuntan: señal de id pisado.
  const porId = new Map(lista.map(c => [String(c.id), c]));
  const pisados = [];
  for (const p of (Array.isArray(pedidos) ? pedidos : []).filter(visible)) {
    const c = porId.get(String(p.clienteId ?? ''));
    if (!c) continue;
    const kp = claveNombreCliente(p.clienteNombre);
    const kc = claveNombreCliente(c.nombre);
    if (kp && kc && kp !== kc) {
      pisados.push({ pedidoId: p.remoteId ?? p.id, fecha: p.fecha, clienteId: c.id, nombreEnPedido: texto(p.clienteNombre, 120), nombreCliente: texto(c.nombre, 120) });
    }
  }
  pisados.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  return { duplicados, pisados };
};

/** Solo se puede archivar un duplicado sin pedidos ni deudas (el resto se resuelve a mano). */
export const puedeArchivarDuplicado = (c) => !!c && c.pedidos === 0 && c.deudas === 0;
