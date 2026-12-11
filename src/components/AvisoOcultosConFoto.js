// src/components/AvisoOcultosConFoto.js — AC-CAT-12. Aviso "¿Querés mostrar estos productos que ya tienen foto?".
// Nunca muestra nada solo: el admin elige cuáles mostrar y cuáles dejar ocultos.
import React, { useState } from 'react';
import './AvisoOcultosConFoto.css';

const AvisoOcultosConFoto = ({ items = [], ocupado = false, onMostrar, onDejar }) => {
  const [elegidos, setElegidos] = useState(() => new Set(items.map((i) => String(i.producto.id))));
  if (!items.length) return null;
  const alternar = (id) => setElegidos((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const todos = elegidos.size === items.length;
  const seleccion = items.filter((i) => elegidos.has(String(i.producto.id)));

  return (
    <div className="aof-fondo" role="dialog" aria-modal="true" aria-labelledby="aof-titulo" data-testid="aviso-ocultos-foto">
      <div className="aof-panel">
        <div className="aof-cab">
          <div className="aof-icono" aria-hidden="true">📸</div>
          <h2 className="aof-titulo" id="aof-titulo">¿Querés mostrar estos productos que ya tienen foto?</h2>
          <div className="aof-sub">{items.length} producto{items.length === 1 ? '' : 's'} estaba{items.length === 1 ? '' : 'n'} oculto{items.length === 1 ? '' : 's'} y ahora tiene{items.length === 1 ? '' : 'n'} foto.</div>
        </div>
        <div className="aof-barra">
          <span>{elegidos.size} de {items.length} elegidos</span>
          <button type="button" onClick={() => setElegidos(todos ? new Set() : new Set(items.map((i) => String(i.producto.id))))}>{todos ? 'Quitar todos' : 'Elegir todos'}</button>
        </div>
        <div className="aof-lista">
          {items.map(({ producto: p, enPdf, enTienda }) => {
            const id = String(p.id);
            const on = elegidos.has(id);
            return (
              <button key={id} type="button" className={`aof-item ${on ? 'on' : ''}`} onClick={() => alternar(id)} aria-pressed={on} data-testid="aviso-ocultos-item" style={{ font: 'inherit' }}>
                <span className="aof-check" aria-hidden="true">{on ? '✓' : ''}</span>
                <img src={p.imagen_url} alt="" loading="lazy" />
                <div className="aof-nombre">{p.nombre}</div>
                <div className="aof-cod">Cód. {p.codigo}</div>
                <div className="aof-chips">
                  {enPdf && <span className="aof-chip">Oculto en PDF</span>}
                  {enTienda && <span className="aof-chip">Oculto en tienda</span>}
                </div>
              </button>
            );
          })}
        </div>
        <div className="aof-nota">Al mostrarlos aparecen en el próximo PDF y en la tienda web.</div>
        <div className="aof-pie">
          <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={() => onDejar(items)} data-testid="aviso-ocultos-dejar">Dejar ocultos</button>
          <button type="button" className="btn btn-primary" disabled={ocupado || !seleccion.length} onClick={() => onMostrar(seleccion, items.filter((i) => !elegidos.has(String(i.producto.id))))} data-testid="aviso-ocultos-mostrar">
            Mostrar {seleccion.length}
          </button>
        </div>
      </div>
    </div>
  );
};

export default AvisoOcultosConFoto;
