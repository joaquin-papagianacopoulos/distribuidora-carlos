-- 031_clientes_alta_uuid.sql — REQ-IDS (AC-IDS-2). Se aplica a mano en el SQL editor de Supabase.
-- Idempotente. No borra ni modifica datos de usuario (solo completa alta_uuid donde falta).
--
-- Problema: los clientes nuevos los numera cada dispositivo y dos equipos podian usar el
-- mismo id. Como el sync hace upsert por id, el segundo PISABA al primero.
--
-- Qué hace:
--   1. Columna clientes.alta_uuid (uuid unico por alta). Se completa en las filas existentes.
--   2. Trigger: un upsert que trae el MISMO id con OTRO alta_uuid se rechaza con
--      errcode P0409 (mensaje ID_PISADO). La app re-numera su cliente y reintenta.
--      Si la fila entrante no trae alta_uuid (app vieja o edicion basica) se conserva el que habia.
--   3. Al insertar sin alta_uuid, se le genera uno.

begin;

alter table public.clientes add column if not exists alta_uuid uuid;

-- Las filas que ya existen reciben su alta_uuid (antes de crear el trigger de update).
update public.clientes set alta_uuid = gen_random_uuid() where alta_uuid is null;

create unique index if not exists clientes_alta_uuid_uq on public.clientes (alta_uuid);

create or replace function public.tg_clientes_alta_uuid() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.alta_uuid is null then
      new.alta_uuid := gen_random_uuid();
    end if;
    return new;
  end if;
  -- UPDATE (incluye el "on conflict do update" del upsert)
  if new.alta_uuid is null then
    new.alta_uuid := old.alta_uuid;
  elsif old.alta_uuid is not null and new.alta_uuid <> old.alta_uuid then
    raise exception 'ID_PISADO: el id % ya pertenece a otro cliente', old.id
      using errcode = 'P0409';
  end if;
  return new;
end $$;

drop trigger if exists clientes_alta_uuid on public.clientes;
create trigger clientes_alta_uuid before insert or update on public.clientes
  for each row execute function public.tg_clientes_alta_uuid();

grant select (alta_uuid), insert (alta_uuid), update (alta_uuid) on public.clientes to anon, authenticated;

commit;

-- =====================================================================
-- Diagnostico (correr a mano; no modifica nada)
-- =====================================================================
-- Clientes con el mismo nombre (sin mayusculas ni espacios extra):
-- select lower(regexp_replace(trim(nombre), '\s+', ' ', 'g')) as nombre_norm, count(*), array_agg(id order by id)
--   from public.clientes group by 1 having count(*) > 1 order by 2 desc;
--
-- Pedidos cuyo nombre guardado no coincide con el cliente al que apuntan (id pisado):
-- select p.id, p.fecha, p.cliente_id, p.cliente_nombre, c.nombre as nombre_cliente
--   from public.pedidos p join public.clientes c on c.id = p.cliente_id
--  where lower(trim(p.cliente_nombre)) <> lower(trim(c.nombre))
--  order by p.fecha desc limit 200;
--
-- Verificacion:
-- select count(*) from public.clientes where alta_uuid is null;                 -- 0
-- select tgname from pg_trigger where tgname = 'clientes_alta_uuid';            -- 1 fila
