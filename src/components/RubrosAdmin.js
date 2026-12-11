// src/components/RubrosAdmin.js — REQ-RUB (AC-RUB-2, 3, 5): pantalla "Rubros" (solo admin, con PIN).
// Lista todos los nombres de rubro (productos, % de comision y pedidos), sugiere unificar los que
// solo difieren por numeracion, unifica "A en B" en el servidor y ordena los rubros del catalogo.
import React, { useEffect, useMemo, useState } from 'react';
import { getComisionesRubro } from '../db';
import { indexarAlias, inventarioRubros, sugerirUnificaciones, validarUnificacion, rubrosOrdenados, moverRubro, mapaOrdenRubros, puedeEliminarRubro } from '../domain/rubrosAlias';
import { bajarAliasRubros, leerAliasRubrosLocal, unificarRubro, bajarOrdenRubros, leerOrdenRubrosLocal, guardarOrdenRubros, bajarRubrosEliminados, leerRubrosEliminadosLocal, eliminarRubro } from '../services/rubrosService';

const RubrosAdmin = ({ productos = [], pedidos = [], onCambio = () => {} }) => {
  const [abierto, setAbierto] = useState(false);
  const [tabla, setTabla] = useState([]);
  const [aliasLista, setAliasLista] = useState(() => leerAliasRubrosLocal());
  const [ordenObj, setOrdenObj] = useState(() => leerOrdenRubrosLocal());
  const [eliminados, setEliminados] = useState(() => leerRubrosEliminadosLocal());
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [ordenLocal, setOrdenLocal] = useState(null); // lista de rubros reordenada sin guardar

  const recargarDatos = async () => {
    try { setTabla((await getComisionesRubro()) || []); } catch (e) { setTabla([]); }
    if (navigator.onLine !== false) {
      const a = await bajarAliasRubros();
      setAliasLista(a.alias || []);
      const o = await bajarOrdenRubros();
      setOrdenObj(o.orden || {});
      const el = await bajarRubrosEliminados();
      setEliminados(el.eliminados || []);
    }
  };

  useEffect(() => { if (abierto) recargarDatos(); }, [abierto]); // eslint-disable-line

  const alias = useMemo(() => indexarAlias(aliasLista), [aliasLista]);
  const inventario = useMemo(() => inventarioRubros({ productos, tablaRubros: tabla, pedidos, alias, eliminados }), [productos, tabla, pedidos, alias, eliminados]);
  const sugerencias = useMemo(() => sugerirUnificaciones(inventario.filter(r => !r.alias)), [inventario]);
  const ordenados = useMemo(() => ordenLocal || rubrosOrdenados(productos, mapaOrdenRubros(ordenObj)), [ordenLocal, productos, ordenObj]);

  const unificar = async () => {
    const v = validarUnificacion(desde, hasta);
    if (!v.ok) { setMsg(v.error); return; }
    const p = pin;
    setPin('');
    setOcupado(true);
    setMsg('');
    try {
      const r = await unificarRubro(p, v.desde, v.hasta);
      setMsg(r.mensaje || (r.ok ? 'Listo.' : 'No se pudo unificar.'));
      if (r.ok) {
        setDesde(''); setHasta('');
        await recargarDatos();
        onCambio();
      }
    } finally { setOcupado(false); }
  };

  const eliminar = async (r) => {
    if (!puedeEliminarRubro(r)) return;
    if (typeof window !== 'undefined' && window.confirm && !window.confirm(`¿Eliminar el rubro "${r.rubro}"? Sale de la lista; no se borran productos ni comisiones.`)) return;
    const p = pin;
    setPin('');
    setOcupado(true);
    setMsg('');
    try {
      const res = await eliminarRubro(p, r.rubro);
      setMsg(res.mensaje || (res.ok ? 'Listo.' : 'No se pudo eliminar el rubro.'));
      if (res.ok) { setEliminados(leerRubrosEliminadosLocal()); onCambio(); }
    } finally { setOcupado(false); }
  };

  const mover = (rubro, dir) => setOrdenLocal(moverRubro(ordenados, rubro, dir).lista);

  const guardarOrden = async () => {
    const p = pin;
    setPin('');
    setOcupado(true);
    setMsg('');
    try {
      const { orden } = moverRubro(ordenados, '', 0);
      const r = await guardarOrdenRubros(p, orden);
      setMsg(r.ok ? 'Orden de rubros guardado: el catálogo PDF lo usa.' : (r.mensaje || 'No se pudo guardar el orden.'));
      if (r.ok) { setOrdenObj(Object.fromEntries(orden.map(x => [x.clave, x.orden]))); setOrdenLocal(null); }
    } finally { setOcupado(false); }
  };

  return (
    <div className="card" style={{ marginBottom: 16 }} data-testid="rubros-admin">
      <button
        className="btn btn-ghost btn-sm"
        style={{ width: '100%', display: 'flex', justifyContent: 'space-between' }}
        onClick={() => setAbierto(a => !a)}
        data-testid="rubros-admin-abrir"
      >
        <span style={{ fontWeight: 700 }}>Rubros: unificar nombres y ordenar</span>
        <span>{abierto ? '▲' : '▼'}</span>
      </button>
      {abierto && (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          <div style={{ color: 'var(--text3)', marginBottom: 10, lineHeight: 1.5 }}>
            Unificar "A en B" renombra los productos de A, copia sus % de comisión a B (sin pisar los que B ya tiene)
            y hace que los pedidos viejos con A comisionen con el % de B. No borra nada. El tacho saca de la lista un rubro sin productos (escribí tu PIN antes).
          </div>

          {sugerencias.length > 0 && (
            <div style={{ marginBottom: 12 }} data-testid="rubros-sugerencias">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Parecen el mismo rubro</div>
              {sugerencias.map(s => (
                <div key={`${s.desde}>${s.hasta}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0' }}>
                  <span>"{s.desde}" → "{s.hasta}"</span>
                  <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} onClick={() => { setDesde(s.desde); setHasta(s.hasta); }}>Elegir</button>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
            <select className="input" style={{ maxWidth: 200 }} value={desde} onChange={e => setDesde(e.target.value)} aria-label="Rubro viejo" data-testid="rubros-desde">
              <option value="">Rubro viejo…</option>
              {inventario.map(r => <option key={r.clave} value={r.rubro}>{r.rubro}</option>)}
            </select>
            <span>en</span>
            <input className="input" style={{ maxWidth: 200 }} list="rubros-destino" value={hasta} onChange={e => setHasta(e.target.value)} placeholder="Rubro que queda" aria-label="Rubro que queda" data-testid="rubros-hasta" />
            <datalist id="rubros-destino">
              {inventario.filter(r => !r.alias).map(r => <option key={r.clave} value={r.rubro} />)}
            </datalist>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
            <input className="input" type="password" inputMode="numeric" autoComplete="off" placeholder="Tu PIN de admin" style={{ maxWidth: 170 }}
              value={pin} onChange={e => setPin(e.target.value)} data-testid="rubros-pin" />
            <button className="btn btn-primary btn-sm" style={{ width: 'auto' }} disabled={ocupado || !desde || !hasta} onClick={unificar} data-testid="rubros-unificar">
              Unificar
            </button>
          </div>
          {msg && <div role="status" style={{ marginBottom: 10 }} data-testid="rubros-msg">{msg}</div>}

          <div style={{ fontWeight: 600, marginBottom: 4 }}>Todos los nombres de rubro</div>
          <ul style={{ margin: '0 0 12px', paddingLeft: 0, listStyle: 'none', maxHeight: 260, overflowY: 'auto' }} data-testid="rubros-inventario">
            {inventario.map(r => (
              <li key={r.clave} style={{ padding: '3px 0', borderBottom: '1px solid var(--border, #eee)' }}>
                <strong>{r.rubro}</strong>
                <span style={{ color: 'var(--text3)' }}> · {r.productos} prod. · {r.pcts} % · {r.pedidos} pedidos</span>
                {r.alias && <span style={{ color: 'var(--accent)' }}> · ya unificado en "{r.alias.rubro}"</span>}
                <button
                  className="btn btn-ghost btn-sm"
                  style={{ width: 'auto', padding: '0 6px', marginLeft: 6, opacity: puedeEliminarRubro(r) ? 1 : 0.35 }}
                  disabled={ocupado || !puedeEliminarRubro(r)}
                  onClick={() => eliminar(r)}
                  aria-label={`Eliminar ${r.rubro}`}
                  title={puedeEliminarRubro(r) ? 'Eliminar rubro (pide tu PIN de admin)' : 'Tiene productos: pasalos a otro rubro con Unificar para poder eliminarlo'}
                  data-testid={`rubros-eliminar-${r.clave}`}
                >🗑️</button>
              </li>
            ))}
          </ul>

          <div style={{ fontWeight: 600, marginBottom: 4 }}>Orden de los rubros en el catálogo PDF</div>
          <ol style={{ margin: '0 0 8px', paddingLeft: 22, maxHeight: 260, overflowY: 'auto' }} data-testid="rubros-orden">
            {ordenados.map((r, i) => (
              <li key={r} style={{ padding: '2px 0' }}>
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  {r}
                  <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '0 6px' }} disabled={i === 0} onClick={() => mover(r, -1)} aria-label={`Subir ${r}`}>↑</button>
                  <button className="btn btn-ghost btn-sm" style={{ width: 'auto', padding: '0 6px' }} disabled={i === ordenados.length - 1} onClick={() => mover(r, 1)} aria-label={`Bajar ${r}`}>↓</button>
                </span>
              </li>
            ))}
          </ol>
          <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} disabled={ocupado || !ordenados.length} onClick={guardarOrden} data-testid="rubros-guardar-orden">
            Guardar orden (con tu PIN)
          </button>
        </div>
      )}
    </div>
  );
};

export default RubrosAdmin;
