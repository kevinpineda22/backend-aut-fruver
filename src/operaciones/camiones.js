import { ErrorPublico } from "../http.js";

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
  return a;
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
  const detalle = detalleSede(estado, accion.bodega);
  if (!detalle.some((d) => d.despachado > 0)) fallar("Esta sede no tiene productos despachados. Primero registre el despacho.");
  const nuevo = structuredClone(estado);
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
  return { estado: nuevo, evento: { antes: anterior, despues: cierre,
    motivo: `${anterior ? "Cierre actualizado" : "Despacho finalizado"}: ${sede} sale en ${accion.camion} (${accion.placa}) con ${productos} productos.` } };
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
