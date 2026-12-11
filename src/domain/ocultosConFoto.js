// src/domain/ocultosConFoto.js — REQ-CAT (AC-CAT-12): productos que estaban ocultos y ahora tienen foto.
// Dominio puro. "Oculto" = marca Oculto del PDF (catalogoMarcas) o "Mostrar en tienda" apagado.
// Actualizar precios / generar el PDF nunca los muestra solos: solo se AVISA y el admin decide.

const tieneFoto = (p) => typeof p?.imagen_url === 'string' && p.imagen_url.trim() !== '';

/**
 * @param {Array} productos
 * @param {Map|Array} marcas  Map<String(id), marca> (indexarMarcas) o lista de marcas
 * @param {Object} descartados  { [id]: imagen_url } ya vistos con "Dejar ocultos" (no se vuelve a preguntar con la misma foto)
 * @returns {Array<{producto, enPdf:boolean, enTienda:boolean}>}
 */
export const ocultosConFoto = (productos = [], marcas = new Map(), descartados = {}) => {
  const mapa = marcas instanceof Map
    ? marcas
    : new Map((Array.isArray(marcas) ? marcas : []).map((m) => [String(m?.productoId), m]));
  const vistos = descartados && typeof descartados === 'object' ? descartados : {};
  const salida = [];
  for (const p of Array.isArray(productos) ? productos : []) {
    if (!p || p.id === undefined || p.id === null || !tieneFoto(p)) continue;
    const enPdf = mapa.get(String(p.id))?.oculto === true;
    const enTienda = p.visibleTienda === false;
    if (!enPdf && !enTienda) continue;
    if (vistos[String(p.id)] === p.imagen_url) continue;
    salida.push({ producto: p, enPdf, enTienda });
  }
  return salida.sort((a, b) => String(a.producto.nombre || '').localeCompare(String(b.producto.nombre || ''), 'es'));
};

/** Producto listo para mostrarse en la tienda web (el PDF se destapa con la marca). */
export const productoVisibleEnTienda = (p) => ({ ...p, visibleTienda: true });

/** Registra como "ya visto" a los productos que el admin decidió dejar ocultos. */
export const descartarOcultos = (descartados = {}, items = []) => {
  const nuevo = { ...(descartados && typeof descartados === 'object' ? descartados : {}) };
  for (const it of items) if (it?.producto) nuevo[String(it.producto.id)] = it.producto.imagen_url;
  return nuevo;
};
