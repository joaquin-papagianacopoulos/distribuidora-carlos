-- =====================================================================
-- DEJAR EL STOCK DE TODOS LOS PRODUCTOS EN 0  —  NO es una migracion.
-- Correr a mano en el SQL editor de Supabase.
--
-- No escribe un numero de stock (el stock sale de sumar movimientos_stock): agrega UN movimiento
-- de tipo 'ajuste' por producto, con la cantidad opuesta al stock actual. El historial se conserva
-- y los celulares lo reciben en el proximo sync. Los productos que ya estan en 0 no se tocan.
-- Si lo corres dos veces no pasa nada (la segunda vez no encuentra nada que ajustar).
-- =====================================================================

-- PASO 1 — Ver que va a ajustar (solo lectura).
select s.producto_id, p.nombre, s.stock as stock_actual, -s.stock as ajuste
  from public.stock_actual s
  left join public.productos p on p.id::text = s.producto_id
 where s.stock <> 0
 order by p.nombre;

-- PASO 2 — Dejar en 0. (Si algun producto tiene mas de 1.000.000 de unidades el ledger lo rechaza.)
insert into public.movimientos_stock (id, producto_id, cantidad, tipo, ref, fecha, usuario, nota)
select gen_random_uuid()::text, s.producto_id, -s.stock, 'ajuste', 'ajuste:cero-' || to_char(now(), 'YYYYMMDD'),
       now(), 'SQL', 'Stock llevado a 0 por consulta SQL'
  from public.stock_actual s
 where s.stock <> 0;

-- PASO 3 — Verificar: tiene que devolver 0 filas.
select * from public.stock_actual where stock <> 0;
