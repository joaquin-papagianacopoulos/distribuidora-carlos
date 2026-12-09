// src/pages/Configuracion.js
import React, { useEffect, useState, useRef } from 'react';
import { useApp } from '../hooks/useAppContext';
import {
  addProductoLocal, updateProducto, deleteProducto,
  addCliente,
  getProductos,
  updateCliente, putProveedor,
} from '../db';
import ClienteForm from '../components/ClienteForm';
import LinksTienda from '../components/LinksTienda';
import ConfigTienda from '../components/ConfigTienda';
import { subirImagenTienda } from '../services/tiendaConfigService';
import ProductoForm from '../components/ProductoForm';
import ProveedorForm from '../components/ProveedorForm';
import ComisionRubroGrid from '../components/ComisionRubroGrid';
import CambiosPrecio from './CambiosPrecio';
import { listarRubros } from '../domain/rubros';
import { conservarCostosDesconocidos } from '../domain/productos';
import { productosConPrecioSospechoso } from '../domain/precioCosto';
import { listarMarcas, marcaParaGuardar } from '../domain/marcas';
import { ajustarStock, syncStock } from '../services/stockService';
import { puedeBorrarProveedor } from '../domain/proveedores';
import { nuevoId } from '../domain/validacion';
import { resumenCliente } from '../domain/clientes';
import { ordenZonaTrasCambioZona } from '../domain/zonas';
import { stockDe } from '../domain/stock';
import { planificarImportacion, resumirEntradas, textoResumen, avisoColumnasExcluidas } from '../domain/plantillas';
import { descargarPlantilla, descargarExportProductos, descargarBlob } from '../services/plantillaExcel';
import { guardarPlanillaProductos, bajarUltimaPlanillaProductos } from '../services/planillaProductosService';
import { textoUltimaPlanilla, nombreSeguroDescarga } from '../domain/planillaProductos';
import { leerFilasArchivo } from '../services/lectorPlanillas';
import { ACCEPT_IMPORT, rechazosVisibles } from '../domain/importacion';
import { COLUMNAS_PLANTILLA } from '../domain/plantillas';
import { syncProductos, buscarImagenesFaltantes, downloadMaestros } from '../sync/syncService';
import { borrarClienteAdmin } from '../services/clientesAdminService';
import ClientesDuplicados from '../components/ClientesDuplicados';
import RubrosAdmin from '../components/RubrosAdmin';
import { ordenDesdeImportacion, estadoCatalogo, MODOS_ORDEN_PLANILLA, ETIQUETA_ORDEN_PLANILLA, fechaHoraCorta } from '../domain/planillaOrden';
import { subirOrdenPlanilla, guardarOrdenPlanillaLocal, bajarOrdenPlanilla, leerOrdenPlanillaLocal } from '../services/planillaOrdenService';
import { guardarVendedorAdmin, darDeBajaVendedorAdmin } from '../services/vendedoresService';
import { filtrarActivos, vendedoresParaSelector, MSG_BAJA_SIN_CONEXION } from '../domain/vendedores';
import { supabase } from '../lib/supabase';
import {
  sondearMigracion007, subirProductosConPin, borrarProductoAdmin, contarProductosPendientes,
} from '../services/productosAdminService';
import { isImageSearchConfigured } from '../services/imageSearch';
import { normalize } from '../utils/fuzzy';
import { detectarMarca } from '../utils/brands';
const TABS = ['productos', 'clientes', 'proveedores', 'vendedores', 'tienda'];


// REQ-PLA (iteracion 2): la lectura del archivo (CSV/XLSX, limites, Worker,
// codificacion, delimitador, fechas) esta en services/lectorPlanillas.js.
// En un CSV, una fila con celdas de mas se rechaza (BUG-PLA-02) y una fecha
// con año de 2 digitos se lee D/M/AA; en un XLSX las fechas ya llegan ISO.
const opcionesPlan = (origen) => (origen === 'csv'
  ? { celdasDeMas: true, fechaCorta: 'dmy' }
  : { celdasDeMas: false, fechaCorta: 'mdy' });

// REQ-PLA / AC-PROD-5: la decision (crear / actualizar / rechazar) la toma el
// dominio (planificarImportacion); aca solo se ejecuta el plan.
const importarProductos = async (rows, { proveedores, usuario, origen }) => {
  const existentesProd = await getProductos();
  const plan = planificarImportacion(rows, 'productos', { existentes: existentesProd, proveedores, ...opcionesPlan(origen) });
  if (!plan.ok) return { tipo: 'error', msg: plan.error };
  // Archivos viejos (nombre/precio/...) suben solo columnas basicas; la
  // plantilla nueva marca extrasDirty como el formulario (AC-PROD-5 / AC-PLA-3).
  const extras = plan.modo === 'plantilla' ? { extrasDirty: true } : {};
  const entradas = [];
  // AC-PLX-1: fila del Excel -> producto, para recordar el orden de la planilla.
  const filasOrden = [];
  // AC-VTA-1: marcas existentes + las que va creando este archivo (dedupe AC-COMR-4).
  const marcas = listarMarcas(existentesProd);
  const marcaDe = (p, previa) => {
    const m = marcaParaGuardar({ marcaForm: p.marca, marcaExistente: previa, nombre: p.nombre, marcas, detectar: detectarMarca });
    if (m && !marcas.includes(m)) marcas.push(m);
    return m;
  };
  for (const e of plan.entradas) {
    let id;
    try {
      if (e.accion === 'crear') {
        const p = e.valor.producto;
        id = await addProductoLocal({ ...p, marca: marcaDe(p, ''), ...extras }, { usuario });
        filasOrden.push({ fila: e.fila, id });
      } else if (e.accion === 'actualizar') {
        const p = e.valor.producto;
        filasOrden.push({ fila: e.fila, id: e.existente.id });
        // S-012-01: un costo que este dispositivo no conoce no se pisa con el 0 por defecto.
        await updateProducto({ ...e.existente, ...conservarCostosDesconocidos(e.existente, p), marca: marcaDe(p, e.existente.marca), ...extras }, { usuario });
      }
    } catch (err) {
      entradas.push({ ...e, accion: 'rechazar', errores: [`No se pudo guardar: ${err?.message || String(err)}`] });
      continue;
    }
    // C9 (AC-PLA-3 / AC-PROD-3): el producto ya quedo creado. Si falla el
    // movimiento de stock inicial, la fila NO es un rechazo: se informa como
    // "creado SIN stock inicial" para que el usuario lo cargue con un Ajuste
    // (ledger). Nunca se escribe un numero de stock (regla dura 4).
    if (e.accion === 'crear' && e.valor.stock) {
      try {
        await ajustarStock(id, e.valor.stock, { usuario, inicial: true });
      } catch (err) {
        entradas.push({ ...e, stockFallido: true, errores: [`Stock inicial no cargado: ${err?.message || String(err)}`] });
        continue;
      }
    }
    entradas.push(e);
  }
  const resumen = resumirEntradas(entradas, { excluidas: plan.excluidas });
  // AC-PVC-2: avisos por fila (p. ej. precio igual al costo), no bloquean.
  const avisos = entradas.filter(e => e.avisos && e.avisos.length && e.accion !== 'rechazar').map(e => ({ fila: e.fila, texto: e.avisos.join('; ') }));
  return { tipo: 'success', msg: textoResumen(resumen), resumen, avisos, orden: ordenDesdeImportacion(filasOrden) };
};

// AC-PLA-4: mismas altas/ediciones que ClienteForm (extrasDirty => AC-CLI-5).
const importarClientes = async (rows, { existentes, vendedores, origen }) => {
  const plan = planificarImportacion(rows, 'clientes', { existentes, vendedores, ...opcionesPlan(origen) });
  if (!plan.ok) return { tipo: 'error', msg: plan.error };
  const entradas = [];
  for (const e of plan.entradas) {
    try {
      if (e.accion === 'crear') await addCliente({ ...e.valor, boletaContraBoleta: false, extrasDirty: true });
      else if (e.accion === 'actualizar') await updateCliente({ ...e.existente, ...e.valor, ordenZona: ordenZonaTrasCambioZona(e.existente, { ...e.existente, ...e.valor }), extrasDirty: true });
      entradas.push(e);
    } catch (err) {
      entradas.push({ ...e, accion: 'rechazar', errores: [`No se pudo guardar: ${err?.message || String(err)}`] });
    }
  }
  // AC-PLA-4: si el archivo traia "Comisión", el resumen lo avisa.
  const resumen = resumirEntradas(entradas, { excluidas: plan.excluidas });
  return { tipo: 'success', msg: textoResumen(resumen), resumen };
};

// AC-PLA-5: resumen con lista de rechazos (fila + motivo).
const ResultadoImport = ({ r, testId }) => {
  if (!r) return null;
  const ok = r.tipo === 'success';
  return (
    <div data-testid={testId} style={{
      marginTop: 10, padding: '10px 12px', borderRadius: 8, fontSize: 13,
      background: ok ? 'rgba(46,204,113,0.1)' : 'rgba(231,76,60,0.1)',
      color: ok ? 'var(--success)' : 'var(--danger)',
      border: `1px solid ${ok ? 'var(--success)' : 'var(--danger)'}`,
    }}>
      <div>{r.msg}</div>
      {r.resumen && (
        <div data-testid={`${testId}-resumen`} style={{ marginTop: 6, color: 'var(--text2)' }}>
          Creados: {r.resumen.creados} · Actualizados: {r.resumen.actualizados} · Rechazados: {r.resumen.rechazados}
          {r.resumen.stockIgnorado > 0 && ` · Stock ignorado en ${r.resumen.stockIgnorado} producto(s) existente(s)`}
        </div>
      )}
      {r.avisos?.length > 0 && (
        <ul data-testid={`${testId}-avisos`} style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--text2)' }}>
          {r.avisos.map(x => <li key={x.fila}>Fila {x.fila}: {x.texto}</li>)}
        </ul>
      )}
      {r.resumen?.stockFallido?.length > 0 && (
        <ul data-testid={`${testId}-stock-fallido`} style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--danger)' }}>
          {r.resumen.stockFallido.map(x => <li key={x.fila}>Fila {x.fila}: creado SIN stock inicial ({x.motivo})</li>)}
        </ul>
      )}
      {r.resumen?.columnasExcluidas?.length > 0 && (
        <div data-testid={`${testId}-excluidas`} style={{ marginTop: 6, color: 'var(--text2)' }}>
          {avisoColumnasExcluidas(r.resumen.columnasExcluidas)}
        </div>
      )}
      {r.resumen?.rechazos?.length > 0 && (() => {
        // S-PLA-01: se listan los primeros rechazos, no miles de <li>.
        const { visibles, ocultos } = rechazosVisibles(r.resumen.rechazos);
        return (
          <ul data-testid={`${testId}-rechazos`} style={{ margin: '6px 0 0', paddingLeft: 18, maxHeight: 200, overflowY: 'auto', color: 'var(--danger)' }}>
            {visibles.map(x => <li key={x.fila}>Fila {x.fila}: {x.motivo}</li>)}
            {ocultos > 0 && <li key="ocultos">... y {ocultos} rechazo(s) más.</li>}
          </ul>
        );
      })()}
    </div>
  );
};


const Configuracion = () => {
  const { productos, clientes, vendedores, vendedorActual, seleccionarVendedor, recargar, proveedores = [], proveedoresTodos = null, ingresos = [], stockMap, online = true, pedidos = [], deudas = [], versionCatalogo = null } = useApp();
  const isAdmin = Number(vendedorActual?.permiso || 2) === 1;
  const [tab, setTab] = useState('productos');
  const [showForm, setShowForm] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [form, setForm] = useState({});
  const [resultadoCSV, setResultadoCSV] = useState(null);
  const [cargandoCSV, setCargandoCSV] = useState(false);
  const [progresoImagenes, setProgresoImagenes] = useState(null);
  const [buscar, setBuscar] = useState('');
  const [borrandoId, setBorrandoId] = useState(null);
  // REQ-VEN: baja de vendedor pendiente de confirmar con el PIN del admin.
  // El PIN vive solo en este estado y se limpia antes de llamar al servidor.
  const [bajaItem, setBajaItem] = useState(null);
  const [bajaPin, setBajaPin] = useState('');
  // S-VTA-01: PIN para subir productos / borrar un producto (migracion 007). Nunca se guarda.
  const [prodPin, setProdPin] = useState('');
  // AC-PLX-4: PIN opcional para subir a la nube apenas termina la importacion (no se guarda).
  const [importPin, setImportPin] = useState('');
  // AC-PLX-2: orden de la planilla que se baja.
  const [ordenExport, setOrdenExport] = useState('planilla');
  const [prodPendientes, setProdPendientes] = useState(0);
  const [prodMsg, setProdMsg] = useState('');
  const [verCambiosPrecio, setVerCambiosPrecio] = useState(false);
  const [subiendoProd, setSubiendoProd] = useState(false);
  const [borrarClienteItem, setBorrarClienteItem] = useState(null);
  const [borrarClientePin, setBorrarClientePin] = useState('');
  const [borrarProdItem, setBorrarProdItem] = useState(null);
  const [borrarProdPin, setBorrarProdPin] = useState('');
  // REQ-COMR (AC-COMR-6): grilla Rubro -> % del vendedor elegido (solo admin).
  const [rubroVendedor, setRubroVendedor] = useState(null);
  // La ventana de % por rubro se cierra con Escape.
  useEffect(() => {
    if (!rubroVendedor) return undefined;
    const alTeclear = (e) => { if (e.key === 'Escape') setRubroVendedor(null); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [rubroVendedor]);
  const csvRef = useRef(null);
  // REQ-PLA
  const [resultadoClientes, setResultadoClientes] = useState(null);
  const [cargandoClientes, setCargandoClientes] = useState(false);
  const [descargando, setDescargando] = useState(null);
  const [exportProductosMsg, setExportProductosMsg] = useState('');
  // AC-XLS-2: Excel de productos guardado en la app. El PIN vive solo en este estado y se limpia al usarlo.
  const [planillaPin, setPlanillaPin] = useState('');
  const [planillaArchivo, setPlanillaArchivo] = useState(null); // último archivo importado en este equipo
  const [planillaMsg, setPlanillaMsg] = useState('');
  const [planillaOcupada, setPlanillaOcupada] = useState(false);
  const clientesRef = useRef(null);

  if (!isAdmin) {
    return (
      <div className="page">
        <h1 className="page-title">Configuración</h1>
        <div className="empty-state">
          <div className="empty-icon">{'\u26D4'}</div>
          <div className="empty-text">No tenés permisos para acceder a Configuración</div>
        </div>
      </div>
    );
  }

  // El formulario de producto se abre arriba de todo (reemplaza la lista): se vuelve al inicio.
  const irArriba = () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* jsdom */ } };

  // AC-CLI2-3: el formulario de clientes/proveedores queda abajo de la lista: al abrirlo
  // (lapiz o alta) se lleva la pantalla directo al formulario.
  const formRef = useRef(null);
  useEffect(() => {
    if (!showForm || (tab !== 'clientes' && tab !== 'proveedores')) return;
    try { formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* jsdom */ }
  }, [showForm, editItem, tab]);

  const openAdd = () => {
    setEditItem(null);
    setForm(tab === 'vendedores' ? { permiso: 2 } : {});
    setShowForm(true);
    if (tab === 'productos') irArriba();
  };

  const openEdit = (item) => {
    setEditItem(item);
    // S-COM-13: el PIN nunca se precarga (no esta en el dispositivo).
    setForm({ ...item, permiso: Number(item?.permiso || 2), pin: '', clearPin: false, adminPin: '' });
    setShowForm(true);
    if (tab === 'productos') irArriba();
  };

  const cerrarForm = () => { setShowForm(false); setForm({}); setEditItem(null); };
  const usuarioActual = vendedorActual?.nombre || '';
  // AC-HPR-1: quien hace el cambio de precio queda en el historial.
  const usuarioCambio = { id: vendedorActual?.remoteId ?? vendedorActual?.id ?? null, nombre: usuarioActual };

  // REQ-CLI: alta/edicion con validacion de dominio (ClienteForm ya valido).
  const guardarCliente = async (data) => {
    // extrasDirty: solo los clientes editados ACA suben los campos nuevos
    // (codigo, CUIT, etc.). Otros guardados (p. ej. Orden de entrega) suben
    // solo lo basico y no pisan con NULL lo que cargo el admin (revisor, bloqueante 1).
    if (editItem) await updateCliente({ ...editItem, ...data, ordenZona: ordenZonaTrasCambioZona(editItem, { ...editItem, ...data }), extrasDirty: true });
    else await addCliente({ ...data, extrasDirty: true });
    await recargar();
    cerrarForm();
  };

  // REQ-PROD: el stock no se guarda en el producto; se registra como movimiento.
  // REQ-FOT: con el PIN del formulario se sube a Supabase en el momento (la tienda lee de ahí).
  const guardarProducto = async (data, stock, stockMostrado, { pin = '' } = {}) => {
    try {
      if (editItem) {
        await updateProducto({ ...editItem, ...conservarCostosDesconocidos(editItem, data), marca: marcaParaGuardar({ marcaForm: data.marca, marcaExistente: editItem.marca, nombre: data.nombre, marcas: listarMarcas(productos), detectar: detectarMarca }), extrasDirty: true }, { usuario: usuarioCambio });
        if (stock !== null && stock !== undefined) await ajustarStock(editItem.id, stock, { usuario: usuarioActual, base: stockMostrado });
      } else {
        const id = await addProductoLocal({ ...data, unidad: 'unidad', marca: marcaParaGuardar({ marcaForm: data.marca, nombre: data.nombre, marcas: listarMarcas(productos), detectar: detectarMarca }), extrasDirty: true }, { usuario: usuarioCambio });
        if (stock) await ajustarStock(id, stock, { usuario: usuarioActual, inicial: true });
      }
    } catch (e) {
      alert('No se pudo guardar el producto:\n' + (e?.message || String(e)));
      return;
    }
    await recargar();
    cerrarForm();
    if (pin && navigator.onLine) {
      const r = await subirProductosConPin(pin);
      setProdMsg(r.ok
        ? `Producto guardado y subido: ya se ve en la tienda (recargala si la tenías abierta).${r.avisoMigracion ? ` ${r.avisoMigracion}` : ''}`
        : `Producto guardado en este dispositivo, pero no se pudo subir: ${r.mensaje || 'probá con "Subir productos".'}`);
      await recargar();
    } else {
      setProdMsg('Producto guardado en este dispositivo. Para que el cambio se vea en la tienda, subilo con tu PIN en "Subir productos".');
    }
    await refrescarPendientesProd();
  };

  // REQ-PROV
  const guardarProveedor = async (data) => {
    await putProveedor({ ...(editItem || {}), id: editItem?.id || nuevoId(), ...data });
    await recargar();
    cerrarForm();
  };

  const handleSave = async () => {
    if (tab === 'vendedores') {
      // S-COM-13: alta/edicion SOLO por la RPC admin_guardar_vendedor (002),
      // autorizada con el PIN del admin. Nunca se manda ni se guarda "pin" en
      // texto plano; el PIN nuevo y el del admin viven solo en este formulario
      // y se borran del estado antes de llamar al servidor.
      const adminPin = form.adminPin;
      const formSinSecretos = { ...form, pin: '', adminPin: '' };
      setForm(formSinSecretos);
      const r = await guardarVendedorAdmin({
        admin: vendedorActual,
        adminPin,
        form,
        previo: editItem,
        vendedores,
        online: navigator.onLine,
      });
      if (!r.ok) {
        alert('No se pudo guardar el vendedor:\n' + r.mensaje);
        return;
      }
    }
    await recargar();
    setShowForm(false);
    setForm({});
    setEditItem(null);
  };

  // Borra el producto en Supabase y recien despues en este dispositivo.
  // Antes solo se borraba local: en la siguiente sincronizacion
  // downloadMaestros lo volvia a bajar de Supabase y el producto "revivia".
  const borrarProductoRemoto = async (id) => {
    const { error } = await supabase.from('productos').delete().eq('id', id);
    if (error) throw error;
    // Si RLS no permite borrar, Supabase no devuelve error: simplemente no
    // borra nada. Por eso se verifica que la fila ya no exista.
    const { data, error: errCheck } = await supabase.from('productos').select('id').eq('id', id);
    if (errCheck) throw errCheck;
    if (data && data.length > 0) {
      throw new Error('Supabase no permitio borrar el producto (revisar las politicas RLS de la tabla productos).');
    }
  };

  // REQ-VEN (AC-VEN-1..5): baja logica por RPC con el PIN del admin.
  // Antes se borraba solo de IndexedDB y el pull lo volvia a bajar.
  const confirmarBajaVendedor = async () => {
    const item = bajaItem;
    if (!item) return;
    const adminPin = bajaPin;
    setBajaPin('');
    setBorrandoId(item.id);
    let r;
    try {
      r = await darDeBajaVendedorAdmin({
        admin: vendedorActual,
        adminPin,
        vendedor: item,
        vendedores,
        online: navigator.onLine,
      });
    } finally {
      setBorrandoId(null);
    }
    if (!r.ok) {
      alert('No se pudo dar de baja al vendedor:\n' + r.mensaje);
      return;
    }
    setBajaItem(null);
    // AC-VEN-4: si era la sesion abierta en este dispositivo, se cierra.
    const eraSesion = vendedorActual && (vendedorActual.id === item.id
      || (item.remoteId != null && String(vendedorActual.remoteId) === String(item.remoteId)));
    if (eraSesion) seleccionarVendedor(null);
    await recargar();
  };

  const refrescarPendientesProd = async () => {
    try { setProdPendientes(await contarProductosPendientes()); } catch { /* sin db */ }
  };
  React.useEffect(() => { if (tab === 'productos') refrescarPendientesProd(); }, [tab, productos]); // eslint-disable-line

  const subirProductos = async () => {
    const pin = prodPin;
    setProdPin('');
    setSubiendoProd(true);
    setProdMsg('');
    try {
      const r = await subirProductosConPin(pin);
      if (!r.ok) setProdMsg(r.mensaje || 'No se pudieron subir los productos.');
      else {
        const rech = r.rechazados?.length || 0;
        const base = rech ? `Se subieron ${r.subidos || 0}; el servidor rechazó ${rech} (quedan marcados).` : 'Productos subidos.';
        setProdMsg(r.avisoMigracion ? `${base} ${r.avisoMigracion}` : base);
      }
      await recargar();
      await refrescarPendientesProd();
    } finally {
      setSubiendoProd(false);
    }
  };

  // AC-SEG2-1: el borrado de un cliente va por RPC con el PIN del admin (migracion 023).
  const confirmarBorrarCliente = async () => {
    const item = borrarClienteItem;
    if (!item) return;
    const pin = borrarClientePin;
    setBorrarClientePin('');
    setBorrandoId(item.id);
    let r;
    try {
      r = await borrarClienteAdmin({ pin, cliente: item });
    } finally {
      setBorrandoId(null);
    }
    if (!r.ok) {
      alert('No se pudo borrar el cliente:\n' + (r.mensaje || ''));
      return;
    }
    setBorrarClienteItem(null);
    await recargar();
  };

  const confirmarBorrarProducto = async () => {
    const item = borrarProdItem;
    if (!item) return;
    const pin = borrarProdPin;
    setBorrarProdPin('');
    setBorrandoId(item.id);
    let r;
    try {
      r = await borrarProductoAdmin({ pin, producto: item });
    } finally {
      setBorrandoId(null);
    }
    if (!r.ok) {
      alert('No se pudo borrar el producto:\n' + (r.mensaje || ''));
      return;
    }
    setBorrarProdItem(null);
    await recargar();
  };

  const handleDelete = async (item) => {
    if (tab === 'vendedores') {
      // Requiere conexion: sin servidor no se toca nada (AC-VEN-1).
      if (!navigator.onLine) {
        alert(MSG_BAJA_SIN_CONEXION);
        return;
      }
      setBajaPin('');
      setBajaItem(item);
      return;
    }
    if (!window.confirm(`¿Eliminar "${item.nombre}"?`)) return;
    if (tab === 'productos') {
      if (!navigator.onLine) {
        alert('Para borrar un producto tenés que tener internet. Si no, vuelve a aparecer al sincronizar.');
        return;
      }
      // S-VTA-01: con la 007 el borrado va por RPC con PIN de admin.
      const sonda = await sondearMigracion007();
      if (!sonda.faltaMigracion) {
        setBorrarProdPin('');
        setBorrarProdItem(item);
        return;
      }
      setBorrandoId(item.id);
      try {
        await borrarProductoRemoto(item.id);
        await deleteProducto(item.id);
      } catch (e) {
        alert('No se pudo borrar el producto:\n' + (e?.message || String(e)));
        return;
      } finally {
        setBorrandoId(null);
      }
    }
    else if (tab === 'clientes') {
      // Borrar solo en local no alcanza: el pull de sync lo vuelve a traer.
      if (!navigator.onLine) {
        alert('Para borrar un cliente tenés que tener internet. Si no, vuelve a aparecer al sincronizar.');
        return;
      }
      setBorrarClientePin('');
      setBorrarClienteItem(item);
      return;
    }
    else if (tab === 'proveedores') {
      // AC-PROV-3: no borrar si tiene productos asociados.
      const chk = puedeBorrarProveedor(item.id, productos, ingresos);
      if (chk.asociados) {
        alert(`No se puede borrar: el proveedor tiene ${chk.asociados} producto(s) asociado(s). Pasalos a otro proveedor primero.`);
        return;
      }
      if (chk.ingresos) {
        // Con historial de compras no se borra (Supabase lo impide y se perderia el historial): baja logica.
        if (!navigator.onLine) {
          alert('Para dar de baja un proveedor tenés que tener internet.');
          return;
        }
        if (!window.confirm(`"${item.descripcion}" tiene ${chk.ingresos} ingreso(s) en el historial, así que no se puede borrar.\n\n¿Darlo de baja? Deja de aparecer en las listas y el historial se conserva.`)) return;
        try {
          await putProveedor({ ...item, activo: false });
          await syncStock();
        } catch (e) {
          // No subio (p. ej. falta la migracion 021): se deshace la baja local.
          await putProveedor({ ...item, activo: true });
          alert('No se pudo dar de baja el proveedor en el servidor:\n' + (e?.message || String(e)) + '\n\nSi dice que falta la columna "activo", correr supabase/migrations/021_proveedores_baja.sql.');
          await recargar();
          return;
        }
        await recargar();
        return;
      }
      // AC-SEG2-1: siempre baja logica (activo=false), tambien sin ingresos: la tabla ya no admite delete.
      if (!navigator.onLine) {
        alert('Para dar de baja un proveedor tenés que tener internet.');
        return;
      }
      try {
        await putProveedor({ ...item, activo: false });
        await syncStock();
      } catch (e) {
        await putProveedor({ ...item, activo: true });
        alert('No se pudo dar de baja el proveedor en el servidor:\n' + (e?.message || String(e)) + '\n\nSi dice que falta la columna "activo", correr supabase/migrations/021_proveedores_baja.sql.');
        await recargar();
        return;
      }
    }
    await recargar();
  };

  const editandoProducto = showForm && tab === 'productos';
  const precioSospechoso = isAdmin && tab === 'productos' ? productosConPrecioSospechoso(productos) : [];
  const listaBase = tab === 'productos' ? productos
    : tab === 'clientes' ? clientes
      : tab === 'proveedores' ? proveedores
        : filtrarActivos(vendedores); // AC-VEN-3: los dados de baja no se listan
  const q = normalize(buscar.trim());
  const lista = !q || tab === 'vendedores'
    ? listaBase
    : tab === 'proveedores'
      ? listaBase.filter(p => normalize(p.descripcion || '').includes(q) || normalize(String(p.codigo || '')).includes(q))
    : tab === 'productos'
      ? listaBase.filter(p =>
          normalize(p.nombre || '').includes(q)
          || normalize(String(p.codigo || '')).includes(q)
          || normalize(p.categoria || '').includes(q)
          || normalize(p.marca || '').includes(q))
      : listaBase.filter(c =>
          normalize(c.nombre || '').includes(q)
          || normalize(c.direccion || '').includes(q)
          || normalize(c.telefono || '').includes(q)
          || normalize(c.contacto || '').includes(q)
          || normalize(c.alias || '').includes(q)
          || normalize(String(c.codigo || '')).includes(q)
          || normalize(String(c.cuit || '')).includes(q));

  const handleCSV = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setCargandoCSV(true);
    setResultadoCSV(null);
    setPlanillaArchivo(file);
    setPlanillaMsg('');
    let r = null;
    try {
      const { filas, origen } = await leerFilasArchivo(file);
      r = await importarProductos(filas, { proveedores, usuario: usuarioActual, origen });
    } catch (err) {
      r = { tipo: 'error', msg: 'Error leyendo el archivo: ' + err.message };
    }
    setResultadoCSV(r);
    if (r.tipo === 'success') {
      await recargar();
      // AC-PLX-1: el orden de las filas queda guardado (en el servidor si hay PIN).
      if (r.orden?.length) guardarOrdenPlanillaLocal(r.orden);
      const pin = importPin;
      setImportPin('');
      // AC-PLX-4: con PIN se sube a la nube en el mismo paso y se informa cuántos quedaron arriba.
      if (navigator.onLine && pin) {
        const rs = await subirProductosConPin(pin);
        const ro = r.orden?.length ? await subirOrdenPlanilla(pin, r.orden) : { ok: true };
        const pend = rs?.pendientes ?? 0;
        const textoSubida = !rs.ok
          ? `No se subió a la nube: ${rs.mensaje || 'error'}. Los teléfonos NO ven estos cambios hasta subirlos.`
          : pend > 0
            ? `Se subieron ${rs.subidos || 0}; quedan ${pend} sin subir (los teléfonos no los ven).`
            : `Subido a la nube ✓ (${rs.subidos || 0} productos). Los teléfonos los ven en su próximo sync.`;
        setResultadoCSV({
          ...r,
          tipo: rs.ok && pend === 0 ? 'success' : 'error',
          msg: `${r.msg} ${textoSubida}${ro.ok ? '' : ` ${ro.mensaje}`}`,
        });
        await refrescarPendientesProd();
      } else if (navigator.onLine) {
        try {
          const rs = await syncProductos();
          setResultadoCSV({
            ...r,
            tipo: rs?.requierePinAdmin ? 'error' : r.tipo,
            msg: rs?.requierePinAdmin
              ? `${r.msg} OJO: quedaron ${rs.pendientes} producto(s) SOLO en este equipo. Los teléfonos no los ven hasta que los subas con tu PIN ("Subir productos").`
              : `${r.msg} Sincronizado ✓`,
          });
        } catch (err) {
          setResultadoCSV({ ...r, msg: `${r.msg} (Sin internet, se sincronizará luego)` });
        }
      } else {
        setResultadoCSV({ ...r, msg: `${r.msg} Sin internet: los cambios quedan en este equipo hasta subirlos con tu PIN.` });
      }
    }
    setCargandoCSV(false);
    if (csvRef.current) csvRef.current.value = '';

    if (isImageSearchConfigured() && navigator.onLine) {
      await buscarFotos();
    }
  };

  // AC-PLA-4: importacion de clientes (solo admin: la pantalla entera lo es).
  const handleImportClientes = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setCargandoClientes(true);
    setResultadoClientes(null);
    let r;
    try {
      const { filas, origen } = await leerFilasArchivo(file);
      r = await importarClientes(filas, { existentes: clientes, vendedores, origen });
      if (r.tipo === 'success') await recargar();
    } catch (err) {
      r = { tipo: 'error', msg: 'Error leyendo el archivo: ' + err.message };
    }
    setResultadoClientes(r);
    setCargandoClientes(false);
    if (clientesRef.current) clientesRef.current.value = '';
  };

  // AC-PLA-1 / AC-PLA-2
  const bajarPlantilla = async (entidad) => {
    setDescargando(entidad);
    try {
      await descargarPlantilla(entidad, { proveedores, vendedores });
    } catch (err) {
      alert('No se pudo generar la plantilla:\n' + (err?.message || String(err)));
    } finally {
      setDescargando(null);
    }
  };

  // AC-XLS-1: Excel con los productos como están AHORA (si hay conexión se bajan antes los últimos
  // cambios de quien los subió), con las mismas columnas de la plantilla para editarlo y volver a subirlo.
  const bajarProductosActuales = async () => {
    setDescargando('export-productos');
    try {
      let aviso = '';
      if (online) {
        try { await downloadMaestros(); } catch { aviso = ' (no se pudieron bajar los últimos cambios: se usan los datos de este equipo)'; }
      } else aviso = ' (sin conexión: se usan los datos de este equipo)';
      const actuales = (await getProductos()) || productos;
      // AC-PLX-2: orden del último Excel (del servidor si hay conexión) y AC-PLX-3: stock de hoy.
      const orden = ordenExport === 'planilla' ? (online ? (await bajarOrdenPlanilla()).orden : leerOrdenPlanillaLocal()) : null;
      const r = await descargarExportProductos(actuales, { proveedores, vendedores, modo: ordenExport, orden, stockMap: stockMap || new Map() });
      const sinOrden = ordenExport === 'planilla' && !Object.keys(orden || {}).length
        ? ' Todavía no hay un Excel importado con orden: salió por proveedor y rubro.' : '';
      setExportProductosMsg(`${r.nombreArchivo}: ${r.cantidad} productos (${ETIQUETA_ORDEN_PLANILLA[ordenExport].toLowerCase()}, stock al ${fechaHoraCorta(new Date())})${aviso}.${sinOrden}`);
      await recargar();
    } catch (err) {
      setExportProductosMsg('No se pudo generar el Excel: ' + (err?.message || String(err)));
    } finally {
      setDescargando(null);
    }
  };

  // AC-XLS-2: deja el Excel importado guardado en la app (lo puede bajar cualquier admin con su PIN).
  const guardarExcelEnApp = async () => {
    const pin = planillaPin;
    setPlanillaPin('');
    setPlanillaOcupada(true);
    setPlanillaMsg('');
    try {
      const r = await guardarPlanillaProductos(pin, planillaArchivo);
      setPlanillaMsg(r.ok ? `Guardado en la app: ${nombreSeguroDescarga(planillaArchivo?.name)}. Cualquier admin puede bajarlo.` : r.mensaje);
      if (r.ok) setPlanillaArchivo(null);
    } finally { setPlanillaOcupada(false); }
  };

  const bajarUltimoExcel = async () => {
    const pin = planillaPin;
    setPlanillaPin('');
    setPlanillaOcupada(true);
    setPlanillaMsg('');
    try {
      const r = await bajarUltimaPlanillaProductos(pin);
      if (!r.ok) { setPlanillaMsg(r.mensaje); return; }
      if (!r.hay) { setPlanillaMsg(textoUltimaPlanilla(r.info)); return; }
      descargarBlob(r.blob, nombreSeguroDescarga(r.info.nombre_original));
      setPlanillaMsg(`Descargado: ${textoUltimaPlanilla(r.info)}`);
    } finally { setPlanillaOcupada(false); }
  };

  const buscarFotos = async () => {
    setProgresoImagenes({ procesados: 0, total: 0 });
    try {
      const r = await buscarImagenesFaltantes(setProgresoImagenes);
      await recargar();
      if (r.total === 0) {
        setProgresoImagenes(null);
      } else {
        setProgresoImagenes({
          ...r,
          done: true,
          msg: `📷 ${r.encontrados} foto${r.encontrados !== 1 ? 's' : ''} encontrada${r.encontrados !== 1 ? 's' : ''}${r.agotado ? ' (se alcanzó el límite diario gratuito, el resto se busca en la próxima importación)' : ''}.`,
        });
      }
    } catch (err) {
      setProgresoImagenes({ done: true, msg: 'Error buscando fotos: ' + err.message, error: true });
    }
  };

  return (
    <div className="page">
      <h1 className="page-title">Configuración</h1>

      <div style={{ display: 'flex', gap: 6, marginBottom: 16 }}>
        {TABS.map(t => (
          <button
            key={t}
            className={`btn btn-sm ${tab === t ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => { setTab(t); setShowForm(false); setBuscar(''); setBajaItem(null); setBajaPin(''); }}
            style={{ flex: 1, textTransform: 'capitalize' }}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Alta/edición de producto: arriba de todo y en lugar de la lista (no hay que scrollear). */}
      {showForm && tab === 'productos' && (
        <ProductoForm
          key={editItem?.id ?? 'nuevo'}
          inicial={editItem}
          existentes={productos}
          proveedores={proveedores}
          rubros={listarRubros(productos)}
          marcas={listarMarcas(productos)}
          stockActual={editItem ? stockDe(stockMap, editItem.id) : 0}
          onGuardar={guardarProducto}
          onCancelar={cerrarForm}
          subirFoto={subirImagenTienda}
        />
      )}

      {/* Cambiar vendedor activo */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: 600 }}>
          Vendedor activo
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 600 }}>{vendedorActual?.nombre || '—'}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => seleccionarVendedor(null)}>
            Cambiar
          </button>
        </div>
      </div>

      {/* S-VTA-01: subir productos pendientes con el PIN del admin */}
      {tab === 'productos' && !editandoProducto && prodPendientes > 0 && (
        <div className="card" style={{ marginBottom: 16 }} data-testid="productos-pendientes">
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{prodPendientes} producto(s) sin subir</div>
          <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 10 }}>
            Los cambios quedan en este dispositivo hasta que un admin los suba con su PIN.
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              data-testid="admin-pin-productos"
              value={prodPin}
              onChange={e => setProdPin(e.target.value)}
              placeholder="Tu PIN de admin"
            />
            <button className="btn btn-primary" onClick={subirProductos} disabled={subiendoProd} data-testid="subir-productos">
              {subiendoProd ? 'Subiendo...' : 'Subir productos'}
            </button>
          </div>
        </div>
      )}
      {/* AC-PVC-4: precios iguales o menores al costo (solo admin, con costos bajados por PIN). No corrige solo. */}
      {tab === 'productos' && !editandoProducto && isAdmin && precioSospechoso.length > 0 && (
        <div className="card" style={{ marginBottom: 16, fontSize: 13 }} data-testid="precios-sospechosos">
          <div style={{ fontWeight: 700, marginBottom: 6 }}>{precioSospechoso.length} productos con precio igual o menor al costo</div>
          <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none', maxHeight: 220, overflowY: 'auto' }}>
            {precioSospechoso.map(x => (
              <li key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
                <span>{x.codigo ? `${x.codigo} · ` : ''}{x.nombre}: precio ${x.precio} / costo neto ${x.costoNeto}</span>
                <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} onClick={() => { const prod = productos.find(pp => pp.id === x.id); if (prod) openEdit(prod); }}>Editar</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tab === 'productos' && prodMsg && (
        <div className="card" style={{ marginBottom: 16, fontSize: 13 }} data-testid="productos-msg">{prodMsg}</div>
      )}

      {/* S-VTA-01: confirmar borrado de producto con el PIN del admin */}
      {borrarProdItem && tab === 'productos' && (
        <div className="card" style={{ marginTop: 16 }} data-testid="baja-producto">
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Borrar "{borrarProdItem.nombre}"</div>
          <div className="input-group">
            <label className="input-label">Tu PIN de admin (para confirmar)</label>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              data-testid="admin-pin-baja-producto"
              value={borrarProdPin}
              onChange={e => setBorrarProdPin(e.target.value)}
              placeholder="Se verifica en el servidor; necesitás conexión"
              autoFocus
            />
          </div>
          <div style={{ display: 'flex', gap: 10, marginBottom: 80 }}>
            <button className="btn btn-ghost" onClick={() => { setBorrarProdItem(null); setBorrarProdPin(''); }}>Cancelar</button>
            <button
              className="btn btn-primary"
              style={{ flex: 1, background: 'var(--danger)', borderColor: 'var(--danger)' }}
              onClick={confirmarBorrarProducto}
              disabled={borrandoId === borrarProdItem.id}
              data-testid="confirmar-baja-producto"
            >{borrandoId === borrarProdItem.id ? 'Borrando...' : 'Borrar producto'}</button>
          </div>
        </div>
      )}

      {/* REQ-HPR: cambios de precio del día en PDF (solo admin, pestaña productos) */}
      {tab === 'productos' && !editandoProducto && isAdmin && (
        verCambiosPrecio
          ? <CambiosPrecio onVolver={() => setVerCambiosPrecio(false)} />
          : (
            <div style={{ marginBottom: 16 }}>
              <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} onClick={() => setVerCambiosPrecio(true)} data-testid="abrir-cambios-precio">
                Cambios de precio (PDF)
              </button>
            </div>
          )
      )}

      {/* REQ-RUB (AC-RUB-2/3/5): unificar nombres de rubro y ordenarlos — solo admin */}
      {tab === 'productos' && !editandoProducto && isAdmin && (
        <RubrosAdmin productos={productos} pedidos={pedidos} onCambio={recargar} />
      )}

      {/* AC-PLX-5: si este equipo tiene los productos del servidor al dia. */}
      {tab === 'productos' && !editandoProducto && (() => {
        const v = estadoCatalogo(versionCatalogo?.servidor, versionCatalogo?.local);
        if (!v.texto) return null;
        return (
          <div className="card" style={{ marginBottom: 16, fontSize: 13, color: v.estado === 'desactualizado' ? 'var(--danger)' : 'var(--text2)' }} data-testid="version-catalogo">
            {v.texto}
          </div>
        );
      })()}

      {/* Importacion de productos (CSV/XLSX + plantilla) — solo pestaña productos */}
      {tab === 'productos' && !editandoProducto && (
        <div className="card" style={{ marginBottom: 16 }} data-testid="import-productos">
          <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: 600 }}>
            Importar / Actualizar desde CSV
          </div>
          <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12, lineHeight: 1.5 }}>
            Bajá la <strong style={{ color: 'var(--text2)' }}>plantilla Excel</strong>: trae una columna por cada campo del alta de productos y una hoja de instrucciones.
            Si un producto ya existe (mismo código, o mismo nombre si no tiene código) se actualiza; el stock solo se carga en productos nuevos.
            También sigue funcionando el CSV viejo con columnas <strong style={{ color: 'var(--text2)' }}>nombre</strong> y <strong style={{ color: 'var(--text2)' }}>precio</strong> (opcional: código, unidad, categoría). Separá columnas con coma o punto y coma.
          </div>
          <div style={{ fontSize: 11, color: 'var(--text3)', background: 'var(--bg3)', padding: '8px 10px', borderRadius: 6, fontFamily: 'monospace', marginBottom: 12 }}>
            nombre;precio;codigo;unidad;categoria{'\n'}
            Coca Cola 500ml;350;CC500;unidad;Bebidas
          </div>
          <input
            ref={csvRef}
            type="file"
            accept={ACCEPT_IMPORT}
            style={{ display: 'none' }}
            onChange={handleCSV}
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto' }}
              onClick={() => bajarPlantilla('productos')}
              disabled={descargando === 'productos'}
              data-testid="plantilla-productos"
            >
              {descargando === 'productos' ? 'Generando...' : 'Descargar plantilla Excel'}
            </button>
            <select
              className="input"
              style={{ width: 'auto', maxWidth: 190 }}
              value={ordenExport}
              onChange={e => setOrdenExport(e.target.value)}
              aria-label="Orden de la planilla"
              data-testid="exportar-productos-orden"
            >
              {MODOS_ORDEN_PLANILLA.map(m => <option key={m} value={m}>{ETIQUETA_ORDEN_PLANILLA[m]}</option>)}
            </select>
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto' }}
              onClick={bajarProductosActuales}
              disabled={descargando === 'export-productos'}
              data-testid="exportar-productos-actuales"
            >
              {descargando === 'export-productos' ? 'Generando...' : 'Bajar planilla actualizada (precios y stock de hoy)'}
            </button>
          </div>
          {/* AC-PLX-4: con el PIN, al terminar de importar se sube a la nube en el mismo paso. */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Tu PIN (para subir a la nube)"
              style={{ maxWidth: 220 }}
              value={importPin}
              onChange={e => setImportPin(e.target.value)}
              data-testid="import-pin"
            />
            <button
              className={`btn ${cargandoCSV ? 'btn-ghost' : 'btn-primary'} btn-sm`}
              style={{ width: 'auto' }}
              onClick={() => csvRef.current?.click()}
              disabled={cargandoCSV}
            >
              {cargandoCSV ? '⏳ Importando...' : '📂 Seleccionar archivo CSV/XLSX'}
            </button>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }}>
            Con tu PIN, al terminar de importar los cambios se suben a la nube y los teléfonos los ven en su próximo sync. Sin PIN quedan solo en este equipo.
          </div>
          {exportProductosMsg && <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }} role="status" data-testid="exportar-productos-msg">{exportProductosMsg}</div>}
          <ResultadoImport r={resultadoCSV} testId="resultado-productos" />
          {/* AC-XLS-2: el último Excel de productos queda guardado en la app para cualquier admin. */}
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border, #ddd)' }} data-testid="excel-guardado">
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>Excel guardado en la app</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 8 }}>
              {planillaArchivo
                ? `Listo para guardar: ${nombreSeguroDescarga(planillaArchivo.name)}. Cualquier admin va a poder bajarlo.`
                : 'Importá un Excel para dejarlo guardado, o bajá el último que se guardó.'}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="input" type="password" inputMode="numeric" autoComplete="off" placeholder="Tu PIN de admin" style={{ maxWidth: 170 }}
                value={planillaPin} onChange={e => setPlanillaPin(e.target.value)} data-testid="excel-guardado-pin" />
              <button className="btn btn-primary btn-sm" style={{ width: 'auto' }} disabled={!planillaArchivo || planillaOcupada} onClick={guardarExcelEnApp} data-testid="excel-guardar">
                Guardar este Excel en la app
              </button>
              <button className="btn btn-ghost btn-sm" style={{ width: 'auto' }} disabled={planillaOcupada} onClick={bajarUltimoExcel} data-testid="excel-bajar-ultimo">
                Bajar el archivo original que subiste
              </button>
            </div>
            {planillaMsg && <div style={{ fontSize: 12, marginTop: 6 }} role="status" data-testid="excel-guardado-msg">{planillaMsg}</div>}
          </div>

          {progresoImagenes && !progresoImagenes.done && (
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text3)' }}>
              Buscando fotos... {progresoImagenes.procesados}/{progresoImagenes.total}
            </div>
          )}
          {progresoImagenes?.done && (
            <div style={{
              marginTop: 10, padding: '10px 12px', borderRadius: 8, fontSize: 13,
              background: progresoImagenes.error ? 'rgba(231,76,60,0.1)' : 'rgba(46,204,113,0.1)',
              color: progresoImagenes.error ? 'var(--danger)' : 'var(--success)',
              border: `1px solid ${progresoImagenes.error ? 'var(--danger)' : 'var(--success)'}`,
            }}>
              {progresoImagenes.msg}
            </div>
          )}
        </div>
      )}

      {/* REQ-IDS (AC-IDS-6): clientes repetidos o pisados entre equipos — solo admin */}
      {tab === 'clientes' && isAdmin && (
        <ClientesDuplicados
          clientes={clientes}
          pedidos={pedidos}
          deudas={deudas}
          onArchivar={(c) => { if (c) { setBorrarClientePin(''); setBorrarClienteItem(c); } }}
        />
      )}

      {/* REQ-PLA (AC-PLA-2/4/5): importacion de clientes — solo pestaña clientes */}
      {tab === 'clientes' && (
        <div className="card" style={{ marginBottom: 16 }} data-testid="import-clientes">
          <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.6px', fontWeight: 600 }}>
            Importar / Actualizar clientes
          </div>
          <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 12, lineHeight: 1.5 }}>
            Bajá la <strong style={{ color: 'var(--text2)' }}>plantilla Excel</strong> (los {COLUMNAS_PLANTILLA.clientes.length} campos del alta de clientes, con instrucciones; la comisión se carga desde la ficha del cliente), completala y subila como XLSX o CSV.
            Si el código de cliente ya existe se actualiza ese cliente. Las filas con error se informan y no frenan al resto.
          </div>
          <input
            ref={clientesRef}
            type="file"
            accept={ACCEPT_IMPORT}
            style={{ display: 'none' }}
            onChange={handleImportClientes}
            data-testid="input-import-clientes"
          />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-ghost btn-sm"
              style={{ width: 'auto' }}
              onClick={() => bajarPlantilla('clientes')}
              disabled={descargando === 'clientes'}
              data-testid="plantilla-clientes"
            >
              {descargando === 'clientes' ? 'Generando...' : 'Descargar plantilla Excel'}
            </button>
            <button
              className={`btn ${cargandoClientes ? 'btn-ghost' : 'btn-primary'} btn-sm`}
              style={{ width: 'auto' }}
              onClick={() => clientesRef.current?.click()}
              disabled={cargandoClientes}
            >
              {cargandoClientes ? '⏳ Importando...' : '📂 Seleccionar archivo CSV/XLSX'}
            </button>
          </div>
          <ResultadoImport r={resultadoClientes} testId="resultado-clientes" />
        </div>
      )}

      {/* Lista */}
      {tab !== 'tienda' && !editandoProducto && (
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>
            {lista.length} {tab}
            {tab === 'productos' && productos.some(p => !p.imagen_url) && (
              <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--text3)' }} data-testid="contador-sin-foto"> · {productos.filter(p => !p.imagen_url).length} sin foto</span>
            )}
          </span>
          <button className="btn btn-primary btn-sm" onClick={openAdd}>+ Agregar</button>
        </div>

        {tab !== 'vendedores' && (
          <input
            className="input"
            type="search"
            value={buscar}
            onChange={e => setBuscar(e.target.value)}
            placeholder={tab === 'productos'
              ? 'Buscar producto por nombre, código, categoría o marca...'
              : 'Buscar cliente por nombre, dirección o teléfono...'}
            autoComplete="off"
            style={{ marginBottom: 12 }}
          />
        )}

        {lista.length === 0 && (
          <div style={{ color: 'var(--text3)', fontSize: 14, textAlign: 'center', padding: '20px 0' }}>
            {tab !== 'vendedores' && buscar.trim() ? 'Sin resultados para la búsqueda' : `No hay ${tab} cargados`}
          </div>
        )}

        {lista.map(item => (
          <div key={item.id} className="list-item">
            <div>
              <div className="list-item-name">
                {tab === 'proveedores' ? item.descripcion : item.nombre}
                {tab === 'clientes' && item.syncConflicto && (
                  <span title={item.syncConflicto} style={{
                    marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--danger)',
                  }}>
                    ⚠ CÓDIGO REPETIDO
                  </span>
                )}
                {tab === 'clientes' && item.boletaContraBoleta && (
                  <span style={{
                    marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--accent)',
                    background: 'var(--accent-dim)', borderRadius: 6, padding: '2px 6px',
                  }}>
                    BOLETA x BOLETA
                  </span>
                )}
              </div>
              <div className="list-item-sub">
                {tab === 'productos' && `$${item.precio?.toLocaleString('es-AR')} · ${item.unidad || ''} ${item.codigo ? `· ${item.codigo}` : ''} · Stock: ${stockDe(stockMap, item.id)}`}
                {/* REQ-FOT: los productos sin foto se marcan para completarlos */}
                {tab === 'productos' && !item.imagen_url && (
                  <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--text3)' }} data-testid="producto-sin-foto">📷 SIN FOTO</span>
                )}
                {tab === 'productos' && item.syncRechazo && (
                  <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, color: 'var(--danger)' }} data-testid="producto-rechazado">
                    ⚠ RECHAZADO POR EL SERVIDOR
                  </span>
                )}
                {tab === 'clientes' && resumenCliente(item)}
                {tab === 'proveedores' && `Código ${item.codigo} · ${productos.filter(p => p.proveedorId === item.id).length} producto(s)`}
                {tab === 'vendedores' && (item.zona ? `Zona: ${item.zona}` : '')}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {/* Admin: editar vendedor (nombre, zona, permiso y PIN, confirmado con su PIN de admin). */}
              <button
                className="btn-icon"
                onClick={() => openEdit(item)}
                style={{ fontSize: 14 }}
                data-testid={tab === 'vendedores' ? `editar-vendedor-${item.id}` : undefined}
                title={tab === 'vendedores' ? 'Editar vendedor y PIN' : undefined}
              >✏</button>
              {tab === 'vendedores' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ width: 'auto' }}
                  data-testid={`pct-rubro-${item.id}`}
                  onClick={() => setRubroVendedor(rubroVendedor?.id === item.id ? null : item)}
                >% por rubro</button>
              )}
              <button
                className="btn-icon"
                style={{ color: 'var(--danger)', borderColor: 'var(--danger)', fontSize: 16 }}
                onClick={() => handleDelete(item)}
                disabled={borrandoId === item.id}
              >{borrandoId === item.id ? '⏳' : '×'}</button>
            </div>
          </div>
        ))}
      </div>
      )}

      {/* REQ-POR (AC-POR-2..5): Configuración → Tienda */}
      {tab === 'tienda' && <ConfigTienda productos={productos} stockDe={id => stockDe(stockMap, id)} online={!!online} />}

      {/* REQ-WEB (AC-WEB-7): links de tienda por vendedor */}
      {tab === 'vendedores' && <LinksTienda vendedores={filtrarActivos(vendedores)} online={!!online} />}

      {/* REQ-COMR (AC-COMR-6): % de comisión por rubro del vendedor */}
      {/* Se abre como ventana encima de la lista: no hace falta scrollear hasta el final. */}
      {rubroVendedor && tab === 'vendedores' && (
        <div className="modal-overlay modal-centrada" data-testid="modal-rubro-vendedor" role="presentation"
          onClick={(e) => { if (e.target === e.currentTarget) setRubroVendedor(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={`% de comisión por rubro de ${rubroVendedor.nombre}`}>
            <div className="modal-handle" />
            <ComisionRubroGrid
              key={rubroVendedor.id}
              vendedor={rubroVendedor}
              rubros={listarRubros(productos)}
              online={!!online}
              onCerrar={() => setRubroVendedor(null)}
            />
          </div>
        </div>
      )}

      {/* REQ-VEN: confirmar baja de vendedor con el PIN del admin */}
      {bajaItem && tab === 'vendedores' && (
        <div className="card" style={{ marginTop: 16 }} data-testid="baja-vendedor">
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Dar de baja a "{bajaItem.nombre}"</div>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>
            No va a poder ingresar más y deja de aparecer en los listados. Sus pedidos, clientes e historial de comisiones no cambian.
          </div>
          <div className="input-group">
            <label className="input-label">Tu PIN de admin (para confirmar)</label>
            <input
              className="input"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              data-testid="admin-pin-baja"
              value={bajaPin}
              onChange={e => setBajaPin(e.target.value)}
              placeholder="Se verifica en el servidor; necesitás conexión"
              autoFocus
            />
          </div>
          <div style={{ display: 'flex', gap: 10, marginBottom: 80 }}>
            <button className="btn btn-ghost" onClick={() => { setBajaItem(null); setBajaPin(''); }}>Cancelar</button>
            <button
              className="btn btn-primary"
              style={{ flex: 1, background: 'var(--danger)', borderColor: 'var(--danger)' }}
              onClick={confirmarBajaVendedor}
              disabled={borrandoId === bajaItem.id}
              data-testid="confirmar-baja"
            >{borrandoId === bajaItem.id ? 'Dando de baja...' : 'Dar de baja'}</button>
          </div>
        </div>
      )}

      {/* AC-SEG2-1: confirmar el borrado de un cliente con el PIN del admin */}
      {borrarClienteItem && tab === 'clientes' && (
        <div className="card" style={{ marginTop: 16 }} data-testid="borrar-cliente">
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Borrar "{borrarClienteItem.nombre}"</div>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>
            Se borra del servidor y de todos los dispositivos. Queda una copia de resguardo en el servidor.
          </div>
          <div className="input-group">
            <label className="input-label">Tu PIN de admin (para confirmar)</label>
            <input
              className="input" type="password" inputMode="numeric" autoComplete="off"
              data-testid="admin-pin-borrar-cliente"
              value={borrarClientePin} onChange={e => setBorrarClientePin(e.target.value)}
              placeholder="Se verifica en el servidor; necesitás conexión" autoFocus
            />
          </div>
          <div style={{ display: 'flex', gap: 10, marginBottom: 80 }}>
            <button className="btn btn-ghost" onClick={() => { setBorrarClienteItem(null); setBorrarClientePin(''); }}>Cancelar</button>
            <button
              className="btn btn-primary"
              style={{ flex: 1, background: 'var(--danger)', borderColor: 'var(--danger)' }}
              onClick={confirmarBorrarCliente}
              disabled={borrandoId === borrarClienteItem.id}
              data-testid="confirmar-borrar-cliente"
            >{borrandoId === borrarClienteItem.id ? 'Borrando...' : 'Borrar cliente'}</button>
          </div>
        </div>
      )}

      {/* FORMULARIOS DE ALTA (REQ-CLI / REQ-PROD / REQ-PROV) */}
      {showForm && tab === 'clientes' && (
        <div ref={formRef}>
          <ClienteForm
            key={editItem?.id ?? 'nuevo'}
            inicial={editItem}
            existentes={clientes}
            vendedores={vendedoresParaSelector(vendedores, editItem?.vendedor)}
            onGuardar={guardarCliente}
            onCancelar={cerrarForm}
          />
        </div>
      )}
      {showForm && tab === 'proveedores' && (
        <div ref={formRef}>
          <ProveedorForm
            key={editItem?.id ?? 'nuevo'}
            inicial={editItem}
            existentes={proveedoresTodos || proveedores}
            onGuardar={guardarProveedor}
            onCancelar={cerrarForm}
          />
        </div>
      )}

      {/* FORM VENDEDORES */}
      {showForm && tab === 'vendedores' && (
        <div className="card" style={{ marginTop: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 14 }}>
            {editItem ? 'Editar' : 'Nuevo'} {tab.slice(0, -1)}
          </div>

          <div className="input-group">
            <label className="input-label">Nombre *</label>
            <input className="input" value={form.nombre || ''} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} autoFocus />
          </div>

          {tab === 'vendedores' && (
            <div className="input-group">
              <label className="input-label">Zona</label>
              <input className="input" value={form.zona || ''} onChange={e => setForm(f => ({ ...f, zona: e.target.value }))} />
            </div>
          )}

          {tab === 'vendedores' && (
            <>
              <div className="input-group">
                <label className="input-label">Permiso</label>
                <select className="input" value={Number(form.permiso || 2)} onChange={e => setForm(f => ({ ...f, permiso: Number(e.target.value) }))}>
                  <option value={1}>1 - Admin (acceso total)</option>
                  <option value={2}>2 - Vendedor (solo pedidos)</option>
                  <option value={3}>3 - Armador (solo armado de pedidos)</option>
                </select>
              </div>
              <div className="input-group">
                <label className="input-label">PIN (opcional)</label>
                <input
                  className="input"
                  type="password"
                  inputMode="numeric"
                  value={form.pin || ''}
                  onChange={e => setForm(f => ({ ...f, pin: e.target.value }))}
                  placeholder={editItem ? 'Dejar vacio para no cambiar' : '4 a 8 digitos (obligatorio para admin)'}
                  autoComplete="new-password"
                />
                {editItem && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 13, color: 'var(--text2)' }}>
                    <input
                      type="checkbox"
                      checked={!!form.clearPin}
                      onChange={e => setForm(f => ({ ...f, clearPin: e.target.checked }))}
                    />
                    Quitar PIN
                  </label>
                )}
              </div>
            </>
          )}

          {tab === 'vendedores' && (
            <div className="input-group">
              <label className="input-label">Tu PIN de admin (para confirmar)</label>
              <input
                className="input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                data-testid="admin-pin-vendedor"
                value={form.adminPin || ''}
                onChange={e => setForm(f => ({ ...f, adminPin: e.target.value }))}
                placeholder="Se verifica en el servidor; necesitás conexión"
              />
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, marginBottom: 80 }}>
            <button className="btn btn-ghost" onClick={() => { setShowForm(false); setForm({}); }}>Cancelar</button>
            <button className="btn btn-primary" onClick={handleSave} style={{ flex: 1 }}>Guardar</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Configuracion;
