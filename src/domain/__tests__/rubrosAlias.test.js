// REQ-RUB: alias de rubros, unificacion, inventario, comisiones con alias y orden de rubros.
import {
  indexarAlias, rubroVigente, rubroDeRenglonVigente, claveBaseRubro, sugerirUnificaciones, inventarioRubros,
  validarUnificacion, sugerenciaParaSinPct, mapaOrdenRubros, compararRubros, rubrosOrdenados, moverRubro,
} from '../rubrosAlias';
import { baseRubrosPedido, armarDashboard } from '../comisiones';
import { armarCatalogo, ordenarProductosCatalogo } from '../catalogoPdf';

const ALIAS = [{ clave_vieja: '01 golosinas', clave_nueva: 'golosinas', rubro_nuevo: 'Golosinas' }];

describe('AC-RUB-1 alias', () => {
  it('indexa en los dos formatos y descarta invalidos', () => {
    const m = indexarAlias([...ALIAS, { claveVieja: 'Bebidas!', claveNueva: 'bebidas', rubroNuevo: 'Bebidas' }, { clave_vieja: 'x', clave_nueva: 'x' }, null]);
    expect(m.get('01 golosinas')).toEqual({ clave: 'golosinas', rubro: 'Golosinas' });
    expect(m.get('bebidas!').clave).toBe('bebidas');
    expect(m.has('x')).toBe(false);
    expect(indexarAlias('nada').size).toBe(0);
  });

  it('traduce la clave vieja y deja igual la que no tiene alias', () => {
    const m = indexarAlias(ALIAS);
    expect(rubroVigente(m, '01 Golosinas')).toEqual({ clave: 'golosinas', rubro: 'Golosinas', alias: true });
    expect(rubroVigente(m, 'Bebidas', 'Bebidas')).toEqual({ clave: 'bebidas', rubro: 'Bebidas', alias: false });
    expect(rubroVigente(null, 'Bebidas').clave).toBe('bebidas');
  });

  it('renglon con rubro viejo congelado pasa a la clave vigente', () => {
    const m = indexarAlias(ALIAS);
    const r = rubroDeRenglonVigente({ rubro: '01 Golosinas', productoId: 1 }, new Map(), m);
    expect(r.clave).toBe('golosinas');
    expect(r.claveOriginal).toBe('01 golosinas');
    expect(rubroDeRenglonVigente({ productoId: null }, new Map(), m).clave).toBe('');
  });

  it('la base de comision agrupa el nombre viejo con el nuevo (renglones y rendiciones)', () => {
    const pedido = { items: [
      { rubro: '01 Golosinas', precio: 100, cantidad: 1 },
      { rubro: 'Golosinas', precio: 50, cantidad: 2 },
    ] };
    const extras = [{ rubroClave: '01 golosinas', rubro: '01 Golosinas', subtotalCents: -1000 }];
    const sin = baseRubrosPedido(pedido, new Map());
    expect(sin.porRubro.map(r => r.clave)).toEqual(['01 golosinas', 'golosinas']);
    const con = baseRubrosPedido(pedido, new Map(), { extras, alias: indexarAlias(ALIAS) });
    expect(con.porRubro).toEqual([{ rubro: 'Golosinas', clave: 'golosinas', subtotalCents: 19000 }]);
  });

  it('el dashboard comisiona con el % del rubro nuevo (antes daba 0)', () => {
    const vendedores = [{ id: 2, remoteId: 'u-ana', nombre: 'Ana', permiso: 2 }];
    const pedidos = [{ id: 1, remoteId: 'R1', clienteId: 10, clienteNombre: 'Kiosco', vendedor: 'Ana', fecha: '2026-12-05', estado: 'facturado', entregado: true, total: 1000,
      items: [{ rubro: '01 Golosinas', precio: 1000, cantidad: 1 }] }];
    const clientes = [{ id: 10, nombre: 'Kiosco', vendedor: 'Ana' }];
    const tablaRubros = [{ id: 'a', vendedorId: 'u-ana', rubro: 'Golosinas', pct: 10 }];
    const base = { pedidos, clientes, vendedores, cierres: [], periodo: { desde: '2026-12-01', hasta: '2026-12-31' }, modelo: 'rubro', productos: [], tablaRubros };
    const sin = armarDashboard(base);
    const con = armarDashboard({ ...base, aliasRubros: ALIAS });
    expect(sin.totales.totalComision).toBe(0);
    expect(con.totales.totalComision).toBe(100);
  });
});

describe('AC-RUB-2 inventario', () => {
  it('cuenta productos, % y pedidos por nombre y marca los unificados', () => {
    const inv = inventarioRubros({
      productos: [{ categoria: 'Golosinas' }, { categoria: 'golosinas ' }, { categoria: 'Bebidas' }, { categoria: 'X', deleted: true }, null],
      tablaRubros: [{ rubro: 'Golosinas', pct: 5 }, { rubro: '01 Golosinas', pct: 5 }, { rubro: 'Bebidas', pct: null }, { rubro: 'Z', pct: 1, obsoleto: true }],
      pedidos: [{ items: [{ rubro: '01 Golosinas' }, { rubro: '01 golosinas' }] }, { items: [{ rubro: '' }] }, {}],
      alias: indexarAlias(ALIAS),
    });
    expect(inv.map(r => [r.rubro, r.productos, r.pcts, r.pedidos])).toEqual([
      ['01 Golosinas', 0, 1, 1], ['Bebidas', 1, 0, 0], ['Golosinas', 2, 1, 0],
    ]);
    expect(inv[0].alias).toEqual({ clave: 'golosinas', rubro: 'Golosinas' });
    expect(inventarioRubros()).toEqual([]);
  });
});

describe('AC-RUB-3 unificar', () => {
  it('clave base sin numeros ni signos', () => {
    expect(claveBaseRubro('01 Golosinas')).toBe('golosinas');
    expect(claveBaseRubro('1-GOLOSINAS.')).toBe('golosinas');
  });

  it('sugiere unificar en el nombre sin numeros', () => {
    expect(sugerirUnificaciones([{ rubro: '01 Golosinas', productos: 9 }, { rubro: 'Golosinas', productos: 1 }, { rubro: '1-GOLOSINAS' }, { rubro: 'Bebidas' }, 'golosinas']))
      .toEqual([{ desde: '01 Golosinas', hasta: 'Golosinas' }, { desde: '1-GOLOSINAS', hasta: 'Golosinas' }]);
  });

  it('si todos tienen numero, el destino es el de mas productos', () => {
    expect(sugerirUnificaciones([{ rubro: '01 Bebidas', productos: 1 }, { rubro: '2 Bebidas', productos: 5 }]))
      .toEqual([{ desde: '01 Bebidas', hasta: '2 Bebidas' }]);
    expect(sugerirUnificaciones()).toEqual([]);
  });

  it('valida antes de unificar', () => {
    expect(validarUnificacion('', 'B').ok).toBe(false);
    expect(validarUnificacion('A', 'A').ok).toBe(false);
    expect(validarUnificacion('01 Golosinas', 'Golosinas')).toEqual({ ok: true, desde: '01 Golosinas', hasta: 'Golosinas', mismaClave: false });
    expect(validarUnificacion('golosinas', 'Golosinas').mismaClave).toBe(true);
  });
});

describe('AC-RUB-4 sugerencia en el aviso c1', () => {
  it('propone el rubro con % de la misma clave base', () => {
    expect(sugerenciaParaSinPct('01 Golosinas', ['Bebidas', 'Golosinas'])).toBe('Golosinas');
    expect(sugerenciaParaSinPct('Golosinas', ['Golosinas'])).toBeNull();
    expect(sugerenciaParaSinPct('', ['Golosinas'])).toBeNull();
    expect(sugerenciaParaSinPct('Lacteos', null)).toBeNull();
  });
});

describe('AC-RUB-5 orden de rubros', () => {
  it('mapa desde objeto o lista', () => {
    expect(mapaOrdenRubros({ Golosinas: 2, x: 0 }).get('golosinas')).toBe(2);
    expect(mapaOrdenRubros([{ clave: 'Bebidas', orden: 1 }]).get('bebidas')).toBe(1);
    expect(mapaOrdenRubros(null).size).toBe(0);
  });

  it('con puesto primero, despues alfabetico', () => {
    const cmp = compararRubros({ golosinas: 1, bebidas: 2 });
    expect(['Almacen', 'Bebidas', 'Golosinas', 'Zeta'].sort(cmp)).toEqual(['Golosinas', 'Bebidas', 'Almacen', 'Zeta']);
    expect(rubrosOrdenados([{ categoria: 'B' }, { categoria: 'A' }], new Map([['b', 1]]))).toEqual(['B', 'A']);
  });

  it('mover un rubro arriba o abajo y numerar', () => {
    expect(moverRubro(['A', 'B', 'C'], 'C', -1)).toEqual({ lista: ['A', 'C', 'B'], orden: [{ clave: 'a', orden: 1 }, { clave: 'c', orden: 2 }, { clave: 'b', orden: 3 }] });
    expect(moverRubro(['A', 'B'], 'A', -1).lista).toEqual(['A', 'B']);
    expect(moverRubro(null, 'A', 1).lista).toEqual([]);
  });

  it('el catalogo PDF sigue el orden de rubros', () => {
    const prods = [{ id: 1, nombre: 'Agua', categoria: 'Bebidas' }, { id: 2, nombre: 'Chicle', categoria: 'Golosinas' }];
    expect(armarCatalogo(prods, []).map(i => i.id)).toEqual([1, 2]);
    expect(armarCatalogo(prods, [], { ordenRubros: { golosinas: 1 } }).map(i => i.id)).toEqual([2, 1]);
    expect(ordenarProductosCatalogo(prods, [], { ordenRubros: { golosinas: 1 } }).map(p => p.id)).toEqual([2, 1]);
  });
});
