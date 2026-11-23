-- =============================================================================
-- Automatización Fruver — proveedores desde SIESA (2026-11-23)
--
-- Antes: el directorio de proveedores era una lista cargada a mano
-- (proveedores_fruver), y cualquiera con permiso creaba o borraba proveedores.
-- Ahora SIESA manda: Contabilidad crea los proveedores allá; Fruver los LEE de
-- Connekta (src/proveedores/siesa.js) y el administrador del sistema solo agrega:
--
--   - el portafolio (qué productos vende)      → proveedores_fruver (sin cambios)
--   - contactos y teléfonos adicionales         → proveedores_fruver (sin cambios)
--   - la dirección o el local                   → fruver_proveedores_ubicacion (NUEVA)
--
-- Y una copia de la última lectura de SIESA, para que la pantalla abra al
-- instante en una instancia nueva de Vercel (como fruver_precios_copia).
--
-- RLS sin políticas: solo el backend (clave secreta) lee y escribe, y escribe
-- solo con las funciones de abajo.
-- Correr UNA vez en el SQL Editor del Supabase de la intranet. Es idempotente.
-- No toca datos existentes.
-- =============================================================================

-- 1. Última lectura de proveedores de SIESA (una sola fila) -------------------

create table if not exists public.fruver_proveedores_siesa_copia (
  id              smallint    primary key default 1 check (id = 1),
  filas           jsonb       not null,
  consultado_en   timestamptz not null,
  actualizado_en  timestamptz not null default now()
);

alter table public.fruver_proveedores_siesa_copia enable row level security;

-- Guarda la lectura solo si es MÁS NUEVA que la guardada: dos instancias que
-- leen SIESA a la vez no se pisan con una lectura más vieja.
create or replace function public.fruver_guardar_copia_proveedores(
  p_filas         jsonb,
  p_consultado_en timestamptz
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'COPIA_VACIA';
  end if;
  insert into public.fruver_proveedores_siesa_copia (id, filas, consultado_en, actualizado_en)
  values (1, p_filas, p_consultado_en, now())
  on conflict (id) do update
    set filas          = excluded.filas,
        consultado_en  = excluded.consultado_en,
        actualizado_en = excluded.actualizado_en
    where fruver_proveedores_siesa_copia.consultado_en < excluded.consultado_en;
  return found;
end;
$$;

revoke all on function public.fruver_guardar_copia_proveedores(jsonb, timestamptz) from public, anon, authenticated;

-- 2. Dirección o local de cada proveedor (la agrega el administrador) ---------
-- Una fila por NIT. Independiente del portafolio: se puede anotar la dirección
-- de un proveedor que todavía no tiene productos.

create table if not exists public.fruver_proveedores_ubicacion (
  nit             text        primary key check (char_length(nit) between 1 and 100),
  direccion       text        check (direccion is null or char_length(direccion) <= 500),
  local           text        check (local is null or char_length(local) <= 200),
  actualizado_por text,
  actualizado_en  timestamptz not null default now()
);

alter table public.fruver_proveedores_ubicacion enable row level security;

-- Guarda (o borra, si las dos vienen vacías) la ubicación. Devuelve lo guardado.
create or replace function public.fruver_guardar_ubicacion_proveedor(
  p_nit       text,
  p_direccion text,
  p_local     text,
  p_usuario   text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direccion text := nullif(btrim(coalesce(p_direccion, '')), '');
  v_local     text := nullif(btrim(coalesce(p_local, '')), '');
  v_fila      public.fruver_proveedores_ubicacion;
begin
  if p_nit is null or btrim(p_nit) = '' then
    raise exception 'NIT_INVALIDO';
  end if;
  if v_direccion is null and v_local is null then
    delete from public.fruver_proveedores_ubicacion where nit = btrim(p_nit);
    return jsonb_build_object('nit', btrim(p_nit), 'direccion', null, 'local', null);
  end if;
  insert into public.fruver_proveedores_ubicacion (nit, direccion, local, actualizado_por, actualizado_en)
  values (btrim(p_nit), v_direccion, v_local, p_usuario, now())
  on conflict (nit) do update
    set direccion       = excluded.direccion,
        local           = excluded.local,
        actualizado_por = excluded.actualizado_por,
        actualizado_en  = excluded.actualizado_en
  returning * into v_fila;
  return to_jsonb(v_fila);
end;
$$;

revoke all on function public.fruver_guardar_ubicacion_proveedor(text, text, text, text) from public, anon, authenticated;
