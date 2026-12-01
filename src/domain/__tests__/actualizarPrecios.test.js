// AC-CAT-10: actualizar solo precios no crea productos ni toca el orden del PDF.
import { planificarImportacion } from '../plantillas';
import { cambiosSoloPrecios, textoResumenPrecios } from '../actualizarPrecios';
import { ordenarProductosCatalogo, indexarMarcas } from '../catalogoPdf';

const prod = (id, codigo, nombre, precio, extra = {}) => ({ id, codigo, nombre, precio, categoria: 'Bebidas', bultoX: 1, ...extra });
const existentes = [prod(1, 'A1', 'Aceite', 100), prod(2, 'B2', 'Arroz', 200), prod(3, 'C3', 'Azucar', 300, { precioBulto: 250 })];

const planificar = (filas) => planificarImportacion(filas, 'productos', { existentes });

describe('cambiosSoloPrecios', () => {
  test('cambia solo el precio de los que existen y no crea los nuevos', () => {
    const plan = planificar([
      ['Código', 'Descripción', 'Precio'],
      ['A1', 'Aceite', 150],
      ['B2', 'Arroz', 200],
      ['Z9', 'Producto nuevo', 999],
    ]);
    expect(plan.ok).toBe(true);
    const r = cambiosSoloPrecios(plan.entradas);
    expect(r.cambios).toHaveLength(1);
    expect(r.cambios[0].nuevo).toMatchObject({ id: 1, precio: 150, nombre: 'Aceite' });
    expect(r.sinCambio).toBe(1);
    expect(r.noExisten).toEqual([expect.objectContaining({ codigo: 'Z9' })]);
    expect(textoResumenPrecios(r)).toContain('1 precio(s) actualizado(s)');
  });

  test('conserva el id: el orden manual del PDF (por id) no cambia', () => {
    const marcas = indexarMarcas([{ productoId: 3, orden: 1 }, { productoId: 1, orden: 2 }, { productoId: 2, orden: 3 }]);
    const antes = ordenarProductosCatalogo(existentes, marcas).map(p => p.id);
    const plan = planificar([['Código', 'Descripción', 'Precio'], ['A1', 'Aceite', 111], ['B2', 'Arroz', 222], ['C3', 'Azucar', 333]]);
    const nuevos = cambiosSoloPrecios(plan.entradas).cambios.map(c => c.nuevo);
    const actualizados = existentes.map(p => nuevos.find(n => n.id === p.id) || p);
    expect(actualizados.map(p => p.precio)).toEqual([111, 222, 333]);
    expect(ordenarProductosCatalogo(actualizados, marcas).map(p => p.id)).toEqual(antes);
  });
});

import { resumenBandejaWeb, tiempoRelativo, buscarPedidosWeb } from '../pedidosWeb';

describe('tablero de Pedidos web (AC-WEB-9)', () => {
  const peds = [
    { origen: 'web', webEstado: 'por_revisar', total: 100.5, clienteNombre: 'Kiosco Sol', items: [{ nombre: 'Coca' }] },
    { origen: 'web', webEstado: 'aceptado', total: 50, clienteNombre: 'Pepe', items: [] },
    { origen: 'interna', total: 999 },
  ];
  test('cuenta y suma por estado, ignora internos', () => {
    const r = resumenBandejaWeb(peds);
    expect(r.por_revisar).toEqual({ cant: 1, total: 100.5 });
    expect(r.todos).toEqual({ cant: 2, total: 150.5 });
  });
  test('tiempo relativo', () => {
    const ahora = Date.parse('2026-11-30T12:00:00Z');
    expect(tiempoRelativo(ahora - 5 * 60000, ahora)).toBe('hace 5 min');
    expect(tiempoRelativo(ahora - 3 * 3600000, ahora)).toBe('hace 3 h');
    expect(tiempoRelativo(ahora - 30 * 3600000, ahora)).toBe('ayer');
  });
  test('busca por nombre o producto', () => {
    expect(buscarPedidosWeb(peds, 'coca')).toHaveLength(1);
    expect(buscarPedidosWeb(peds, 'pepe')).toHaveLength(1);
  });
});

import { ordenParaServidor, marcasConOrdenDelServidor } from '../catalogoPdf';
import { filtrarCatalogo } from '../tienda';

describe('orden del PDF en el servidor (AC-CAT-11)', () => {
  const prods = [{ id: 1 }, { id: 2 }, { id: 3 }];
  test('arma la lista para el servidor solo con puestos de productos vivos', () => {
    const m = [{ productoId: 3, orden: 1 }, { productoId: 1, orden: 2 }, { productoId: 99, orden: 3 }, { productoId: 2, oculto: true }];
    expect(ordenParaServidor(prods, m)).toEqual([{ id: 3, orden: 1 }, { id: 1, orden: 2 }]);
  });
  test('aplica el orden del servidor conservando Oculto y limpiando puestos viejos', () => {
    const m = [{ productoId: 1, orden: 5, oculto: true }, { productoId: 2, orden: 1 }];
    const r = marcasConOrdenDelServidor(m, { 1: 2, 3: 1 });
    expect(r).toEqual(expect.arrayContaining([
      expect.objectContaining({ productoId: 1, oculto: true, orden: 2 }),
      expect.objectContaining({ productoId: 3, orden: 1 }),
    ]));
    const m2 = r.find(x => x.productoId === 2);
    expect(m2 && m2.orden).toBeFalsy();
  });
  test('la tienda sin búsqueda sigue el orden del PDF y el resto por nombre', () => {
    const cat = [{ id: 1, nombre: 'Zeta', precio: 1 }, { id: 2, nombre: 'Beta', precio: 1, ordenCatalogo: 2 }, { id: 3, nombre: 'Alfa', precio: 1, ordenCatalogo: 1 }, { id: 4, nombre: 'Acme', precio: 1 }];
    expect(filtrarCatalogo(cat, {}).items.map(p => p.id)).toEqual([3, 2, 4, 1]);
    expect(filtrarCatalogo(cat, { orden: 'nombre' }).items.map(p => p.id)).toEqual([4, 3, 2, 1]);
  });
});

import { buscarClientes } from '../pedidosWeb';
describe('buscador de cliente (AC-WEB-10)', () => {
  const cl = [{ id: 1, nombre: 'Kiosco El Sol', codigo: '10' }, { id: 2, nombre: 'Almacén Solís', telefono: '3415551234' }, { id: 3, nombre: 'Pepe', borrado: true, codigo: 'sol' }];
  test('busca sin tildes, todas las palabras, ignora borrados', () => {
    expect(buscarClientes(cl, 'sol').map(c => c.id)).toEqual([2, 1]);
    expect(buscarClientes(cl, 'kiosco sol').map(c => c.id)).toEqual([1]);
    expect(buscarClientes(cl, 'almacen').map(c => c.id)).toEqual([2]);
    expect(buscarClientes(cl, '5551234').map(c => c.id)).toEqual([2]);
    expect(buscarClientes(cl, '  ')).toEqual([]);
  });
});
