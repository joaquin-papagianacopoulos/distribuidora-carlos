// src/domain/remitoComisiones.js — REQ-COM (AC-COM-18). Remito en PDF del cierre
// de UN vendedor, filtrable por día / semana / mes. Lógica pura: sin React, sin
// IndexedDB, sin jsPDF. Lee SOLO los cierres ya congelados (no anulados ni
// rechazados) y filtra por la fecha del pedido, así que sirve igual si el cierre
// original fue mensual y se pide el remito de un solo día.
import { texto, esFechaISO } from './validacion';
import { normalizePedidoFecha } from '../utils/pedidos';
import { aCentavos, deCentavos, modeloDeCierre } from './comisiones';

export const MODOS_REMITO = Object.freeze(['dia', 'semana', 'mes']);
export const ETIQUETA_MODO = Object.freeze({ dia: 'Día', semana: 'Semana', mes: 'Mes' });
// Un cierre anulado o rechazado no cuenta; uno pendiente de confirmar sí (igual que el dashboard).
const ESTADOS_VALIDOS = ['vigente', 'pendiente'];
const MAX_NOMBRE = 80;
const MODO_ASIGNACION = { ficha: 'Ficha', cargador: 'Cargó el pedido', dividir: 'Dividido', otro: 'Asignado', sin_comision: 'Sin comisión' };

const pad2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
const aUTC = (f) => { const [y, m, d] = f.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmtFecha = (f) => String(f || '').slice(0, 10).split('-').reverse().join('/');
const fmtPesos = (n) => `$ ${(Number.isFinite(Number(n)) && typeof n !== 'object' ? Number(n) : 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lista = (v) => (Array.isArray(v) ? v : []);

// Rango [desde, hasta] (ISO) que contiene a `fecha` según el modo. La semana
// va de lunes a domingo. Fecha inválida o modo desconocido => null.
export const rangoRemito = (modo, fecha) => {
  if (!MODOS_REMITO.includes(modo) || !esFechaISO(fecha)) return null;
  const d = aUTC(fecha);
  if (modo === 'dia') return { desde: fecha, hasta: fecha };
  if (modo === 'semana') {
    const atras = (d.getUTCDay() + 6) % 7; // lunes = 0
    const ini = new Date(d.getTime() - atras * 86400000);
    return { desde: iso(ini), hasta: iso(new Date(ini.getTime() + 6 * 86400000)) };
  }
  const ini = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { desde: iso(ini), hasta: iso(fin) };
};

const cierreCuenta = (c) => ESTADOS_VALIDOS.includes(c?.estado);

// Nombres de vendedor que tienen algo cerrado (para el selector), sin repetir.
export const vendedoresConCierre = (cierres) => {
  const vistos = new Map();
  for (const c of lista(cierres)) {
    if (!cierreCuenta(c)) continue;
    for (const v of lista(c.detalle)) {
      const n = texto(v?.vendedor, MAX_NOMBRE);
      if (n && !vistos.has(n.toLowerCase())) vistos.set(n.toLowerCase(), n);
    }
  }
  return [...vistos.values()].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
};

// Arma el remito del vendedor en el rango. Cada fila es un renglón de rubro
// (o el pedido entero si no tiene desglose, p. ej. cierres viejos por cliente).
export const armarRemitoVendedor = (cierres, { vendedor, desde, hasta } = {}) => {
  const nombre = texto(vendedor, MAX_NOMBRE);
  const clave = nombre.toLowerCase();
  const rango = esFechaISO(desde) && esFechaISO(hasta) && desde <= hasta ? { desde, hasta } : null;
  const filas = [];
  const cierresUsados = new Map();
  if (nombre && rango) {
    for (const c of lista(cierres)) {
      if (!cierreCuenta(c)) continue;
      const rubro = modeloDeCierre(c) === 'rubro';
      for (const v of lista(c.detalle)) {
        if (texto(v?.vendedor, MAX_NOMBRE).toLowerCase() !== clave) continue;
        for (const cli of lista(v?.clientes)) {
          for (const p of lista(cli?.pedidos)) {
            const f = normalizePedidoFecha(p?.fecha);
            if (!esFechaISO(f) || f < rango.desde || f > rango.hasta) continue;
            cierresUsados.set(c.id, { id: c.id, desde: c.desde, hasta: c.hasta });
            const modo = typeof p?.asignacion === 'string' && Object.prototype.hasOwnProperty.call(MODO_ASIGNACION, p.asignacion) ? p.asignacion : null;
            const base = {
              fecha: f,
              cliente: texto(cli?.clienteNombre, 120),
              pedidoId: texto(p?.pedidoId, 64),
              ajuste: p?.tipo === 'ajuste',
              asignacion: modo ? `${MODO_ASIGNACION[modo]}${modo === 'dividir' ? ` ${texto(p.division, 10)} %` : ''}` : '-',
              cierreId: String(c.id || ''),
            };
            const desglose = lista(p?.desglose);
            if (rubro && p?.modelo === 'rubro' && desglose.length) {
              for (const d of desglose) {
                filas.push({ ...base, rubro: texto(d?.rubro, 60) || 'Sin rubro', subtotal: d?.subtotal, pct: d?.pct ?? null, comision: d?.comision });
              }
            } else {
              filas.push({ ...base, rubro: '-', subtotal: p?.total, pct: p?.pct ?? null, comision: p?.comision });
            }
          }
        }
      }
    }
  }
  filas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.cliente.localeCompare(b.cliente, 'es', { sensitivity: 'base' }) || a.pedidoId.localeCompare(b.pedidoId));

  // Totales en centavos enteros (misma regla que el resto de comisiones).
  const cents = (v) => aCentavos(v) || 0;
  const pedidos = new Set();
  const clientes = new Map();
  const dias = new Map();
  let vendidoC = 0;
  let comisionC = 0;
  for (const r of filas) {
    if (!r.ajuste) pedidos.add(`${r.cierreId}|${r.pedidoId}`);
    vendidoC += cents(r.subtotal);
    comisionC += cents(r.comision);
    const ck = r.cliente.toLowerCase();
    const cl = clientes.get(ck) || { cliente: r.cliente, pedidos: new Set(), vendidoC: 0, comisionC: 0 };
    if (!r.ajuste) cl.pedidos.add(`${r.cierreId}|${r.pedidoId}`);
    cl.vendidoC += cents(r.subtotal);
    cl.comisionC += cents(r.comision);
    clientes.set(ck, cl);
    const dd = dias.get(r.fecha) || { fecha: r.fecha, pedidos: new Set(), vendidoC: 0, comisionC: 0 };
    if (!r.ajuste) dd.pedidos.add(`${r.cierreId}|${r.pedidoId}`);
    dd.vendidoC += cents(r.subtotal);
    dd.comisionC += cents(r.comision);
    dias.set(r.fecha, dd);
  }
  const salida = (m, k) => [...m.values()].map(x => ({ [k]: x[k], pedidos: x.pedidos.size, totalVendido: deCentavos(x.vendidoC), totalComision: deCentavos(x.comisionC) }));
  return {
    vendedor: nombre,
    desde: rango?.desde || null,
    hasta: rango?.hasta || null,
    filas,
    porCliente: salida(clientes, 'cliente').sort((a, b) => a.cliente.localeCompare(b.cliente, 'es', { sensitivity: 'base' })),
    porDia: salida(dias, 'fecha').sort((a, b) => a.fecha.localeCompare(b.fecha)),
    cierres: [...cierresUsados.values()],
    totales: { pedidos: pedidos.size, clientes: clientes.size, totalVendido: deCentavos(vendidoC), totalComision: deCentavos(comisionC) },
    vacio: filas.length === 0,
  };
};

// Filas (todo string) listas para el generador de PDF.
export const filasPdfRemito = (remito, { emitidoAt = Date.now(), emitidoPor = '' } = {}) => {
  const r = remito || {};
  const rangoTxt = r.desde === r.hasta ? fmtFecha(r.desde) : `${fmtFecha(r.desde)} al ${fmtFecha(r.hasta)}`;
  const emitido = new Date(emitidoAt);
  const emitidoTxt = Number.isNaN(emitido.getTime()) ? '' : ` el ${fmtFecha(iso(emitido))}`;
  const t = r.totales || {};
  const detalle = lista(r.filas).map(f => [
    fmtFecha(f.fecha),
    f.cliente,
    `${f.ajuste ? 'Ajuste ' : ''}#${f.pedidoId}`,
    f.rubro,
    fmtPesos(f.subtotal),
    f.pct === null || f.pct === undefined ? '-' : `${texto(f.pct, 10)} %`,
    f.asignacion,
    fmtPesos(f.comision),
  ].map(String));
  detalle.push(['TOTAL', '', `${t.pedidos ?? 0} pedidos`, '', fmtPesos(t.totalVendido), '', '', fmtPesos(t.totalComision)]);
  const nombreArchivo = String(r.vendedor || 'vendedor').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'vendedor';
  return {
    titulo: `Remito de comisiones - ${texto(r.vendedor, MAX_NOMBRE)}`,
    subtitulo: `Período ${rangoTxt} · Emitido${emitidoTxt}${emitidoPor ? ` por ${texto(emitidoPor, MAX_NOMBRE)}` : ''}`,
    cierres: lista(r.cierres).map(c => `${fmtFecha(c.desde)} al ${fmtFecha(c.hasta)} (Id ${String(c.id || '').slice(0, 8)})`),
    headResumenDia: ['Día', 'Pedidos', 'Total vendido', 'Comisión'],
    resumenDia: lista(r.porDia).map(d => [fmtFecha(d.fecha), String(d.pedidos), fmtPesos(d.totalVendido), fmtPesos(d.totalComision)]),
    headResumenCliente: ['Cliente', 'Pedidos', 'Total vendido', 'Comisión'],
    resumenCliente: lista(r.porCliente).map(c => [c.cliente, String(c.pedidos), fmtPesos(c.totalVendido), fmtPesos(c.totalComision)]),
    headDetalle: ['Fecha', 'Cliente', 'Pedido', 'Rubro', 'Subtotal', '%', 'Asignación', 'Comisión'],
    detalle,
    filename: `remito_comisiones_${nombreArchivo}_${r.desde}${r.desde === r.hasta ? '' : `_a_${r.hasta}`}.pdf`,
  };
};
