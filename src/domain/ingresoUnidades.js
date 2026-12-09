// src/domain/ingresoUnidades.js — REQ-IUN (fase 4 de harness/pedidos/2026-12-08_quejas-cliente.md).
// Queja: "cargué 10 unidades y aparecen 100". El pedido al proveedor estaba en bultos (10 bultos x 10)
// y el ingreso precargado mostraba solo "100" sin explicar la cuenta. Aca: cantidad + unidad por
// renglon, la conversion a unidades a la vista y un aviso cuando un ingreso es 10 veces lo habitual.
// Logica pura. El stock sigue saliendo solo de movimientos (regla dura 4): esto arma las unidades.
import { toInt } from './validacion';
import { normalizarBultoX } from './bultos';

const k = (id) => String(id);

/** AC-IUN-1: unidades de un renglon { cantidad, unidad: 'u'|'bulto' } con el bultoX del producto. null si es invalido. */
export const unidadesRenglonIngreso = (renglon, bultoX) => {
  const cant = toInt(renglon?.cantidad);
  if (cant === null || cant <= 0) return null;
  const bx = normalizarBultoX(bultoX);
  return renglon?.unidad === 'bulto' && bx ? cant * bx : cant;
};

/** AC-IUN-1: "10 bultos x 10 = 100 u." o "10 u." ('' si la cantidad no es valida). */
export const textoConversion = (renglon, bultoX, nombreBulto = 'bulto') => {
  const u = unidadesRenglonIngreso(renglon, bultoX);
  if (u === null) return '';
  const bx = normalizarBultoX(bultoX);
  if (renglon?.unidad === 'bulto' && bx) {
    const cant = toInt(renglon.cantidad);
    const nb = String(nombreBulto || 'bulto').toLowerCase();
    return `${cant} ${cant === 1 ? nb : `${nb}s`} × ${bx} = ${u} u.`;
  }
  return `${u} u.`;
};

/**
 * AC-IUN-2: renglon editable desde lo que trae la precarga del pedido al proveedor.
 * Nuevo formato: { productoId, cantidad, unidad, bultoX }. Viejo: { productoId, ingreso } (en unidades).
 */
export const renglonDesdePrecarga = (item) => {
  const productoId = k(item?.productoId);
  if (item?.unidad === 'bulto' && normalizarBultoX(item?.bultoX) && toInt(item?.cantidad) > 0) {
    return { productoId, cantidad: String(toInt(item.cantidad)), unidad: 'bulto' };
  }
  const n = toInt(item?.ingreso ?? item?.cantidad);
  return { productoId, cantidad: n !== null && n > 0 ? String(n) : '', unidad: 'u' };
};

const cuando = (ing) => Date.parse(ing?.fecha) || Number(ing?.createdAt) || 0;

/** AC-IUN-3: ingreso habitual del producto = mediana de sus ultimos (hasta 10) ingresos. null sin historial. */
export const ingresoHabitual = (productoId, ingresos = []) => {
  const lista = [];
  const ordenados = [...(Array.isArray(ingresos) ? ingresos : [])]
    .filter(i => i && !i.anulado)
    .sort((a, b) => cuando(b) - cuando(a));
  for (const ing of ordenados) {
    for (const it of Array.isArray(ing?.items) ? ing.items : []) {
      if (k(it?.productoId) !== k(productoId)) continue;
      const n = toInt(it?.ingreso);
      if (n !== null && n > 0) lista.push(n);
    }
    if (lista.length >= 10) break;
  }
  if (!lista.length) return null;
  const s = lista.slice(0, 10).sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

export const FACTOR_AVISO = 10;

/**
 * AC-IUN-3: renglones cuyo total en unidades es 10 veces (o mas) lo habitual del producto.
 * renglones: [{ productoId, cantidad, unidad }]; productos: Map<id, producto>.
 * @returns [{ productoId, nombre, unidades, habitual, texto }]
 */
export const avisosIngreso = (renglones = [], { productosById = new Map(), ingresos = [] } = {}) => {
  const out = [];
  for (const r of Array.isArray(renglones) ? renglones : []) {
    const p = productosById.get(k(r?.productoId));
    const u = unidadesRenglonIngreso(r, p?.bultoX);
    if (u === null) continue;
    const habitual = ingresoHabitual(r.productoId, ingresos);
    if (!habitual || u < habitual * FACTOR_AVISO) continue;
    const nombre = p?.nombre || `Producto ${r.productoId}`;
    out.push({ productoId: k(r.productoId), nombre, unidades: u, habitual, texto: `${nombre}: vas a sumar ${u} u. y lo habitual es ${habitual} u. ¿Está bien la cantidad (unidades o bultos)?` });
  }
  return out;
};

/** AC-IUN-4: total del ingreso en unidades y en renglones validos (resumen antes de confirmar). */
export const resumenUnidadesIngreso = (renglones = [], productosById = new Map()) => {
  let unidades = 0;
  let validos = 0;
  for (const r of Array.isArray(renglones) ? renglones : []) {
    const u = unidadesRenglonIngreso(r, productosById.get(k(r?.productoId))?.bultoX);
    if (u === null) continue;
    unidades += u;
    validos += 1;
  }
  return { unidades, renglones: validos };
};

/** Renglones listos para registrarIngreso: { productoId, ingreso } en unidades (string, como el form). */
export const itemsParaRegistrar = (renglones = [], productosById = new Map()) =>
  (Array.isArray(renglones) ? renglones : []).map(r => {
    const u = unidadesRenglonIngreso(r, productosById.get(k(r?.productoId))?.bultoX);
    return { productoId: k(r.productoId), ingreso: u === null ? String(r?.cantidad ?? '') : String(u) };
  });
