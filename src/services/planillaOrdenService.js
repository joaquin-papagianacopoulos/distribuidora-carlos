// src/services/planillaOrdenService.js — REQ-PLX: orden de la planilla de productos y version del
// catalogo (migracion 032). Orquesta localStorage + RPC; la logica esta en domain/planillaOrden.
// El PIN llega por parametro, viaja solo en la llamada y no se guarda.
import { supabase } from '../lib/supabase';
import { credencialesAdminProductos } from './productosAdminService';

const CLAVE_ORDEN = 'ordenPlanillaProductos';
const CLAVE_VERSION = 'catalogoVersionLocal';
export const MSG_FALTA_032 = 'Falta aplicar la migración 032 en Supabase: el orden de tu Excel queda solo en este equipo.';
const falta032 = (error) => ['PGRST202', '42883', '42P01'].includes(String(error?.code));

const leerJson = (clave) => {
  try { const raw = localStorage.getItem(clave); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
};
const guardarJson = (clave, v) => { try { localStorage.setItem(clave, JSON.stringify(v)); } catch (e) { /* sin storage */ } };

// [{id, orden}] -> {id: orden}
const aObjeto = (lista) => {
  const o = {};
  for (const x of lista || []) if (x && x.id !== undefined && x.id !== null) o[String(x.id)] = Number(x.orden);
  return o;
};

export const leerOrdenPlanillaLocal = () => {
  const o = leerJson(CLAVE_ORDEN);
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
};
export const guardarOrdenPlanillaLocal = (lista) => guardarJson(CLAVE_ORDEN, Array.isArray(lista) ? aObjeto(lista) : (lista || {}));

/** AC-PLX-1: guarda el orden en este equipo y, con PIN, en el servidor. */
export const subirOrdenPlanilla = async (pin, lista) => {
  guardarOrdenPlanillaLocal(lista);
  const cr = await credencialesAdminProductos(pin);
  if (!cr.ok) return cr;
  try {
    const { data, error } = await supabase.rpc('admin_guardar_orden_planilla', {
      p_admin_id: cr.cred.p_admin_id, p_admin_pin: cr.cred.p_admin_pin,
      p_orden: (lista || []).map(x => ({ id: Number(x.id), orden: Number(x.orden) })),
    });
    if (error) return falta032(error) ? { ok: false, motivo: 'falta_migracion', mensaje: MSG_FALTA_032 } : { ok: false, motivo: 'red', mensaje: 'No se pudo subir el orden del Excel ahora.' };
    if (data?.ok === false) return { ok: false, motivo: data.motivo, mensaje: data.motivo === 'no_autorizado' ? 'PIN incorrecto o sin permiso de admin.' : 'El servidor rechazó el orden del Excel.' };
    return { ok: true, guardados: data?.guardados ?? 0 };
  } catch (e) {
    return { ok: false, motivo: 'red', mensaje: 'No se pudo subir el orden del Excel ahora.' };
  }
};

/** AC-PLX-2: orden del servidor (y lo deja en este equipo). Sin conexion o sin la 032: el local. */
export const bajarOrdenPlanilla = async () => {
  try {
    const { data, error } = await supabase.rpc('orden_planilla');
    if (error || !data || data.ok === false) return { ok: false, orden: leerOrdenPlanillaLocal(), faltaMigracion: falta032(error) };
    const srv = data.orden && typeof data.orden === 'object' ? data.orden : {};
    if (Object.keys(srv).length) guardarJson(CLAVE_ORDEN, srv);
    return { ok: true, orden: Object.keys(srv).length ? srv : leerOrdenPlanillaLocal() };
  } catch (e) {
    return { ok: false, orden: leerOrdenPlanillaLocal() };
  }
};

/** AC-PLX-5: fecha (ISO) del ultimo cambio de productos en el servidor; null si no se sabe. */
export const leerVersionCatalogo = async () => {
  try {
    const { data, error } = await supabase.rpc('catalogo_version');
    if (error || !data || data.ok === false) return null;
    return data.cambiado_at || null;
  } catch (e) {
    return null;
  }
};

export const leerVersionCatalogoLocal = () => { try { return localStorage.getItem(CLAVE_VERSION); } catch (e) { return null; } };
export const guardarVersionCatalogoLocal = (iso) => { try { if (iso) localStorage.setItem(CLAVE_VERSION, iso); } catch (e) { /* sin storage */ } };
