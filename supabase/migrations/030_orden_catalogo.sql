-- 030_orden_catalogo.sql — AC-CAT-11: el orden del catalogo PDF (puesto manual de cada producto)
-- vive en el servidor, asi no se pierde al borrar el cache / cambiar de equipo y la tienda web
-- muestra los productos en el mismo orden que el PDF.
-- Se aplica a mano en el SQL editor de Supabase. Idempotente. DEPENDE de: 011 (_es_admin_con_pin).
--
--  * Tabla catalogo_orden (producto_id, orden): sin acceso directo para anon/authenticated.
--  * tienda_orden_catalogo(): lectura publica (solo ids y puesto, nada sensible) para la tienda y la app.
--  * admin_guardar_orden_catalogo(admin, pin, orden jsonb): reemplaza TODO el orden (PIN de admin).
--    Acepta [{ "id": 12, "orden": 1 }, ...]; una lista vacia borra el orden manual.
--  No toca tienda_catalogo ni productos.

do $$
begin
  if to_regprocedure('public._es_admin_con_pin(text, text)') is null then
    raise exception 'Falta la migracion 011: aplicarla antes que esta (_es_admin_con_pin).';
  end if;
end $$;

create table if not exists public.catalogo_orden (
  producto_id bigint primary key,
  orden       integer not null check (orden between 1 and 100000)
);
alter table public.catalogo_orden enable row level security;
revoke all on public.catalogo_orden from public, anon, authenticated;

create or replace function public.tienda_orden_catalogo()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'orden',
    coalesce((select jsonb_object_agg(producto_id::text, orden) from public.catalogo_orden), '{}'::jsonb))
$$;
revoke all on function public.tienda_orden_catalogo() from public;
grant execute on function public.tienda_orden_catalogo() to anon, authenticated;

create or replace function public.admin_guardar_orden_catalogo(p_admin_id text, p_admin_pin text, p_orden jsonb)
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
  delete from public.catalogo_orden where true;
  insert into public.catalogo_orden (producto_id, orden)
    select (value->>'id')::bigint, (value->>'orden')::integer from jsonb_array_elements(p_orden)
    on conflict (producto_id) do update set orden = excluded.orden;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'guardados', v_n);
end $$;
revoke all on function public.admin_guardar_orden_catalogo(text, text, jsonb) from public;
grant execute on function public.admin_guardar_orden_catalogo(text, text, jsonb) to anon, authenticated;
