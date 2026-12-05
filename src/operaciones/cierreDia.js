import { ErrorPublico } from "../http.js";
import { sumarDias } from "../pedidos/reglas.js";

/* Cierre del día en el CEDI (lógica de la app de Tomás, Apps Script).

   Al terminar el despacho de una entrega, Auditoría cuenta lo que quedó
   FÍSICAMENTE en el acopio PV009 y cierra el día. Ese conteo es el inventario
   inicial de la entrega siguiente:
   - Compra = pedido de las sedes − conteo (no el inventario de SIESA, que a
     veces es "fantasma").
   - Despacho no puede pasar de conteo + recibido (`SIN_STOCK` en la app vieja).
   Lo que no se cuenta queda en 0. Se busca el último cierre hasta 7 días atrás:
   el del domingo sirve el martes, porque el lunes no hay operación.
   Con el día cerrado, compra, recibo y despacho de esa entrega quedan en
   consulta (los costos y la entrada a SIESA siguen abiertos para Auditoría). */

export const DIAS_ATRAS_CONTEO = 7;
const redondear = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const clave = (v) => {
  const texto = String(v ?? "").trim();
  return /^(?:A-)?0*(\d+)$/i.exec(texto)?.[1] ?? texto;
};

/** Acciones que mueven mercancía o cambian lo pedido: no se permiten con el día cerrado. */
export const ACCIONES_FISICAS = new Set(["pedidos", "compra", "compras", "recibo", "recibo_ciego", "recibo_novedades", "recibo_rechazo", "producto_oportunidad",
  "despacho", "despachos", "despacho_producto", "cierre_camion", "ajuste"]);

export function revisarDiaAbierto(estado, accion) {
  if (estado?.cierreDia?.cerrado && ACCIONES_FISICAS.has(accion.tipo)) {
    fallar("El día está cerrado en el CEDI: esta entrega solo se puede consultar. Si hay que corregir algo, Auditoría puede reabrirlo.", 409);
  }
}

export function leerConteo(body, a) {
  if (a.tipo === "conteo_cedi_reabrir") {
    if (typeof body.motivo !== "string" || !body.motivo.trim() || body.motivo.length > 500) fallar("Explique por qué reabre el día.");
    a.motivo = body.motivo.trim();
    return a;
  }
  if (typeof body.cerrar !== "boolean") fallar("Indique si guarda el conteo o cierra el día.");
  if (!Array.isArray(body.lineas) || body.lineas.length > 2000) fallar("El conteo admite hasta 2.000 productos.");
  a.cerrar = body.cerrar;
  a.lineas = body.lineas.map((l) => {
    if (typeof l?.item !== "string" || !l.item.trim() || l.item.length > 100) fallar("Seleccione el producto contado.");
    for (const campo of ["descripcion", "um"]) {
      if (l[campo] != null && (typeof l[campo] !== "string" || l[campo].length > 200)) fallar("El producto contado no es válido.");
    }
    if (typeof l.cantidad !== "number" || !Number.isFinite(l.cantidad) || l.cantidad < 0 || l.cantidad > 1e9
      || Math.abs(redondear(l.cantidad) - l.cantidad) > 1e-8) fallar("Ingrese una cantidad contada válida, con máximo tres decimales.");
    return { item: l.item.trim(), descripcion: l.descripcion?.trim() || "", um: l.um?.trim() || "", cantidad: l.cantidad };
  });
  if (new Set(a.lineas.map((l) => clave(l.item))).size !== a.lineas.length) fallar("Hay productos repetidos en el conteo.");
  return a;
}

export function aplicarConteo(estado, accion, usuario, ahora = new Date().toISOString()) {
  const anterior = estado.cierreDia || null;
  if (anterior?.cerrado) fallar("El día ya está cerrado en el CEDI. Reábralo para corregir el conteo.", 409);
  const nuevo = structuredClone(estado);
  nuevo.cierreDia = { lineas: accion.lineas, cerrado: accion.cerrar, por: usuario, actualizado: ahora,
    cerradoEn: accion.cerrar ? ahora : null, reaperturas: anterior?.reaperturas || [] };
  return { estado: nuevo, evento: { antes: anterior, despues: nuevo.cierreDia,
    motivo: accion.cerrar ? `Día cerrado en el CEDI con el conteo físico de ${accion.lineas.length} productos; lo no contado queda en 0.`
      : "Conteo físico del CEDI guardado, sin cerrar el día." } };
}

export function reabrirConteo(estado, accion, usuario, ahora = new Date().toISOString()) {
  const anterior = estado.cierreDia;
  if (!anterior?.cerrado) fallar("El día no está cerrado.", 409);
  const nuevo = structuredClone(estado);
  nuevo.cierreDia = { ...anterior, cerrado: false, cerradoEn: null,
    reaperturas: [...(anterior.reaperturas || []), { por: usuario, en: ahora, motivo: accion.motivo, cerradoEn: anterior.cerradoEn }] };
  return { estado: nuevo, evento: { antes: anterior, despues: nuevo.cierreDia, motivo: `Día reabierto: ${accion.motivo}` } };
}

/** El último cierre ANTERIOR a la entrega, de filas `{ fecha_entrega, cierre }`. */
export function conteoAnterior(filas, entrega) {
  const fila = (filas || [])
    .filter((f) => f?.fecha_entrega < entrega && f.fecha_entrega >= sumarDias(entrega, -DIAS_ATRAS_CONTEO)
      && f.cierre?.cerrado && Array.isArray(f.cierre.lineas))
    .sort((a, b) => b.fecha_entrega.localeCompare(a.fecha_entrega))[0];
  return fila ? { entrega: fila.fecha_entrega, cerradoEn: fila.cierre.cerradoEn, por: fila.cierre.por, lineas: fila.cierre.lineas } : null;
}

export async function buscarConteoAnterior(supabase, entrega) {
  const filas = await supabase.select("fruver_operaciones", {
    select: "fecha_entrega,cierre:estado->cierreDia",
    and: `(fecha_entrega.gte.${sumarDias(entrega, -DIAS_ATRAS_CONTEO)},fecha_entrega.lt.${entrega})`,
    order: "fecha_entrega.desc",
  });
  return conteoAnterior(filas, entrega);
}

/** Pone el conteo como inventario inicial: lo no contado queda en 0. Guarda el de SIESA para comparar. */
export function usarConteo(base, conteo) {
  const contado = new Map(conteo.lineas.map((l) => [clave(l.item), l.cantidad]));
  for (const p of base.items) {
    if (!Object.hasOwn(p, "acopioSiesa")) p.acopioSiesa = p.acopioDisponible ?? null;
    p.acopioDisponible = contado.get(clave(p.item)) ?? 0;
    p.comprar = redondear(Math.max(0, p.pedidoTiendas - p.acopioDisponible));
  }
  base.inventarioOrigen = { tipo: "conteo", entrega: conteo.entrega, cerradoEn: conteo.cerradoEn, por: conteo.por };
  return base;
}

export const inventarioContado = (estado) => estado?.base?.inventarioOrigen?.tipo === "conteo";
/** Inventario inicial del acopio para el despacho: el conteo del cierre anterior si lo hay; si no, el de
    SIESA (jefe del CEDI, 2026-11-27: el CEDI despacha con el inventario de SIESA y todavía no se sabe
    cada cuánto se hará el cierre). `acopioDisponible` ya trae uno u otro (usarConteo lo pisa). Un
    inventario negativo o sin dato en SIESA cuenta como 0. */
export const inicialDespacho = (_estado, producto) => Math.max(0, Number(producto?.acopioDisponible) || 0);
