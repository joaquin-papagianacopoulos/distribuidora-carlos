-- 035_rubros_eliminados.sql — REQ-RUB: poder "eliminar" un rubro de la pantalla Rubros.
-- Se aplica a mano en el SQL editor de Supabase, DESPUES de la 033. Idempotente.
--
-- Un rubro sin productos (quedo de una unificacion, de una importacion vieja o de un % cargado) se
-- puede sacar de las listas. NO se borra nada: los % de comision y los renglones de pedidos viejos
-- quedan intactos (comisiones_rubro tiene trigger "sin_borrado"); el rubro solo se marca como
-- eliminado y deja de mostrarse. Si despues un producto vuelve a usar ese nombre, reaparece solo.
-- Un rubro con productos NO se puede eliminar: primero hay que pasarlos a otro con "Unificar".

do $$
begin
  if to_regprocedure('public._es_admin_con_pin(text, text)') is null then
    raise exception 'Falta la migracion 011: aplicarla antes que esta (_es_admin_con_pin).';
  end if;
  if to_regclass('public.rubros_orden') is null then
    raise exception 'Falta la migracion 033: aplicarla antes que esta.';
  end if;
end $$;

create table if not exists public.rubros_eliminados (
  rubro_clave   text primary key check (length(rubro_clave) between 1 and 60),
  eliminado_at  timestamptz not null default now(),
  eliminado_por text check (eliminado_por is null or length(eliminado_por) <= 80)
);
alter table public.rubros_eliminados enable row level security;
revoke all on public.rubros_eliminados from public, anon, authenticated;

create or replace function public.rubros_eliminados_lista()
returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('ok', true, 'eliminados',
    coalesce((select jsonb_agg(rubro_clave order by rubro_clave) from public.rubros_eliminados), '[]'::jsonb))
$$;
revoke all on function public.rubros_eliminados_lista() from public;
grant execute on function public.rubros_eliminados_lista() to anon, authenticated;

create or replace function public.admin_eliminar_rubro(p_admin_id text, p_admin_pin text, p_rubro text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_k   text := public.rubro_clave(p_rubro);
  v_por text;
  v_n   integer;
begin
  if not public._es_admin_con_pin(p_admin_id, p_admin_pin) then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;
  if v_k is null then
    return jsonb_build_object('ok', false, 'motivo', 'invalido');
  end if;
  select count(*) into v_n from public.productos where public.rubro_clave(categoria) = v_k;
  if v_n > 0 then
    return jsonb_build_object('ok', false, 'motivo', 'tiene_productos', 'productos', v_n);
  end if;
  select left(trim(ve.nombre), 80) into v_por from public.vendedores ve where ve.id::text = trim(p_admin_id);
  insert into public.rubros_eliminados (rubro_clave, eliminado_por) values (v_k, v_por)
  on conflict (rubro_clave) do update set eliminado_at = now(), eliminado_por = excluded.eliminado_por;
  delete from public.rubros_orden where rubro_clave = v_k;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.admin_eliminar_rubro(text, text, text) from public;
grant execute on function public.admin_eliminar_rubro(text, text, text) to anon, authenticated;
