import express from "express";
import { ErrorPublico, respuestaError } from "../http.js";
import { leerEntrega } from "../operaciones/reglas.js";
import { configDeFila, filasMargen, leerMargen, resumenMargen } from "./reglas.js";

/* Margen de venta por entrega (sql/008_margen_venta.sql). Permiso propio
   (RUTAS.margen): ve costos de compra, como Auditoría. */

export function rutasMargen({ supabase }) {
  const router = express.Router();
  const manejar = (accion) => async (req, res) => {
    try { await accion(req, res); } catch (error) { respuestaError(res, error, "No fue posible consultar o guardar el margen de venta."); }
  };
  const vista = async (entrega) => {
    const [operaciones, margenes] = await Promise.all([
      supabase.select("fruver_operaciones", { select: "estado", fecha_entrega: `eq.${entrega}` }),
      supabase.select("fruver_margen", { select: "*", fecha_entrega: `eq.${entrega}` })]);
    const fila = margenes[0] || null;
    const config = configDeFila(fila);
    const filas = operaciones[0] ? filasMargen(operaciones[0].estado, config) : [];
    return { entrega, hayOperacion: Boolean(operaciones[0]), config, guardado: fila ? { por: fila.por, en: fila.actualizado } : null,
      filas, resumen: resumenMargen(filas) };
  };

  router.get("/", manejar(async (req, res) => {
    res.json({ ok: true, data: await vista(leerEntrega(String(req.query.entrega || ""))) });
  }));
  router.post("/", manejar(async (req, res) => {
    if (!req.usuario?.email) throw new ErrorPublico("Inicie sesión para guardar el margen.", 401);
    const m = leerMargen(req.body);
    await supabase.rpc("fruver_margen_guardar", { p_fecha: m.entrega, p_general: m.general, p_redondeo: m.redondeo,
      p_items: m.items, p_usuario: req.usuario.email });
    res.json({ ok: true, data: await vista(m.entrega) });
  }));
  return router;
}
