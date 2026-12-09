// REQ-UPD: el hook revisa al volver a la app y recarga o muestra el aviso.
import React from 'react';
import { montar, flush, click } from '../../testUtils/ui';
import { useActualizacionApp, leerVersionPublicada } from '../useActualizacionApp';
import { CLAVE_INTENTO } from '../../domain/actualizacionApp';

const V1 = '/static/js/main.aaa111.js';
const V2 = '/static/js/main.bbb222.js';

const Prueba = (props) => {
  const { disponible, actualizar } = useActualizacionApp(props);
  return disponible ? <button data-testid="actualizar" onClick={actualizar}>Actualizar</button> : <span>al dia</span>;
};

let ubicacionOriginal;
let reload;
let script;

const manifest = (mainJs) => Promise.resolve({ ok: true, json: () => Promise.resolve({ files: { 'main.js': mainJs } }) });

const volverALaApp = async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
  await flush(5);
};

beforeEach(() => {
  ubicacionOriginal = window.location;
  reload = jest.fn();
  delete window.location;
  window.location = { reload };
  script = document.createElement('script');
  script.setAttribute('src', V1);
  document.head.appendChild(script);
  sessionStorage.clear();
  window.fetch = jest.fn(() => manifest(V2));
});

afterEach(() => {
  window.location = ubicacionOriginal;
  script.remove();
  delete window.fetch;
});

describe('REQ-UPD useActualizacionApp', () => {
  it('AC-UPD-1 pide asset-manifest.json sin cache y lee la version', async () => {
    expect(await leerVersionPublicada()).toBe(V2);
    const [url, opts] = window.fetch.mock.calls[0];
    expect(url).toMatch(/^\/asset-manifest\.json\?t=\d+$/);
    expect(opts).toEqual({ cache: 'no-store' });
  });

  it('AC-UPD-1 sin conexion o con error devuelve null', async () => {
    window.fetch = jest.fn(() => Promise.reject(new Error('offline')));
    expect(await leerVersionPublicada()).toBeNull();
    window.fetch = jest.fn(() => Promise.resolve({ ok: false }));
    expect(await leerVersionPublicada()).toBeNull();
  });

  it('AC-UPD-2 al volver a la app en Pedidos con version nueva recarga sola', async () => {
    const m = await montar(<Prueba logueado tab="lista" editandoPedido={false} />);
    await volverALaApp();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(CLAVE_INTENTO)).toBe(V2);
    await m.desmontar();
  });

  it('AC-UPD-2 misma version: no recarga ni avisa', async () => {
    window.fetch = jest.fn(() => manifest(V1));
    const m = await montar(<Prueba logueado tab="lista" editandoPedido={false} />);
    await volverALaApp();
    expect(reload).not.toHaveBeenCalled();
    expect(m.cont.textContent).toBe('al dia');
    await m.desmontar();
  });

  it('AC-UPD-3 en Facturar muestra el aviso y recarga solo al tocar Actualizar', async () => {
    const m = await montar(<Prueba logueado tab="facturacion" editandoPedido={false} />);
    await volverALaApp();
    expect(reload).not.toHaveBeenCalled();
    const btn = m.cont.querySelector('[data-testid="actualizar"]');
    expect(btn).not.toBeNull();
    await click(btn);
    expect(reload).toHaveBeenCalledTimes(1);
    await m.desmontar();
  });

  it('AC-UPD-3 si ya recargo por esa version, solo avisa (sin bucle)', async () => {
    sessionStorage.setItem(CLAVE_INTENTO, V2);
    const m = await montar(<Prueba logueado tab="lista" editandoPedido={false} />);
    await volverALaApp();
    expect(reload).not.toHaveBeenCalled();
    expect(m.cont.querySelector('[data-testid="actualizar"]')).not.toBeNull();
    await m.desmontar();
  });

  it('AC-UPD-1 en desarrollo (sin main.<hash>.js) no consulta nada', async () => {
    script.setAttribute('src', '/static/js/bundle.js');
    const m = await montar(<Prueba logueado tab="lista" editandoPedido={false} />);
    await volverALaApp();
    expect(window.fetch).not.toHaveBeenCalled();
    await m.desmontar();
  });
});
