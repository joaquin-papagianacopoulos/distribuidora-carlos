// REQ-UPD: deteccion de version nueva y decision de recargar o avisar.
import {
  PESTANAS_SEGURAS, decidirActualizacion, hayVersionNueva, versionDelManifest, versionDesdeSrc,
} from '../actualizacionApp';

const V1 = '/static/js/main.aaa111.js';
const V2 = '/static/js/main.bbb222.js';

describe('AC-UPD-1 version del build', () => {
  it('saca la version de un src absoluto, relativo o con query', () => {
    expect(versionDesdeSrc('https://app.netlify.app/static/js/main.aaa111.js')).toBe(V1);
    expect(versionDesdeSrc('/static/js/main.aaa111.js?x=1')).toBe(V1);
    expect(versionDesdeSrc(V2)).toBe(V2);
  });

  it('en desarrollo (bundle.js), chunks u otros valores no hay version', () => {
    expect(versionDesdeSrc('/static/js/bundle.js')).toBeNull();
    expect(versionDesdeSrc('/static/js/60.24443cb6.chunk.js')).toBeNull();
    expect(versionDesdeSrc('')).toBeNull();
    expect(versionDesdeSrc(null)).toBeNull();
    expect(versionDesdeSrc(42)).toBeNull();
  });

  it('lee la version publicada de asset-manifest.json', () => {
    expect(versionDelManifest({ files: { 'main.js': V2, 'main.css': '/static/css/main.x.css' } })).toBe(V2);
    expect(versionDelManifest({ files: {} })).toBeNull();
    expect(versionDelManifest(null)).toBeNull();
  });

  it('hay version nueva solo si las dos se conocen y son distintas', () => {
    expect(hayVersionNueva(V1, V2)).toBe(true);
    expect(hayVersionNueva(V1, V1)).toBe(false);
    expect(hayVersionNueva(null, V2)).toBe(false);
    expect(hayVersionNueva(V1, null)).toBe(false);
  });
});

describe('AC-UPD-2 recarga sola en un momento seguro', () => {
  const base = { actual: V1, remota: V2, logueado: true, tab: 'lista', editandoPedido: false, yaIntentada: false };

  it('sin version nueva no hace nada', () => {
    expect(decidirActualizacion({ ...base, remota: V1, motivo: 'visible' })).toBe('nada');
    expect(decidirActualizacion()).toBe('nada');
  });

  it('en la pantalla de ingreso recarga siempre', () => {
    expect(decidirActualizacion({ ...base, logueado: false, motivo: 'intervalo', tab: 'facturacion' })).toBe('recargar');
  });

  it('al volver a la app en una pestaña segura recarga', () => {
    for (const tab of PESTANAS_SEGURAS) {
      expect(decidirActualizacion({ ...base, tab, motivo: 'visible' })).toBe('recargar');
    }
  });
});

describe('AC-UPD-3 si puede haber datos tipeados, solo avisa', () => {
  const base = { actual: V1, remota: V2, logueado: true, tab: 'nuevo', editandoPedido: false, yaIntentada: false };

  it('editando un pedido avisa', () => {
    expect(decidirActualizacion({ ...base, editandoPedido: true, motivo: 'visible' })).toBe('avisar');
  });

  it('en pestañas con formularios en memoria avisa', () => {
    for (const tab of ['facturacion', 'stock', 'config', 'deudas', 'comisiones', 'rendicion']) {
      expect(decidirActualizacion({ ...base, tab, motivo: 'visible' })).toBe('avisar');
    }
  });

  it('detectada por intervalo o conexion (usandola) avisa', () => {
    expect(decidirActualizacion({ ...base, motivo: 'intervalo' })).toBe('avisar');
    expect(decidirActualizacion({ ...base, motivo: 'online' })).toBe('avisar');
  });

  it('si ya recargo por esa version y sigue la vieja, no recarga de nuevo (sin bucle)', () => {
    expect(decidirActualizacion({ ...base, motivo: 'visible', yaIntentada: true })).toBe('avisar');
    expect(decidirActualizacion({ ...base, logueado: false, motivo: 'visible', yaIntentada: true })).toBe('avisar');
  });
});
