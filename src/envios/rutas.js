import express from "express";
import { fechaValida, respuestaError } from "../http.js";
import { HORA_PUBLICACION_TEXTO, ahoraColombia, sugeridoPublicado, sumarDias } from "../pedidos/reglas.js";
import { leerBorrador } from "./borrador.js";
import { leerEnvio } from "./reglas.js";
import { borradorDeSede, borrarBorradorSede, envioDeSede, enviosEntre, guardarBorradorSede, registrarEnvio } from "./servicio.js";

/** Días máximos que abarca una consulta de Seguimiento. */
export const RANGO_MAXIMO = 92;

/**
 * Para que el seguimiento sirva tiene que haber alguien: sin usuario
 * identificado no se envía nada, en NINGÚN modo de FRUVER_AUTH (en `report` y
 * `off` el middleware deja pasar sin usuario; acá no).
 */
export const exigirUsuario = (mensaje) => (request, response, next) => {
  if (request.usuario?.email) return next();
  return response.status(401).json({ ok: false, error: mensaje });
};
export const requiereUsuario = exigirUsuario("Inicie sesión para enviar el pedido de su sede.");

/**
 * No se envía antes de la publicación: una pestaña abierta desde ayer todavía
 * tiene en pantalla un sugerido viejo y podría mandarlo.
 */
export function sugeridoAbierto(reloj = ahoraColombia) {
  return (_request, response, next) => {
    if (sugeridoPublicado(reloj().hora)) return next();
    return response.status(409).json({ ok: false, error: `El sugerido de hoy se publica a las ${HORA_PUBLICACION_TEXTO}. Envíe el pedido después de esa hora.` });
  };
}

/** Lee `desde` y `hasta` de Seguimiento. Por defecto, las últimas dos semanas y lo que viene. */
export function leerRango(query, hoy) {
  const desde = String(query.desde || sumarDias(hoy, -14));
  const hasta = String(query.hasta || sumarDias(hoy, 7));
  if (!fechaValida(desde) || !fechaValida(hasta)) return { error: "Las fechas no son válidas." };
  if (desde > hasta) return { error: "La fecha inicial es posterior a la final." };
  if (sumarDias(desde, RANGO_MAXIMO) < hasta) return { error: `El rango puede ser de hasta ${RANGO_MAXIMO} días.` };
  return { desde, hasta };
}

/** Sugerido por sede: ver el pedido ya enviado y enviar uno. */
export function rutasEnvio({ supabase }) {
  const router = express.Router();

  router.get("/", async (request, response) => {
    const bodega = String(request.query.bodega || "");
    const entrega = String(request.query.entrega || "");
    if (!bodega || !fechaValida(entrega)) return response.status(400).json({ ok: false, error: "Falta la sede o la fecha de entrega." });
    try {
      return response.json({ ok: true, data: await envioDeSede({ supabase, bodega, entrega }) });
    } catch (error) {
      return respuestaError(response, error, "No fue posible consultar el pedido de la sede.");
    }
  });

  router.post("/", requiereUsuario, sugeridoAbierto(), async (request, response) => {
    const leido = leerEnvio(request.body);
    if (leido.error) return response.status(400).json({ ok: false, error: leido.error });
    const { fecha: hoy } = ahoraColombia();
    if (leido.envio.fecha_entrega <= hoy) {
      return response.status(400).json({ ok: false, error: "La entrega tiene que ser después de hoy." });
    }
    try {
      const data = await registrarEnvio({ supabase, ...leido, usuario: request.usuario });
      // Enviado, el borrador ya no sirve. Si no se puede borrar no pasa nada: con el pedido enviado
      // la pantalla no lo muestra y la base no deja guardarlo más (PEDIDO_YA_ENVIADO).
      await borrarBorradorSede({ supabase, bodega: leido.envio.bodega, entrega: leido.envio.fecha_entrega })
        .catch((error) => console.error("No fue posible borrar el borrador del pedido enviado.", error.message));
      return response.status(201).json({ ok: true, data });
    } catch (error) {
      return respuestaError(response, error, "No fue posible enviar el pedido.");
    }
  });

  return router;
}

/**
 * Borrador del pedido en el servidor: lo que lleva escrito el líder, para que
 * pueda seguir en otro equipo (Líderes, 2026-11-27; sql/009_borrador_sugerido.sql).
 * Si otro equipo guardó después, responde 409 con lo último (`actual`) para que
 * la pantalla lo cargue sin otra consulta.
 */
export function rutasBorrador({ supabase, reloj = () => new Date() }) {
  const router = express.Router();

  router.get("/", async (request, response) => {
    const bodega = String(request.query.bodega || "");
    const entrega = String(request.query.entrega || "");
    if (!bodega || !fechaValida(entrega)) return response.status(400).json({ ok: false, error: "Falta la sede o la fecha de entrega." });
    try {
      return response.json({ ok: true, data: await borradorDeSede({ supabase, bodega, entrega }) });
    } catch (error) {
      return respuestaError(response, error, "No fue posible traer lo que lleva escrito del pedido.");
    }
  });

  router.put("/", exigirUsuario("Inicie sesión para guardar el pedido de su sede."), async (request, response) => {
    const leido = leerBorrador(request.body);
    if (leido.error) return response.status(400).json({ ok: false, error: leido.error });
    if (leido.entrega <= ahoraColombia(reloj()).fecha) {
      return response.status(400).json({ ok: false, error: "La entrega tiene que ser después de hoy." });
    }
    try {
      return response.json({ ok: true, data: await guardarBorradorSede({ supabase, ...leido, usuario: request.usuario }) });
    } catch (error) {
      if (error?.codigo !== "BORRADOR_DESACTUALIZADO") return respuestaError(response, error, "No fue posible guardar el pedido en el servidor.");
      // Si tampoco se puede leer lo último, va sin `actual`: la pantalla lo toma como un error y reintenta.
      const actual = await borradorDeSede({ supabase, bodega: leido.bodega, entrega: leido.entrega }).catch(() => undefined);
      return response.status(409).json({
        ok: false, codigo: error.codigo, error: "El pedido se cambió desde otro equipo. Se cargó lo último que quedó guardado.",
        ...(actual !== undefined && { actual }),
      });
    }
  });

  return router;
}

/** Seguimiento: los pedidos enviados en un rango de fechas de entrega. */
export function rutasSeguimiento({ supabase }) {
  const router = express.Router();
  router.get("/", async (request, response) => {
    const rango = leerRango(request.query, ahoraColombia().fecha);
    if (rango.error) return response.status(400).json({ ok: false, error: rango.error });
    try {
      return response.json({ ok: true, data: { ...rango, envios: await enviosEntre({ supabase, ...rango }) } });
    } catch (error) {
      return respuestaError(response, error, "No fue posible consultar el seguimiento.");
    }
  });
  return router;
}
