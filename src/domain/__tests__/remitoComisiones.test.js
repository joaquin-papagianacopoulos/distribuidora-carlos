// AC-COM-18: remito en PDF del cierre de un vendedor (día / semana / mes).
import { TextEncoder, TextDecoder } from 'util';
import {
  rangoRemito, armarRemitoVendedor, vendedoresConCierre, filasPdfRemito,
} from '../remitoComisiones';
import { generarRemitoComisionesFile } from '../../utils/pdfGen';

global.TextEncoder = global.TextEncoder || TextEncoder;
global.TextDecoder = global.TextDecoder || TextDecoder;

const ped = (pedidoId, fecha, total, comision, extra = {}) => ({ pedidoId, tipo: 'pedido', fecha, total, pct: null, comision, asignacion: 'ficha', division: 100, ...extra });
const rubroPed = (pedidoId, fecha) => ped(pedidoId, fecha, 1000, 70, {
  modelo: 'rubro',
  desglose: [
    { rubro: 'Golosinas', subtotal: 600, pct: 5, comision: 30 },
    { rubro: 'Bebidas', subtotal: 400, pct: 10, comision: 40 },
  ],
});

const CIERRE = {
  id: 'aaaaaaaa-1111', desde: '2026-10-01', hasta: '2026-10-31', estado: 'vigente', modelo: 'rubro',
  detalle: [
    { vendedor: 'Carlos', clientes: [
      { clienteNombre: 'Kiosco', pedidos: [rubroPed('P1', '2026-10-05'), ped('P2', '2026-10-06', 200.5, 10.03)] },
      { clienteNombre: 'Almacen', pedidos: [ped('P3', '2026-10-14', 300, 15)] },
    ] },
    { vendedor: 'Ana', clientes: [{ clienteNombre: 'Super', pedidos: [ped('P4', '2026-10-05', 500, 25)] }] },
  ],
};
const ANULADO = { ...CIERRE, id: 'bbbbbbbb-2222', estado: 'anulado' };

describe('AC-COM-18 rangoRemito', () => {
  it('día = ese mismo día', () => expect(rangoRemito('dia', '2026-10-14')).toEqual({ desde: '2026-10-14', hasta: '2026-10-14' }));
  it('semana = lunes a domingo (miércoles 14/10/2026)', () => {
    expect(rangoRemito('semana', '2026-10-14')).toEqual({ desde: '2026-10-12', hasta: '2026-10-18' });
  });
  it('semana cuando la fecha es domingo y cruza de mes', () => {
    expect(rangoRemito('semana', '2026-11-01')).toEqual({ desde: '2026-10-26', hasta: '2026-11-01' });
  });
  it('mes completo, también febrero bisiesto', () => {
    expect(rangoRemito('mes', '2026-10-14')).toEqual({ desde: '2026-10-01', hasta: '2026-10-31' });
    expect(rangoRemito('mes', '2028-02-10')).toEqual({ desde: '2028-02-01', hasta: '2028-02-29' });
  });
  it('modo o fecha inválidos => null', () => {
    expect(rangoRemito('anio', '2026-10-14')).toBeNull();
    expect(rangoRemito('dia', '2026-13-40')).toBeNull();
    expect(rangoRemito('dia', '')).toBeNull();
  });
});

describe('AC-COM-18 armarRemitoVendedor', () => {
  it('mes: trae solo al vendedor pedido y suma en centavos', () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', ...rangoRemito('mes', '2026-10-14') });
    expect(r.totales).toEqual({ pedidos: 3, clientes: 2, totalVendido: 1500.5, totalComision: 95.03 });
    // P1 se abre en 2 renglones por rubro + P2 + P3
    expect(r.filas).toHaveLength(4);
    expect(r.filas.map(f => f.rubro)).toEqual(['Golosinas', 'Bebidas', '-', '-']);
  });
  it('día: filtra por la fecha del pedido aunque el cierre sea mensual', () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', ...rangoRemito('dia', '2026-10-14') });
    expect(r.totales).toMatchObject({ pedidos: 1, clientes: 1, totalVendido: 300, totalComision: 15 });
    expect(r.porDia).toEqual([{ fecha: '2026-10-14', pedidos: 1, totalVendido: 300, totalComision: 15 }]);
  });
  it('semana: toma los pedidos de lunes a domingo', () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', ...rangoRemito('semana', '2026-10-07') });
    expect(r.totales.pedidos).toBe(2); // P1 (5/10) y P2 (6/10); P3 (14/10) queda afuera
  });
  it('ignora cierres anulados y rechazados', () => {
    const r = armarRemitoVendedor([ANULADO, { ...CIERRE, id: 'x', estado: 'rechazado' }], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' });
    expect(r.vacio).toBe(true);
    expect(r.totales.totalComision).toBe(0);
  });
  it('un ajuste suma plata pero no cuenta como pedido', () => {
    const c = { ...CIERRE, detalle: [{ vendedor: 'Carlos', clientes: [{ clienteNombre: 'Kiosco', pedidos: [ped('P1', '2026-10-05', 100, 5), ped('P1', '2026-10-05', -20, -1, { tipo: 'ajuste' })] }] }] };
    const r = armarRemitoVendedor([c], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' });
    expect(r.totales).toMatchObject({ pedidos: 1, totalVendido: 80, totalComision: 4 });
  });
  it('vendedor sin nombre, rango roto o datos basura no tiran error', () => {
    expect(armarRemitoVendedor(null, {}).vacio).toBe(true);
    expect(armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', desde: '2026-10-31', hasta: '2026-10-01' }).vacio).toBe(true);
    expect(armarRemitoVendedor([{ estado: 'vigente', detalle: 'x' }, null], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' }).vacio).toBe(true);
  });
  it('el nombre del vendedor no distingue mayúsculas', () => {
    expect(armarRemitoVendedor([CIERRE], { vendedor: 'carlos', desde: '2026-10-01', hasta: '2026-10-31' }).totales.pedidos).toBe(3);
  });
});

describe('AC-COM-18 vendedoresConCierre y filas del PDF', () => {
  it('lista vendedores de cierres que cuentan, ordenados y sin repetir', () => {
    expect(vendedoresConCierre([CIERRE, ANULADO])).toEqual(['Ana', 'Carlos']);
    expect(vendedoresConCierre([ANULADO])).toEqual([]);
  });
  it('todas las celdas salen como string y hay fila TOTAL', () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' });
    const f = filasPdfRemito(r, { emitidoAt: Date.UTC(2026, 10, 2, 15), emitidoPor: 'Jorge' });
    expect(f.titulo).toBe('Remito de comisiones - Carlos');
    expect(f.subtitulo).toContain('01/10/2026 al 31/10/2026');
    expect(f.subtitulo).toContain('por Jorge');
    expect(f.detalle.every(fila => fila.length === 8 && fila.every(c => typeof c === 'string'))).toBe(true);
    expect(f.detalle[f.detalle.length - 1][0]).toBe('TOTAL');
    expect(f.filename).toBe('remito_comisiones_Carlos_2026-10-01_a_2026-10-31.pdf');
  });
  it('remito de un solo día lleva solo esa fecha en el nombre', () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', ...rangoRemito('dia', '2026-10-14') });
    expect(filasPdfRemito(r).filename).toBe('remito_comisiones_Carlos_2026-10-14.pdf');
  });
});

describe('AC-COM-18 PDF', () => {
  const leer = (blob) => new Promise((res) => { const rd = new FileReader(); rd.onload = () => res(String(rd.result)); rd.readAsText(blob); });
  it('genera un PDF válido con datos y también vacío', async () => {
    const r = armarRemitoVendedor([CIERRE], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' });
    const file = await generarRemitoComisionesFile(r, { emitidoPor: 'Jorge' });
    expect(file.type).toBe('application/pdf');
    expect((await leer(file)).startsWith('%PDF')).toBe(true);
    const vacio = await generarRemitoComisionesFile(armarRemitoVendedor([], { vendedor: 'Carlos', desde: '2026-10-01', hasta: '2026-10-31' }));
    expect(vacio.size).toBeGreaterThan(500);
  });
});
