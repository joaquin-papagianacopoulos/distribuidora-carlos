// src/domain/actualizarPrecios.js — REQ-CAT (AC-CAT-10): "Actualizar solo precios" desde un Excel.
// Dominio puro. Toma el plan de planificarImportacion y deja SOLO los productos que ya existen,
// con SOLO los campos de precio. Nunca crea productos y no toca nada del catalogo (orden del PDF,
// marcas Oculto/Sin stock, ofertas, fotos): el producto conserva su id, asi que su puesto en el PDF
// (catalogoMarcas, que se indexa por id) no cambia.

export const CAMPOS_PRECIO = Object.freeze(['precio', 'precioBulto', 'precioVenta2']);

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * @param {Array} entradas  plan.entradas de planificarImportacion(rows, 'productos', ...)
 * @returns {{ cambios: Array, sinCambio: number, noExisten: Array, rechazadas: Array }}
 *   cambios: [{ fila, existente, nuevo, detalle:[{campo, antes, despues}] }]
 */
export const cambiosSoloPrecios = (entradas = []) => {
  const cambios = [];
  const noExisten = [];
  const rechazadas = [];
  let sinCambio = 0;
  for (const e of Array.isArray(entradas) ? entradas : []) {
    if (!e) continue;
    if (e.accion === 'rechazar') { rechazadas.push({ fila: e.fila, motivo: (e.errores || []).join('; ') }); continue; }
    if (e.accion === 'crear') {
      const p = e.valor?.producto || {};
      noExisten.push({ fila: e.fila, codigo: p.codigo || '', nombre: p.nombre || '' });
      continue;
    }
    if (e.accion !== 'actualizar' || !e.existente) continue;
    const nuevoP = e.valor?.producto || {};
    const detalle = [];
    const nuevo = { ...e.existente };
    for (const campo of CAMPOS_PRECIO) {
      if (nuevoP[campo] === undefined) continue;
      const antes = num(e.existente[campo]);
      const despues = num(nuevoP[campo]);
      if (Math.round(antes * 100) === Math.round(despues * 100)) continue;
      detalle.push({ campo, antes, despues });
      nuevo[campo] = despues;
    }
    if (detalle.length === 0) { sinCambio++; continue; }
    // precioBulto / precioVenta2 viajan como "extras" al servidor (mismo criterio que la importacion completa).
    if (detalle.some(d => d.campo !== 'precio')) nuevo.extrasDirty = true;
    cambios.push({ fila: e.fila, existente: e.existente, nuevo, detalle });
  }
  return { cambios, sinCambio, noExisten, rechazadas };
};

export const textoResumenPrecios = ({ cambios, sinCambio, noExisten, rechazadas }) => {
  const partes = [`${cambios.length} precio(s) actualizado(s)`, `${sinCambio} sin cambios`];
  if (noExisten.length) partes.push(`${noExisten.length} producto(s) del Excel que no existen en la app (no se crearon)`);
  if (rechazadas.length) partes.push(`${rechazadas.length} fila(s) con error (no se tocaron)`);
  return `${partes.join(' · ')}.`;
};
