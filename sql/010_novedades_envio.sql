-- =============================================================================
-- Automatización Fruver — envío de averías y transformaciones a SIESA (2026-12-02)
--
-- Conector 264150 TRANFORMACIONES_FRUVER_DEV. Un documento por día y por tipo,
-- como el Excel de hoy: transformación = CSA + CEI en un solo envío; avería = CSA.
--
-- El estado del envío vive en fruver_novedades_cierre.envio (jsonb):
--   { estado: enviando|enviado|fallido|incierto, doctos, mensaje, porFuera, ... }
-- Solo se envía un tipo CERRADO (las sedes ya no lo pueden cambiar).
-- Guardar el envío compara contra el que se leyó (compare-and-swap): dos
-- personas a la vez no mandan dos veces.
-- Reabrir queda bloqueado mientras el envío está enviando, enviado o incierto:
-- cambiar lo reportado después de mandarlo dejaría SIESA distinto del sistema.
--
-- Correr UNA vez en el SQL Editor del Supabase de la intranet, ANTES del deploy.
-- Es idempotente. Requiere 007_novedades_sede.sql.
-- =============================================================================

alter table public.fruver_novedades_cierre add column if not exists envio jsonb;

create or replace function public.fruver_novedades_envio_guardar(p_fecha date, p_tipo text, p_esperado jsonb, p_envio jsonb)
returns public.fruver_novedades_cierre language plpgsql security definer set search_path = public as $$
declare fila public.fruver_novedades_cierre;
begin
  perform pg_advisory_xact_lock(hashtext('fruver_novedades|' || p_fecha || '|' || p_tipo));
  select * into fila from fruver_novedades_cierre where fecha = p_fecha and tipo = p_tipo;
  if not found or not fila.cerrado then raise exception 'NOVEDADES_ABIERTAS'; end if;
  if fila.envio is distinct from p_esperado then raise exception 'ENVIO_NOVEDADES_CAMBIO'; end if;
  update fruver_novedades_cierre set envio = p_envio where fecha = p_fecha and tipo = p_tipo returning * into fila;
  return fila;
end $$;

-- Igual que en 007, más: no se reabre lo que ya está (o pudo quedar) en SIESA.
create or replace function public.fruver_novedades_cerrar(p_fecha date, p_tipo text, p_cerrar boolean, p_usuario text)
returns public.fruver_novedades_cierre language plpgsql security definer set search_path = public as $$
declare fila public.fruver_novedades_cierre;
begin
  perform pg_advisory_xact_lock(hashtext('fruver_novedades|' || p_fecha || '|' || p_tipo));
  if not p_cerrar and exists (select 1 from fruver_novedades_cierre where fecha = p_fecha and tipo = p_tipo
      and envio->>'estado' in ('enviando', 'enviado', 'incierto')) then
    raise exception 'NOVEDADES_ENVIADAS';
  end if;
  insert into fruver_novedades_cierre (fecha, tipo, cerrado, por, en) values (p_fecha, p_tipo, p_cerrar, p_usuario, now())
  on conflict (fecha, tipo) do update set cerrado = excluded.cerrado, por = excluded.por, en = excluded.en
  returning * into fila;
  return fila;
end $$;

revoke all on function public.fruver_novedades_envio_guardar(date, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fruver_novedades_cerrar(date, text, boolean, text) from public, anon, authenticated;
