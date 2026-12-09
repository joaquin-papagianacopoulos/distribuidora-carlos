// REQ-PLX: orden de la planilla, stock en el export y version del catalogo.
import {
  ordenDesdeImportacion, mapaOrden, ordenarParaPlanilla, stockParaPlanilla, estadoCatalogo, fechaHoraCorta, contarSinSubir,
} from '../planillaOrden';
import { armarExportProductos, COLUMNAS_PLANTILLA, COLUMNA_STOCK_ACTUAL, planificarImportacion } from '../plantillas';

const provs = [{ id: 'a', descripcion: 'Arcor' }, { id: 'b', descripcion: 'Bagley' }];
const P = (id, nombre, proveedorId, categoria = '') => ({ id, nombre, proveedorId, categoria, codigo: `C${id}`, precio: 100 });

describe('AC-PLX-1 orden desde la importacion', () => {
  it('numera 1..n segun la fila del Excel y saltea repetidos e invalidos', () => {
    expect(ordenDesdeImportacion([{ fila: 5, id: 30 }, { fila: 2, id: 10 }, { fila: 3, id: 20 }, { fila: 9, id: 10 }, { fila: 4, id: null }, null]))
      .toEqual([{ id: 10, orden: 1 }, { id: 20, orden: 2 }, { id: 30, orden: 3 }]);
    expect(ordenDesdeImportacion()).toEqual([]);
  });

  it('acepta el orden como lista, objeto o Map', () => {
    expect(mapaOrden([{ id: 1, orden: 2 }]).get('1')).toBe(2);
    expect(mapaOrden({ 7: 3, 8: 'x', 9: 0 }).size).toBe(1);
    expect(mapaOrden(new Map([[4, 1]])).get('4')).toBe(1);
    expect(mapaOrden(null).size).toBe(0);
  });
});

describe('AC-PLX-2 orden de la planilla', () => {
  const prods = [P(1, 'Zeta', 'b', 'Galletitas'), P(2, 'Alfa', 'a', 'Golosinas'), P(3, 'Beta', 'a', 'Chocolates'), P(4, 'Sin prov', null), P(5, 'Borrado', 'a')];
  prods[4].deleted = true;

  it('alfabetico', () => {
    expect(ordenarParaPlanilla(prods, { modo: 'alfabetico' }).map(p => p.id)).toEqual([2, 3, 4, 1]);
  });

  it('por proveedor y rubro, los sin proveedor al final', () => {
    expect(ordenarParaPlanilla(prods, { modo: 'proveedor', proveedores: provs }).map(p => p.id)).toEqual([3, 2, 1, 4]);
  });

  it('como mi Excel; sin orden guardado cae en proveedor', () => {
    const orden = [{ id: 1, orden: 1 }, { id: 2, orden: 2 }];
    expect(ordenarParaPlanilla(prods, { modo: 'planilla', orden, proveedores: provs }).map(p => p.id)).toEqual([1, 2, 3, 4]);
    expect(ordenarParaPlanilla(prods, { modo: 'planilla', proveedores: provs }).map(p => p.id)).toEqual([3, 2, 1, 4]);
  });

  it('un producto nuevo va despues del ultimo de su proveedor', () => {
    const lista = [P(1, 'A1', 'a'), P(2, 'B1', 'b'), P(3, 'A2', 'a'), P(9, 'A nuevo', 'a'), P(8, 'C nuevo', 'c')];
    const orden = { 1: 1, 2: 2, 3: 3 };
    expect(ordenarParaPlanilla(lista, { modo: 'planilla', orden, proveedores: provs }).map(p => p.id)).toEqual([1, 2, 3, 9, 8]);
    expect(ordenarParaPlanilla('x')).toEqual([]);
  });

  it('el export respeta el modo', () => {
    const r = armarExportProductos([P(1, 'Zeta', 'b'), P(2, 'Alfa', 'a')], { proveedores: provs, modo: 'planilla', orden: { 1: 1, 2: 2 } });
    const iNombre = COLUMNAS_PLANTILLA.productos.findIndex(c => c.key === 'nombre');
    expect(r.hojas[0].filas.slice(1).map(f => f[iNombre])).toEqual(['Zeta', 'Alfa']);
    expect(r.hojas[1].filas.some(f => f[0] === 'Orden' && f[1] === 'Como mi Excel')).toBe(true);
  });
});

describe('AC-PLX-3 columna de stock actual', () => {
  it('agrega la columna al final con el stock de hoy', () => {
    const stockMap = new Map([['1', 12]]);
    const r = armarExportProductos([P(1, 'Uno', 'a'), P(2, 'Dos', 'a')], { proveedores: provs, stockMap, modo: 'alfabetico' }, new Date(2026, 11, 9, 8, 5));
    const [head, dos, uno] = r.hojas[0].filas;
    expect(head[head.length - 1]).toBe(COLUMNA_STOCK_ACTUAL);
    expect(uno[uno.length - 1]).toBe(12);
    expect(dos[dos.length - 1]).toBe(0);
    expect(r.hojas[1].filas.some(f => f[0] === COLUMNA_STOCK_ACTUAL && String(f[1]).includes('09/12 08:05'))).toBe(true);
  });

  it('al reimportar la columna se ignora (no cambia stock)', () => {
    const prod = P(1, 'Uno', 'a');
    const r = armarExportProductos([prod], { proveedores: provs, stockMap: new Map([['1', 50]]) });
    const plan = planificarImportacion(r.hojas[0].filas, 'productos', { existentes: [prod], proveedores: provs });
    expect(plan.ok).toBe(true);
    expect(plan.entradas[0].accion).toBe('actualizar');
    expect(plan.entradas[0].valor.stock || 0).toBe(0);
  });

  it('stockParaPlanilla: sin mapa vacio, sin dato 0', () => {
    expect(stockParaPlanilla(null, 1)).toBe('');
    expect(stockParaPlanilla(new Map(), 1)).toBe(0);
    expect(stockParaPlanilla(new Map([['1', -3]]), 1)).toBe(-3);
  });
});

describe('AC-PLX-4 productos sin subir', () => {
  it('cuenta pendientes y extras pendientes, no los borrados', () => {
    expect(contarSinSubir([{ pendingSync: true }, { extrasPendientes: true }, { pendingSync: true, deleted: true }, {}, null])).toBe(2);
    expect(contarSinSubir()).toBe(0);
  });
});

describe('AC-PLX-5 version del catalogo', () => {
  const s = '2026-12-09T10:00:00Z';
  it('al dia, desactualizado o desconocido', () => {
    expect(estadoCatalogo(s, s).estado).toBe('al_dia');
    expect(estadoCatalogo(s, '2026-12-09T11:00:00Z').estado).toBe('al_dia');
    const d = estadoCatalogo(s, '2026-12-08T10:00:00Z');
    expect(d.estado).toBe('desactualizado');
    expect(d.texto).toMatch(/Sync/);
    expect(estadoCatalogo(s, null).estado).toBe('desactualizado');
    expect(estadoCatalogo(null, s).estado).toBe('desconocido');
    expect(estadoCatalogo(null, null).texto).toBe('');
    expect(estadoCatalogo('basura', null).estado).toBe('desconocido');
  });

  it('fecha corta dd/mm hh:mm', () => {
    expect(fechaHoraCorta(new Date(2026, 0, 2, 3, 4))).toBe('02/01 03:04');
    expect(fechaHoraCorta(null)).toBe('');
  });
});
