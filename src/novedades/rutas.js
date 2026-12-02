import express from "express";
import { ErrorPublico, fechaValida, respuestaError } from "../http.js";
import { ahoraColombia, sumarDias } from "../pedidos/reglas.js";
import { consultarItemsMaestro } from "../pedidos/consultas.js";
import { consultarCatalogoFruver } from "../pedidos/servicio.js";
import { NOMBRES_SEDES } from "../sedes.js";
import { COSTOS_FIJOS_INICIALES, CONVERSIONES, TRANSFORMADOS } from "./conversiones.js";
import { MOTIVOS_AVERIA, TIPOS, costearTransformacion, costosDeCompra, leerFechaReporte, leerReporte, planoAverias,
  origenesSinCatalogo, planoTransformaciones, productosReportables, vigentes } from "./reglas.js";
import { armarAverias, armarTransformaciones } from "./envioSiesa.js";

/* Averías y transformaciones (sql/007_novedades_sede.sql, sql/010_novedades_envio.sql).
   - `sede` (permiso del líder): reportar y quitar lo de su sede del día.
   - `auditoria` (Viviana): ver todas las sedes, costear, generar el plano
     (que CIERRA ese tipo para las sedes ese día), reabrir y enviar a SIESA
     (conector 264150, src/novedades/envioSiesa.js). */

const SEDES = Object.entries(NOMBRES_SEDES).map(([codigo, nombre]) => ({ codigo, nombre }));
const CACHE_CATALOGO_MS = 30 * 60 * 1000;
const tipoBase = (t) => (t === "averias" ? "averia" : t === "transformaciones" ? "transformacion" : null);

export function rutasNovedades({ supabase, pool, catalogo = consultarCatalogoFruver, maestro = (items) => consultarItemsMaestro(pool, items),
  reloj = () => new Date(), flujoNovedades = null }) {
  const router = express.Router();
  // El catálogo sale de la réplica (varios segundos): una copia por instancia, 30 min.
  let cache = null;
  const productos = async () => {
    if (!cache || reloj() - cache.en > CACHE_CATALOGO_MS) {
      const vendidos = await catalogo({ pool });
      // Lo que solo existe para transformarse (OFERTA para paqueteo) no está en lo vendido: va del maestro.
      const faltan = origenesSinCatalogo(productosReportables(vendidos));
      cache = { en: reloj(), mapa: productosReportables(vendidos, faltan.length ? await maestro(faltan) : []) };
    }
    return cache.mapa;
  };
  const manejar = (accion) => async (req, res) => {
    try { await accion(req, res); } catch (error) { respuestaError(res, error, "No fue posible consultar o guardar las averías y transformaciones."); }
  };
  const hoy = () => ahoraColombia(reloj()).fecha;
  const leerBodega = (v) => {
    const b = String(v ?? "").trim();
    if (!NOMBRES_SEDES[b]) throw new ErrorPublico("Seleccione una sede válida.", 400);
    return b;
  };
  const delDia = async (fecha, bodega) => supabase.select("fruver_novedades", { select: "*", fecha: `eq.${fecha}`,
    ...(bodega && { bodega: `eq.${bodega}` }), order: "creado_en.asc" });
  const cierres = async (fecha) => {
    const filas = await supabase.select("fruver_novedades_cierre", { select: "*", fecha: `eq.${fecha}` });
    return Object.fromEntries(Object.keys(TIPOS).map((t) => [t, filas.find((f) => f.tipo === t) || null]));
  };

  router.get("/sede/productos", manejar(async (_req, res) => {
    const mapa = await productos();
    res.json({ ok: true, data: { productos: [...mapa.values()].filter((p) => p.um), conversiones: CONVERSIONES, motivos: MOTIVOS_AVERIA } });
  }));
  router.get("/sede", manejar(async (req, res) => {
    const fecha = leerFechaReporte(String(req.query.fecha || ""), hoy());
    if (req.query.bodega == null) return res.json({ ok: true, data: { sedes: SEDES } });
    const bodega = leerBodega(req.query.bodega);
    const [filas, cierre] = await Promise.all([delDia(fecha, bodega), cierres(fecha)]);
    res.json({ ok: true, data: { sedes: SEDES, fecha, bodega, averias: vigentes(filas, "averia"), transformaciones: vigentes(filas, "transformacion"),
      cerrado: { averia: !!cierre.averia?.cerrado, transformacion: !!cierre.transformacion?.cerrado } } });
  }));
  router.post("/sede", manejar(async (req, res) => {
    if (!req.usuario?.email) throw new ErrorPublico("Inicie sesión para reportar.", 401);
    const fecha = leerFechaReporte(String(req.body?.fecha || ""), hoy());
    const r = leerReporte(req.body, req.body?.tipo === "anular" ? new Map() : await productos());
    leerBodega(r.bodega);
    const fila = r.tipo === "anular"
      ? await supabase.rpc("fruver_novedad_anular", { p_id: r.id, p_bodega: r.bodega, p_usuario: req.usuario.email })
      : await supabase.rpc("fruver_novedad_registrar", { p_id: r.id, p_fecha: fecha, p_bodega: r.bodega, p_tipo: r.tipo,
        p_datos: r.datos, p_obs: r.obs, p_usuario: req.usuario.email });
    res.status(201).json({ ok: true, data: fila });
  }));

  /** Lo del día que necesitan el panel, el plano y el envío. */
  const cargarDia = async (fecha) => {
    const [filas, cierre, operaciones, fijos] = await Promise.all([delDia(fecha), cierres(fecha),
      supabase.select("fruver_operaciones", { select: "fecha_entrega,compras:estado->compras",
        and: `(fecha_entrega.gte.${sumarDias(fecha, -90)},fecha_entrega.lte.${fecha})`, order: "fecha_entrega.desc" }),
      supabase.select("fruver_transformacion_costos", { select: "item,costo,por,actualizado" })]);
    return { filas, cierre, fijos, costosCompra: costosDeCompra(operaciones),
      costosFijos: { ...COSTOS_FIJOS_INICIALES, ...Object.fromEntries(fijos.map((f) => [f.item, Number(f.costo)])) } };
  };

  router.get("/auditoria", manejar(async (req, res) => {
    const fecha = String(req.query.fecha || "");
    if (!fechaValida(fecha)) throw new ErrorPublico("La fecha no es válida.", 400);
    const { filas, cierre, fijos, costosCompra, costosFijos } = await cargarDia(fecha);
    const averias = vigentes(filas, "averia");
    const transformaciones = vigentes(filas, "transformacion");
    const planos = {};
    for (const [tipo, generar] of [["averia", () => planoAverias(fecha, averias)],
      ["transformacion", () => planoTransformaciones(fecha, transformaciones, costosCompra, costosFijos)]]) {
      try { planos[tipo] = generar(); } catch (e) { if (!(e instanceof ErrorPublico)) throw e; planos[tipo] = { error: e.message }; }
    }
    res.json({ ok: true, data: { fecha,
      sedes: SEDES.map((s) => ({ ...s, averias: averias.filter((a) => a.bodega === s.codigo).length,
        transformaciones: transformaciones.filter((t) => t.bodega === s.codigo).length })),
      averias, anuladas: filas.filter((f) => f.anulada_en).length,
      transformaciones: transformaciones.map((t) => ({ ...t, costeo: costearTransformacion(t.datos, costosCompra, costosFijos) })),
      cierre, planos, envioNovedades: flujoNovedades?.modo() || "apagado",
      costosFijos: [...new Set([...Object.keys(costosFijos), ...TRANSFORMADOS.map((t) => t.item), ...(planos.transformacion.sinCosto || [])])]
        .map((item) => ({ item, descripcion: TRANSFORMADOS.find((t) => t.item === item)?.descripcion
          || Object.values(CONVERSIONES).flat().find((d) => d.item === item)?.descripcion || item, costo: costosFijos[item] ?? null,
        porDefecto: !fijos.some((f) => f.item === item) })) } });
  }));
  router.post("/auditoria", manejar(async (req, res) => {
    if (!req.usuario?.email) throw new ErrorPublico("Inicie sesión.", 401);
    const body = req.body || {};
    if (body.tipo === "costos") {
      const costos = body.costos;
      if (!costos || typeof costos !== "object" || Array.isArray(costos) || Object.keys(costos).length > 200
        || Object.entries(costos).some(([k, v]) => !/^\d{3,8}$/.test(k) || typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1e9)) {
        throw new ErrorPublico("Los costos de respaldo deben ser números no negativos por ítem.", 400);
      }
      return res.status(201).json({ ok: true, data: await supabase.rpc("fruver_transformacion_costos_guardar", { p_costos: costos, p_usuario: req.usuario.email }) });
    }
    const tipo = tipoBase(body.panel);
    if (!tipo || !["cerrar", "reabrir", "enviar"].includes(body.tipo)) throw new ErrorPublico("La operación no es válida.", 400);
    const fecha = String(body.fecha || "");
    if (!fechaValida(fecha)) throw new ErrorPublico("La fecha no es válida.", 400);
    if (body.tipo === "enviar") {
      if (!flujoNovedades) throw new ErrorPublico("El envío a SIESA no está disponible en este servidor.", 503);
      if (body.forzar != null && typeof body.forzar !== "boolean") throw new ErrorPublico("La operación no es válida.", 400);
      const dia = await cargarDia(fecha);
      const armar = () => (tipo === "averia" ? armarAverias(fecha, vigentes(dia.filas, "averia"))
        : armarTransformaciones(fecha, vigentes(dia.filas, "transformacion"), dia.costosCompra, dia.costosFijos));
      const r = await flujoNovedades.enviar({ fecha, tipo, forzar: body.forzar === true, usuario: req.usuario.email, armar });
      return res.status(r.guardado ? 201 : 202).json({ ok: true, data: r });
    }
    res.status(201).json({ ok: true, data: await supabase.rpc("fruver_novedades_cerrar", { p_fecha: fecha, p_tipo: tipo, p_cerrar: body.tipo === "cerrar", p_usuario: req.usuario.email }) });
  }));
  return router;
}
