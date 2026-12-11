// src/domain/rubrosAlias.js — REQ-RUB (fase 3 de harness/pedidos/2026-12-08_quejas-cliente.md).
// Alias de rubros ("01 Golosinas" -> "Golosinas"), sugerencias de unificacion, inventario para la
// pantalla Rubros y orden de rubros separado del nombre. Logica pura: espejo de la migracion 033.
import { claveRubro, normalizarRubro, listarRubros, rubroDeRenglon } from './rubros';

const porTexto = (a, b) => String(a).localeCompare(String(b), 'es', { sensitivity: 'base' });

/**
 * AC-RUB-1: Map<claveVieja, { clave, rubro }> desde lo que devuelve rubros_alias_lista().
 * Acepta [{ clave_vieja, clave_nueva, rubro_nuevo }] o [{ claveVieja, claveNueva, rubroNuevo }].
 */
export const indexarAlias = (lista) => {
  const m = new Map();
  for (const a of Array.isArray(lista) ? lista : []) {
    if (!a || typeof a !== 'object') continue;
    const vieja = claveRubro(a.clave_vieja ?? a.claveVieja);
    const nueva = claveRubro(a.clave_nueva ?? a.claveNueva);
    const rubro = normalizarRubro(a.rubro_nuevo ?? a.rubroNuevo) || nueva;
    if (vieja && nueva && vieja !== nueva) m.set(vieja, { clave: nueva, rubro });
  }
  return m;
};

/** AC-RUB-1: clave y nombre vigentes de un rubro (traduce un nombre viejo con su alias). */
export const rubroVigente = (alias, clave, rubro = '') => {
  const k = claveRubro(clave);
  const a = alias && typeof alias.get === 'function' && k ? alias.get(k) : null;
  return a ? { clave: a.clave, rubro: a.rubro, alias: true } : { clave: k, rubro: normalizarRubro(rubro) || k, alias: false };
};

/** AC-RUB-1: rubroDeRenglon + alias (la clave vieja congelada en el renglon pasa a la vigente). */
export const rubroDeRenglonVigente = (item, productosById, alias) => {
  const r = rubroDeRenglon(item, productosById);
  if (!r.clave) return r;
  const v = rubroVigente(alias, r.clave, r.rubro);
  return v.alias ? { ...r, rubro: v.rubro, clave: v.clave, claveOriginal: r.clave } : r;
};

// "01 Golosinas", "1-GOLOSINAS", "Golosinas." => "golosinas": sin numeros, signos ni espacios.
export const claveBaseRubro = (v) => claveRubro(v).replace(/[^a-z]/g, '');

/**
 * AC-RUB-3: sugerencias "unificar A en B" para rubros que solo difieren por numeracion o signos.
 * rubros: [{ rubro, clave, productos }]. El destino es el nombre sin numeros; si todos tienen,
 * el que tiene mas productos. Devuelve [{ desde, hasta }] (nombres visibles).
 */
export const sugerirUnificaciones = (rubros = []) => {
  const grupos = new Map();
  for (const r of Array.isArray(rubros) ? rubros : []) {
    const nombre = normalizarRubro(r?.rubro ?? r);
    const base = claveBaseRubro(nombre);
    if (!base) continue;
    if (!grupos.has(base)) grupos.set(base, []);
    const g = grupos.get(base);
    if (!g.some(x => claveRubro(x.rubro) === claveRubro(nombre))) g.push({ rubro: nombre, productos: Number(r?.productos) || 0 });
  }
  const out = [];
  for (const g of grupos.values()) {
    if (g.length < 2) continue;
    const sinNumeros = g.filter(x => !/\d/.test(x.rubro));
    const candidatos = sinNumeros.length ? sinNumeros : g;
    const destino = [...candidatos].sort((a, b) => b.productos - a.productos || porTexto(a.rubro, b.rubro))[0];
    for (const x of g) if (x !== destino) out.push({ desde: x.rubro, hasta: destino.rubro });
  }
  return out.sort((a, b) => porTexto(a.hasta, b.hasta) || porTexto(a.desde, b.desde));
};

/**
 * AC-RUB-2: inventario de rubros para la pantalla Rubros: todos los nombres que aparecen en
 * productos, en la tabla de % y en los renglones de pedidos, con cuantos de cada uno.
 * Devuelve [{ rubro, clave, productos, pcts, pedidos, alias: {clave, rubro} | null }] por nombre.
 */
export const inventarioRubros = ({ productos = [], tablaRubros = [], pedidos = [], alias = null, eliminados = [] } = {}) => {
  const m = new Map();
  const entrada = (nombre) => {
    const r = normalizarRubro(nombre);
    const k = claveRubro(r);
    if (!k) return null;
    if (!m.has(k)) m.set(k, { rubro: r, clave: k, productos: 0, pcts: 0, pedidos: 0, alias: null });
    return m.get(k);
  };
  for (const p of Array.isArray(productos) ? productos : []) {
    if (!p || p.deleted) continue;
    const e = entrada(p.categoria);
    if (e) e.productos += 1;
  }
  for (const f of Array.isArray(tablaRubros) ? tablaRubros : []) {
    if (!f || f.obsoleto || f.pct === null || f.pct === undefined || f.pct === '') continue;
    const e = entrada(f.rubro || f.rubroClave);
    if (e) e.pcts += 1;
  }
  for (const ped of Array.isArray(pedidos) ? pedidos : []) {
    const vistos = new Set();
    for (const it of Array.isArray(ped?.items) ? ped.items : []) {
      const r = normalizarRubro(it?.rubro);
      const k = claveRubro(r);
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      const e = entrada(r);
      if (e) e.pedidos += 1;
    }
  }
  for (const e of m.values()) {
    const v = rubroVigente(alias, e.clave, e.rubro);
    if (v.alias) e.alias = { clave: v.clave, rubro: v.rubro };
  }
  // Un rubro eliminado solo se oculta mientras no tenga productos (si vuelve a usarse, reaparece).
  const ocultos = new Set((Array.isArray(eliminados) ? eliminados : []).map(String));
  return [...m.values()].filter(e => !(ocultos.has(e.clave) && e.productos === 0)).sort((a, b) => porTexto(a.rubro, b.rubro));
};

/** Un rubro se puede eliminar solo si no tiene productos (no se borra nada, solo se oculta). */
export const puedeEliminarRubro = (entrada) => !!entrada && Number(entrada.productos) === 0;

/** AC-RUB-3: valida "unificar A en B" antes de llamar al servidor. */
export const validarUnificacion = (desde, hasta) => {
  const d = normalizarRubro(desde);
  const h = normalizarRubro(hasta);
  if (!d || !h) return { ok: false, error: 'Elegí el rubro viejo y el rubro que queda.' };
  if (d === h) return { ok: false, error: 'Es el mismo rubro.' };
  return { ok: true, desde: d, hasta: h, mismaClave: claveRubro(d) === claveRubro(h) };
};

/**
 * AC-RUB-4: para el aviso c1 (vendedor sin % en un rubro): otro rubro con la misma clave base que
 * SI tiene %, como sugerencia "¿Es el mismo que X?". null si no hay.
 */
export const sugerenciaParaSinPct = (rubro, rubrosConPct = []) => {
  const base = claveBaseRubro(rubro);
  const k = claveRubro(rubro);
  if (!base) return null;
  const c = (Array.isArray(rubrosConPct) ? rubrosConPct : [])
    .map(normalizarRubro)
    .find(r => r && claveRubro(r) !== k && claveBaseRubro(r) === base);
  return c || null;
};

// ---------------------------------------------------------------------------
// AC-RUB-5: orden de rubros (separado del nombre).
// ---------------------------------------------------------------------------
/** Map<clave, puesto> desde {clave: puesto} o [{clave, orden}]. */
export const mapaOrdenRubros = (orden) => {
  const m = new Map();
  const poner = (k, o) => {
    const c = claveRubro(k);
    const n = Number(o);
    if (c && Number.isFinite(n) && n > 0) m.set(c, n);
  };
  if (Array.isArray(orden)) orden.forEach(x => x && poner(x.clave, x.orden));
  else if (orden && typeof orden === 'object') Object.entries(orden).forEach(([k, o]) => poner(k, o));
  return m;
};

/** Compara dos rubros: primero los que tienen puesto (por puesto), despues alfabetico. */
export const compararRubros = (ordenMap) => (a, b) => {
  const m = ordenMap instanceof Map ? ordenMap : mapaOrdenRubros(ordenMap);
  const oa = m.get(claveRubro(a));
  const ob = m.get(claveRubro(b));
  if (oa !== undefined || ob !== undefined) {
    if (oa === undefined) return 1;
    if (ob === undefined) return -1;
    if (oa !== ob) return oa - ob;
  }
  return porTexto(normalizarRubro(a), normalizarRubro(b));
};

/** Lista de rubros de los productos en el orden guardado. */
export const rubrosOrdenados = (productos, ordenMap) => listarRubros(productos).sort(compararRubros(ordenMap));

/** Mueve un rubro un lugar (dir -1 arriba / +1 abajo) y devuelve [{clave, orden}] 1..n para guardar. */
export const moverRubro = (lista, rubro, dir) => {
  const arr = [...(Array.isArray(lista) ? lista : [])];
  const i = arr.findIndex(r => claveRubro(r) === claveRubro(rubro));
  const j = i + (dir < 0 ? -1 : 1);
  if (i >= 0 && j >= 0 && j < arr.length) [arr[i], arr[j]] = [arr[j], arr[i]];
  return { lista: arr, orden: arr.map((r, idx) => ({ clave: claveRubro(r), orden: idx + 1 })) };
};
