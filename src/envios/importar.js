import express from "express";
import { ErrorPublico, fechaValida, respuestaError } from "../http.js";
import { ahoraColombia, sumarDias } from "../pedidos/reglas.js";
import { consultarCatalogoFruver } from "../pedidos/servicio.js";
import { NOMBRES_SEDES } from "../sedes.js";
import { CANTIDAD_MAXIMA, RENGLONES_MAXIMOS } from "./reglas.js";
import { registrarEnvio } from "./servicio.js";

/* Importar pedidos de las tiendas desde Excel (Tomás: Importar.html +
   importarPedidos). El front lee el archivo y empareja sede y producto; acá se
   valida todo de nuevo y cada pedido entra por el MISMO camino que el envío de
   la sede (fruver_registrar_envio), marcado `parametros.importado`.

   Diferencias con Tomás, a propósito:
   - No reemplaza ni suma: un pedido enviado no se reabre (§6). Si la sede ya
     envió, ese pedido se salta y se informa.
   - La fecha es la de ENTREGA (como toda la app), de hoy a 7 días.
   - No entra a un día cerrado en el CEDI. */

export const PEDIDOS_MAXIMOS = 50;
export const DIAS_ADELANTE = 7;
const CACHE_CATALOGO_MS = 30 * 60 * 1000;
const fallar = (mensaje) => { throw new ErrorPublico(mensaje, 400); };
const redondeo3 = (v) => Math.round(v * 1000) / 1000;

/** Cuerpo del POST → { archivo, pedidos: [{ bodega, entrega, lineas: [{ item, cantidad }] }] }. */
export function leerImportacion(body, { productos, hoy }) {
  const archivo = String(body?.archivo || "").trim().slice(0, 120) || null;
  const pedidos = body?.pedidos;
  if (!Array.isArray(pedidos) || !pedidos.length) fallar("No hay pedidos para importar.");
  if (pedidos.length > PEDIDOS_MAXIMOS) fallar(`Se pueden importar hasta ${PEDIDOS_MAXIMOS} pedidos a la vez.`);
  const vistos = new Set();
  return { archivo, pedidos: pedidos.map((p) => {
    const bodega = String(p?.bodega || "").trim();
    if (!NOMBRES_SEDES[bodega]) fallar("Hay un pedido con una sede que no existe.");
    const entrega = String(p?.entrega || "");
    if (!fechaValida(entrega)) fallar("Hay un pedido con una fecha de entrega no válida.");
    if (entrega < hoy || entrega > sumarDias(hoy, DIAS_ADELANTE)) fallar(`La fecha de entrega va de hoy a ${DIAS_ADELANTE} días adelante.`);
    const clave = `${bodega}|${entrega}`;
    if (vistos.has(clave)) fallar(`${NOMBRES_SEDES[bodega]} está dos veces para la misma entrega.`);
    vistos.add(clave);
    if (!Array.isArray(p.lineas) || !p.lineas.length) fallar(`El pedido de ${NOMBRES_SEDES[bodega]} no tiene productos.`);
    if (p.lineas.length > RENGLONES_MAXIMOS) fallar(`El pedido de ${NOMBRES_SEDES[bodega]} tiene demasiados productos.`);
    const items = new Set();
    const lineas = p.lineas.map((l) => {
      const item = String(l?.item || "").trim();
      const producto = productos.get(item);
      if (!producto) fallar(`El producto ${item || "(vacío)"} no está en el catálogo de fruver.`);
      if (items.has(item)) fallar(`${producto.descripcion} está repetido en el pedido de ${NOMBRES_SEDES[bodega]}.`);
      items.add(item);
      const cantidad = l.cantidad;
      if (typeof cantidad !== "number" || !Number.isFinite(cantidad) || cantidad <= 0 || cantidad > CANTIDAD_MAXIMA) {
        fallar(`La cantidad de ${producto.descripcion} en ${NOMBRES_SEDES[bodega]} no es válida.`);
      }
      return { producto, cantidad: redondeo3(cantidad) };
    });
    return { bodega, entrega, lineas };
  }) };
}

/** Renglón de fruver_envio_lineas: sin sugerido (no lo vio nadie), por eso origen "agregado". */
const renglon = ({ producto, cantidad }) => ({ item: producto.item, descripcion: producto.descripcion, subgrupo: producto.subgrupo || null,
  um: producto.um || null, sugerido: null, cantidad, origen: "agregado", disponible: null, venta_esperada: null, merma: null, ultimo_precio: null });

export function rutasImportar({ supabase, pool, catalogo = consultarCatalogoFruver, reloj = () => new Date() }) {
  const router = express.Router();
  let cache = null;
  const productos = async () => {
    if (!cache || reloj() - cache.en > CACHE_CATALOGO_MS) {
      cache = { en: reloj(), mapa: new Map((await catalogo({ pool })).map((p) => [String(p.item), p])) };
    }
    return cache.mapa;
  };
  const manejar = (accion) => async (req, res) => {
    try { await accion(req, res); } catch (error) { respuestaError(res, error, "No fue posible importar los pedidos."); }
  };

  router.get("/catalogo", manejar(async (_req, res) => {
    res.json({ ok: true, data: { productos: [...(await productos()).values()].map(({ item, descripcion, um }) => ({ item, descripcion, um })),
      sedes: Object.entries(NOMBRES_SEDES).map(([codigo, nombre]) => ({ codigo, nombre })), diasAdelante: DIAS_ADELANTE } });
  }));

  router.post("/", manejar(async (req, res) => {
    if (!req.usuario?.email) throw new ErrorPublico("Inicie sesión para importar pedidos.", 401);
    const { archivo, pedidos } = leerImportacion(req.body, { productos: await productos(), hoy: ahoraColombia(reloj()).fecha });
    const entregas = [...new Set(pedidos.map((p) => p.entrega))];
    const operaciones = await supabase.select("fruver_operaciones", { select: "fecha_entrega,cerrado:estado->cierreDia->cerrado",
      fecha_entrega: `in.(${entregas.join(",")})` });
    const cerradas = new Set(operaciones.filter((o) => o.cerrado === true).map((o) => o.fecha_entrega));
    const resultados = [];
    // Uno por uno: cada pedido es su propia transacción; uno que falla no tumba a los demás.
    for (const p of pedidos) {
      const base = { bodega: p.bodega, sede: NOMBRES_SEDES[p.bodega], entrega: p.entrega, productos: p.lineas.length };
      if (cerradas.has(p.entrega)) { resultados.push({ ...base, estado: "dia_cerrado" }); continue; }
      try {
        await registrarEnvio({ supabase, usuario: req.usuario, lineas: p.lineas.map(renglon),
          envio: { bodega: p.bodega, sede_nombre: NOMBRES_SEDES[p.bodega], fecha_entrega: p.entrega, dias: 1, inventario_en: null,
            parametros: { importado: true, archivo } } });
        resultados.push({ ...base, estado: "importado" });
      } catch (error) {
        if (error.codigo === "PEDIDO_YA_ENVIADO") resultados.push({ ...base, estado: "ya_enviado" });
        else resultados.push({ ...base, estado: "error", error: "No se pudo guardar. Intente de nuevo." });
      }
    }
    res.json({ ok: true, data: { resultados } });
  }));
  return router;
}
