/* Lectura y escritura de los pedidos enviados (Supabase de la intranet). */

import { respuestaBorrador } from "./borrador.js";
import { respuestaEnvio } from "./reglas.js";

const SELECT = "id,bodega,sede_nombre,fecha_entrega,dias,enviado_por,enviado_en,parametros,"
  + "fruver_envio_lineas(item,descripcion,subgrupo,um,sugerido,cantidad,origen,disponible,venta_esperada,merma,ultimo_precio)";

/** Guarda el pedido y devuelve cómo quedó. Falla con PEDIDO_YA_ENVIADO si la sede ya envió. */
export async function registrarEnvio({ supabase, envio, lineas, usuario }) {
  const id = await supabase.rpc("fruver_registrar_envio", {
    p_envio: { ...envio, enviado_por: usuario.email, enviado_por_id: usuario.userId || null },
    p_lineas: lineas,
  });
  const filas = await supabase.select("fruver_envios", { select: SELECT, id: `eq.${id}` });
  return respuestaEnvio(filas[0]);
}

/** El pedido que ya envió una sede para esa entrega, o null. */
export async function envioDeSede({ supabase, bodega, entrega }) {
  const filas = await supabase.select("fruver_envios", { select: SELECT, bodega: `eq.${bodega}`, fecha_entrega: `eq.${entrega}` });
  return filas?.[0] ? respuestaEnvio(filas[0]) : null;
}

/* Borrador del pedido (sql/009_borrador_sugerido.sql). */
const SELECT_BORRADOR = "bodega,fecha_entrega,datos,version,actualizado_por,actualizado_en";
const unaFila = (r) => (Array.isArray(r) ? r[0] : r) || null;

/** Lo que lleva escrito la sede para esa entrega, o null. */
export async function borradorDeSede({ supabase, bodega, entrega }) {
  const filas = await supabase.select("fruver_borradores_sugerido", { select: SELECT_BORRADOR, bodega: `eq.${bodega}`, fecha_entrega: `eq.${entrega}` });
  return respuestaBorrador(filas?.[0]);
}

/** Guarda el borrador si `version` es la de la base (si no, BORRADOR_DESACTUALIZADO). */
export async function guardarBorradorSede({ supabase, bodega, entrega, version, datos, usuario }) {
  const fila = await supabase.rpc("fruver_borrador_guardar", {
    p_bodega: bodega, p_entrega: entrega, p_datos: datos, p_version: version, p_usuario: usuario.email,
  });
  return respuestaBorrador(unaFila(fila));
}

export async function borrarBorradorSede({ supabase, bodega, entrega }) {
  await supabase.rpc("fruver_borrador_borrar", { p_bodega: bodega, p_entrega: entrega });
}

/** Solo qué sedes enviaron para esa entrega y cuándo: sin líneas. Barato para consultar seguido. */
export async function sedesQueEnviaron({ supabase, entrega }) {
  const filas = await supabase.select("fruver_envios", { select: "bodega,sede_nombre,enviado_en", fecha_entrega: `eq.${entrega}` });
  return (filas || []).map((f) => ({ bodega: f.bodega, sedeNombre: f.sede_nombre, enviadoEn: f.enviado_en }));
}

/** Pedidos enviados con entrega entre `desde` y `hasta` (incluidas). */
export async function enviosEntre({ supabase, desde, hasta }) {
  const filas = await supabase.select("fruver_envios", {
    select: SELECT,
    and: `(fecha_entrega.gte.${desde},fecha_entrega.lte.${hasta})`,
    order: "fecha_entrega.desc,enviado_en.desc",
  });
  return (filas || []).map(respuestaEnvio);
}
