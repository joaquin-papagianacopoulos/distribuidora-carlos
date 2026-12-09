-- 032_planilla_orden_y_version_catalogo.sql — REQ-PLX (fase 2 de harness/pedidos/2026-12-08_quejas-cliente.md).
-- Se aplica a mano en el SQL editor de Supabase. Idempotente. DEPENDE de: 011 (_es_admin_con_pin).
--
--  1) planilla_orden (producto_id, orden): el orden de las filas del ultimo Excel de productos que
--     importo un admin (agrupado por proveedor). Asi "Descargar productos actuales" sale en ese orden
--     desde cualquier equipo. Sin acceso directo: se lee con orden_planilla() (solo ids y puesto, nada
--     sensible) y se reemplaza entero con admin_guardar_orden_planilla(admin, pin, orden) (PIN de admin).
--     No agrega columnas a productos (regla 8: no hace falta grant por columna).
--  2) catalogo_version: una fila con la fecha del ultimo cambio en productos (trigger por sentencia).
--     catalogo_version() la devuelve para que cada telefono muestre si tiene los productos al dia.

do $$
begin
  if to_regprocedure('public._es_admin_con_pin(text, text)') is null then
    raise exception 'Falta la migracion 011: aplicarla antes que esta (_es_admin_con_pin).';
  end if;
end $$;

-- 1) Orden de la planilla -------------------------------------------------------------------------
create table if not exists public.planilla_orden (
  producto_id bigint primary key,
  orden       integer not null check (orden between 1 and 100000)
);
alter table public.planilla_orden enable row level security;
revoke all on public.planilla_orden from public, anon, authenticated;

create or replace function public.orden_planilla()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'orden',
    coalesce((select jsonb_object_agg(producto_id::text, orden) from public.planilla_orden), '{}'::jsonb))
$$;
revoke all on function public.orden_planilla() from public;
grant execute on function public.orden_planilla() to anon, authenticated;

create or replace function public.admin_guardar_orden_planilla(p_admin_id text, p_admin_pin text, p_orden jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_fila jsonb;
  v_id   text;
  v_ord  text;
  v_n    integer := 0;
begin
  if not public._es_admin_con_pin(p_admin_id, p_admin_pin) then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;
  if p_orden is null or jsonb_typeof(p_orden) <> 'array' or jsonb_array_length(p_orden) > 20000 then
    return jsonb_build_object('ok', false, 'motivo', 'invalido');
  end if;
  -- Validar todo antes de borrar nada.
  for v_fila in select value from jsonb_array_elements(p_orden) loop
    v_id := v_fila->>'id'; v_ord := v_fila->>'orden';
    if jsonb_typeof(v_fila) <> 'object' or coalesce(v_id, '') !~ '^[0-9]{1,15}$' or coalesce(v_ord, '') !~ '^[0-9]{1,6}$'
       or v_ord::integer < 1 or v_ord::integer > 100000 then
      return jsonb_build_object('ok', false, 'motivo', 'invalido');
    end if;
  end loop;
  delete from public.planilla_orden where true;
  insert into public.planilla_orden (producto_id, orden)
    select (value->>'id')::bigint, (value->>'orden')::integer from jsonb_array_elements(p_orden)
    on conflict (producto_id) do update set orden = excluded.orden;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'guardados', v_n);
end $$;
revoke all on function public.admin_guardar_orden_planilla(text, text, jsonb) from public;
grant execute on function public.admin_guardar_orden_planilla(text, text, jsonb) to anon, authenticated;

-- 2) Version del catalogo -------------------------------------------------------------------------
create table if not exists public.catalogo_version (
  id         smallint primary key default 1 check (id = 1),
  cambiado_at timestamptz not null default now()
);
alter table public.catalogo_version enable row level security;
revoke all on public.catalogo_version from public, anon, authenticated;
insert into public.catalogo_version (id, cambiado_at) values (1, now()) on conflict (id) do nothing;

create or replace function public.tg_catalogo_version()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.catalogo_version set cambiado_at = now() where id = 1;
  return null;
end $$;
revoke all on function public.tg_catalogo_version() from public;

drop trigger if exists tg_productos_catalogo_version on public.productos;
create trigger tg_productos_catalogo_version
  after insert or update or delete on public.productos
  for each statement execute function public.tg_catalogo_version();

create or replace function public.catalogo_version()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'cambiado_at', (select cambiado_at from public.catalogo_version where id = 1))
$$;
revoke all on function public.catalogo_version() from public;
grant execute on function public.catalogo_version() to anon, authenticated;
