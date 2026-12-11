// src/services/rubrosService.js — REQ-RUB: alias, unificacion y orden de rubros (migracion 033).
// Orquesta RPC + localStorage + IndexedDB; la logica esta en domain/rubrosAlias.
// El PIN llega por parametro, viaja solo en la llamada y no se guarda.
import { supabase } from '../lib/supabase';
import { getProductos, patchRegistros } from '../db';
import { claveRubro } from '../domain/rubros';
import { validarUnificacion } from '../domain/rubrosAlias';
import { credencialesAdminProductos } from './productosAdminService';
import { syncComisionesRubro } from './comisionesRubroService';

const CLAVE_ALIAS = 'rubrosAlias';
const CLAVE_ORDEN = 'rubrosOrden';
export const MSG_FALTA_033 = 'Falta aplicar la migración 033 en Supabase: no se pueden unificar rubros todavía.';
const falta033 = (error) => ['PGRST202', '42883', '42P01'].includes(String(error?.code));

const leerJson = (clave, def) => {
  try { const raw = localStorage.getItem(clave); return raw ? JSON.parse(raw) : def; } catch (e) { return def; }
};
const guardarJson = (clave, v) => { try { localStorage.setItem(clave, JSON.stringify(v)); } catch (e) { /* sin storage */ } };

export const leerAliasRubrosLocal = () => {
  const v = leerJson(CLAVE_ALIAS, []);
  return Array.isArray(v) ? v : [];
};

/** AC-RUB-1: alias del servidor (y los deja en este equipo). Sin conexion o sin la 033: los locales. */
export const bajarAliasRubros = async () => {
  try {
    const { data, error } = await supabase.rpc('rubros_alias_lista');
    if (error || !data || data.ok === false) return { ok: false, alias: leerAliasRubrosLocal(), faltaMigracion: falta033(error) };
    const alias = Array.isArray(data.alias) ? data.alias : [];
    guardarJson(CLAVE_ALIAS, alias);
    return { ok: true, alias };
  } catch (e) {
    return { ok: false, alias: leerAliasRubrosLocal() };
  }
};

const mensajeRpc = (data, error) => {
  if (error) return falta033(error) ? { ok: false, motivo: 'falta_migracion', mensaje: MSG_FALTA_033 } : { ok: false, motivo: 'red', mensaje: 'No se pudo hablar con el servidor.' };
  if (data?.ok === false) return { ok: false, motivo: data.motivo, mensaje: data.motivo === 'no_autorizado' ? 'PIN incorrecto o sin permiso de admin.' : 'El servidor rechazó el cambio.' };
  return null;
};

/**
 * AC-RUB-3: unifica el rubro "desde" en "hasta" en el servidor (productos, % y alias) y deja este
 * equipo igual: renombra la categoria de los productos locales y baja alias y % de nuevo.
 */
export const unificarRubro = async (pin, desde, hasta) => {
  const v = validarUnificacion(desde, hasta);
  if (!v.ok) return { ok: false, motivo: 'invalido', mensaje: v.error };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, motivo: 'offline', mensaje: 'Necesitás conexión para unificar rubros.' };
  const cr = await credencialesAdminProductos(pin);
  if (!cr.ok) return cr;
  try {
    const { data, error } = await supabase.rpc('admin_unificar_rubro', {
      p_admin_id: cr.cred.p_admin_id, p_admin_pin: cr.cred.p_admin_pin, p_desde: v.desde, p_hasta: v.hasta,
    });
    const fallo = mensajeRpc(data, error);
    if (fallo) return fallo;
    const k = claveRubro(v.desde);
    const locales = ((await getProductos()) || []).filter(p => p && claveRubro(p.categoria) === k).map(p => p.id);
    if (locales.length) await patchRegistros('productos', locales, { categoria: v.hasta });
    await bajarAliasRubros();
    let avisoPct = '';
    try {
      const sr = await syncComisionesRubro({ cred: cr.cred });
      if (sr && sr.ok === false) avisoPct = ' Los % se actualizan en el próximo sync de Comisiones.';
    } catch (e) { avisoPct = ' Los % se actualizan en el próximo sync de Comisiones.'; }
    return { ok: true, productos: data?.productos ?? 0, pcts: data?.pcts ?? 0, mensaje: `Listo: "${v.desde}" quedó unificado en "${v.hasta}" (${data?.productos ?? 0} productos, ${data?.pcts ?? 0} % copiados).${avisoPct}` };
  } catch (e) {
    return { ok: false, motivo: 'red', mensaje: 'No se pudo hablar con el servidor.' };
  }
};

export const leerOrdenRubrosLocal = () => {
  const v = leerJson(CLAVE_ORDEN, {});
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

/** AC-RUB-5: orden de rubros del servidor; sin conexion o sin la 033, el local. */
export const bajarOrdenRubros = async () => {
  try {
    const { data, error } = await supabase.rpc('rubros_orden_lista');
    if (error || !data || data.ok === false) return { ok: false, orden: leerOrdenRubrosLocal() };
    const orden = data.orden && typeof data.orden === 'object' ? data.orden : {};
    guardarJson(CLAVE_ORDEN, orden);
    return { ok: true, orden };
  } catch (e) {
    return { ok: false, orden: leerOrdenRubrosLocal() };
  }
};

/** AC-RUB-5: guarda el orden [{clave, orden}] en este equipo y, con PIN, en el servidor. */
export const guardarOrdenRubros = async (pin, lista) => {
  const obj = {};
  for (const x of lista || []) if (x?.clave) obj[x.clave] = x.orden;
  guardarJson(CLAVE_ORDEN, obj);
  const cr = await credencialesAdminProductos(pin);
  if (!cr.ok) return cr;
  try {
    const { data, error } = await supabase.rpc('admin_guardar_rubros_orden', {
      p_admin_id: cr.cred.p_admin_id, p_admin_pin: cr.cred.p_admin_pin, p_orden: lista,
    });
    const fallo = mensajeRpc(data, error);
    if (fallo) return fallo;
    return { ok: true, guardados: data?.guardados ?? 0 };
  } catch (e) {
    return { ok: false, motivo: 'red', mensaje: 'No se pudo subir el orden de rubros.' };
  }
};

// ---- Eliminar rubros sin productos (migracion 035): solo se ocultan, no se borra nada ----
const CLAVE_ELIMINADOS = 'rubrosEliminados';
export const MSG_FALTA_035 = 'Falta aplicar la migración 035 en Supabase: no se pueden eliminar rubros todavía.';
const falta035 = (error) => ['PGRST202', '42883', '42P01'].includes(String(error?.code));

export const leerRubrosEliminadosLocal = () => {
  const v = leerJson(CLAVE_ELIMINADOS, []);
  return Array.isArray(v) ? v : [];
};

/** Claves de rubros eliminados del servidor (y las deja en este equipo). Sin conexion o sin la 035: las locales. */
export const bajarRubrosEliminados = async () => {
  try {
    const { data, error } = await supabase.rpc('rubros_eliminados_lista');
    if (error || !data || data.ok === false) return { ok: false, eliminados: leerRubrosEliminadosLocal() };
    const eliminados = Array.isArray(data.eliminados) ? data.eliminados.map(String) : [];
    guardarJson(CLAVE_ELIMINADOS, eliminados);
    return { ok: true, eliminados };
  } catch (e) {
    return { ok: false, eliminados: leerRubrosEliminadosLocal() };
  }
};

/** Elimina (oculta) un rubro sin productos, con PIN de admin. */
export const eliminarRubro = async (pin, rubro) => {
  const nombre = String(rubro ?? '').trim();
  if (!nombre) return { ok: false, motivo: 'invalido', mensaje: 'Elegí un rubro.' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, motivo: 'offline', mensaje: 'Necesitás conexión para eliminar rubros.' };
  const cr = await credencialesAdminProductos(pin);
  if (!cr.ok) return cr;
  try {
    const { data, error } = await supabase.rpc('admin_eliminar_rubro', {
      p_admin_id: cr.cred.p_admin_id, p_admin_pin: cr.cred.p_admin_pin, p_rubro: nombre,
    });
    if (error) return falta035(error) ? { ok: false, motivo: 'falta_migracion', mensaje: MSG_FALTA_035 } : { ok: false, motivo: 'red', mensaje: 'No se pudo hablar con el servidor.' };
    if (data?.ok === false) {
      if (data.motivo === 'tiene_productos') return { ok: false, motivo: data.motivo, mensaje: `"${nombre}" tiene ${data.productos ?? ''} productos: pasalos a otro rubro con Unificar antes de eliminarlo.` };
      return { ok: false, motivo: data.motivo, mensaje: data.motivo === 'no_autorizado' ? 'PIN incorrecto o sin permiso de admin.' : 'El servidor rechazó el cambio.' };
    }
    await bajarRubrosEliminados();
    return { ok: true, mensaje: `Listo: el rubro "${nombre}" se eliminó de la lista.` };
  } catch (e) {
    return { ok: false, motivo: 'red', mensaje: 'No se pudo hablar con el servidor.' };
  }
};
