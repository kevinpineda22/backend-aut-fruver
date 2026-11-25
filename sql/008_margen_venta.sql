-- =============================================================================
-- Automatización Fruver — margen de venta por entrega (2026-11-24)
--
-- Como «Margen de venta» de la app de Tomás (Margen.html): precio sugerido =
-- costo promedio de la compra ÷ (1 − margen). Margen general, redondeo y un
-- margen propio por ítem. Es configuración por entrega, no mercancía: va
-- aparte de fruver_operaciones para no versionar la operación (y chocar con
-- Compra) cada vez que se cambia un porcentaje. El último que guarda gana,
-- como en Tomás.
--
-- RLS sin políticas: solo el backend (clave secreta) lee y escribe.
-- Correr UNA vez en el SQL Editor del Supabase de la intranet, ANTES del deploy.
-- Es idempotente.
-- =============================================================================

create table if not exists public.fruver_margen (
  fecha_entrega date        primary key,
  general       numeric     check (general is null or (general >= 0 and general < 100)),
  redondeo      integer     not null default 0 check (redondeo in (0, 10, 50, 100)),
  items         jsonb       not null default '{}'::jsonb,
  por           text        not null,
  actualizado   timestamptz not null default now()
);

alter table public.fruver_margen enable row level security;

create or replace function public.fruver_margen_guardar(p_fecha date, p_general numeric, p_redondeo integer, p_items jsonb, p_usuario text)
returns public.fruver_margen language plpgsql security definer set search_path = public as $$
declare
  fila fruver_margen;
begin
  insert into fruver_margen (fecha_entrega, general, redondeo, items, por, actualizado)
  values (p_fecha, p_general, p_redondeo, coalesce(p_items, '{}'::jsonb), p_usuario, now())
  on conflict (fecha_entrega) do update set general = excluded.general, redondeo = excluded.redondeo,
    items = excluded.items, por = excluded.por, actualizado = excluded.actualizado
  returning * into fila;
  return fila;
end $$;

revoke all on function public.fruver_margen_guardar(date, numeric, integer, jsonb, text) from public, anon, authenticated;
