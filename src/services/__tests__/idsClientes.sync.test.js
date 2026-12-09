// REQ-IDS (AC-IDS-2..5): guarda anti-pisado de clientes en el sync, bajada ordenada y buscar en la nube.
const mockLocal = { clientes: [], renumerados: [] };
jest.mock('../../db', () => {
  const impl = {
    getClientes: async () => mockLocal.clientes.map(c => ({ ...c })),
    getProductos: async () => [],
    getVendedores: async () => [],
    clearClientesPendingSync: async (ids) => {
      const s = new Set(ids.map(x => (x && typeof x === 'object' ? x.id : x)));
      mockLocal.clientes = mockLocal.clientes.map(c => (s.has(c.id) ? { ...c, pendingSync: false } : c));
    },
    putClientesBatch: async (rows) => {
      for (const r of rows) {
        const i = mockLocal.clientes.findIndex(c => c.id === r.id);
        if (i >= 0) mockLocal.clientes[i] = { ...r }; else mockLocal.clientes.push({ ...r });
      }
    },
    putProductosBatch: async () => undefined,
    putVendedoresBatch: async () => undefined,
    patchRegistros: async (store, ids, patch) => {
      const s = new Set(ids || []);
      mockLocal[store] = (mockLocal[store] || []).map(r => (s.has(r.id) ? { ...r, ...patch } : r));
    },
    renumerarCliente: async (idViejo) => {
      const i = mockLocal.clientes.findIndex(c => c.id === idViejo);
      if (i < 0) return null;
      const idNuevo = 9_000_000_000_000_000 + mockLocal.renumerados.length;
      mockLocal.clientes[i] = { ...mockLocal.clientes[i], id: idNuevo, altaUuid: `uuid-nuevo-${idNuevo}`, pendingSync: true };
      mockLocal.renumerados.push({ idViejo, idNuevo });
      return { idViejo, idNuevo };
    },
  };
  const mod = { __impl: impl };
  for (const k of Object.keys(impl)) mod[k] = jest.fn(impl[k]);
  return mod;
});
jest.mock('../../services/imageSearch', () => ({
  isImageSearchConfigured: () => false, fetchProductImage: jest.fn(), ImageSearchQuotaError: class extends Error {},
}));
jest.mock('../../services/cambiosPrecioService', () => ({ bajarCambiosPrecio: async () => undefined }));

// Supabase falso: el upsert de clientes simula la guarda de la 031 (mismo id, otro alta_uuid => P0409).
const mockSb = { servidor: new Map(), sinColumna: false, upserts: [], ordenes: [], count: null, selects: [] };
jest.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table) => {
      const q = { table, filtros: {} };
      const resolver = () => {
        if (table !== 'clientes') return { data: [], error: null };
        if (mockSb.sinColumna && /alta_uuid/.test(q.sel || '')) return { data: null, error: { code: '42703', message: 'column clientes.alta_uuid does not exist' } };
        let filas = [...mockSb.servidor.values()];
        if (q.filtros.in) filas = filas.filter(f => q.filtros.in.includes(f.id));
        if (q.filtros.ilike) { const re = new RegExp(q.filtros.ilike.replace(/%/g, '.*').replace(/_/g, '.'), 'i'); filas = filas.filter(f => re.test(f.nombre)); }
        return { data: filas, error: null, count: mockSb.count ?? filas.length };
      };
      const api = {
        select: (sel) => { q.sel = sel; mockSb.selects.push(sel); return api; },
        order: (col) => { mockSb.ordenes.push(`${table}.${col}`); return api; },
        range: () => api,
        limit: () => api,
        in: (col, vals) => { q.filtros.in = vals; return api; },
        ilike: (col, pat) => { q.filtros.ilike = pat; return api; },
        upsert: (rows) => {
          mockSb.upserts.push(rows);
          for (const r of rows) {
            const prev = mockSb.servidor.get(r.id);
            if (prev && r.alta_uuid && prev.alta_uuid && prev.alta_uuid !== r.alta_uuid) {
              return Promise.resolve({ error: { code: 'P0409', message: `ID_PISADO: el id ${r.id} ya pertenece a otro cliente` } });
            }
          }
          for (const r of rows) mockSb.servidor.set(r.id, { ...(mockSb.servidor.get(r.id) || {}), ...r, alta_uuid: r.alta_uuid || mockSb.servidor.get(r.id)?.alta_uuid || `srv-${r.id}` });
          return Promise.resolve({ error: null });
        },
        then: (res, rej) => Promise.resolve(resolver()).then(res, rej),
      };
      return api;
    },
  },
}));

import { syncClientes, downloadMaestros, buscarClienteEnNube, _resetAltaUuidServidor } from '../../sync/syncService';

let warnSpy;
beforeEach(() => {
  // CRA usa resetMocks: se vuelven a poner las implementaciones del mock de db.
  const db = require('../../db');
  for (const k of Object.keys(db.__impl)) db[k].mockImplementation(db.__impl[k]);
  mockLocal.clientes = [];
  mockLocal.renumerados = [];
  mockSb.servidor = new Map();
  mockSb.sinColumna = false;
  mockSb.upserts = [];
  mockSb.ordenes = [];
  mockSb.count = null;
  mockSb.selects = [];
  _resetAltaUuidServidor();
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warnSpy.mockRestore());

describe('AC-IDS-2 el alta de otro equipo con el mismo id no pisa', () => {
  it('ID_PISADO => se re-numera el cliente local y se sube con el id nuevo; el del servidor queda intacto', async () => {
    mockSb.servidor.set(1501, { id: 1501, nombre: 'Kiosco A', alta_uuid: 'uuid-A' });
    mockLocal.clientes = [{ id: 1501, nombre: 'Almacén B', altaUuid: 'uuid-B', pendingSync: true }];
    const r = await syncClientes();
    expect(r.renumerados).toHaveLength(1);
    expect(mockSb.servidor.get(1501).nombre).toBe('Kiosco A');
    const nuevo = mockLocal.renumerados[0].idNuevo;
    expect(mockSb.servidor.get(nuevo)).toMatchObject({ nombre: 'Almacén B' });
    expect(mockLocal.clientes[0]).toMatchObject({ id: nuevo, pendingSync: false });
  });

  it('la edición del mismo cliente (mismo alta_uuid) sube normal', async () => {
    mockSb.servidor.set(7, { id: 7, nombre: 'Kiosco', alta_uuid: 'u7' });
    mockLocal.clientes = [{ id: 7, nombre: 'Kiosco Pepe', altaUuid: 'u7', pendingSync: true }];
    const r = await syncClientes();
    expect(r).toEqual({ ok: true });
    expect(mockSb.servidor.get(7).nombre).toBe('Kiosco Pepe');
    expect(mockSb.upserts[0][0].alta_uuid).toBe('u7');
  });
});

describe('AC-IDS-3 clientes pendientes de antes del cambio (sin altaUuid)', () => {
  it('choque con otro cliente => re-numera antes de subir; edición => adopta el uuid del servidor; alta => uuid nuevo', async () => {
    mockSb.servidor.set(10, { id: 10, nombre: 'Kiosco A', alta_uuid: 'uA' });
    mockSb.servidor.set(11, { id: 11, nombre: 'Super Norte', alta_uuid: 'uS' });
    mockLocal.clientes = [
      { id: 10, nombre: 'Almacén B', pendingSync: true },
      { id: 11, nombre: 'SUPER NORTE', pendingSync: true },
      { id: 12, nombre: 'Nuevo C', pendingSync: true },
    ];
    await syncClientes();
    expect(mockSb.servidor.get(10).nombre).toBe('Kiosco A');
    expect(mockLocal.renumerados.map(x => x.idViejo)).toEqual([10]);
    expect(mockSb.servidor.get(11)).toMatchObject({ nombre: 'SUPER NORTE', alta_uuid: 'uS' });
    expect(mockSb.servidor.get(12).alta_uuid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sin la migración 031 sube como antes (sin alta_uuid) y no corta el sync', async () => {
    mockSb.sinColumna = true;
    mockLocal.clientes = [{ id: 5, nombre: 'X', altaUuid: 'u5', pendingSync: true }];
    const r = await syncClientes();
    expect(r.ok).toBe(true);
    expect(mockSb.upserts[0][0]).not.toHaveProperty('alta_uuid');
  });
});

describe('AC-IDS-4 downloadMaestros', () => {
  it('pagina ordenado por id y guarda el alta_uuid del servidor', async () => {
    mockSb.servidor.set(3, { id: 3, nombre: 'C', alta_uuid: 'u3' });
    const r = await downloadMaestros();
    expect(r).toEqual({ ok: true });
    expect(mockSb.ordenes).toEqual(expect.arrayContaining(['clientes.id', 'productos.id']));
    expect(mockLocal.clientes[0]).toMatchObject({ id: 3, altaUuid: 'u3', pendingSync: false });
  });
  it('si baja menos filas que el total del servidor lo informa', async () => {
    mockSb.servidor.set(3, { id: 3, nombre: 'C' });
    mockSb.count = 1200;
    const r = await downloadMaestros();
    expect(r.incompletos).toEqual([{ tabla: 'clientes', bajados: 1, total: 1200 }]);
  });
});

describe('AC-IDS-5 buscarClienteEnNube', () => {
  it('encuentra por nombre sin tildes ni mayúsculas y lo guarda en el teléfono', async () => {
    mockSb.servidor.set(40, { id: 40, nombre: 'Almacén José', direccion: 'Mitre 1', alta_uuid: 'u40' });
    const c = await buscarClienteEnNube('almacen jose');
    expect(c).toMatchObject({ id: 40, nombre: 'Almacén José', altaUuid: 'u40' });
    expect(mockLocal.clientes.map(x => x.id)).toEqual([40]);
  });
  it('un nombre parecido pero distinto no cuenta; vacío no consulta', async () => {
    mockSb.servidor.set(41, { id: 41, nombre: 'Kiosco Pepe 2' });
    expect(await buscarClienteEnNube('Kiosco Pepe')).toBeNull();
    expect(await buscarClienteEnNube('  ')).toBeNull();
  });
  it('si el servidor no contesta a tiempo devuelve null (no frena la carga)', async () => {
    jest.useFakeTimers();
    const lib = require('../../lib/supabase');
    const orig = lib.supabase.from;
    lib.supabase.from = () => ({ select: () => ({ ilike: () => ({ order: () => ({ limit: () => new Promise(() => {}) }) }) }) });
    const p = buscarClienteEnNube('Kiosco', { timeoutMs: 50 });
    jest.advanceTimersByTime(60);
    await expect(p).resolves.toBeNull();
    lib.supabase.from = orig;
    jest.useRealTimers();
  });
});
