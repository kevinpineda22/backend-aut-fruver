import { isDeepStrictEqual } from "node:util";
import { ErrorPublico, fechaValida } from "../http.js";
import { CONECTOR_ENTRADA, ErrorEntrada, armarEntradaAlmacen, leerFactura } from "../siesa/entradaAlmacen.js";
import { inicialContado, inventarioContado, leerConteo } from "./cierreDia.js";
import { cambiosDesdeCierre, leerCamion } from "./camiones.js";
import { leerPlano } from "./planoDespacho.js";
import { leerReciboTienda } from "./reciboTienda.js";

export const redondear = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const uuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const motivosCompra = new Set([
  "Stock de seguridad",
  "Producto agotado",
  "Inventario fantasma en el acopio PV009: las existencias registradas no están disponibles físicamente.",
]);

/* Motivos de una diferencia en el recibo. El recibo es a ciegas: el motivo se
   pide en el resumen, cuando ya se ve la diferencia, nunca al capturar. */
export const MOTIVOS_RECIBO = [
  "Faltante del proveedor",
  "Producto rechazado por calidad",
  "Entrega parcial: el resto llega en otro recibo",
  "Exceso enviado por el proveedor",
  "Diferencia de peso o de empaque",
  "Otro",
];

export function leerEntrega(valor) {
  if (typeof valor !== "string" || !fechaValida(valor)
    || new Date(`${valor}T00:00:00Z`).toISOString().slice(0, 10) !== valor) fallar("La fecha de entrega no es válida.");
  return valor;
}

export function leerAccion(body) {
  if (!body || !uuid(body.solicitud) || !Number.isSafeInteger(body.version) || body.version < 0) {
    fallar("Recargue la operación: faltan su identificador o versión.");
  }
  if (!["abrir", "pedidos", "compra", "compras", "recibo", "recibo_ciego", "recibo_novedades", "despacho", "despachos", "ajuste", "costo", "entrada_siesa", "entrada_siesa_anular", "entrada_siesa_enviar", "conteo_cedi", "conteo_cedi_reabrir", "despacho_producto", "cierre_camion", "plano_despacho", "recibo_tienda"].includes(body.tipo)) fallar("La operación no es válida.");
  const a = { solicitud: body.solicitud, version: body.version, tipo: body.tipo };
  if (["conteo_cedi", "conteo_cedi_reabrir"].includes(a.tipo)) return leerConteo(body, a);
  if (a.tipo === "cierre_camion") return leerCamion(body, a);
  if (a.tipo === "plano_despacho") return leerPlano(body, a);
  if (a.tipo === "recibo_tienda") return leerReciboTienda(body, a);
  if (["entrada_siesa", "entrada_siesa_anular", "entrada_siesa_enviar"].includes(a.tipo)) {
    if (typeof body.nit !== "string" || !body.nit.trim() || body.nit.length > 100) fallar("Seleccione el proveedor de la entrada.");
    a.nit = body.nit.trim();
    if (a.tipo === "entrada_siesa") {
      try { a.factura = leerFactura(body.factura); } catch (e) { fallar(e.message); }
    } else if (a.tipo === "entrada_siesa_anular") {
      if (typeof body.motivo !== "string" || !body.motivo.trim() || body.motivo.length > 500) fallar("Explique por qué anula la aprobación.");
      a.motivo = body.motivo.trim();
    }
    return a;
  }
  if (a.tipo === "recibo_novedades") {
    if (typeof body.nit !== "string" || !body.nit.trim() || body.nit.length > 100) fallar("Seleccione el proveedor del recibo.");
    if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) fallar("Indique el motivo de al menos un producto.");
    a.nit = body.nit.trim();
    a.lineas = body.lineas.map((l) => {
      if (typeof l?.item !== "string" || !l.item.trim() || l.item.length > 100) fallar("Seleccione el producto del motivo.");
      if (!MOTIVOS_RECIBO.includes(l.motivo)) fallar("Seleccione un motivo de la lista.");
      if (l.observacion != null && (typeof l.observacion !== "string" || l.observacion.length > 500)) fallar("La observación admite hasta 500 caracteres.");
      const observacion = l.observacion?.trim() || "";
      if (l.motivo === "Otro" && !observacion) fallar("Explique el motivo cuando elige «Otro».");
      return { item: l.item.trim(), motivo: l.motivo, observacion };
    });
    if (new Set(a.lineas.map((l) => l.item)).size !== a.lineas.length) fallar("Hay productos repetidos en los motivos.");
    return a;
  }
  // Despacho por producto (como la app de Tomás): un producto repartido entre varias sedes.
  if (a.tipo === "despacho_producto") {
    if (typeof body.item !== "string" || !body.item.trim() || body.item.length > 100) fallar("Seleccione el producto a despachar.");
    if (body.motivo != null && (typeof body.motivo !== "string" || body.motivo.length > 2000)) fallar("El motivo no es válido.");
    if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 100) fallar("Ingrese la cantidad de al menos una sede.");
    a.item = body.item.trim();
    a.motivo = body.motivo?.trim() || "";
    a.lineas = body.lineas.map((linea) => {
      const l = leerAccion({ ...linea, tipo: "despacho", item: a.item, version: a.version });
      if (!l.bodega) fallar("Seleccione la sede de cada cantidad.");
      return { solicitud: l.solicitud, bodega: l.bodega, cantidad: l.cantidad };
    });
    if (new Set(a.lineas.map((l) => l.bodega)).size !== a.lineas.length
      || new Set([a.solicitud, ...a.lineas.map((l) => l.solicitud)]).size !== a.lineas.length + 1) {
      fallar("Hay sedes o identificadores repetidos en el despacho.");
    }
    return a;
  }
  if (a.tipo === "despachos") {
    if (typeof body.bodega !== "string" || !body.bodega.trim() || body.bodega.length > 100) fallar("Seleccione una sede válida.");
    if (body.motivo != null && (typeof body.motivo !== "string" || body.motivo.length > 2000)) fallar("El motivo no es válido.");
    if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) fallar("Ingrese entre 1 y 500 productos para despachar.");
    a.bodega = body.bodega.trim();
    a.motivo = body.motivo?.trim() || "";
    a.lineas = body.lineas.map((linea) => {
      const l = leerAccion({ ...linea, tipo: "despacho", version: a.version });
      if (!l.item) fallar("Seleccione el producto a despachar.");
      return { solicitud: l.solicitud, item: l.item, cantidad: l.cantidad };
    });
    if (new Set(a.lineas.map((l) => l.item)).size !== a.lineas.length
      || new Set([a.solicitud, ...a.lineas.map((l) => l.solicitud)]).size !== a.lineas.length + 1) {
      fallar("Hay productos o identificadores repetidos en el despacho.");
    }
    return a;
  }
  if (a.tipo === "compras") {
    if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) fallar("Seleccione entre 1 y 500 asignaciones a proveedores para comprar.");
    a.lineas = body.lineas.map((linea) => {
      const l = leerAccion({ ...linea, tipo: "compra", version: a.version });
      if (!l.item || !l.nit) fallar("Cada producto debe tener referencia y proveedor.");
      return { solicitud: l.solicitud, item: l.item, nit: l.nit, cantidad: l.cantidad, costo: l.costo, motivo: l.motivo || "" };
    });
    if (new Set(a.lineas.map((l) => JSON.stringify([l.item, l.nit]))).size !== a.lineas.length
      || new Set([a.solicitud, ...a.lineas.map((l) => l.solicitud)]).size !== a.lineas.length + 1) {
      fallar("Hay productos con el mismo proveedor o identificadores repetidos en la compra.");
    }
    return a;
  }
  if (a.tipo === "recibo_ciego") {
    if (typeof body.nit !== "string" || !body.nit.trim() || body.nit.length > 100) fallar("Seleccione el proveedor del recibo.");
    a.nit = body.nit.trim();
    if (!Array.isArray(body.lineas) || !body.lineas.length || body.lineas.length > 500) fallar("Agregue entre 1 y 500 productos al recibo.");
    a.lineas = body.lineas.map((linea) => {
      const l = leerAccion({ ...linea, tipo: "recibo", version: a.version });
      if (!l.item) fallar("Seleccione el producto que está recibiendo.");
      return { solicitud: l.solicitud, item: l.item, cantidad: l.cantidad };
    });
    if (new Set(a.lineas.map((l) => l.item)).size !== a.lineas.length
      || new Set([a.solicitud, ...a.lineas.map((l) => l.solicitud)]).size !== a.lineas.length + 1) {
      fallar("Hay productos o identificadores repetidos en el recibo.");
    }
    return a;
  }
  for (const campo of ["item", "nit", "compraId", "bodega", "objetivoId", "coleccion", "motivo"]) {
    if (body[campo] != null && (typeof body[campo] !== "string" || body[campo].length > 2000)) fallar(`El campo ${campo} no es válido.`);
    if (body[campo] != null) a[campo] = body[campo].trim();
  }
  if (["compra", "recibo", "despacho", "ajuste"].includes(a.tipo)) {
    if (typeof body.cantidad !== "number" || !Number.isFinite(body.cantidad)
      || body.cantidad < (a.tipo === "ajuste" || (a.tipo === "compra" && a.motivo === "Producto agotado") ? 0 : 0.001) || body.cantidad > 1e9
      || Math.abs(redondear(body.cantidad) - body.cantidad) > 1e-8) fallar("Ingrese una cantidad válida, con máximo tres decimales.");
    a.cantidad = body.cantidad;
  }
  if (["compra", "costo"].includes(a.tipo)) {
    if (body.costo != null && (typeof body.costo !== "number" || !Number.isFinite(body.costo) || body.costo < 0 || body.costo > 1e9
      || Math.abs(redondear(body.costo) - body.costo) > 1e-8)) fallar("El costo unitario debe ser un número no negativo con máximo tres decimales, o quedar pendiente.");
    a.costo = body.costo ?? null;
  }
  if (["ajuste", "costo"].includes(a.tipo) && !a.motivo) fallar("Explique el motivo del ajuste.");
  return a;
}

// SIESA expone tanto el item numérico como su referencia A-000123.
export function referenciaItem(valor) {
  const texto = String(valor ?? "").trim();
  const match = /^(?:A-)?0*(\d+)$/i.exec(texto);
  return match ? match[1] : texto;
}

export function productoProveedor(ficha, item) {
  return ficha?.productos?.some((p) => referenciaItem(p.referencia_producto) === referenciaItem(item));
}

const suma = (filas, filtro) => redondear(filas.filter(filtro).reduce((s, f) => s + f.cantidad, 0));
const diferente = (a, b) => Math.abs(a - b) > 0.0005;
const aviso = (codigo, item, esperado, actual, extra = {}) => ({
  codigo, item, esperado, actual, diferencia: redondear(actual - esperado), ...extra,
});

function itemRecibo(estado, recibo) {
  const item = recibo.item || estado.compras.find((c) => c.id === recibo.compraId)?.item;
  if (!item) fallar("Hay un recibo sin producto asociado. Revise la operación en Seguimiento.", 409);
  return item;
}

export function vistaRecibo(estado) {
  const proveedores = new Map();
  for (const c of estado.compras.filter((c) => c.cantidad > 0)) {
    if (!proveedores.has(c.nit)) proveedores.set(c.nit, { nit: c.nit, nombre: c.proveedor, items: [], recibidoHoy: [] });
    const proveedor = proveedores.get(c.nit);
    if (!proveedor.items.includes(c.item)) proveedor.items.push(c.item);
  }
  // Lo ya recibido de cada proveedor en esta entrega, con la hora: evita contar dos veces lo que llegó
  // por partes. NUNCA lo comprado: el recibo sigue a ciegas.
  for (const r of estado.recibos) {
    const nit = r.nit ?? estado.compras.find((c) => c.id === r.compraId)?.nit;
    const proveedor = proveedores.get(nit);
    if (!proveedor) continue;
    const item = itemRecibo(estado, r);
    const p = estado.base.items.find((b) => b.item === item);
    proveedor.recibidoHoy.push({ item, descripcion: p?.descripcion || item, um: p?.um || "", cantidad: r.cantidad, en: r.en || null });
  }
  for (const p of proveedores.values()) p.recibidoHoy.sort((a, b) => (a.en || "").localeCompare(b.en || ""));
  return {
    proveedores: [...proveedores.values()],
    base: { items: estado.base.items.filter((p) => estado.compras.some((c) => c.item === p.item && c.cantidad > 0))
      .map(({ item, descripcion, um }) => ({ item, descripcion, um })) },
    recibos: estado.recibos.map((r) => ({ id: r.id, item: itemRecibo(estado, r), cantidad: r.cantidad })),
  };
}

export function resumenRecibo(estado, lineas = [], nit = null) {
  const proveedor = nit === null ? null : estado.compras.find((c) => c.nit === nit)?.proveedor;
  const reciboDelProveedor = (r) => r.nit === nit
    || (r.compraId && estado.compras.some((c) => c.id === r.compraId && c.nit === nit));
  return estado.base.items.map((p) => {
    const comprado = suma(estado.compras, (c) => c.item === p.item && (nit === null || c.nit === nit));
    const recibido = suma(estado.recibos, (r) => itemRecibo(estado, r) === p.item && (nit === null || reciboDelProveedor(r)));
    return { item: p.item, descripcion: p.descripcion, um: p.um, comprado, recibido,
      ...(nit !== null && { nit, proveedor }),
      enEsteRecibo: suma(lineas, (l) => l.item === p.item), diferencia: redondear(recibido - comprado) };
  }).filter((p) => p.comprado > 0 || p.recibido > 0);
}

/** `ahora` se guarda en cada recibo (`en`) para mostrar a qué hora llegó cada parte. Los recibos viejos no lo tienen. */
export function aplicarReciboCiego(estado, lineas, nit, ahora = new Date()) {
  const nuevo = structuredClone(estado);
  const proveedor = nuevo.compras.find((c) => c.nit === nit && c.cantidad > 0);
  if (!proveedor) fallar("Seleccione un proveedor con compras vigentes para esta entrega.");
  const recibos = [];
  for (const l of lineas) {
    if (!nuevo.base.items.some((p) => p.item === l.item)
      || !nuevo.compras.some((c) => c.item === l.item && c.nit === nit && c.cantidad > 0)) fallar("Seleccione un producto disponible para recibir de este proveedor.");
    if (nuevo.recibos.some((r) => r.id === l.solicitud)) fallar("El recibo ya fue registrado. Recargue la operación.", 409);
    const recibo = { id: l.solicitud, item: l.item, cantidad: l.cantidad, nit, proveedor: proveedor.proveedor, en: ahora.toISOString() };
    nuevo.recibos.push(recibo);
    recibos.push(recibo);
  }
  return { estado: nuevo, evento: { antes: null, despues: recibos, alertas: alertasEstado(nuevo),
    nit, proveedor: proveedor.proveedor, resumen: resumenRecibo(nuevo, recibos, nit),
    motivo: `Recibo a ciegas del proveedor ${proveedor.proveedor} (NIT ${nit}).` } };
}

/** (nit, item) con recibos del proveedor y diferencia contra lo que se le compró. */
function diferenciasRecibo(estado) {
  const nits = new Set(estado.recibos.map((r) => r.nit
    ?? estado.compras.find((c) => c.id === r.compraId)?.nit).filter(Boolean));
  return [...nits].flatMap((nit) => resumenRecibo(estado, [], nit)
    .filter((p) => p.recibido > 0 && diferente(p.recibido, p.comprado)));
}

/** Motivos de las diferencias del recibo. El último motivo de un (nit, item) reemplaza al anterior; el evento guarda ambos. */
export function aplicarNovedadesRecibo(estado, accion, usuario) {
  const nuevo = structuredClone(estado);
  nuevo.novedadesRecibo = nuevo.novedadesRecibo || [];
  const proveedor = nuevo.compras.find((c) => c.nit === accion.nit)?.proveedor;
  if (!proveedor) fallar("El proveedor no tiene compras en esta entrega.");
  const antes = [];
  const despues = [];
  for (const l of accion.lineas) {
    if (!nuevo.compras.some((c) => c.nit === accion.nit && c.item === l.item)) fallar("Al proveedor no se le compró uno de los productos.");
    const previa = nuevo.novedadesRecibo.findIndex((n) => n.nit === accion.nit && n.item === l.item);
    if (previa >= 0) antes.push(nuevo.novedadesRecibo.splice(previa, 1)[0]);
    const fila = { id: accion.solicitud, nit: accion.nit, proveedor, item: l.item, motivo: l.motivo,
      observacion: l.observacion, usuario };
    nuevo.novedadesRecibo.push(fila);
    despues.push(fila);
  }
  return { estado: nuevo, evento: { antes: antes.length ? antes : null, despues, alertas: alertasEstado(nuevo),
    nit: accion.nit, proveedor,
    motivo: accion.lineas.map((l) => `${l.item}: ${l.motivo}${l.observacion ? ` (${l.observacion})` : ""}`).join("\n") } };
}

/**
 * Auditoría (revisar facturas): por proveedor y producto, lo comprado, lo recibido,
 * el costo de cada compra y el motivo de la diferencia. Sin cantidades editables.
 */
export function facturasProveedores(estado) {
  const novedades = estado.novedadesRecibo || [];
  const proveedores = new Map();
  for (const c of estado.compras.filter((c) => c.cantidad > 0)) {
    if (!proveedores.has(c.nit)) proveedores.set(c.nit, { nit: c.nit, proveedor: c.proveedor, lineas: new Map() });
    const lineas = proveedores.get(c.nit).lineas;
    if (!lineas.has(c.item)) lineas.set(c.item, []);
    lineas.get(c.item).push({ id: c.id, cantidad: c.cantidad, costo: c.costo });
  }
  return [...proveedores.values()].map(({ nit, proveedor, lineas }) => {
    const resumen = resumenRecibo(estado, [], nit);
    const filas = [...lineas.entries()].map(([item, compras]) => {
      const p = resumen.find((r) => r.item === item);
      const conCosto = compras.every((c) => c.costo != null);
      const valorComprado = conCosto ? redondear(compras.reduce((s, c) => s + c.costo * c.cantidad, 0)) : null;
      const costoPromedio = conCosto && p.comprado > 0 ? valorComprado / p.comprado : null;
      const novedad = novedades.find((n) => n.nit === nit && n.item === item);
      return { item, descripcion: p.descripcion, um: p.um, compras, comprado: p.comprado, recibido: p.recibido,
        diferencia: p.diferencia, valorComprado,
        valorRecibido: costoPromedio == null ? null : redondear(costoPromedio * p.recibido),
        novedad: novedad ? { motivo: novedad.motivo, observacion: novedad.observacion, usuario: novedad.usuario } : null };
    });
    const total = (campo) => filas.some((f) => f[campo] == null) ? null : redondear(filas.reduce((s, f) => s + f[campo], 0));
    const entrada = entradaVigente(estado, nit);
    return { nit, proveedor, lineas: filas, valorComprado: total("valorComprado"), valorRecibido: total("valorRecibido"),
      costosPendientes: filas.filter((f) => f.valorComprado == null).length,
      sinMotivo: filas.filter((f) => f.recibido > 0 && diferente(f.recibido, f.comprado) && !f.novedad).length,
      entrada, entradaDesactualizada: Boolean(entrada) && !isDeepStrictEqual(movimientosClave(entrada.payload),
        movimientosClave({ Movimientos: lineasEntrada(filas).map((l) => ({ ITEM: String(l.item), Camtidad: l.cantidad, Valor_bruto: l.valor })) })) };
  }).sort((a, b) => a.proveedor.localeCompare(b.proveedor, "es", { sensitivity: "base" }));
}

/* ── Entrada de almacén a SIESA (conector 263231) ────────────────────────────
   Viviana aprueba por proveedor cuando la factura cuadra: costos completos y
   cada diferencia de recibo con su motivo. Va lo RECIBIDO (lo que entró a la
   bodega), no lo comprado: la diferencia con la factura la cobra Contabilidad.

   Estados (2026-11-24). "prueba" = aprobada y SIN enviar (el nombre quedó del
   modo prueba; hay datos guardados con él, por eso no se renombra).
     prueba ──enviar──▶ enviando ──▶ enviado   (SIESA la tiene: se vio en la consulta)
                            │       ├─▶ fallido  (SIESA dijo que no, o no se pudo
                            │       │             preguntar antes: NO se mandó nada)
                            │       └─▶ incierto (se mandó y no se pudo comprobar)
     fallido / incierto ──reintentar──▶ enviando: antes de mandar se vuelve a
     preguntar a SIESA, así que reintentar un incierto que sí llegó lo ADOPTA.
   Se anula solo lo que seguro no está en SIESA: prueba o fallido. */

const entradaVigente = (estado, nit) => (estado.entradasSiesa || []).find((e) => e.nit === nit && e.estado !== "anulada") || null;
const lineasEntrada = (filas) => filas.filter((f) => f.recibido > 0)
  .map((f) => ({ item: f.item, um: f.um, cantidad: f.recibido, valor: f.valorRecibido }));
// Para saber si lo aprobado sigue igual a lo de hoy: ítem, cantidad y valor, sin importar el formato.
const movimientosClave = (payload) => (payload?.Movimientos || [])
  .map((m) => [m.ITEM, Math.round(Number(m.Camtidad) * 1000), Math.round(Number(m.Valor_bruto))]).sort();

export function aplicarEntradaSiesa(estado, accion, { entrega, usuario }) {
  const nuevo = structuredClone(estado);
  const factura = facturasProveedores(nuevo).find((f) => f.nit === accion.nit);
  if (!factura) fallar("El proveedor no tiene compras en esta entrega.");
  if (factura.entrada) fallar(`La entrada de ${factura.proveedor} ya está aprobada (factura ${factura.entrada.factura}). Anúlela para aprobarla de nuevo.`, 409);
  const otra = (nuevo.entradasSiesa || []).find((e) => e.estado !== "anulada" && e.factura.toUpperCase() === accion.factura.toUpperCase());
  if (otra) fallar(`La factura ${accion.factura} ya se usó en la entrada de ${otra.proveedor}.`, 409);
  if (factura.costosPendientes) fallar(`Faltan ${factura.costosPendientes} costos de ${factura.proveedor}. Complételos antes de aprobar.`);
  if (factura.sinMotivo) fallar(`Hay ${factura.sinMotivo} diferencias de recibo sin motivo. Recibo debe registrarlas antes de aprobar.`);
  let payload;
  try {
    payload = armarEntradaAlmacen({ nit: factura.nit, proveedor: factura.proveedor, factura: accion.factura, fecha: entrega,
      lineas: lineasEntrada(factura.lineas) });
  } catch (e) {
    if (e instanceof ErrorEntrada) fallar(e.message);
    throw e;
  }
  const entrada = { id: accion.solicitud, nit: factura.nit, proveedor: factura.proveedor, factura: accion.factura,
    estado: "prueba", conector: CONECTOR_ENTRADA.id, aprobadaPor: usuario, payload };
  nuevo.entradasSiesa = [...(nuevo.entradasSiesa || []), entrada];
  return { estado: nuevo, evento: { antes: null, despues: entrada, alertas: alertasEstado(nuevo), nit: factura.nit,
    proveedor: factura.proveedor,
    motivo: `Entrada de almacén aprobada: ${factura.proveedor}, factura ${accion.factura}. Todavía no se envió a SIESA.` } };
}

/** Un «enviando» de hace más de esto se cayó a mitad de camino (la función murió): se trata como incierto. */
export const ENVIO_COLGADO_MS = 10 * 60_000;
export const envioColgado = (entrada, ahora = new Date()) => entrada?.estado === "enviando"
  && !(ahora.getTime() - Date.parse(entrada.enviandoDesde) < ENVIO_COLGADO_MS);

/** Primer guardado del envío: marca «enviando» ANTES de tocar SIESA. Si otro ya está enviando, choca acá. */
export function prepararEnvioEntrada(estado, nit, { usuario, ahora = new Date() }) {
  const nuevo = structuredClone(estado);
  const entrada = entradaVigente(nuevo, nit);
  if (!entrada) fallar("Ese proveedor no tiene una entrada aprobada.", 409);
  if (entrada.estado === "enviado") fallar(`La entrada de ${entrada.proveedor} ya está en SIESA (${entrada.docto}).`, 409);
  if (entrada.estado === "enviando" && !envioColgado(entrada, ahora)) fallar("La entrada se está enviando. Espere un momento y actualice.", 409);
  if (facturasProveedores(nuevo).find((f) => f.nit === nit)?.entradaDesactualizada) {
    fallar("La entrada aprobada ya no coincide con lo recibido o el costo de hoy. Anúlela y apruébela de nuevo.", 409);
  }
  const antes = { ...entrada };
  Object.assign(entrada, { estado: "enviando", estadoPrevio: entrada.estado === "enviando" ? "incierto" : entrada.estado,
    enviandoDesde: ahora.toISOString(), enviadaPor: usuario, intentos: (entrada.intentos || 0) + 1 });
  return { estado: nuevo, entrada: { ...entrada }, evento: { antes, despues: { ...entrada }, alertas: alertasEstado(nuevo),
    nit: entrada.nit, proveedor: entrada.proveedor, motivo: `Envío a SIESA iniciado: ${entrada.proveedor}, factura ${entrada.factura}.` } };
}

const MOTIVOS_ENVIO = {
  enviado: (e) => e.externa ? `La entrada ya estaba en SIESA (${e.docto}): se adoptó, no se creó otra.` : `Entrada enviada a SIESA: ${e.docto}.`,
  fallido: (e) => `No se envió a SIESA: ${e.detalle}`,
  incierto: (e) => `Se envió a SIESA y no se pudo comprobar que llegó: ${e.detalle}`,
};

/** Segundo guardado: el resultado. Si la entrada ya no está «enviando» (otro guardado ganó), devuelve null. */
export function cerrarEnvioEntrada(estado, id, r, { ahora = new Date() } = {}) {
  const nuevo = structuredClone(estado);
  const entrada = (nuevo.entradasSiesa || []).find((e) => e.id === id);
  if (!entrada || entrada.estado !== "enviando") return null;
  const antes = { ...entrada };
  // Sin enviar (no se pudo preguntar) vuelve a lo que era: un incierto sigue incierto.
  const final = r.estado === "sin_enviar" ? (entrada.estadoPrevio === "incierto" ? "incierto" : "fallido") : r.estado;
  delete entrada.estadoPrevio;
  delete entrada.enviandoDesde;
  Object.assign(entrada, { estado: final, detalle: r.detalle || null, docto: r.docto || entrada.docto || null,
    externa: Boolean(r.externa), sandbox: Boolean(r.sandbox), resueltoEn: ahora.toISOString() });
  if (!entrada.docto) delete entrada.docto;
  if (!entrada.externa) delete entrada.externa;
  if (!entrada.sandbox) delete entrada.sandbox;
  return { estado: nuevo, entrada: { ...entrada }, evento: { antes, despues: { ...entrada }, alertas: alertasEstado(nuevo),
    nit: entrada.nit, proveedor: entrada.proveedor, motivo: MOTIVOS_ENVIO[final](entrada) } };
}

export function anularEntradaSiesa(estado, accion, usuario) {
  const nuevo = structuredClone(estado);
  const entrada = entradaVigente(nuevo, accion.nit);
  if (!entrada) fallar("Ese proveedor no tiene una entrada aprobada.", 409);
  if (!["prueba", "fallido"].includes(entrada.estado)) {
    fallar(entrada.estado === "enviado" ? "La entrada ya está en SIESA: se anula allá, no desde aquí."
      : "La entrada se envió y no se pudo comprobar si llegó. Reintente el envío (primero se verifica en SIESA) antes de anularla.", 409);
  }
  const antes = { ...entrada };
  Object.assign(entrada, { estado: "anulada", anuladaPor: usuario, motivoAnulacion: accion.motivo });
  return { estado: nuevo, evento: { antes, despues: { ...entrada }, alertas: alertasEstado(nuevo), nit: entrada.nit,
    proveedor: entrada.proveedor, motivo: accion.motivo } };
}

export function reporteDespacho(estado, bodega = null, lineas = []) {
  const totales = new Map(estado.base.items.map((p) => [p.item, {
    comprado: suma(estado.compras, (c) => c.item === p.item),
    recibido: suma(estado.recibos, (r) => itemRecibo(estado, r) === p.item),
    despachadoTotal: suma(estado.despachos, (d) => d.item === p.item),
  }]));
  return estado.base.sedes.filter((s) => bodega === null || s.codigo === bodega).flatMap((s) =>
    estado.base.items.filter((p) => Object.hasOwn(p.sedes, s.codigo)).map((p) => {
      const { comprado, recibido, despachadoTotal } = totales.get(p.item);
      const despachadoSede = suma(estado.despachos, (d) => d.item === p.item && d.bodega === s.codigo);
      return { item: p.item, descripcion: p.descripcion, um: p.um, bodega: s.codigo, sede: s.nombre,
        pedido: p.sedes[s.codigo], comprado, recibido, despachadoTotal, despachadoSede,
        enEsteDespacho: suma(lineas, (l) => l.item === p.item && l.bodega === s.codigo),
        disponible: redondear(inicialContado(estado, p) + recibido - despachadoTotal),
        diferenciaSede: redondear(despachadoSede - p.sedes[s.codigo]),
        diferenciaReciboCompra: redondear(recibido - comprado) };
    }));
}

export function aplicarDespachos(estado, accion) {
  const nuevo = structuredClone(estado);
  if (!nuevo.base.sedes.some((s) => s.codigo === accion.bodega)) fallar("Seleccione una sede válida.");
  const filas = [];
  for (const l of accion.lineas) {
    const producto = nuevo.base.items.find((p) => p.item === l.item);
    if (!producto || !Object.hasOwn(producto.sedes, accion.bodega)) fallar("La sede no pidió este producto.");
    if (nuevo.despachos.some((d) => d.id === l.solicitud)) fallar("El despacho ya fue registrado. Recargue la operación.", 409);
    const fila = { id: l.solicitud, item: l.item, bodega: accion.bodega, cantidad: l.cantidad, siesaEstado: "pendiente_conector" };
    nuevo.despachos.push(fila);
    filas.push(fila);
  }
  revisarExistencias(nuevo, filas.map((f) => f.item));
  const alertas = alertasEstado(nuevo);
  const relevantes = alertas.filter((a) => filas.some((f) => f.item === a.item)
    && (["DESPACHO_SIN_EXISTENCIAS", "DESPACHO_COMPRA_RECIBO_DIFERENTE"].includes(a.codigo)
      || (a.codigo === "DESPACHO_DIFERENTE" && a.bodega === accion.bodega)));
  if (relevantes.length && !accion.motivo) fallar("Hay diferencias entre pedido, compra, recibo o despacho. Ingrese un motivo para continuar.");
  return { estado: nuevo, evento: { antes: null, despues: filas, alertas, motivo: accion.motivo || null,
    reporteDespacho: reporteDespacho(nuevo, accion.bodega, filas), siesaEstado: "pendiente_conector" } };
}

/* Con el inventario CONTADO (cierre del día anterior) el despacho no puede pasar
   de conteo + recibido: es el SIN_STOCK de la app de Tomás. Con el inventario
   de SIESA no se bloquea (puede ser fantasma); queda la alerta con motivo. */
function revisarExistencias(estado, items) {
  if (!inventarioContado(estado)) return;
  for (const item of new Set(items)) {
    const p = estado.base.items.find((x) => x.item === item);
    const recibido = suma(estado.recibos, (r) => itemRecibo(estado, r) === item);
    const existencia = redondear(inicialContado(estado, p) + recibido);
    const despachado = suma(estado.despachos, (d) => d.item === item);
    if (despachado > existencia + 0.0005) {
      const um = p?.um ? ` ${p.um}` : "";
      fallar(`Sin existencias de ${p?.descripcion || item}: entre el conteo del CEDI y lo recibido hay ${existencia}${um} para todas las sedes, y con este despacho saldrían ${despachado}${um}.`);
    }
  }
}

export function aplicarDespachoProducto(estado, accion) {
  const nuevo = structuredClone(estado);
  const producto = nuevo.base.items.find((p) => p.item === accion.item);
  if (!producto) fallar("El producto no está en los pedidos de esta entrega.");
  const filas = [];
  for (const l of accion.lineas) {
    if (!Object.hasOwn(producto.sedes, l.bodega)) fallar("Una de las sedes no pidió este producto.");
    if (nuevo.despachos.some((d) => d.id === l.solicitud)) fallar("El despacho ya fue registrado. Recargue la operación.", 409);
    const fila = { id: l.solicitud, item: producto.item, bodega: l.bodega, cantidad: l.cantidad, siesaEstado: "pendiente_conector" };
    nuevo.despachos.push(fila);
    filas.push(fila);
  }
  revisarExistencias(nuevo, [producto.item]);
  const alertas = alertasEstado(nuevo);
  const relevantes = alertas.filter((a) => a.item === producto.item
    && (["DESPACHO_SIN_EXISTENCIAS", "DESPACHO_COMPRA_RECIBO_DIFERENTE"].includes(a.codigo)
      || (a.codigo === "DESPACHO_DIFERENTE" && filas.some((f) => f.bodega === a.bodega))));
  if (relevantes.length && !accion.motivo) fallar("Hay diferencias entre pedido, compra, recibo o despacho. Ingrese un motivo para continuar.");
  return { estado: nuevo, evento: { antes: null, despues: filas, alertas, motivo: accion.motivo || null,
    reporteDespacho: reporteDespacho(nuevo, null, filas).filter((p) => p.item === producto.item), siesaEstado: "pendiente_conector" } };
}

export function alertasEstado(estado) {
  const alertas = [];
  for (const p of estado.base.items) {
    const comprado = suma(estado.compras, (c) => c.item === p.item);
    if (p.comprar == null) alertas.push({ codigo: "REFERENCIA_SIN_INVENTARIO", item: p.item });
    else if (diferente(comprado, p.comprar)) alertas.push(aviso("COMPRA_DIFERENTE", p.item, p.comprar, comprado));
    const recibido = suma(estado.recibos, (r) => itemRecibo(estado, r) === p.item);
    if (estado.recibos.some((r) => r.item === p.item) && diferente(recibido, comprado)) {
      alertas.push(aviso("RECIBO_PRODUCTO_DIFERENTE", p.item, comprado, recibido));
    }
    const despachado = suma(estado.despachos, (d) => d.item === p.item);
    const existencia = redondear(inicialContado(estado, p) + recibido);
    if (despachado > existencia + 0.0005) {
      alertas.push(aviso("DESPACHO_SIN_EXISTENCIAS", p.item, existencia, despachado));
    }
    if (despachado > 0 && diferente(recibido, comprado)) {
      alertas.push(aviso("DESPACHO_COMPRA_RECIBO_DIFERENTE", p.item, comprado, recibido));
    }
    for (const [bodega, cantidad] of Object.entries(p.sedes)) {
      const enviado = suma(estado.despachos, (d) => d.item === p.item && d.bodega === bodega);
      if (diferente(enviado, cantidad)) alertas.push(aviso("DESPACHO_DIFERENTE", p.item, cantidad, enviado, { bodega }));
    }
  }
  for (const c of estado.compras) {
    const recibido = suma(estado.recibos, (r) => r.compraId === c.id);
    if (!estado.recibos.some((r) => r.item === c.item) && diferente(recibido, c.cantidad)) {
      alertas.push(aviso("RECIBO_DIFERENTE", c.item, c.cantidad, recibido, { compraId: c.id }));
    }
    if (c.costo == null && c.cantidad > 0) alertas.push({ codigo: "COSTO_PENDIENTE", item: c.item, compraId: c.id });
  }
  // Diferencia de recibo sin motivo: no bloquea (el recibo ya está guardado), pero queda a la vista.
  const novedades = estado.novedadesRecibo || [];
  for (const p of diferenciasRecibo(estado)) {
    if (!novedades.some((n) => n.nit === p.nit && n.item === p.item)) {
      alertas.push(aviso("RECIBO_SIN_MOTIVO", p.item, p.comprado, p.recibido, { nit: p.nit, proveedor: p.proveedor }));
    }
  }
  // Camión cerrado cuyo despacho cambió después: el plano a SIESA llevaría otra cosa.
  for (const bodega of Object.keys(estado.camiones || {})) {
    const cambios = cambiosDesdeCierre(estado, bodega);
    if (cambios.length) alertas.push({ codigo: "CAMION_DESACTUALIZADO", bodega, cambios: cambios.length });
  }
  // Entrada aprobada que ya no coincide con lo recibido o el costo de hoy: hay que anularla y volver a aprobar.
  if ((estado.entradasSiesa || []).some((e) => e.estado !== "anulada")) {
    for (const f of facturasProveedores(estado).filter((x) => x.entradaDesactualizada)) {
      alertas.push({ codigo: "ENTRADA_DESACTUALIZADA", nit: f.nit, proveedor: f.proveedor, factura: f.entrada.factura });
    }
  }
  return alertas;
}

export function baseDeCompra(datos) {
  if (!Array.isArray(datos.envios) || datos.avisoEnvios) fallar("No se pudieron leer los pedidos enviados. No se puede abrir la compra.", 503);
  if (!datos.envios.some((e) => e.enviado)) fallar("Ninguna sede ha enviado pedido para esta fecha.");
  return {
    inventarioEn: datos.inventario.consultadoEn,
    sedes: datos.sedes,
    envios: datos.envios.filter((e) => e.enviado).map((e) => ({
      bodega: e.bodega, sedeNombre: datos.sedes.find((s) => s.codigo === e.bodega)?.nombre || e.bodega,
    })),
    items: datos.items.filter((p) => !p.armado && p.pedidoTiendas > 0).map((p) => ({
      item: p.item, descripcion: p.descripcion, um: p.um, pedidoTiendas: p.pedidoTiendas,
      comprar: p.acopioDisponible == null ? null : redondear(Math.max(0, p.pedidoTiendas - p.acopioDisponible)),
      acopioDisponible: p.acopioDisponible,
      sedes: Object.fromEntries(Object.entries(p.sedes)
        .filter(([bodega, l]) => datos.envios.some((e) => e.bodega === bodega && e.enviado) && l.pedido != null)
        .map(([bodega, l]) => [bodega, l.pedido])),
    })),
  };
}

/** Historial inmutable: el estado cambia, pero cada evento conserva antes/después. */
export function aplicarAccion(estado, accion, proveedor = null, compraEnLote = false) {
  const nuevo = structuredClone(estado);
  const producto = nuevo.base.items.find((p) => p.item === accion.item);
  let antes = null;
  let despues;
  let item;
  if (accion.tipo === "compra") {
    if (!producto || !proveedor || !productoProveedor(proveedor, producto.item)) fallar("El proveedor no vende este producto o no pertenece al pedido.");
    if (nuevo.compras.some((c) => c.id === accion.solicitud)) fallar("El identificador del producto ya fue registrado. Recargue la operación.", 409);
    item = producto.item;
    despues = { id: accion.solicitud, item, nit: proveedor.datos.nit,
      proveedor: proveedor.datos.nombre_comercial || proveedor.datos.razon_social,
      cantidad: accion.cantidad, costo: accion.costo, motivo: accion.motivo || null };
    nuevo.compras.push(despues);
  } else if (accion.tipo === "recibo") {
    const compra = nuevo.compras.find((c) => c.id === accion.compraId);
    if (!compra || compra.cantidad === 0) fallar("Seleccione una compra vigente.");
    item = compra.item;
    despues = { id: accion.solicitud, compraId: compra.id, cantidad: accion.cantidad };
    nuevo.recibos.push(despues);
  } else if (accion.tipo === "despacho") {
    if (!producto || !Object.hasOwn(producto.sedes, accion.bodega)) fallar("La sede no pidió este producto.");
    item = producto.item;
    despues = { id: accion.solicitud, item, bodega: accion.bodega, cantidad: accion.cantidad, siesaEstado: "pendiente_conector" };
    nuevo.despachos.push(despues);
    revisarExistencias(nuevo, [item]);
  } else if (["ajuste", "costo"].includes(accion.tipo)) {
    const coleccion = accion.tipo === "costo" ? "compras" : accion.coleccion;
    if (!["compras", "recibos", "despachos"].includes(coleccion)) fallar("El ajuste no es válido.");
    const fila = nuevo[coleccion].find((f) => f.id === accion.objetivoId);
    if (!fila) fallar("El registro a ajustar ya no existe.", 409);
    antes = { ...fila };
    if (accion.tipo === "costo") fila.costo = accion.costo;
    else fila.cantidad = accion.cantidad;
    despues = { ...fila };
    item = fila.item || nuevo.compras.find((c) => c.id === fila.compraId).item;
    if (coleccion === "despachos" && accion.cantidad > antes.cantidad) revisarExistencias(nuevo, [item]);
  } else fallar("La acción requiere una operación abierta.");
  const alertas = alertasEstado(nuevo);
  const relevantes = alertas.filter((a) => {
    if (a.item !== item) return false;
    if (accion.tipo === "compra") return !compraEnLote && ["COMPRA_DIFERENTE", "REFERENCIA_SIN_INVENTARIO"].includes(a.codigo);
    if (accion.tipo === "recibo") return a.codigo === "RECIBO_DIFERENTE" && a.compraId === accion.compraId;
    if (accion.tipo === "despacho") return ["DESPACHO_SIN_EXISTENCIAS", "DESPACHO_COMPRA_RECIBO_DIFERENTE"].includes(a.codigo)
      || (a.codigo === "DESPACHO_DIFERENTE" && a.bodega === accion.bodega);
    return false;
  });
  if (relevantes.length && !accion.motivo) fallar("Hay diferencias de cantidades o inventario. Ingrese un motivo para continuar.");
  if (accion.tipo === "compra" && relevantes.length && !motivosCompra.has(accion.motivo)) {
    fallar("Seleccione un motivo de compra: Stock de seguridad, Producto agotado o inventario fantasma.");
  }
  return { estado: nuevo, evento: { antes, despues, alertas, motivo: accion.motivo || null } };
}

export function aplicarCompras(estado, lineas, proveedores) {
  let nuevo = estado;
  const detalles = [];
  for (const linea of lineas) {
    const resultado = aplicarAccion(nuevo, { ...linea, tipo: "compra" }, proveedores.get(linea.nit), true);
    nuevo = resultado.estado;
    detalles.push(resultado.evento);
  }
  const alertas = alertasEstado(nuevo);
  for (const linea of lineas) {
    if (!linea.motivo && alertas.some((a) => a.item === linea.item
      && ["COMPRA_DIFERENTE", "REFERENCIA_SIN_INVENTARIO"].includes(a.codigo))) {
      fallar("Hay diferencias de cantidades o inventario. Ingrese un motivo para continuar.");
    }
    if (alertas.some((a) => a.item === linea.item && ["COMPRA_DIFERENTE", "REFERENCIA_SIN_INVENTARIO"].includes(a.codigo))
      && !motivosCompra.has(linea.motivo)) {
      fallar("Seleccione un motivo de compra: Stock de seguridad, Producto agotado o inventario fantasma.");
    }
  }
  return { estado: nuevo, evento: {
    antes: null, despues: detalles.map((e) => e.despues), detalles, alertas,
    motivo: lineas.filter((l) => l.motivo).map((l) => `${l.item}: ${l.motivo}`).join("\n") || null,
  } };
}
