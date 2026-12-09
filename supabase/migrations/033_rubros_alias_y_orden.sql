-- 033_rubros_alias_y_orden.sql — REQ-RUB (fase 3 de harness/pedidos/2026-12-08_quejas-cliente.md).
-- Se aplica a mano en el SQL editor de Supabase, DESPUES de la 014. Idempotente.
--
-- Problema: el nombre del rubro (productos.categoria) se usaba para ordenar el PDF ("01 Golosinas")
-- y a la vez como clave del % de comision. Al renombrarlo, los % y los renglones de pedidos viejos
-- (que congelan el rubro) dejaban de coincidir y esas ventas comisionaban 0.
--
--  1) rubros_alias (clave_vieja -> clave_nueva): "unificar A en B" deja un alias. La base de comision
--     del servidor (comision_rubro_base) traduce la clave vieja a la vigente ANTES de buscar el %, asi
--     los pedidos ya hechos con "01 Golosinas" comisionan con el % de "Golosinas" sin reescribirlos.
--     El cliente hace lo mismo (domain/rubrosAlias.js), con los alias que baja de rubros_alias_lista().
--  2) admin_unificar_rubro(admin, pin, desde, hasta): con PIN de admin, en una transaccion:
--     renombra productos.categoria, copia los % de "desde" a "hasta" (sin pisar un % que "hasta" ya
--     tenga) y guarda el alias (aplanando cadenas A->B->C). No borra nada (los % viejos quedan).
--  3) rubros_orden (rubro_clave -> puesto): orden de los rubros en el catalogo PDF, separado del nombre.
--     Lectura publica (solo claves y puestos) y escritura con PIN.

do $$
begin
  if to_regprocedure('public._es_admin_con_pin(text, text)') is null then
    raise exception 'Falta la migracion 011: aplicarla antes que esta (_es_admin_con_pin).';
  end if;
  if to_regprocedure('public.comision_rubro_base(text)') is null or to_regclass('public.rendiciones') is null then
    raise exception 'Falta la migracion 014: aplicarla antes que esta.';
  end if;
end $$;

-- 1) Alias --------------------------------------------------------------------------------------
create table if not exists public.rubros_alias (
  clave_vieja text primary key check (length(clave_vieja) between 1 and 60),
  clave_nueva text not null check (length(clave_nueva) between 1 and 60),
  rubro_nuevo text not null check (length(rubro_nuevo) between 1 and 60),
  creado_at   timestamptz not null default now(),
  creado_por  text check (creado_por is null or length(creado_por) <= 80),
  check (clave_vieja <> clave_nueva)
);
alter table public.rubros_alias enable row level security;
revoke all on public.rubros_alias from public, anon, authenticated;

-- Clave vigente de un rubro: la del alias si existe, si no la propia.
create or replace function public.rubro_clave_vigente(p text) returns text
language sql stable set search_path = public, pg_temp as $$
  select coalesce((select a.clave_nueva from public.rubros_alias a where a.clave_vieja = public.rubro_clave(p)), public.rubro_clave(p))
$$;
revoke all on function public.rubro_clave_vigente(text) from public, anon, authenticated;

create or replace function public.rubros_alias_lista()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'alias', coalesce((
    select jsonb_agg(jsonb_build_object('clave_vieja', clave_vieja, 'clave_nueva', clave_nueva, 'rubro_nuevo', rubro_nuevo) order by clave_vieja)
      from public.rubros_alias), '[]'::jsonb))
$$;
revoke all on function public.rubros_alias_lista() from public;
grant execute on function public.rubros_alias_lista() to anon, authenticated;

-- Base por rubro: COPIA de la 014 (ultima definicion vigente). Solo cambia el agrupado final:
-- rubro_clave_vigente() en vez de rubro_clave(), y el nombre del alias cuando hay alias.
create or replace function public.comision_rubro_base(p_pedido_id text)
returns table(rubro_clave text, rubro text, subtotal numeric)
language sql stable set search_path = public, pg_temp as $$
  with it as (
    select i as item
      from public.pedidos p
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(p.items::jsonb) = 'array' then p.items::jsonb else '[]'::jsonb end) i
     where p.id::text = p_pedido_id
  ), validos as (
    select item,
           round(round((item->>'precio')::numeric, 2) * (item->>'cantidad')::numeric, 2) as subtotal,
           coalesce(
             nullif(public.rubro_normalizado(case when jsonb_typeof(item->'rubro') in ('string', 'number') then item->>'rubro' end), ''),
             (select public.rubro_normalizado(pr.categoria) from public.productos pr where pr.id::text = item->>'productoId' limit 1)
           ) as rubro
      from it
     where coalesce(item->>'eliminado', '') <> 'true'
       and jsonb_typeof(item->'precio') in ('number', 'string')
       and jsonb_typeof(item->'cantidad') in ('number', 'string')
       and coalesce(item->>'precio', '') ~ '^-?[0-9]{1,12}(\.[0-9]{1,20})?$'
       and coalesce(item->>'cantidad', '') ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$'
       and case when coalesce(item->>'precio', '') ~ '^-?[0-9]{1,12}(\.[0-9]{1,20})?$' then (item->>'precio')::numeric >= 0 else false end
       and case when coalesce(item->>'cantidad', '') ~ '^[0-9]{1,9}(\.[0-9]{1,6})?$' then (item->>'cantidad')::numeric > 0 else false end
  ), extras as (
    select nullif(public.rubro_normalizado(case when jsonb_typeof(e->'rubro') in ('string', 'number') then e->>'rubro' end), '') as rubro,
           (e->>'subtotalCents')::numeric / 100 as subtotal
      from public.rendiciones rd
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(rd.comision_renglones) = 'array' then rd.comision_renglones else '[]'::jsonb end) e
     where rd.pedido_id = p_pedido_id and rd.estado = 'vigente'
       and coalesce(e->>'subtotalCents', '') ~ '^-?[0-9]{1,13}$'
  ), todos as (
    select v.rubro, v.subtotal from validos v
    union all
    select x.rubro, x.subtotal from extras x
  ), con_alias as (
    select public.rubro_clave_vigente(t.rubro) as clave,
           coalesce((select a.rubro_nuevo from public.rubros_alias a where a.clave_vieja = public.rubro_clave(t.rubro)), nullif(t.rubro, '')) as rubro,
           t.subtotal
      from todos t
  )
  select c.clave, min(c.rubro), sum(c.subtotal)
    from con_alias c
   group by c.clave
$$;
revoke all on function public.comision_rubro_base(text) from public, anon, authenticated;

-- 2) Unificar -----------------------------------------------------------------------------------
create or replace function public.admin_unificar_rubro(p_admin_id text, p_admin_pin text, p_desde text, p_hasta text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_desde_k text := public.rubro_clave(p_desde);
  v_hasta   text := public.rubro_normalizado(p_hasta);
  v_hasta_k text := public.rubro_clave(p_hasta);
  v_por     text;
  v_prod    integer := 0;
  v_pct     integer := 0;
  v_dest_k  text;
  v_dest    text;
begin
  if not public._es_admin_con_pin(p_admin_id, p_admin_pin) then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;
  if v_desde_k is null or v_hasta_k is null or length(v_hasta) = 0 then
    return jsonb_build_object('ok', false, 'motivo', 'invalido');
  end if;
  if v_desde_k = v_hasta_k then
    -- Misma clave (solo cambia la escritura): renombra y listo, sin alias.
    update public.productos set categoria = v_hasta
     where public.rubro_clave(categoria) = v_desde_k and categoria is distinct from v_hasta;
    get diagnostics v_prod = row_count;
    return jsonb_build_object('ok', true, 'productos', v_prod, 'pcts', 0);
  end if;
  -- "hasta" no puede ser a su vez un nombre viejo (evita ciclos): se usa su destino.
  select a.clave_nueva, a.rubro_nuevo into v_dest_k, v_dest
    from public.rubros_alias a where a.clave_vieja = v_hasta_k;
  if found then
    v_hasta_k := v_dest_k;
    v_hasta := v_dest;
  end if;
  if v_desde_k = v_hasta_k then
    return jsonb_build_object('ok', false, 'motivo', 'invalido');
  end if;
  select left(trim(ve.nombre), 80) into v_por from public.vendedores ve where ve.id::text = trim(p_admin_id);

  perform pg_advisory_xact_lock(hashtext('rubros_unificar'));

  update public.productos set categoria = v_hasta where public.rubro_clave(categoria) = v_desde_k;
  get diagnostics v_prod = row_count;

  -- % de "desde" que "hasta" no tiene (o tiene vacio): se copian. Nunca se pisa un % cargado.
  insert into public.comisiones_rubro (id, vendedor_id, rubro, rubro_clave, pct, editado_at, editado_por, editado_por_id)
  select gen_random_uuid()::text, d.vendedor_id, v_hasta, v_hasta_k, d.pct, now(), v_por, trim(p_admin_id)
    from public.comisiones_rubro d
   where d.rubro_clave = v_desde_k and d.pct is not null
  on conflict (vendedor_id, rubro_clave) do update
     set pct = excluded.pct, editado_at = now(), editado_por = excluded.editado_por, editado_por_id = excluded.editado_por_id
   where public.comisiones_rubro.pct is null;
  get diagnostics v_pct = row_count;

  -- Alias nuevo y las cadenas viejas que apuntaban a "desde" pasan a apuntar a "hasta".
  update public.rubros_alias set clave_nueva = v_hasta_k, rubro_nuevo = v_hasta where clave_nueva = v_desde_k;
  delete from public.rubros_alias where clave_vieja = v_hasta_k;
  insert into public.rubros_alias (clave_vieja, clave_nueva, rubro_nuevo, creado_por)
  values (v_desde_k, v_hasta_k, v_hasta, v_por)
  on conflict (clave_vieja) do update set clave_nueva = excluded.clave_nueva, rubro_nuevo = excluded.rubro_nuevo,
     creado_at = now(), creado_por = excluded.creado_por;

  -- El orden del rubro viejo pasa al nuevo si este no tenia.
  if to_regclass('public.rubros_orden') is not null then
    insert into public.rubros_orden (rubro_clave, orden)
      select v_hasta_k, o.orden from public.rubros_orden o where o.rubro_clave = v_desde_k
    on conflict (rubro_clave) do nothing;
    delete from public.rubros_orden where rubro_clave = v_desde_k;
  end if;

  return jsonb_build_object('ok', true, 'productos', v_prod, 'pcts', v_pct);
end $$;
revoke all on function public.admin_unificar_rubro(text, text, text, text) from public;
grant execute on function public.admin_unificar_rubro(text, text, text, text) to anon, authenticated;

-- 3) Orden de rubros ----------------------------------------------------------------------------
create table if not exists public.rubros_orden (
  rubro_clave text primary key check (length(rubro_clave) between 1 and 60),
  orden       integer not null check (orden between 1 and 10000)
);
alter table public.rubros_orden enable row level security;
revoke all on public.rubros_orden from public, anon, authenticated;

create or replace function public.rubros_orden_lista()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'orden',
    coalesce((select jsonb_object_agg(rubro_clave, orden) from public.rubros_orden), '{}'::jsonb))
$$;
revoke all on function public.rubros_orden_lista() from public;
grant execute on function public.rubros_orden_lista() to anon, authenticated;

create or replace function public.admin_guardar_rubros_orden(p_admin_id text, p_admin_pin text, p_orden jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_fila jsonb;
  v_n    integer := 0;
begin
  if not public._es_admin_con_pin(p_admin_id, p_admin_pin) then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;
  if p_orden is null or jsonb_typeof(p_orden) <> 'array' or jsonb_array_length(p_orden) > 2000 then
    return jsonb_build_object('ok', false, 'motivo', 'invalido');
  end if;
  for v_fila in select value from jsonb_array_elements(p_orden) loop
    if jsonb_typeof(v_fila) <> 'object' or length(coalesce(v_fila->>'clave', '')) not between 1 and 60
       or coalesce(v_fila->>'orden', '') !~ '^[0-9]{1,5}$' or (v_fila->>'orden')::integer not between 1 and 10000 then
      return jsonb_build_object('ok', false, 'motivo', 'invalido');
    end if;
  end loop;
  delete from public.rubros_orden where true;
  insert into public.rubros_orden (rubro_clave, orden)
    select public.rubro_clave(value->>'clave'), (value->>'orden')::integer from jsonb_array_elements(p_orden)
     where public.rubro_clave(value->>'clave') is not null
    on conflict (rubro_clave) do update set orden = excluded.orden;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'guardados', v_n);
end $$;
revoke all on function public.admin_guardar_rubros_orden(text, text, jsonb) from public;
grant execute on function public.admin_guardar_rubros_orden(text, text, jsonb) to anon, authenticated;
