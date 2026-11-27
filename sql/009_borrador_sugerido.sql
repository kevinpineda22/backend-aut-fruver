-- =============================================================================
-- Automatización Fruver — borrador del pedido de cada sede, en el servidor (2026-11-27)
--
-- El líder escribe el pedido a lo largo del día y puede cambiar de equipo
-- (Líderes, 2026-11-27: «supongo que podrían cambiar de equipo»). Hasta ahora
-- el borrador vivía solo en el navegador: en otro equipo no aparecía.
-- Uno por sede y entrega, como el pedido enviado (fruver_envios).
--
-- `version` evita que una pestaña vieja pise lo que se escribió en otro equipo:
-- se guarda solo si el cliente trae la versión que hay en la base
-- (BORRADOR_DESACTUALIZADO si no). Con el pedido ya enviado no se guarda más
-- (PEDIDO_YA_ENVIADO); al enviarlo, el backend borra el borrador.
--
-- RLS sin políticas: solo el backend (clave secreta) lee y escribe.
-- Correr UNA vez en el SQL Editor del Supabase de la intranet, ANTES del deploy.
-- Es idempotente.
-- =============================================================================

create table if not exists public.fruver_borradores_sugerido (
  bodega           text        not null,
  fecha_entrega    date        not null,
  datos            jsonb       not null,   -- { dias, cambios, revisar, nota }, como lo arma la pantalla
  version          integer     not null check (version > 0),
  actualizado_por  text        not null,
  actualizado_en   timestamptz not null default now(),
  primary key (bodega, fecha_entrega)
);

alter table public.fruver_borradores_sugerido enable row level security;

create or replace function public.fruver_borrador_guardar(p_bodega text, p_entrega date, p_datos jsonb,
  p_version integer, p_usuario text)
returns public.fruver_borradores_sugerido language plpgsql security definer set search_path = public as $$
declare fila public.fruver_borradores_sugerido;
begin
  perform pg_advisory_xact_lock(hashtext('fruver_borrador|' || p_bodega || '|' || p_entrega));
  if exists (select 1 from fruver_envios where bodega = p_bodega and fecha_entrega = p_entrega) then
    raise exception 'PEDIDO_YA_ENVIADO';
  end if;
  select * into fila from fruver_borradores_sugerido where bodega = p_bodega and fecha_entrega = p_entrega;
  -- Sin fila, `fila.version` es null: el primer guardado trae la versión 0.
  if coalesce(fila.version, 0) <> p_version then
    raise exception 'BORRADOR_DESACTUALIZADO';
  end if;
  insert into fruver_borradores_sugerido (bodega, fecha_entrega, datos, version, actualizado_por, actualizado_en)
  values (p_bodega, p_entrega, p_datos, p_version + 1, p_usuario, now())
  on conflict (bodega, fecha_entrega) do update
    set datos = excluded.datos, version = excluded.version,
        actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en
  returning * into fila;
  return fila;
end $$;

-- Al enviar el pedido. De paso limpia los borradores que nadie envió (entregas de hace más de dos semanas).
create or replace function public.fruver_borrador_borrar(p_bodega text, p_entrega date)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('fruver_borrador|' || p_bodega || '|' || p_entrega));
  delete from fruver_borradores_sugerido where bodega = p_bodega and fecha_entrega = p_entrega;
  delete from fruver_borradores_sugerido where fecha_entrega < (now() at time zone 'America/Bogota')::date - 14;
end $$;

revoke all on function public.fruver_borrador_guardar(text, date, jsonb, integer, text) from public, anon, authenticated;
revoke all on function public.fruver_borrador_borrar(text, date) from public, anon, authenticated;
