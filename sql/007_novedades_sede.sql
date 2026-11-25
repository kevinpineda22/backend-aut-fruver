-- =============================================================================
-- Automatización Fruver — averías y transformaciones de las sedes (2026-11-24)
--
-- Como «Averías» y «Transformaciones» de la app de Tomás (Novedades.html).
-- Son POR DÍA Y POR SEDE, no por entrega: por eso no van en fruver_operaciones
-- (cada reporte versionaría toda la operación y las sedes chocarían entre sí).
-- Cada reporte es una fila; el id lo pone el cliente (reintentar no duplica).
-- Quitar no borra: marca anulada_en (queda quién y cuándo).
--
-- Auditoría (Viviana) genera el plano de cada tipo; al generarlo, ese tipo se
-- CIERRA para las sedes ese día (fruver_novedades_cierre). Registrar, anular y
-- cerrar toman el mismo candado por (fecha, tipo): nada entra a medio cerrar.
--
-- RLS sin políticas: solo el backend (clave secreta) lee y escribe.
-- Correr UNA vez en el SQL Editor del Supabase de la intranet, ANTES del deploy.
-- Es idempotente.
-- =============================================================================

create table if not exists public.fruver_novedades (
  id           uuid        primary key,
  fecha        date        not null,                -- día del reporte (Colombia)
  bodega       text        not null,
  tipo         text        not null check (tipo in ('averia', 'transformacion')),
  datos        jsonb       not null,                -- avería: item, um, cantidad, motivo… · transformación: salidas, entradas
  obs          text        not null default '',
  creado_por   text        not null,
  creado_en    timestamptz not null default now(),
  anulada_en   timestamptz,
  anulada_por  text
);
create index if not exists fruver_novedades_fecha_idx on public.fruver_novedades (fecha, tipo);

create table if not exists public.fruver_novedades_cierre (
  fecha    date        not null,
  tipo     text        not null check (tipo in ('averia', 'transformacion')),
  cerrado  boolean     not null,
  por      text        not null,
  en       timestamptz not null default now(),
  primary key (fecha, tipo)
);

-- Costo fijo de respaldo de lo que entra por transformación (Tomás: costostransf).
create table if not exists public.fruver_transformacion_costos (
  item         text        primary key,
  costo        numeric     not null check (costo >= 0),
  por          text        not null,
  actualizado  timestamptz not null default now()
);

alter table public.fruver_novedades enable row level security;
alter table public.fruver_novedades_cierre enable row level security;
alter table public.fruver_transformacion_costos enable row level security;

create or replace function public.fruver_novedad_registrar(p_id uuid, p_fecha date, p_bodega text, p_tipo text,
  p_datos jsonb, p_obs text, p_usuario text)
returns public.fruver_novedades language plpgsql security definer set search_path = public as $$
declare fila public.fruver_novedades;
begin
  perform pg_advisory_xact_lock(hashtext('fruver_novedades|' || p_fecha || '|' || p_tipo));
  select * into fila from fruver_novedades where id = p_id;
  if found then
    if fila.fecha <> p_fecha or fila.bodega <> p_bodega or fila.tipo <> p_tipo or fila.datos <> p_datos then
      raise exception 'SOLICITUD_REUTILIZADA';
    end if;
    return fila;                                     -- reintento de una respuesta perdida
  end if;
  if exists (select 1 from fruver_novedades_cierre where fecha = p_fecha and tipo = p_tipo and cerrado) then
    raise exception 'NOVEDADES_CERRADAS';
  end if;
  insert into fruver_novedades (id, fecha, bodega, tipo, datos, obs, creado_por)
  values (p_id, p_fecha, p_bodega, p_tipo, p_datos, coalesce(p_obs, ''), p_usuario) returning * into fila;
  return fila;
end $$;

create or replace function public.fruver_novedad_anular(p_id uuid, p_bodega text, p_usuario text)
returns public.fruver_novedades language plpgsql security definer set search_path = public as $$
declare fila public.fruver_novedades;
begin
  select * into fila from fruver_novedades where id = p_id;
  if not found or fila.bodega <> p_bodega then raise exception 'NOVEDAD_NO_EXISTE'; end if;
  perform pg_advisory_xact_lock(hashtext('fruver_novedades|' || fila.fecha || '|' || fila.tipo));
  if exists (select 1 from fruver_novedades_cierre where fecha = fila.fecha and tipo = fila.tipo and cerrado) then
    raise exception 'NOVEDADES_CERRADAS';
  end if;
  update fruver_novedades set anulada_en = coalesce(anulada_en, now()), anulada_por = coalesce(anulada_por, p_usuario)
  where id = p_id returning * into fila;
  return fila;
end $$;

create or replace function public.fruver_novedades_cerrar(p_fecha date, p_tipo text, p_cerrar boolean, p_usuario text)
returns public.fruver_novedades_cierre language plpgsql security definer set search_path = public as $$
declare fila public.fruver_novedades_cierre;
begin
  perform pg_advisory_xact_lock(hashtext('fruver_novedades|' || p_fecha || '|' || p_tipo));
  insert into fruver_novedades_cierre (fecha, tipo, cerrado, por, en) values (p_fecha, p_tipo, p_cerrar, p_usuario, now())
  on conflict (fecha, tipo) do update set cerrado = excluded.cerrado, por = excluded.por, en = excluded.en
  returning * into fila;
  return fila;
end $$;

create or replace function public.fruver_transformacion_costos_guardar(p_costos jsonb, p_usuario text)
returns setof public.fruver_transformacion_costos language plpgsql security definer set search_path = public as $$
begin
  insert into fruver_transformacion_costos (item, costo, por, actualizado)
  select key, value::numeric, p_usuario, now() from jsonb_each_text(p_costos)
  on conflict (item) do update set costo = excluded.costo, por = excluded.por, actualizado = excluded.actualizado;
  return query select * from fruver_transformacion_costos order by item;
end $$;

revoke all on function public.fruver_novedad_registrar(uuid, date, text, text, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.fruver_novedad_anular(uuid, text, text) from public, anon, authenticated;
revoke all on function public.fruver_novedades_cerrar(date, text, boolean, text) from public, anon, authenticated;
revoke all on function public.fruver_transformacion_costos_guardar(jsonb, text) from public, anon, authenticated;
