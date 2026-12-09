// src/domain/planillaOrden.js — REQ-PLX (fase 2 de harness/pedidos/2026-12-08_quejas-cliente.md):
// la app recuerda el orden de las filas del Excel de la dueña (agrupado por proveedor para
// actualizar costos) y lo usa al bajar la planilla. Tambien la "version del catalogo" que
// muestra cuando cambiaron los productos en el servidor. Logica pura, sin IndexedDB ni React.

export const MODOS_ORDEN_PLANILLA = Object.freeze(['planilla', 'proveedor', 'alfabetico']);
export const ETIQUETA_ORDEN_PLANILLA = Object.freeze({
  planilla: 'Como mi Excel',
  proveedor: 'Por proveedor y rubro',
  alfabetico: 'Alfabético',
});

const idKey = (id) => String(id);
const txt = (v) => String(v ?? '');
const cmpTxt = (a, b) => txt(a).localeCompare(txt(b), 'es', { sensitivity: 'base' });

/**
 * AC-PLX-1: orden de la planilla a partir de las filas importadas.
 * filas: [{ fila, id }] (fila = numero de fila del Excel, id = producto creado/actualizado).
 * Devuelve [{ id, orden }] con orden 1..n segun la fila; un id repetido queda con su primera fila.
 */
export const ordenDesdeImportacion = (filas = []) => {
  const validas = (Array.isArray(filas) ? filas : [])
    .filter(x => x && x.id !== null && x.id !== undefined && x.id !== '' && Number.isFinite(Number(x.fila)))
    .sort((a, b) => Number(a.fila) - Number(b.fila));
  const vistos = new Set();
  const out = [];
  for (const x of validas) {
    const k = idKey(x.id);
    if (vistos.has(k)) continue;
    vistos.add(k);
    out.push({ id: x.id, orden: out.length + 1 });
  }
  return out;
};

/** Normaliza el orden (array [{id, orden}], objeto {id: orden} o Map) a Map<string, number>. */
export const mapaOrden = (orden) => {
  const m = new Map();
  if (!orden) return m;
  const poner = (id, o) => {
    const n = Number(o);
    if (id !== null && id !== undefined && id !== '' && Number.isFinite(n) && n > 0) m.set(idKey(id), n);
  };
  if (orden instanceof Map) orden.forEach((o, id) => poner(id, o));
  else if (Array.isArray(orden)) orden.forEach(x => x && poner(x.id, x.orden));
  else if (typeof orden === 'object') Object.entries(orden).forEach(([id, o]) => poner(id, o));
  return m;
};

const nombreProveedor = (p, proveedores) => {
  const prov = (proveedores || []).find(x => x && idKey(x.id) === idKey(p.proveedorId));
  return prov ? txt(prov.descripcion) : '';
};

// Por proveedor (los sin proveedor al final) -> rubro -> nombre.
const cmpProveedor = (proveedores) => (a, b) => {
  const pa = nombreProveedor(a, proveedores);
  const pb = nombreProveedor(b, proveedores);
  if (!pa !== !pb) return pa ? -1 : 1;
  return cmpTxt(pa, pb) || cmpTxt(a.categoria, b.categoria) || cmpTxt(a.nombre, b.nombre);
};

/**
 * AC-PLX-2: ordena los productos para la planilla.
 *  - 'alfabetico': por nombre.
 *  - 'proveedor':  proveedor -> rubro -> nombre.
 *  - 'planilla':   el orden del ultimo Excel importado. Un producto que no estaba en ese Excel
 *                  (cargado despues en la app) va justo despues del ultimo de su mismo proveedor;
 *                  si su proveedor no aparece, al final (por proveedor -> rubro -> nombre).
 *                  Sin orden guardado = 'proveedor'.
 */
export const ordenarParaPlanilla = (productos = [], { modo = 'planilla', orden = null, proveedores = [] } = {}) => {
  const lista = (Array.isArray(productos) ? productos : []).filter(p => p && !p.deleted);
  if (modo === 'alfabetico') return [...lista].sort((a, b) => cmpTxt(a.nombre, b.nombre));
  const porProveedor = [...lista].sort(cmpProveedor(proveedores));
  const m = mapaOrden(orden);
  if (modo !== 'planilla' || m.size === 0) return porProveedor;

  const conOrden = lista.filter(p => m.has(idKey(p.id))).sort((a, b) => m.get(idKey(a.id)) - m.get(idKey(b.id)));
  const sinOrden = porProveedor.filter(p => !m.has(idKey(p.id)));
  const resultado = [...conOrden];
  const alFinal = [];
  for (const p of sinOrden) {
    const prov = idKey(p.proveedorId ?? '');
    let pos = -1;
    if (p.proveedorId !== null && p.proveedorId !== undefined && p.proveedorId !== '') {
      for (let i = resultado.length - 1; i >= 0; i -= 1) {
        if (idKey(resultado[i].proveedorId ?? '') === prov) { pos = i; break; }
      }
    }
    if (pos >= 0) resultado.splice(pos + 1, 0, p);
    else alFinal.push(p);
  }
  return [...resultado, ...alFinal];
};

/** AC-PLX-3: stock actual (suma de movimientos) para la columna informativa; vacio si no se conoce. */
export const stockParaPlanilla = (stockMap, id) => {
  if (!stockMap || typeof stockMap.get !== 'function') return '';
  const v = stockMap.get(idKey(id));
  return Number.isFinite(Number(v)) && v !== null && v !== undefined ? Number(v) : 0;
};

// ---------------------------------------------------------------------------
// AC-PLX-5: version del catalogo (ultimo cambio de productos en el servidor).
// ---------------------------------------------------------------------------
const fechaValida = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const fechaHoraCorta = (v) => {
  const d = fechaValida(v);
  if (!d) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * Estado de los productos de este equipo frente al servidor.
 * servidor: fecha del ultimo cambio de productos en Supabase (null si no se sabe).
 * local:    version del servidor que tenia la ultima bajada completa de este equipo.
 * @returns {{ estado: 'desconocido'|'al_dia'|'desactualizado', texto: string }}
 */
export const estadoCatalogo = (servidor, local) => {
  const s = fechaValida(servidor);
  const l = fechaValida(local);
  if (!s) return { estado: 'desconocido', texto: l ? `Productos bajados con la versión del ${fechaHoraCorta(l)}.` : '' };
  if (l && l.getTime() >= s.getTime()) return { estado: 'al_dia', texto: `Productos al día (último cambio: ${fechaHoraCorta(s)}).` };
  return { estado: 'desactualizado', texto: `Hay cambios de productos del ${fechaHoraCorta(s)} que este equipo todavía no bajó. Tocá Sync.` };
};

/** AC-PLX-4: cuantos productos de este equipo no estan en la nube. */
export const contarSinSubir = (productos = []) =>
  (Array.isArray(productos) ? productos : []).filter(p => p && !p.deleted && (p.pendingSync || p.extrasPendientes)).length;
