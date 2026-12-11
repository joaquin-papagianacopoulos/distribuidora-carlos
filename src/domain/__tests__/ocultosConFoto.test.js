// AC-CAT-12: los ocultos se mantienen ocultos; si ya tienen foto se avisa (sin mostrarlos solos).
import { ocultosConFoto, descartarOcultos, productoVisibleEnTienda } from '../ocultosConFoto';
import { cambiosSoloPrecios } from '../actualizarPrecios';

const P = (id, extra = {}) => ({ id, nombre: `Prod ${id}`, codigo: String(id), precio: 100, ...extra });

describe('ocultosConFoto', () => {
  const marcas = [{ productoId: 1, oculto: true }, { productoId: 4, oculto: false, sinStock: true }];
  const productos = [
    P(1, { imagen_url: 'http://x/1.jpg' }),                       // oculto en PDF con foto -> avisa
    P(2, { imagen_url: 'http://x/2.jpg', visibleTienda: false }), // oculto en tienda con foto -> avisa
    P(3, { visibleTienda: false }),                               // oculto sin foto -> no avisa
    P(4, { imagen_url: 'http://x/4.jpg' }),                       // visible -> no avisa
    P(5, { imagen_url: '  ', visibleTienda: false }),             // foto vacia -> no avisa
  ];

  test('avisa solo los ocultos que tienen foto', () => {
    const r = ocultosConFoto(productos, marcas);
    expect(r.map((x) => x.producto.id)).toEqual([1, 2]);
    expect(r[0]).toMatchObject({ enPdf: true, enTienda: false });
    expect(r[1]).toMatchObject({ enPdf: false, enTienda: true });
  });

  test('"Dejar ocultos" no vuelve a preguntar con la misma foto, pero si cambia la foto, si', () => {
    const r = ocultosConFoto(productos, marcas);
    const desc = descartarOcultos({}, r);
    expect(ocultosConFoto(productos, marcas, desc)).toHaveLength(0);
    const otraFoto = productos.map((p) => (p.id === 1 ? { ...p, imagen_url: 'http://x/1b.jpg' } : p));
    expect(ocultosConFoto(otraFoto, marcas, desc).map((x) => x.producto.id)).toEqual([1]);
  });

  test('productoVisibleEnTienda enciende la tienda sin tocar el resto', () => {
    const p = P(2, { visibleTienda: false, precio: 55 });
    expect(productoVisibleEnTienda(p)).toEqual({ ...p, visibleTienda: true });
  });

  test('actualizar precios conserva visibleTienda=false y la foto', () => {
    const existente = P(2, { visibleTienda: false, imagen_url: 'http://x/2.jpg', precio: 100 });
    const r = cambiosSoloPrecios([{ accion: 'actualizar', fila: 2, existente, valor: { producto: { precio: 150 } } }]);
    expect(r.cambios[0].nuevo).toMatchObject({ precio: 150, visibleTienda: false, imagen_url: 'http://x/2.jpg' });
  });
});
