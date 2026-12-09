// REQ-IDS: ids que no chocan entre equipos, guarda anti-pisado y detección de duplicados.
import {
  nuevoIdRegistro, esIdNuevo, esIdPisado, faltaAltaUuid, claveNombreCliente, decidirPendienteSinUuid,
  coincidenciaRemota, detectarClientesDuplicados, puedeArchivarDuplicado, ID_MINIMO_NUEVO,
} from '../idsRegistros';

describe('AC-IDS-1 nuevoIdRegistro', () => {
  it('es entero seguro, de 15 dígitos (lo aceptan las RPC) y crece con el tiempo', () => {
    const a = nuevoIdRegistro(1_800_000_000_999, () => 0.5);
    const b = nuevoIdRegistro(1_800_000_001_000, () => 0);
    expect(Number.isSafeInteger(a)).toBe(true);
    expect(a).toBe(180_000_000_050_000);
    expect(String(a)).toMatch(/^[0-9]{1,15}$/);
    expect(b).toBeGreaterThan(a);
    expect(esIdNuevo(a)).toBe(true);
    expect(a).toBeGreaterThanOrEqual(ID_MINIMO_NUEVO);
  });
  it('hasta el año 2286 sigue entrando en 15 dígitos', () => {
    expect(String(nuevoIdRegistro(Date.UTC(2286, 0, 1), () => 0.9999999))).toMatch(/^[0-9]{15}$/);
  });
  it('dos equipos en el mismo segundo casi nunca chocan (azar de 0 a 99.999)', () => {
    expect(nuevoIdRegistro(1.8e12, () => 0.123)).not.toBe(nuevoIdRegistro(1.8e12, () => 0.456));
    expect(nuevoIdRegistro(1.8e12, () => 0.99999999) % 100000).toBe(99999);
  });
  it('reloj o azar basura no rompen', () => {
    expect(Number.isSafeInteger(nuevoIdRegistro(NaN, () => NaN))).toBe(true);
    expect(Number.isSafeInteger(nuevoIdRegistro(-5, () => 7))).toBe(true);
  });
  it('los ids viejos (autoIncrement) no son "nuevos"', () => {
    expect(esIdNuevo(1501)).toBe(false);
    expect(esIdNuevo('180000000050000')).toBe(false);
  });
});

describe('AC-IDS-2 errores del servidor', () => {
  it('reconoce ID_PISADO por código y por mensaje', () => {
    expect(esIdPisado({ code: 'P0409' })).toBe(true);
    expect(esIdPisado({ code: 'P0001', message: 'ID_PISADO: el id 5 ya pertenece a otro cliente' })).toBe(true);
    expect(esIdPisado({ code: '23505' })).toBe(false);
    expect(esIdPisado(null)).toBe(false);
  });
  it('reconoce que falta la columna alta_uuid', () => {
    expect(faltaAltaUuid({ code: 'PGRST204', message: "Could not find the 'alta_uuid' column" })).toBe(true);
    expect(faltaAltaUuid({ code: '42703', message: 'column clientes.alta_uuid does not exist' })).toBe(true);
    expect(faltaAltaUuid({ code: '42703', message: 'column contacto does not exist' })).toBe(false);
  });
});

describe('claveNombreCliente', () => {
  it('ignora tildes, mayúsculas, signos y espacios', () => {
    expect(claveNombreCliente('  Almacén  "La Esquina" ')).toBe('almacen la esquina');
    expect(claveNombreCliente('ALMACEN LA ESQUINA.')).toBe('almacen la esquina');
    expect(claveNombreCliente('Peña')).toBe(claveNombreCliente('pena'));
    expect(claveNombreCliente(null)).toBe('');
  });
});

describe('AC-IDS-3 decidirPendienteSinUuid', () => {
  it('sin fila en el servidor es un alta', () => {
    expect(decidirPendienteSinUuid({ id: 5, nombre: 'Kiosco' }, null)).toBe('nuevo');
  });
  it('mismo nombre (normalizado) es una edición', () => {
    expect(decidirPendienteSinUuid({ id: 5, nombre: 'Kiosco Pepe' }, { id: 5, nombre: 'KIOSCO  PEPE' })).toBe('mismo');
  });
  it('nombre editado pero mismo código, CUIT o teléfono es una edición', () => {
    expect(decidirPendienteSinUuid({ nombre: 'Kiosco Nuevo', codigo: 'C12' }, { nombre: 'Kiosco Viejo', codigo: 'c12' })).toBe('mismo');
    expect(decidirPendienteSinUuid({ nombre: 'A', telefono: '11 4444-5555' }, { nombre: 'B', telefono: '1144445555' })).toBe('mismo');
  });
  it('otro cliente con ese id es un choque', () => {
    expect(decidirPendienteSinUuid({ id: 5, nombre: 'Almacén B' }, { id: 5, nombre: 'Kiosco A' })).toBe('choque');
    expect(decidirPendienteSinUuid({ nombre: 'A', telefono: '' }, { nombre: 'B', telefono: '' })).toBe('choque');
  });
});

describe('AC-IDS-5 coincidenciaRemota', () => {
  it('encuentra por nombre normalizado y no por parecido', () => {
    const filas = [{ id: 1, nombre: 'Kiosco Pepe 2' }, { id: 2, nombre: 'Kiosco Pepé' }];
    expect(coincidenciaRemota('kiosco pepe', filas)?.id).toBe(2);
    expect(coincidenciaRemota('kiosco', filas)).toBeNull();
    expect(coincidenciaRemota('', filas)).toBeNull();
    expect(coincidenciaRemota('x', null)).toBeNull();
  });
});

describe('AC-IDS-6 detectarClientesDuplicados', () => {
  const clientes = [
    { id: 1, nombre: 'Kiosco Pepe', direccion: 'Mitre 1' },
    { id: 2, nombre: 'KIOSCO PEPE ', direccion: 'Mitre 1', pendingSync: true },
    { id: 3, nombre: 'Almacén Sol' },
    { id: 4, nombre: 'Super Norte' },
  ];
  const pedidos = [
    { id: 10, clienteId: 1, clienteNombre: 'Kiosco Pepe', fecha: '2026-12-01' },
    { id: 11, clienteId: 1, clienteNombre: 'Kiosco Pepe', fecha: '2026-12-02', deleted: true },
    { id: 12, clienteId: 3, clienteNombre: 'Distribuidora Luna', fecha: '2026-12-03' },
    { id: 13, clienteId: 4, clienteNombre: 'super norte', fecha: '2026-12-04' },
  ];
  it('agrupa por nombre normalizado y pone primero al que tiene pedidos', () => {
    const { duplicados } = detectarClientesDuplicados(clientes, pedidos, []);
    expect(duplicados).toHaveLength(1);
    expect(duplicados[0].clientes.map(c => c.id)).toEqual([1, 2]);
    expect(duplicados[0].clientes[0].pedidos).toBe(1); // el borrado no cuenta
    expect(duplicados[0].clientes[1]).toMatchObject({ pedidos: 0, deudas: 0, pendiente: true });
    expect(puedeArchivarDuplicado(duplicados[0].clientes[1])).toBe(true);
    expect(puedeArchivarDuplicado(duplicados[0].clientes[0])).toBe(false);
  });
  it('una deuda impide archivar', () => {
    const { duplicados } = detectarClientesDuplicados(clientes, pedidos, [{ clienteId: 2 }]);
    expect(puedeArchivarDuplicado(duplicados[0].clientes.find(c => c.id === 2))).toBe(false);
  });
  it('marca pedidos cuyo nombre no coincide con su cliente (id pisado)', () => {
    const { pisados } = detectarClientesDuplicados(clientes, pedidos, []);
    expect(pisados).toEqual([{ pedidoId: 12, fecha: '2026-12-03', clienteId: 3, nombreEnPedido: 'Distribuidora Luna', nombreCliente: 'Almacén Sol' }]);
  });
  it('datos vacíos o basura no rompen', () => {
    expect(detectarClientesDuplicados(null, undefined, 'x')).toEqual({ duplicados: [], pisados: [] });
    expect(detectarClientesDuplicados([{ id: 1 }, null, { nombre: 'sin id' }], [null], [])).toEqual({ duplicados: [], pisados: [] });
  });
});
