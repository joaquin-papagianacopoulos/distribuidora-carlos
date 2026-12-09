// src/components/ClientesDuplicados.js — REQ-IDS (AC-IDS-6). Solo admin, en Configuración → Clientes.
// Muestra (a) clientes con el mismo nombre (sin tildes ni mayúsculas) y (b) pedidos cuyo nombre
// guardado no coincide con el cliente al que apuntan (señal de un id pisado entre dos equipos).
// Un duplicado SIN pedidos ni deudas se puede archivar con el PIN (RPC admin_borrar_cliente, que
// guarda copia en clientes_borrados). Los que tienen pedidos se listan para resolverlos a mano.
// Toda la detección está en src/domain/idsRegistros.js.
import React, { useMemo, useState } from 'react';
import { detectarClientesDuplicados, puedeArchivarDuplicado } from '../domain/idsRegistros';

const fecha = (f) => String(f || '').slice(0, 10).split('-').reverse().join('/');

const ClientesDuplicados = ({ clientes, pedidos, deudas, onArchivar }) => {
  const [abierto, setAbierto] = useState(false);
  const { duplicados, pisados } = useMemo(
    () => detectarClientesDuplicados(clientes, pedidos, deudas),
    [clientes, pedidos, deudas],
  );
  const total = duplicados.length + pisados.length;
  const porId = useMemo(() => new Map((clientes || []).map(c => [String(c.id), c])), [clientes]);

  return (
    <div className="card" style={{ marginBottom: 16, borderColor: total ? 'var(--warning)' : undefined }} data-testid="clientes-duplicados">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        style={{ width: '100%', display: 'flex', justifyContent: 'space-between' }}
        onClick={() => setAbierto(a => !a)}
        aria-expanded={abierto}
      >
        <span style={{ fontWeight: 700 }}>Clientes duplicados o pisados</span>
        <span data-testid="duplicados-contador">{total ? `${duplicados.length} repetidos · ${pisados.length} pedidos a revisar` : 'Sin problemas'}</span>
      </button>

      {abierto && (
        <div style={{ fontSize: 13, marginTop: 8 }}>
          {total === 0 && <div style={{ color: 'var(--success)' }}>No hay clientes repetidos ni pedidos con el cliente cambiado.</div>}

          {duplicados.length > 0 && (
            <>
              <div style={{ fontWeight: 600, margin: '6px 0' }}>Mismo nombre ({duplicados.length})</div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 6 }}>
                El primero de cada grupo es el que tiene más pedidos. Un repetido sin pedidos ni deudas se puede archivar (queda copia en el servidor).
              </div>
              {duplicados.map(g => (
                <div key={g.clave} data-testid={`dup-${g.clave}`} style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}>
                  {g.clientes.map((c, i) => (
                    <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '2px 0' }}>
                      <span>
                        {i === 0 ? <strong>{c.nombre}</strong> : c.nombre}
                        <span style={{ color: 'var(--text3)' }}>
                          {c.direccion ? ` · ${c.direccion}` : ''}{c.codigo ? ` · cód. ${c.codigo}` : ''} · {c.pedidos} pedido(s){c.deudas ? ` · ${c.deudas} deuda(s)` : ''}{c.pendiente ? ' · sin subir' : ''}
                        </span>
                      </span>
                      {i > 0 && puedeArchivarDuplicado(c) && onArchivar && (
                        <button type="button" className="btn btn-danger btn-sm" style={{ width: 'auto' }} onClick={() => onArchivar(porId.get(String(c.id)))}>
                          Archivar
                        </button>
                      )}
                      {i > 0 && !puedeArchivarDuplicado(c) && (
                        <span style={{ fontSize: 12, color: 'var(--text3)' }}>tiene pedidos</span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}

          {pisados.length > 0 && (
            <>
              <div style={{ fontWeight: 600, margin: '10px 0 6px' }}>Pedidos con el cliente cambiado ({pisados.length})</div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 6 }}>
                El pedido se cargó para un cliente, pero hoy ese número de cliente tiene otro nombre: probablemente otro equipo lo pisó. Revisá la ficha del cliente.
              </div>
              {pisados.slice(0, 100).map(p => (
                <div key={`${p.pedidoId}-${p.clienteId}`} data-testid={`pisado-${p.pedidoId}`} style={{ borderTop: '1px solid var(--border)', padding: '4px 0' }}>
                  #{p.pedidoId} · {fecha(p.fecha)} · en el pedido: <strong>{p.nombreEnPedido}</strong> · ficha hoy: <strong>{p.nombreCliente}</strong>
                </div>
              ))}
              {pisados.length > 100 && <div style={{ color: 'var(--text3)' }}>…y {pisados.length - 100} más.</div>}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default ClientesDuplicados;
