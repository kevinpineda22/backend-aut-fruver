/* =============================================================================
   API de Automatización Fruver — punto de entrada

   Vercel detecta este archivo como la app Express (exporta `default`). No crear
   `index.js`, `server.js` ni `app.js` dentro de `src/`.

   Un módulo por carpeta en `src/` (hoy: `pedidos`, el cálculo del sugerido).
   Cada sección del front tiene su permiso (RUTAS) y su ruta acá abajo, detrás
   de `requiereModulo`.

   Lee la réplica de SIESA en Postgres (`merkahorro_siesa`, solo lectura) y el
   inventario en vivo de SIESA (consulta estándar). No escribe en ninguno: lo
   que escribe son pedidos, compras, recibos y despachos en el Supabase de la
   intranet (sql/002_pedidos_enviados.sql y sql/003_operaciones.sql).
   ============================================================================= */

import "dotenv/config";
import process from "node:process";
import cors from "cors";
import express from "express";
import { requiereModulo } from "./src/auth/middleware.js";
import { modoAuth } from "./src/auth/permisos.js";
import { crearResolverAcceso } from "./src/auth/supabaseAuth.js";
import { origenesPermitidos, originPermitido } from "./src/config/cors.js";
import { pool, postgresConfigurado } from "./src/config/db.js";
import { respuestaError } from "./src/http.js";
import { crearSupabaseAdmin } from "./src/config/supabaseAdmin.js";
import { manejadorAsertividad } from "./src/asertividad/rutas.js";
import { manejadorCumplimiento } from "./src/cumplimiento/rutas.js";
import { cronAutorizado, manejadorFotoSugerido } from "./src/fotos/rutas.js";
import { rutasBorrador, rutasEnvio, rutasSeguimiento } from "./src/envios/rutas.js";
import { manejadorCompra, manejadorSugerido } from "./src/pedidos/rutas.js";
import { crearClienteInventario } from "./src/siesa/inventario.js";
import { rutasProveedores } from "./src/proveedores/rutas.js";
import { crearAlmacenProveedores, crearClienteProveedoresSiesa } from "./src/proveedores/siesa.js";
import { crearClientePrecios } from "./src/precios/connekta.js";
import { crearAlmacenPrecios } from "./src/precios/copia.js";
import { LISTAS_PRECIO } from "./src/sedes.js";
import { rutasPrecios } from "./src/precios/rutas.js";
import { rutasOperaciones } from "./src/operaciones/rutas.js";
import { crearEnvioEntrada } from "./src/siesa/entradaEnvio.js";
import { crearFlujoEntrada } from "./src/siesa/entradaFlujo.js";
import { crearEnvioDespacho, crearFlujoDespacho } from "./src/siesa/despachoEnvio.js";
import { rutasNovedades } from "./src/novedades/rutas.js";
import { crearEnvioNovedades, crearFlujoNovedades } from "./src/novedades/envioSiesa.js";
import { rutasMargen } from "./src/margen/rutas.js";
import { rutasImportar } from "./src/envios/importar.js";

/** Ruta del sistema en el front. Cada sección es una ruta hija con su permiso:
    quien tiene asignada `/automatizacion-fruver` entra a todas; a un líder se le
    asigna solo `/automatizacion-fruver/sugerido`. */
export const RUTA_MODULO = "/automatizacion-fruver";
export const RUTAS = {
  sugerido: `${RUTA_MODULO}/sugerido`,
  compra: `${RUTA_MODULO}/pedidos`,
  seguimiento: `${RUTA_MODULO}/seguimiento`,
  asertividad: `${RUTA_MODULO}/asertividad`,
  cumplimiento: `${RUTA_MODULO}/cumplimiento`,
  proveedores: `${RUTA_MODULO}/proveedores`,
  precios: `${RUTA_MODULO}/precios`,
  recibo: `${RUTA_MODULO}/recibo`,
  // Recibo en tienda: cuelga de Sugerido para que el líder de sede ya lo tenga, sin asignar otro permiso.
  tienda: `${RUTA_MODULO}/sugerido/recibo`,
  // Averías y transformaciones de la sede: también cuelga de Sugerido (el líder ya lo tiene).
  novedades: `${RUTA_MODULO}/sugerido/novedades`,
  // Margen de venta: ve costos de compra, permiso propio.
  margen: `${RUTA_MODULO}/margen`,
  despacho: `${RUTA_MODULO}/despacho`,
  // Revisa facturas y el consolidado de despacho; corrige costos, nunca cantidades (operaciones/rutas.js).
  auditoria: `${RUTA_MODULO}/auditoria`,
  // Cierre del día en el CEDI: conteo físico del acopio. Módulo propio (reunión 2026-11-25): lo hace
  // quien cuenta, que no tiene por qué ver facturas ni costos. Auditoría lo sigue teniendo.
  cierre: `${RUTA_MODULO}/cierre`,
};

const allowedOrigins = origenesPermitidos(process.env.FRUVER_ALLOWED_ORIGINS);
const modo = modoAuth(process.env.FRUVER_AUTH);
const resolverAcceso = crearResolverAcceso({
  url: process.env.SUPABASE_URL,
  anonKey: process.env.SUPABASE_ANON_KEY,
});
const inventario = crearClienteInventario();
const supabase = crearSupabaseAdmin({
  url: process.env.SUPABASE_URL,
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
});
// La última lectura de SIESA queda en Supabase: abrir Precios no espera los ~13 s de Connekta.
const precios = crearClientePrecios({
  almacen: crearAlmacenPrecios({ supabase }),
  listas: Object.values(LISTAS_PRECIO),
});
// Proveedores: SIESA manda (Contabilidad los crea allá). Misma idea de copia que precios.
const proveedoresSiesa = crearClienteProveedoresSiesa({ almacen: crearAlmacenProveedores({ supabase }) });
// Entrada de almacén a SIESA (conector 263231): apagada sin FRUVER_ENTRADA_SIESA=1 o FRUVER_SIESA_SANDBOX=1.
const envioEntrada = crearEnvioEntrada();
const flujoEntrada = crearFlujoEntrada({ supabase, envio: envioEntrada });
// Despacho a SIESA (CTI 67, conector 264092): apagado sin FRUVER_DESPACHO_SIESA=1 o FRUVER_SIESA_SANDBOX=1.
const flujoDespacho = crearFlujoDespacho({ supabase, envio: crearEnvioDespacho() });
// Averías y transformaciones a SIESA (conector 264150): apagado sin FRUVER_NOVEDADES_SIESA=1 o FRUVER_SIESA_SANDBOX=1.
const flujoNovedades = crearFlujoNovedades({ supabase, envio: crearEnvioNovedades() });

console.log(`[auth] FRUVER_AUTH=${modo}`);

export const app = express();

app.disable("x-powered-by");
app.use(cors({
  origin(origin, callback) {
    try {
      callback(null, originPermitido(origin, allowedOrigins));
    } catch {
      callback(null, false);
    }
  },
}));
app.use("/api/fruver/proveedores", express.json({ limit: "2mb" }));
app.use("/api/fruver/proveedores", (error, _request, response, next) => {
  if (error.type === "entity.too.large" || error.type === "entity.parse.failed") {
    return response.status(error.status).json({
      ok: false,
      error: error.type === "entity.too.large" ? "El portafolio supera el tamaño máximo de 2 MB por solicitud." : "El JSON de la solicitud no es válido.",
    });
  }
  return next(error);
});
app.use("/api/fruver/operaciones", express.json({ limit: "256kb" }));
app.use(express.json({ limit: "32kb" }));

app.get("/", (_request, response) => {
  response.json({
    ok: true,
    servicio: "API de Automatizacion Fruver",
    configuracion: {
      postgres: postgresConfigurado,
      siesa: inventario.configurado,
      precios: precios.configurado,
      proveedores: proveedoresSiesa.configurado,
      entradaSiesa: envioEntrada.sandbox() ? "sandbox" : envioEntrada.autorizado() ? "activa" : "apagada",
      sesion: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY),
      pedidos: supabase.configurado,
      cors: allowedOrigins.length > 0,
    },
  });
});

app.get(["/api", "/api/salud"], async (_request, response) => {
  try {
    const result = await pool.query("SELECT NOW() AS ahora");
    response.json({ ok: true, data: { servicio: "API de Automatizacion Fruver", ahora: result.rows[0].ahora } });
  } catch (error) {
    respuestaError(response, error, "PostgreSQL no esta disponible.");
  }
});

/* `no-store`: el sugerido depende del inventario de este momento y va detrás
   de un token. Nunca `public` (el CDN se lo serviría a cualquiera). */
app.use("/api/fruver", (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

const acceso = (ruta) => requiereModulo(ruta, { modo, resolverAcceso });

// Sugerido por sede (los líderes): el cálculo, y ver/enviar el pedido de la sede.
app.get("/api/fruver/sugerido", acceso(RUTAS.sugerido), manejadorSugerido({ pool, inventario }));
app.use("/api/fruver/sugerido/envio", acceso(RUTAS.sugerido), rutasEnvio({ supabase }));
// Lo que lleva escrito el líder, para seguir en otro equipo (sql/009_borrador_sugerido.sql).
app.use("/api/fruver/sugerido/borrador", acceso(RUTAS.sugerido), rutasBorrador({ supabase }));

// Compra (compras): el cálculo con lo que enviaron las sedes encima.
app.get("/api/fruver/pedidos/sugerido", acceso(RUTAS.compra), manejadorCompra({ pool, inventario, supabase }));

// Seguimiento: ¿las sedes pidieron lo sugerido?
app.use("/api/fruver/seguimiento", acceso(RUTAS.seguimiento), rutasSeguimiento({ supabase }));

// Asertividad: ¿cuánto se equivocó la venta esperada contra lo vendido?
app.get("/api/fruver/asertividad", acceso(RUTAS.asertividad), manejadorAsertividad({ pool }));

// Cumplimiento: ¿cuánto de lo que se le compró a cada proveedor llegó? Son
// compras, costos y nombres de proveedores: siempre con sesión y permiso, como Operaciones.
app.get("/api/fruver/cumplimiento",
  requiereModulo(RUTAS.cumplimiento, { modo: "enforce", resolverAcceso }),
  manejadorCumplimiento({ supabase, pool }));

// Foto diaria del sugerido de compra (Vercel Cron, vercel.json). Sin usuario:
// la protege CRON_SECRET. Guarda lo que el sistema recomendó comprar y con qué datos.
app.get("/api/fruver/cron/foto-sugerido", cronAutorizado(), manejadorFotoSugerido({ pool, inventario, supabase }));

// Precios: etiquetas de góndola con el precio vigente de SIESA y la ubicación en la tienda.
app.use("/api/fruver/precios", acceso(RUTAS.precios), rutasPrecios({ precios, pool, supabase }));

// Proveedores: SIESA manda; acá solo se agrega portafolio, contactos y ubicación.
// Hay contactos personales: siempre con sesión y permiso.
app.use("/api/fruver/proveedores",
  requiereModulo(RUTAS.proveedores, { modo: "enforce", resolverAcceso }),
  rutasProveedores({ supabase, pool, proveedoresSiesa }));

for (const seccion of ["compra", "recibo", "despacho", "seguimiento", "auditoria", "tienda", "cierre"]) {
  app.use(`/api/fruver/operaciones/${seccion}`,
    requiereModulo(RUTAS[seccion], { modo: "enforce", resolverAcceso }),
    (req, _res, next) => { req.fruverSeccion = seccion; next(); },
    rutasOperaciones({ supabase, pool, inventario, proveedoresSiesa, flujoEntrada, flujoDespacho }));
}

// Averías y transformaciones (sql/007): la sede reporta; Auditoría ve todo y genera los planos.
app.use("/api/fruver/novedades/sede", requiereModulo(RUTAS.novedades, { modo: "enforce", resolverAcceso }));
app.use("/api/fruver/novedades/auditoria", requiereModulo(RUTAS.auditoria, { modo: "enforce", resolverAcceso }));
app.use("/api/fruver/novedades", rutasNovedades({ supabase, pool, flujoNovedades }));

// Importar pedidos de las tiendas desde Excel (Compra): entran como envío de la sede, marcados.
app.use("/api/fruver/pedidos/importar", requiereModulo(RUTAS.compra, { modo: "enforce", resolverAcceso }), rutasImportar({ supabase, pool }));

// Margen de venta por entrega (sql/008).
app.use("/api/fruver/margen", requiereModulo(RUTAS.margen, { modo: "enforce", resolverAcceso }), rutasMargen({ supabase }));

app.use((error, _request, response, next) => {
  if (error.type === "entity.too.large" || error.type === "entity.parse.failed") {
    return response.status(error.status).json({ ok: false, error: "El JSON no es válido o supera el tamaño permitido." });
  }
  return next(error);
});

app.use((_request, response) => {
  response.status(404).json({ ok: false, error: "Ruta no encontrada." });
});

export default app;
