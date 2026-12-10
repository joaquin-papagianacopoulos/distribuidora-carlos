-- 034_fix_cerrar_comisiones_variable_r.sql — corrige "column reference \"r\" is ambiguous" al cerrar comisiones.
-- Se aplica a mano en el SQL editor de Supabase, DESPUES de la 014 (y de la 033). Idempotente.
--
-- Causa: cerrar_comisiones (005 y 014) declara la variable PL/pgSQL `r jsonb` y, a la vez, usa `r`
-- como alias de `jsonb_array_elements(p_renglones) r`. PostgreSQL no sabe si `r->>'tipo'` es la variable
-- o la columna del alias y aborta con 42702 en la primera consulta: NINGUN cierre se podia confirmar.
-- Fix minimo: la variable del loop pasa a llamarse v_ren. Cuerpo identico a la 014 en todo lo demas
-- (mismas validaciones, mismo lock global, mismos permisos). No toca tablas ni datos: los cierres
-- 'rechazado' que quedaron en los telefonos no cuentan y los pedidos vuelven a poder cerrarse.

do $$
begin
  if to_regprocedure('public.cerrar_comisiones(jsonb, jsonb, text, text)') is null
     or to_regprocedure('public._pedido_total_comision(text)') is null then
    raise exception 'Falta la migracion 014: aplicarla antes que esta.';
  end if;
end $$;

begin;

create or replace function public.cerrar_comisiones(p_cierre jsonb, p_renglones jsonb, p_admin_id text, p_admin_pin text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id          text := p_cierre->>'id';
  v_admin_id    text := trim(coalesce(p_admin_id, ''));
  v_por         text;
  v_existente   text;
  v_desde       date;
  v_hasta       date;
  v_invalidos   text[];
  v_conflictos  text[];
  v_tot_vend    numeric;
  v_tot_com     numeric;
  v_pin_ok      boolean;
  v_modelo      text;
  v_ren         jsonb;
  v_pid         text;
  v_calc        jsonb;
  v_parte       jsonb;
  v_env         jsonb;
  v_suma        numeric;
  v_dif         numeric;
  v_cerrado_v   numeric;
  v_base        record;
  v_partes_base jsonb;
  v_cong        jsonb;
  v_partes_out  jsonb;
  v_desgloses   jsonb := '{}'::jsonb;
  v_desbordados text[];
begin
  if v_id is null or length(v_id) = 0 or length(v_id) > 64 then
    return jsonb_build_object('ok', false, 'motivo', 'id_invalido');
  end if;

  -- 1) Autorización (S-COM-01 / S-COM-16): igual que la 003.
  if length(v_admin_id) = 0 or length(v_admin_id) > 64 then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;
  select left(trim(ve.nombre), 80) into v_por
    from public.vendedores ve
   where ve.id::text = v_admin_id and ve.permiso = 1 and public.vendedor_habilitado(ve.id::text);
  v_pin_ok := coalesce(public.verificar_pin(v_admin_id, p_admin_pin), false);
  if not v_pin_ok or v_por is null or length(v_por) = 0 then
    return jsonb_build_object('ok', false, 'motivo', 'no_autorizado');
  end if;

  -- 2) Lock global (S-COM-21) y después idempotencia por id (S-COM-10/16).
  perform pg_advisory_xact_lock(hashtext('comisiones_global'));
  select coalesce(c.cerrado_por_id, '') into v_existente
    from public.comisiones_cierres c
   where c.id = v_id;
  if v_existente is not null then
    if v_existente = v_admin_id then
      return jsonb_build_object('ok', true, 'ya_existia', true);
    end if;
    return jsonb_build_object('ok', false, 'motivo', 'id_en_uso');
  end if;

  -- 3) Forma de la entrada.
  if jsonb_typeof(p_cierre) <> 'object' or octet_length(p_cierre::text) > 5000000 then
    return jsonb_build_object('ok', false, 'motivo', 'cierre_demasiado_grande');
  end if;
  -- S-COMR-03: el modelo del cierre lo decide el SERVIDOR (no se confía en el
  -- que manda el cliente). Se rechaza solo un valor que no es del catálogo.
  if coalesce(p_cierre->>'modelo', 'cliente') not in ('cliente', 'rubro') then
    return jsonb_build_object('ok', false, 'motivo', 'cierre_invalido');
  end if;
  if coalesce(jsonb_typeof(p_renglones), '') <> 'array' or jsonb_array_length(p_renglones) = 0
     or jsonb_array_length(p_renglones) > 5000 then
    return jsonb_build_object('ok', false, 'motivo', 'renglones_invalidos');
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_renglones) r
     where jsonb_typeof(r) <> 'object'
        or coalesce(r->>'tipo', '') not in ('pedido', 'ajuste')
        or length(coalesce(r->>'pedido_id', '')) not between 1 and 64
        or coalesce(jsonb_typeof(r->'total'), '') <> 'number'
        or coalesce(jsonb_typeof(r->'comision'), '') <> 'number'
        or coalesce(jsonb_typeof(r->'pct'), 'null') not in ('number', 'null')
        or coalesce(jsonb_typeof(r->'sin_comision'), 'boolean') <> 'boolean'
        or coalesce(r->>'modelo', 'cliente') not in ('cliente', 'rubro')
        or coalesce(jsonb_typeof(r->'partes'), 'array') <> 'array'
        or case when jsonb_typeof(r->'pct') = 'number'
                then (r->>'pct')::numeric < 0 or (r->>'pct')::numeric > 100
                else false end
        or case when r->>'tipo' = 'ajuste' and r ? 'ajuste_seq'
                then coalesce(r->>'ajuste_seq', '') !~ '^[0-9]{1,5}$'
                else false end
  ) then
    return jsonb_build_object('ok', false, 'motivo', 'renglones_invalidos');
  end if;
  -- S-COMR-05: montos que no entran en numeric(16,2) => error claro con los pedidos.
  select array_agg(r->>'pedido_id') into v_invalidos
    from jsonb_array_elements(p_renglones) r
   where abs((r->>'total')::numeric) >= 10000000000000 or abs((r->>'comision')::numeric) >= 10000000000000;
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'monto_desbordado', 'conflictos', to_jsonb(v_invalidos));
  end if;
  v_modelo := case when exists (select 1 from jsonb_array_elements(p_renglones) r
                                 where r->>'tipo' = 'pedido' or r->>'modelo' = 'rubro') then 'rubro' else 'cliente' end;
  -- S5 (REQ-COMR): después de la 005 ningún pedido se cierra con el % del
  -- cliente (una PWA vieja en caché). Los ajustes de cierres viejos sí.
  if exists (
    select 1 from jsonb_array_elements(p_renglones) r
     where r->>'tipo' = 'pedido' and coalesce(r->>'modelo', 'cliente') = 'cliente'
  ) then
    return jsonb_build_object('ok', false, 'motivo', 'modelo_obsoleto');
  end if;

  -- Período válido (máx. 366 días).
  if coalesce(p_cierre->>'desde', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(p_cierre->>'hasta', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return jsonb_build_object('ok', false, 'motivo', 'periodo_invalido');
  end if;
  v_desde := (p_cierre->>'desde')::date;
  v_hasta := (p_cierre->>'hasta')::date;
  if v_desde > v_hasta or (v_hasta - v_desde) + 1 > 366 then
    return jsonb_build_object('ok', false, 'motivo', 'periodo_invalido');
  end if;

  -- Un pedido aparece a lo sumo una vez como pedido y una vez como ajuste.
  if (select count(*) from jsonb_array_elements(p_renglones))
     <> (select count(distinct (r->>'pedido_id') || '|' || (r->>'tipo')) from jsonb_array_elements(p_renglones) r) then
    return jsonb_build_object('ok', false, 'motivo', 'renglones_duplicados');
  end if;

  -- "lineas" = renglones, con los mismos montos (S-COM-07).
  if coalesce(jsonb_typeof(p_cierre->'lineas'), '') <> 'array'
     or jsonb_array_length(p_cierre->'lineas') <> jsonb_array_length(p_renglones)
     or exists (
       select 1
         from jsonb_array_elements(p_cierre->'lineas') l
        where jsonb_typeof(l) <> 'object'
           or coalesce(jsonb_typeof(l->'total'), '') <> 'number'
           or coalesce(jsonb_typeof(l->'comision'), '') <> 'number'
     ) then
    return jsonb_build_object('ok', false, 'motivo', 'lineas_inconsistentes');
  end if;
  if exists (
    (select r->>'pedido_id', r->>'tipo', round((r->>'total')::numeric, 2), round((r->>'comision')::numeric, 2)
       from jsonb_array_elements(p_renglones) r
     except
     select l->>'pedidoId', case when l->>'tipo' = 'ajuste' then 'ajuste' else 'pedido' end,
            round((l->>'total')::numeric, 2), round((l->>'comision')::numeric, 2)
       from jsonb_array_elements(p_cierre->'lineas') l)
    union all
    (select l->>'pedidoId', case when l->>'tipo' = 'ajuste' then 'ajuste' else 'pedido' end,
            round((l->>'total')::numeric, 2), round((l->>'comision')::numeric, 2)
       from jsonb_array_elements(p_cierre->'lineas') l
     except
     select r->>'pedido_id', r->>'tipo', round((r->>'total')::numeric, 2), round((r->>'comision')::numeric, 2)
       from jsonb_array_elements(p_renglones) r)
  ) then
    return jsonb_build_object('ok', false, 'motivo', 'lineas_inconsistentes');
  end if;

  -- 4) Cada pedido: existe, facturado, ENTREGADO y con fecha dentro del período.
  select array_agg(r->>'pedido_id') into v_invalidos
    from jsonb_array_elements(p_renglones) r
   where r->>'tipo' = 'pedido'
     and not exists (
       select 1 from public.pedidos p
        where p.id::text = r->>'pedido_id'
          and lower(coalesce(p.estado, '')) = 'facturado'
          and coalesce(p.entregado, false)
          and left(coalesce(p.fecha::text, ''), 10) between (p_cierre->>'desde') and (p_cierre->>'hasta')
     );
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'pedido_invalido', 'conflictos', to_jsonb(v_invalidos));
  end if;

  -- 5a) Total del pedido = public.pedidos.total (negativo => 0).
  select array_agg(x.pedido_id) into v_invalidos
    from (
      select r->>'pedido_id' as pedido_id,
             round((r->>'total')::numeric, 2) as total_env,
             (select public._pedido_total_comision(p.id::text)
                from public.pedidos p where p.id::text = r->>'pedido_id') as total_srv
        from jsonb_array_elements(p_renglones) r
       where r->>'tipo' = 'pedido'
    ) x
   where x.total_env <> x.total_srv;
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'montos_inconsistentes', 'conflictos', to_jsonb(v_invalidos));
  end if;

  -- 5b) Comisión por vendedor y rubro (AC-COMR-9/10): cada parte se recalcula
  --     con la tabla del SERVIDOR; el desglose lo arma el servidor.
  for v_ren in select value from jsonb_array_elements(p_renglones) where value->>'tipo' = 'pedido' loop
    v_pid := v_ren->>'pedido_id';
    if coalesce(v_ren->>'sin_comision', 'false') = 'true' then
      if round((v_ren->>'comision')::numeric, 2) <> 0 then
        v_invalidos := array_append(v_invalidos, v_pid);
      end if;
      continue;
    end if;
    if coalesce(jsonb_array_length(v_ren->'partes'), 0) not between 1 and 2
       or exists (
         select 1 from jsonb_array_elements(v_ren->'partes') pa
          where jsonb_typeof(pa) <> 'object'
             or length(coalesce(pa->>'vendedor_id', '')) not between 1 and 64
             or coalesce(jsonb_typeof(pa->'pct'), '') <> 'number'
             or coalesce(jsonb_typeof(pa->'monto'), '') <> 'number'
             or case when jsonb_typeof(pa->'pct') = 'number'
                     then (pa->>'pct')::numeric < 0 or (pa->>'pct')::numeric > 100
                          or (pa->>'pct')::numeric <> round((pa->>'pct')::numeric, 2)
                     else false end
             or not exists (select 1 from public.vendedores ve where ve.id::text = pa->>'vendedor_id')
       )
       or (select count(distinct pa->>'vendedor_id') from jsonb_array_elements(v_ren->'partes') pa) <> jsonb_array_length(v_ren->'partes')
       or (select sum(case when jsonb_typeof(pa->'pct') = 'number' then (pa->>'pct')::numeric end)
             from jsonb_array_elements(v_ren->'partes') pa) is distinct from 100 then
      return jsonb_build_object('ok', false, 'motivo', 'renglones_invalidos');
    end if;
    -- S-COMR-05: la base de un pedido no puede pasar de 10^11 pesos (tope del dominio).
    if coalesce((select sum(b.subtotal) from public.comision_rubro_base(v_pid) b), 0) > 100000000000 then
      v_desbordados := array_append(v_desbordados, v_pid);
      continue;
    end if;
    v_calc := public.comision_rubro_partes(v_pid, v_ren->'partes', null);
    v_suma := 0;
    for v_parte in select value from jsonb_array_elements(v_calc) loop
      v_env := null;
      select pa into v_env from jsonb_array_elements(v_ren->'partes') pa where pa->>'vendedor_id' = v_parte->>'vendedor_id';
      if v_env is null or round((v_env->>'monto')::numeric, 2) <> (v_parte->>'monto')::numeric then
        v_invalidos := array_append(v_invalidos, v_pid);
      end if;
      v_suma := v_suma + (v_parte->>'monto')::numeric;
    end loop;
    if round((v_ren->>'comision')::numeric, 2) <> v_suma then
      v_invalidos := array_append(v_invalidos, v_pid);
    end if;
    v_desgloses := v_desgloses || jsonb_build_object(v_pid, jsonb_build_object('partes', v_calc));
  end loop;
  if v_desbordados is not null then
    return jsonb_build_object('ok', false, 'motivo', 'monto_desbordado',
      'conflictos', to_jsonb((select array_agg(distinct x) from unnest(v_desbordados) x)));
  end if;
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'montos_inconsistentes',
      'conflictos', to_jsonb((select array_agg(distinct x) from unnest(v_invalidos) x)));
  end if;

  -- S-COMR-03: el desglose por rubro que el cliente pone en lineas[] (lo que
  -- ven el historial y el PDF) tiene que coincidir con el que calculó el
  -- servidor (rubro, subtotal y % por vendedor). La comisión por rubro es un
  -- prorrateo informativo que ya cierra contra el monto de cada parte.
  select array_agg(distinct x.pid) into v_invalidos from (
    (select l->>'pedidoId' as pid, pa->>'vendedorId' as vid, d->>'rubroClave' as clave,
            case when jsonb_typeof(d->'subtotal') = 'number' then round((d->>'subtotal')::numeric, 2) end as subtotal,
            case when jsonb_typeof(d->'pct') = 'number' then round((d->>'pct')::numeric, 2) end as pct
       from jsonb_array_elements(p_cierre->'lineas') l
       cross join lateral jsonb_array_elements(case when jsonb_typeof(l->'partes') = 'array' then l->'partes' else '[]'::jsonb end) pa
       cross join lateral jsonb_array_elements(case when jsonb_typeof(pa->'desglose') = 'array' then pa->'desglose' else '[]'::jsonb end) d
      where l->>'modelo' = 'rubro' and coalesce(l->>'tipo', 'pedido') <> 'ajuste' and coalesce(d->>'rubroClave', '') <> ''
     except
     select s.key, pa->>'vendedor_id', rb->>'rubro_clave', round((rb->>'subtotal')::numeric, 2),
            case when jsonb_typeof(rb->'pct') = 'number' then round((rb->>'pct')::numeric, 2) end
       from jsonb_each(v_desgloses) s
       cross join lateral jsonb_array_elements(s.value->'partes') pa
       cross join lateral jsonb_array_elements(pa->'rubros') rb
      where s.key not like '%|ajuste')
    union all
    (select s.key, pa->>'vendedor_id', rb->>'rubro_clave', round((rb->>'subtotal')::numeric, 2),
            case when jsonb_typeof(rb->'pct') = 'number' then round((rb->>'pct')::numeric, 2) end
       from jsonb_each(v_desgloses) s
       cross join lateral jsonb_array_elements(s.value->'partes') pa
       cross join lateral jsonb_array_elements(pa->'rubros') rb
      where s.key not like '%|ajuste'
     except
     select l->>'pedidoId', pa->>'vendedorId', d->>'rubroClave',
            case when jsonb_typeof(d->'subtotal') = 'number' then round((d->>'subtotal')::numeric, 2) end,
            case when jsonb_typeof(d->'pct') = 'number' then round((d->>'pct')::numeric, 2) end
       from jsonb_array_elements(p_cierre->'lineas') l
       cross join lateral jsonb_array_elements(case when jsonb_typeof(l->'partes') = 'array' then l->'partes' else '[]'::jsonb end) pa
       cross join lateral jsonb_array_elements(case when jsonb_typeof(pa->'desglose') = 'array' then pa->'desglose' else '[]'::jsonb end) d
      where l->>'modelo' = 'rubro' and coalesce(l->>'tipo', 'pedido') <> 'ajuste' and coalesce(d->>'rubroClave', '') <> '')
  ) x;
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'desglose_inconsistente', 'conflictos', to_jsonb(v_invalidos));
  end if;

  -- 6a) Ajustes de pedidos cerrados con el modelo VIEJO ('cliente'): la
  --     fórmula de la 003 sin cambios (diferencia de total × % congelado).
  select array_agg(a.pedido_id) into v_invalidos
    from (
      select r->>'pedido_id' as pedido_id,
             round((r->>'total')::numeric, 2) as total_env,
             round((r->>'comision')::numeric, 2) as com_env,
             (select count(*) from public.comisiones_cierre_pedidos cp
               where cp.pedido_id = r->>'pedido_id' and cp.tipo = 'pedido' and cp.vigente and not cp.sin_comision) as hay_base,
             (select max(cp.modelo) from public.comisiones_cierre_pedidos cp
               where cp.pedido_id = r->>'pedido_id' and cp.tipo = 'pedido' and cp.vigente) as base_modelo,
             (select coalesce(max(cp.pct), 0) from public.comisiones_cierre_pedidos cp
               where cp.pedido_id = r->>'pedido_id' and cp.tipo = 'pedido' and cp.vigente) as pct_base,
             (select coalesce(sum(cp.total), 0) from public.comisiones_cierre_pedidos cp
               where cp.pedido_id = r->>'pedido_id' and cp.vigente) as tot_cerrado,
             (select coalesce(sum(cp.comision), 0) from public.comisiones_cierre_pedidos cp
               where cp.pedido_id = r->>'pedido_id' and cp.vigente) as com_cerrada,
             coalesce((select public._pedido_total_comision(p.id::text)
                         from public.pedidos p
                        where p.id::text = r->>'pedido_id'
                          and lower(coalesce(p.estado, '')) = 'facturado'
                          and coalesce(p.entregado, false)), 0) as tot_actual
        from jsonb_array_elements(p_renglones) r
       where r->>'tipo' = 'ajuste'
    ) a
   where a.hay_base = 0
      or a.total_env <> a.tot_actual - a.tot_cerrado
      or (coalesce(a.base_modelo, 'cliente') = 'cliente'
          and a.com_env <> round(a.tot_actual * a.pct_base / 100, 2) - a.com_cerrada);
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ajuste_invalido', 'conflictos', to_jsonb(v_invalidos));
  end if;

  -- 6b) Ajustes de pedidos cerrados con el modelo NUEVO ('rubro', AC-COMR-14):
  --     ítems actuales, MISMA asignación congelada y % congelado por rubro de
  --     la base (un rubro nuevo usa el % vigente). Se verifica cada parte
  --     contra lo cerrado vigente de ese vendedor.
  for v_ren in select value from jsonb_array_elements(p_renglones) where value->>'tipo' = 'ajuste' loop
    v_pid := v_ren->>'pedido_id';
    select cp.desglose, cp.modelo into v_base
      from public.comisiones_cierre_pedidos cp
     where cp.pedido_id = v_pid and cp.tipo = 'pedido' and cp.vigente and not cp.sin_comision
     limit 1;
    if not found or coalesce(v_base.modelo, 'cliente') <> 'rubro' then
      continue;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('vendedor_id', pb->>'vendedor_id', 'pct', pb->'pct')), '[]'::jsonb),
           coalesce(jsonb_object_agg(pb->>'vendedor_id', (
             select coalesce(jsonb_object_agg(rb->>'rubro_clave', rb->'pct'), '{}'::jsonb)
               from jsonb_array_elements(coalesce(pb->'rubros', '[]'::jsonb)) rb)), '{}'::jsonb)
      into v_partes_base, v_cong
      from jsonb_array_elements(coalesce(v_base.desglose->'partes', '[]'::jsonb)) pb;
    if exists (select 1 from public.pedidos p
                where p.id::text = v_pid
                  and lower(coalesce(p.estado, '')) = 'facturado'
                  and coalesce(p.entregado, false)) then
      v_calc := public.comision_rubro_partes(v_pid, v_partes_base, v_cong);
    else
      select coalesce(jsonb_agg(pb || jsonb_build_object('monto', 0, 'rubros', '[]'::jsonb)), '[]'::jsonb) into v_calc
        from jsonb_array_elements(v_partes_base) pb;
    end if;
    if coalesce(jsonb_array_length(v_ren->'partes'), -1) <> jsonb_array_length(v_calc) then
      v_invalidos := array_append(v_invalidos, v_pid);
      continue;
    end if;
    v_suma := 0;
    v_partes_out := '[]'::jsonb;
    for v_parte in select value from jsonb_array_elements(v_calc) loop
      select coalesce(sum(round((pc->>'monto')::numeric, 2)), 0) into v_cerrado_v
        from public.comisiones_cierre_pedidos cp
        cross join lateral jsonb_array_elements(coalesce(cp.desglose->'partes', '[]'::jsonb)) pc
       where cp.pedido_id = v_pid and cp.vigente and pc->>'vendedor_id' = v_parte->>'vendedor_id';
      v_dif := (v_parte->>'monto')::numeric - v_cerrado_v;
      v_env := null;
      select pa into v_env from jsonb_array_elements(v_ren->'partes') pa where pa->>'vendedor_id' = v_parte->>'vendedor_id';
      -- Entre paréntesis: PL/pgSQL corta la condición del IF en el primer THEN (el del CASE).
      if v_env is null
         or (case when jsonb_typeof(v_env->'monto') = 'number'
                  then round((v_env->>'monto')::numeric, 2) <> v_dif
                  else true end) then
        v_invalidos := array_append(v_invalidos, v_pid);
      end if;
      v_suma := v_suma + v_dif;
      v_partes_out := v_partes_out || jsonb_build_array(v_parte || jsonb_build_object('monto', v_dif));
    end loop;
    if round((v_ren->>'comision')::numeric, 2) <> v_suma then
      v_invalidos := array_append(v_invalidos, v_pid);
    end if;
    v_desgloses := v_desgloses || jsonb_build_object(v_pid || '|ajuste', jsonb_build_object('partes', v_partes_out));
  end loop;
  if v_invalidos is not null then
    return jsonb_build_object('ok', false, 'motivo', 'ajuste_invalido',
      'conflictos', to_jsonb((select array_agg(distinct x) from unnest(v_invalidos) x)));
  end if;

  -- 7) Totales del cierre (S-COM-02): igual que la 003.
  select coalesce(sum(round((r->>'total')::numeric, 2)) filter (where r->>'tipo' = 'pedido'), 0),
         coalesce(sum(round((r->>'comision')::numeric, 2)) filter (where coalesce(r->>'sin_comision', 'false') <> 'true'), 0)
    into v_tot_vend, v_tot_com
    from jsonb_array_elements(p_renglones) r;
  if coalesce(jsonb_typeof(p_cierre->'total_vendido'), '') <> 'number'
     or coalesce(jsonb_typeof(p_cierre->'total_comision'), '') <> 'number'
     or coalesce(jsonb_typeof(p_cierre->'totales'->'totalVendido'), '') <> 'number'
     or coalesce(jsonb_typeof(p_cierre->'totales'->'totalComision'), '') <> 'number'
     or coalesce(jsonb_typeof(p_cierre->'totales'->'porVendedor'), 'array') <> 'array' then
    return jsonb_build_object('ok', false, 'motivo', 'totales_inconsistentes');
  end if;
  if round((p_cierre->>'total_vendido')::numeric, 2) <> v_tot_vend
     or round((p_cierre->>'total_comision')::numeric, 2) <> v_tot_com
     or round((p_cierre->'totales'->>'totalVendido')::numeric, 2) <> v_tot_vend
     or round((p_cierre->'totales'->>'totalComision')::numeric, 2) <> v_tot_com
     or (select coalesce(sum(case when jsonb_typeof(v->'totalComision') = 'number'
                                  then round((v->>'totalComision')::numeric, 2) end), 0)
           from jsonb_array_elements(coalesce(p_cierre->'totales'->'porVendedor', '[]'::jsonb)) v) <> v_tot_com then
    return jsonb_build_object('ok', false, 'motivo', 'totales_inconsistentes');
  end if;

  -- 8) Grabar con valores del servidor. modelo y desglose los fija el SERVIDOR.
  begin
    insert into public.comisiones_cierres (id, desde, hasta, cerrado_at, cerrado_por, cerrado_por_id, estado,
      total_vendido, total_comision, totales, detalle, lineas, modelo)
    values (v_id, v_desde, v_hasta, now(), v_por, v_admin_id, 'vigente',
      v_tot_vend, v_tot_com,
      coalesce(p_cierre->'totales', '{}'::jsonb), coalesce(p_cierre->'detalle', '[]'::jsonb), p_cierre->'lineas', v_modelo);

    insert into public.comisiones_cierre_pedidos (cierre_id, pedido_id, tipo, ajuste_seq, total, comision, pct, sin_comision, vigente, modelo, desglose)
    select v_id, r->>'pedido_id', r->>'tipo',
           case when r->>'tipo' = 'ajuste'
                then coalesce((select max(cp.ajuste_seq) from public.comisiones_cierre_pedidos cp
                                where cp.pedido_id = r->>'pedido_id' and cp.tipo = 'ajuste'), 0) + 1
                else 0 end,
           round((r->>'total')::numeric, 2), round((r->>'comision')::numeric, 2),
           case when jsonb_typeof(r->'pct') = 'number' then round((r->>'pct')::numeric, 2) end,
           coalesce(r->>'sin_comision', 'false') = 'true', true,
           case when r->>'tipo' = 'pedido' then coalesce(r->>'modelo', 'cliente')
                when v_desgloses ? ((r->>'pedido_id') || '|ajuste') then 'rubro'
                else 'cliente' end,
           case when r->>'tipo' = 'pedido' then v_desgloses -> (r->>'pedido_id')
                else v_desgloses -> ((r->>'pedido_id') || '|ajuste') end
      from jsonb_array_elements(p_renglones) r;
  exception when unique_violation then
    select array_agg(distinct cp.pedido_id) into v_conflictos
      from public.comisiones_cierre_pedidos cp
      join jsonb_array_elements(p_renglones) r on r->>'pedido_id' = cp.pedido_id
     where cp.vigente and cp.tipo = r->>'tipo';
    return jsonb_build_object('ok', false, 'motivo', 'ya_cerrado', 'conflictos', coalesce(to_jsonb(v_conflictos), '[]'::jsonb));
  end;

  return jsonb_build_object('ok', true);
end $$;

-- Permisos: igual que la 014 (firma exacta).
revoke all on function public.cerrar_comisiones(jsonb, jsonb, text, text) from public;
grant execute on function public.cerrar_comisiones(jsonb, jsonb, text, text) to anon, authenticated;

commit;
