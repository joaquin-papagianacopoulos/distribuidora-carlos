// REQ-IUN: ingreso de mercaderia con la conversion de bultos a unidades a la vista.
import {
  unidadesRenglonIngreso, textoConversion, renglonDesdePrecarga, ingresoHabitual, avisosIngreso, resumenUnidadesIngreso, itemsParaRegistrar,
} from '../ingresoUnidades';
import { marcarRecibido, agregarItems, nuevoPedidoProveedor } from '../pedidosProveedor';

const prods = new Map([['1', { id: 1, nombre: 'Alfajor', bultoX: 10, bultoNombre: 'Caja' }], ['2', { id: 2, nombre: 'Agua', bultoX: 1 }]]);

describe('AC-IUN-1 unidades y conversion', () => {
  it('bultos x bultoX; unidades tal cual; invalidos null', () => {
    expect(unidadesRenglonIngreso({ cantidad: '10', unidad: 'bulto' }, 10)).toBe(100);
    expect(unidadesRenglonIngreso({ cantidad: '10', unidad: 'u' }, 10)).toBe(10);
    expect(unidadesRenglonIngreso({ cantidad: '10', unidad: 'bulto' }, 1)).toBe(10);
    expect(unidadesRenglonIngreso({ cantidad: '' }, 10)).toBeNull();
    expect(unidadesRenglonIngreso({ cantidad: '-3' }, 10)).toBeNull();
  });

  it('texto de la cuenta', () => {
    expect(textoConversion({ cantidad: 10, unidad: 'bulto' }, 10)).toBe('10 bultos × 10 = 100 u.');
    expect(textoConversion({ cantidad: 1, unidad: 'bulto' }, 12, 'Caja')).toBe('1 caja × 12 = 12 u.');
    expect(textoConversion({ cantidad: 7, unidad: 'u' }, 12)).toBe('7 u.');
    expect(textoConversion({ cantidad: 0 }, 12)).toBe('');
  });
});

describe('AC-IUN-2 precarga desde el pedido al proveedor', () => {
  it('el pedido en bultos llega en bultos (no multiplicado)', () => {
    const p = agregarItems(nuevoPedidoProveedor('p1', { genId: () => 'ped' }), [{ productoId: 1, cantidad: 10, unidad: 'bulto', bultoX: 10 }, { productoId: 2, cantidad: 5 }]);
    const { formIngreso } = marcarRecibido(p);
    expect(formIngreso.items).toEqual([
      { productoId: '1', ingreso: 100, cantidad: 10, unidad: 'bulto', bultoX: 10 },
      { productoId: '2', ingreso: 5 },
    ]);
    expect(formIngreso.items.map(renglonDesdePrecarga)).toEqual([
      { productoId: '1', cantidad: '10', unidad: 'bulto' },
      { productoId: '2', cantidad: '5', unidad: 'u' },
    ]);
  });

  it('formulario viejo en unidades sigue igual', () => {
    expect(renglonDesdePrecarga({ productoId: 3, ingreso: 24 })).toEqual({ productoId: '3', cantidad: '24', unidad: 'u' });
    expect(renglonDesdePrecarga({ productoId: 3 })).toEqual({ productoId: '3', cantidad: '', unidad: 'u' });
  });
});

describe('AC-IUN-3 aviso de valores raros', () => {
  const ingresos = [
    { fecha: '2026-11-01T10:00:00Z', items: [{ productoId: '1', ingreso: 10 }, { productoId: '2', ingreso: 6 }] },
    { fecha: '2026-11-10T10:00:00Z', items: [{ productoId: '1', ingreso: 12 }] },
    { fecha: '2026-11-20T10:00:00Z', items: [{ productoId: '1', ingreso: 8 }] },
    { fecha: '2026-11-21T10:00:00Z', anulado: true, items: [{ productoId: '1', ingreso: 999 }] },
  ];

  it('habitual = mediana de los ultimos ingresos', () => {
    expect(ingresoHabitual('1', ingresos)).toBe(10);
    expect(ingresoHabitual('2', ingresos)).toBe(6);
    expect(ingresoHabitual('9', ingresos)).toBeNull();
    expect(ingresoHabitual('1', [{ items: [{ productoId: '1', ingreso: 4 }] }, { items: [{ productoId: '1', ingreso: 6 }] }])).toBe(5);
  });

  it('avisa cuando un renglon es 10 veces lo habitual', () => {
    const a = avisosIngreso([{ productoId: '1', cantidad: '10', unidad: 'bulto' }, { productoId: '2', cantidad: '7', unidad: 'u' }, { productoId: '9', cantidad: '500' }], { productosById: prods, ingresos });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ productoId: '1', unidades: 100, habitual: 10 });
    expect(a[0].texto).toMatch(/100 u\./);
    expect(avisosIngreso([{ productoId: '1', cantidad: '' }], { productosById: prods, ingresos })).toEqual([]);
    expect(avisosIngreso()).toEqual([]);
  });
});

describe('AC-IUN-4 resumen y renglones para registrar', () => {
  it('total en unidades y renglones validos', () => {
    const r = [{ productoId: '1', cantidad: '2', unidad: 'bulto' }, { productoId: '2', cantidad: '5', unidad: 'u' }, { productoId: '2', cantidad: 'x' }];
    expect(resumenUnidadesIngreso(r, prods)).toEqual({ unidades: 25, renglones: 2 });
    expect(itemsParaRegistrar(r, prods)).toEqual([
      { productoId: '1', ingreso: '20' }, { productoId: '2', ingreso: '5' }, { productoId: '2', ingreso: 'x' },
    ]);
    expect(resumenUnidadesIngreso()).toEqual({ unidades: 0, renglones: 0 });
    expect(itemsParaRegistrar()).toEqual([]);
  });
});

describe('AC-IUN-5 pedido al proveedor muestra la cuenta', () => {
  it('mismo texto que el ingreso', () => {
    expect(textoConversion({ cantidad: 2, unidad: 'bulto' }, 12)).toBe('2 bultos × 12 = 24 u.');
  });
});
