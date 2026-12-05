import { ErrorPublico } from "../http.js";
import { alertasEstado, exigirMotivoExceso, revisarExistencias } from "./reglas.js";
import { sedePuedeRecibir } from "./oportunidad.js";

/* Cierre de camión por sede (como "Cierre y camiones" de la app de Tomás).

   Al terminar de despachar una sede se registra qué camión lleva la mercancía
   (camión, placa, conductor, hora, responsable, precinto) y se guarda una COPIA
   de lo despachado en ese momento. La copia la arma el backend con los
   despachos guardados, no la pantalla. Si después cambia el despacho, el cierre
   queda desactualizado (alerta CAMION_DESACTUALIZADO) hasta que se vuelva a
   guardar. Cada guardado queda en el historial con lo que cambió.
   El plano de despacho a SIESA (siguiente paso) sale de esta copia: lleva lo
   que realmente subió al camión. */

const redondear = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const MAX_HISTORIAL = 30;

const texto = (body, campo, etiqueta, { requerido = false, max = 80 } = {}) => {
  const v = body[campo];
  if (v != null && typeof v !== "string") fallar(`${etiqueta} no es válido.`);
  const limpio = (v || "").trim().replace(/\s+/g, " ");
  if (requerido && !limpio) fallar(`Escriba ${etiqueta.toLowerCase()}.`);
  if (limpio.length > max) fallar(`${etiqueta} admite hasta ${max} caracteres.`);
  return limpio;
};

export function leerCamion(body, a) {
  if (typeof body.bodega !== "string" || !body.bodega.trim() || body.bodega.length > 100) fallar("Seleccione la sede del camión.");
  a.bodega = body.bodega.trim();
  a.camion = texto(body, "camion", "El camión", { requerido: true });
  a.placa = texto(body, "placa", "La placa", { requerido: true, max: 15 }).toUpperCase();
  a.conductor = texto(body, "conductor", "El conductor", { requerido: true });
  a.responsable = texto(body, "responsable", "El responsable");
  a.precinto = texto(body, "precinto", "El precinto");
  a.hora = texto(body, "hora", "La hora de salida", { max: 5 });
  if (a.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.hora)) fallar("La hora de salida debe tener el formato HH:MM.");
  // Corrección de lo despachado al cerrar (reunión 2026-12-04): el TOTAL final de cada producto para esta sede.
  if (body.cantidades != null) {
    if (!Array.isArray(body.cantidades) || body.cantidades.length > 500) fallar("Las cantidades del camión no son válidas.");
    a.cantidades = body.cantidades.map((c) => {
      if (typeof c?.item !== "string" || !c.item.trim() || c.item.length > 100) fallar("Hay un producto sin identificar en el camión.");
      if (typeof c.cantidad !== "number" || !Number.isFinite(c.cantidad) || c.cantidad < 0 || c.cantidad > 1e9
        || Math.abs(redondear(c.cantidad) - c.cantidad) > 1e-8) fallar("Ingrese cantidades válidas en el camión, con máximo tres decimales.");
      return { item: c.item.trim(), cantidad: c.cantidad };
    });
    if (new Set(a.cantidades.map((c) => c.item)).size !== a.cantidades.length) fallar("Hay productos repetidos en el camión.");
  }
  if (body.motivo != null && (typeof body.motivo !== "string" || body.motivo.length > 500)) fallar("El motivo no es válido.");
  a.motivo = body.motivo?.trim() || "";
  return a;
}

/* Lleva lo despachado de cada producto al total que se escribió en el camión.
   Si sube, se agrega un despacho por la diferencia; si baja, se descuenta de los
   últimos despachos de esa sede (nunca se borran filas: quedan en 0). Las mismas
   reglas de Despacho: no pasar de lo disponible, y lo que supera el pedido de la
   sede pide «Autorizado por Adolfo». */
function corregirDespacho(estado, accion) {
  const correcciones = [];
  for (const c of accion.cantidades || []) {
    const producto = estado.base.items.find((p) => p.item === c.item);
    if (!sedePuedeRecibir(estado, producto, accion.bodega)) fallar(`${producto?.descripcion || c.item} no es de esta sede.`);
    const filas = estado.despachos.filter((d) => d.item === c.item && d.bodega === accion.bodega);
    const antes = redondear(filas.reduce((s, d) => s + d.cantidad, 0));
    if (Math.abs(antes - c.cantidad) < 0.0005) continue;
    if (c.cantidad > antes) {
      estado.despachos.push({ id: `${accion.solicitud}:${c.item}`, item: c.item, bodega: accion.bodega,
        cantidad: redondear(c.cantidad - antes), siesaEstado: "pendiente_conector", enCamion: true });
    } else {
      let sobra = redondear(antes - c.cantidad);
      for (const d of [...filas].reverse()) {
        if (sobra <= 0) break;
        const quita = Math.min(d.cantidad, sobra);
        d.cantidad = redondear(d.cantidad - quita);
        sobra = redondear(sobra - quita);
      }
    }
    correcciones.push({ item: c.item, descripcion: producto.descripcion, um: producto.um, antes, ahora: c.cantidad });
  }
  const subieron = correcciones.filter((c) => c.ahora > c.antes).map((c) => c.item);
  if (subieron.length) {
    revisarExistencias(estado, subieron);
    exigirMotivoExceso(alertasEstado(estado), accion, (a) => subieron.includes(a.item) && a.bodega === accion.bodega);
  }
  return correcciones;
}

const horaColombia = (fecha) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  .format(fecha);

/** Lo despachado a una sede, por producto, desde los despachos guardados. */
export function detalleSede(estado, bodega) {
  return estado.base.items.filter((p) => Object.hasOwn(p.sedes, bodega) || estado.despachos.some((d) => d.item === p.item && d.bodega === bodega))
    .map((p) => ({ item: p.item, descripcion: p.descripcion, um: p.um, pedido: p.sedes[bodega] ?? 0,
      despachado: redondear(estado.despachos.filter((d) => d.item === p.item && d.bodega === bodega).reduce((s, d) => s + d.cantidad, 0)) }));
}

const mapa = (detalle) => new Map((detalle || []).filter((d) => d.despachado > 0).map((d) => [d.item, d]));
/** Qué cambió entre dos copias: [{ item, descripcion, um, antes, ahora }]. */
export function diferenciasDetalle(antes, ahora) {
  const a = mapa(antes);
  const b = mapa(ahora);
  const cambios = [];
  for (const [item, d] of b) if ((a.get(item)?.despachado || 0) !== d.despachado) cambios.push({ item, descripcion: d.descripcion, um: d.um, antes: a.get(item)?.despachado || 0, ahora: d.despachado });
  for (const [item, d] of a) if (!b.has(item)) cambios.push({ item, descripcion: d.descripcion, um: d.um, antes: d.despachado, ahora: 0 });
  return cambios;
}

/** Cambios del despacho después del último cierre del camión de esa sede. */
export const cambiosDesdeCierre = (estado, bodega) => {
  const cierre = estado.camiones?.[bodega];
  return cierre ? diferenciasDetalle(cierre.detalle, detalleSede(estado, bodega)) : [];
};

export function aplicarCierreCamion(estado, accion, usuario, ahora = new Date()) {
  if (!estado.base.sedes.some((s) => s.codigo === accion.bodega)) fallar("Seleccione una sede válida.");
  const nuevo = structuredClone(estado);
  const correcciones = corregirDespacho(nuevo, accion);
  const detalle = detalleSede(nuevo, accion.bodega);
  if (!detalle.some((d) => d.despachado > 0)) fallar("Esta sede no tiene productos despachados. Primero registre el despacho.");
  nuevo.camiones ||= {};
  const anterior = nuevo.camiones[accion.bodega] || null;
  const en = ahora.toISOString();
  const productos = detalle.filter((d) => d.despachado > 0).length;
  const historial = [...(anterior?.historial || []), { n: (anterior?.historial?.length || 0) + 1, en, por: usuario, placa: accion.placa, productos,
    cambios: anterior ? diferenciasDetalle(anterior.detalle, detalle).slice(0, 120) : null }].slice(-MAX_HISTORIAL);
  const cierre = { bodega: accion.bodega, camion: accion.camion, placa: accion.placa, conductor: accion.conductor,
    hora: accion.hora || horaColombia(ahora), responsable: accion.responsable || usuario, precinto: accion.precinto,
    detalle, cerradoEn: en, cerradoPor: usuario, historial };
  nuevo.camiones[accion.bodega] = cierre;
  const sede = estado.base.sedes.find((s) => s.codigo === accion.bodega)?.nombre || accion.bodega;
  return { estado: nuevo, evento: { antes: anterior, despues: cierre, ...(correcciones.length && { correcciones }),
    motivo: `${anterior ? "Cierre actualizado" : "Despacho finalizado"}: ${sede} sale en ${accion.camion} (${accion.placa}) con ${productos} productos.`
      + correcciones.map((c) => `\nCorregido en el camión: ${c.descripcion} ${c.antes} → ${c.ahora} ${c.um}`).join("")
      + (accion.motivo ? `\nMotivo: ${accion.motivo}` : "") } };
}

/** Estado de los camiones por sede, para Despacho y Auditoría. */
export function resumenCamiones(estado) {
  return estado.base.sedes.map((s) => {
    const detalle = detalleSede(estado, s.codigo);
    const cierre = estado.camiones?.[s.codigo] || null;
    const cambios = cierre ? diferenciasDetalle(cierre.detalle, detalle) : [];
    const despachados = detalle.filter((d) => d.despachado > 0).length;
    return { bodega: s.codigo, sede: s.nombre, despachados, cierre, cambios,
      estado: cierre ? (cambios.length ? "desactualizado" : "cerrado") : despachados ? "abierto" : "sin_despacho" };
  }).filter((c) => c.estado !== "sin_despacho" || estado.base.items.some((p) => Object.hasOwn(p.sedes, c.bodega)));
}
