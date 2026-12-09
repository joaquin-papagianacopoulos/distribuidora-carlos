// src/domain/actualizacionApp.js — REQ-UPD: la app detecta que hay una version nueva
// publicada y se recarga sola en un momento seguro (o avisa). Logica pura, sin DOM.
//
// La version es el archivo main.<hash>.js del build de CRA: cambia en cada deploy que
// cambia codigo (lleva adentro los hashes de todos los chunks). La version cargada sale
// del <script> de la pagina; la publicada, de /asset-manifest.json (sin cache).

export const INTERVALO_REVISION_MS = 5 * 60_000;
export const CLAVE_INTENTO = 'actualizacionAppIntentada';

// Pestañas sin datos tipeados que se pierdan al recargar. 'nuevo' guarda su borrador
// en localStorage en cada cambio (salvo en modo edicion), 'ordenentrega' guarda la ruta.
export const PESTANAS_SEGURAS = new Set(['nuevo', 'lista', 'resumen', 'reportes', 'panel', 'ordenentrega']);

const RE_MAIN = /\/static\/js\/main\.[0-9a-f]+\.js$/i;

// AC-UPD-1: '/static/js/main.abc123.js' desde un src (absoluto o relativo); null si no es un build.
export const versionDesdeSrc = (src) => {
  if (!src || typeof src !== 'string') return null;
  const sinQuery = src.split(/[?#]/)[0];
  const m = sinQuery.match(RE_MAIN);
  return m ? m[0] : null;
};

// AC-UPD-1: version publicada segun asset-manifest.json.
export const versionDelManifest = (manifest) => versionDesdeSrc(manifest?.files?.['main.js'] || null);

export const hayVersionNueva = (actual, remota) => !!actual && !!remota && actual !== remota;

// AC-UPD-2 / AC-UPD-3: que hacer al detectar (o no) una version nueva.
//  - 'nada':     no hay version nueva.
//  - 'recargar': recarga sola (pantalla de ingreso, o al volver a la app en una pestaña segura).
//  - 'avisar':   muestra "Hay una version nueva · Actualizar" y no toca lo que estan cargando.
// yaIntentada: ya se recargo una vez por esta misma version y seguimos en la vieja
// (cache del CDN/navegador): no se vuelve a recargar sola para no entrar en bucle.
export const decidirActualizacion = ({ actual, remota, motivo, logueado, tab, editandoPedido, yaIntentada } = {}) => {
  if (!hayVersionNueva(actual, remota)) return 'nada';
  if (yaIntentada) return 'avisar';
  if (!logueado) return 'recargar';
  if (motivo === 'visible' && !editandoPedido && PESTANAS_SEGURAS.has(tab)) return 'recargar';
  return 'avisar';
};
