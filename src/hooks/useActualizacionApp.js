// src/hooks/useActualizacionApp.js — REQ-UPD: revisa si hay una version nueva publicada
// al volver a la app, al recuperar conexion y cada 5 minutos, y decide (domain/actualizacionApp)
// si recarga sola o muestra el aviso. Los datos sin subir viven en IndexedDB: recargar no los pierde.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CLAVE_INTENTO, INTERVALO_REVISION_MS, decidirActualizacion, versionDelManifest, versionDesdeSrc,
} from '../domain/actualizacionApp';

const versionCargada = () => {
  const scripts = Array.from(document.querySelectorAll('script[src]'));
  for (const s of scripts) {
    const v = versionDesdeSrc(s.getAttribute('src'));
    if (v) return v;
  }
  return null;
};

// Version publicada; null si no se pudo leer (sin conexion, error, dev).
export const leerVersionPublicada = async (fetchImpl = window.fetch) => {
  try {
    const r = await fetchImpl(`/asset-manifest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r || !r.ok) return null;
    return versionDelManifest(await r.json());
  } catch (e) {
    return null;
  }
};

const leerIntento = () => { try { return sessionStorage.getItem(CLAVE_INTENTO); } catch (e) { return null; } };
const guardarIntento = (v) => { try { sessionStorage.setItem(CLAVE_INTENTO, v); } catch (e) { /* sin storage */ } };

export const useActualizacionApp = ({ logueado, tab, editandoPedido }) => {
  const [disponible, setDisponible] = useState(null); // version nueva detectada (para el aviso)
  const estadoRef = useRef({ logueado, tab, editandoPedido });
  estadoRef.current = { logueado, tab, editandoPedido };
  const revisandoRef = useRef(false);

  const recargarA = useCallback((remota) => {
    guardarIntento(remota);
    window.location.reload();
  }, []);

  const revisar = useCallback(async (motivo) => {
    if (revisandoRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const actual = versionCargada();
    if (!actual) return; // dev / tests: no hay build con hash
    revisandoRef.current = true;
    try {
      const remota = await leerVersionPublicada();
      const decision = decidirActualizacion({
        actual, remota, motivo, ...estadoRef.current, yaIntentada: !!remota && leerIntento() === remota,
      });
      if (decision === 'recargar') recargarA(remota);
      else if (decision === 'avisar') setDisponible(remota);
    } finally {
      revisandoRef.current = false;
    }
  }, [recargarA]);

  useEffect(() => {
    const alVolver = () => { if (document.visibilityState === 'visible') revisar('visible'); };
    const alConectar = () => revisar('online');
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('online', alConectar);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') revisar('intervalo');
    }, INTERVALO_REVISION_MS);
    return () => {
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('online', alConectar);
      window.clearInterval(id);
    };
  }, [revisar]);

  const actualizar = useCallback(() => { if (disponible) recargarA(disponible); else window.location.reload(); }, [disponible, recargarA]);

  return { disponible: !!disponible, actualizar };
};
