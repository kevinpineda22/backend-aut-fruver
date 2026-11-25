import { ErrorPublico } from "../http.js";
import { detalleSede } from "./camiones.js";

/* Recibo en tienda (como «Recibir mercancía del CEDI» de la app de Tomás,
   Sede.html + getRecepcion/verificarRecepcion/saveRecepcion/confirmarRecepcion).

   La sede cuenta A CIEGAS lo que llegó en el camión: ve qué productos vienen,
   nunca cuánto. Recién al «verificar» se le muestra lo despachado; ahí corrige
   si contó mal o confirma cada diferencia («Sí, llegó así»), y lo envía. Una
   vez enviado no se cambia. Alternativa: «Todo llegó», sin contar.

   El borrador del conteo vive en el navegador (no cada tecla es un evento con
   versión: siete sedes recibiendo a la vez chocarían entre sí). Al backend
   llegan dos cosas: el conteo a ciegas (verificar) y el recibo final.

   Lo despachado sale de la copia del cierre del camión si está cerrado, si no
   del despacho guardado (igual que Tomás). Al enviar se guarda una COPIA de lo
   despachado: la auditoría compara contra lo que la sede vio, aunque el
   despacho cambie después. */

const agrupar = (lista, clave) => { const m = new Map(); for (const x of lista) { const k = clave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const redondear = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
export const PASOS_RECIBO_TIENDA = ["verificar", "finalizar", "todo"];

const cantidadValida = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e6 && Math.abs(redondear(n) - n) < 1e-9;

export function leerReciboTienda(body, a) {
  if (typeof body.bodega !== "string" || !body.bodega.trim() || body.bodega.length > 100) fallar("Seleccione la sede que recibe.");
  a.bodega = body.bodega.trim();
  if (!PASOS_RECIBO_TIENDA.includes(body.paso)) fallar("El paso del recibo no es válido.");
  a.paso = body.paso;
  if (body.obs != null && (typeof body.obs !== "string" || body.obs.length > 500)) fallar("Las observaciones admiten hasta 500 caracteres.");
  a.obs = (body.obs || "").trim();
  if (a.paso === "todo") return a;
  if (!Array.isArray(body.lineas) || body.lineas.length > 500) fallar("El conteo no es válido.");
  const vistos = new Set();
  a.lineas = body.lineas.map((l) => {
    if (!l || typeof l.item !== "string" || !l.item.trim() || l.item.length > 100) fallar("Un producto del conteo no es válido.");
    if (!cantidadValida(l.cantidad)) fallar("Las cantidades deben ser números no negativos con máximo tres decimales.");
    const item = l.item.trim();
    if (vistos.has(item)) fallar("Hay un producto repetido en el conteo.");
    vistos.add(item);
    return { item, cantidad: l.cantidad };
  });
  if (a.paso === "finalizar") {
    if (body.confirmadas != null && (!Array.isArray(body.confirmadas) || body.confirmadas.length > 500
      || body.confirmadas.some((c) => typeof c !== "string" || c.length > 100))) fallar("Las diferencias confirmadas no son válidas.");
    a.confirmadas = [...new Set((body.confirmadas || []).map((c) => c.trim()))];
  }
  return a;
}

/** Lo despachado a la sede: copia del camión si se cerró, si no el despacho guardado. */
export function despachadoTienda(estado, bodega) {
  const cierre = estado.camiones?.[bodega];
  const detalle = cierre ? cierre.detalle : detalleSede(estado, bodega);
  return { fuente: cierre ? "camion" : "despacho",
    items: detalle.filter((d) => d.despachado > 0).map((d) => ({ item: d.item, descripcion: d.descripcion, um: d.um, despachado: d.despachado })) };
}

const nombreSede = (estado, bodega) => estado.base.sedes.find((s) => s.codigo === bodega)?.nombre || bodega;
const conCeros = (lineas, despachado) => {
  const items = Object.fromEntries(lineas.map((l) => [l.item, l.cantidad]));
  for (const d of despachado) if (items[d.item] === undefined) items[d.item] = 0;
  return items;
};
const diferencias = (items, despachado) => {
  const desp = new Map(despachado.map((d) => [d.item, d.despachado]));
  return [...new Set([...desp.keys(), ...Object.keys(items)])].filter((k) => redondear((items[k] || 0) - (desp.get(k) || 0)) !== 0);
};

export function aplicarReciboTienda(estado, accion, usuario, ahora = new Date()) {
  if (!estado.base.sedes.some((s) => s.codigo === accion.bodega)) fallar("Seleccione una sede válida.");
  const sede = nombreSede(estado, accion.bodega);
  const anterior = estado.recibosTienda?.[accion.bodega] || null;
  if (anterior?.estado === "finalizado") fallar(`El recibo de ${sede} ya se envió y no se puede cambiar. Si hay un error, avise a Compra.`, 409);
  const { fuente, items: despachado } = despachadoTienda(estado, accion.bodega);
  if (!despachado.length) fallar(`Todavía no hay mercancía despachada para ${sede} en esta entrega.`, 409);
  const validos = new Set(estado.base.items.map((p) => p.item));
  const ajeno = (accion.lineas || []).find((l) => !validos.has(l.item));
  if (ajeno) fallar(`El producto ${ajeno.item} no está en la operación de esta entrega.`);
  const en = ahora.toISOString();
  let recibo;
  if (accion.paso === "verificar") {
    const items = conCeros(accion.lineas, despachado);
    recibo = { bodega: accion.bodega, estado: "verificando", modo: "conteo", items,
      conteoInicial: anterior?.conteoInicial || items, confirmadas: [], obs: accion.obs, por: usuario, actualizado: en, finalizadoEn: null };
  } else if (accion.paso === "finalizar") {
    if (anterior?.estado !== "verificando") fallar("Primero cuente a ciegas y toque «Revisar y finalizar».", 409);
    const items = conCeros(accion.lineas, despachado);
    const difs = diferencias(items, despachado);
    const sinConfirmar = difs.filter((k) => !accion.confirmadas.includes(k));
    if (sinConfirmar.length) {
      const nombre = new Map(estado.base.items.map((p) => [p.item, p.descripcion]));
      fallar(`Corrija o confirme las diferencias antes de enviar: ${sinConfirmar.map((k) => nombre.get(k) || k).join(", ")}. Si el despacho cambió, actualice la pantalla.`, 409);
    }
    recibo = { ...anterior, estado: "finalizado", items, confirmadas: difs, obs: accion.obs, por: usuario, actualizado: en, finalizadoEn: en,
      despachado, fuente };
  } else {
    if (anterior?.estado === "verificando") fallar("Ya contó a ciegas: revise las diferencias y envíe el recibo.", 409);
    recibo = { bodega: accion.bodega, estado: "finalizado", modo: "confirmado",
      items: Object.fromEntries(despachado.map((d) => [d.item, d.despachado])), conteoInicial: null, confirmadas: [],
      obs: accion.obs, por: usuario, actualizado: en, finalizadoEn: en, despachado, fuente };
  }
  const nuevo = structuredClone(estado);
  nuevo.recibosTienda ||= {};
  nuevo.recibosTienda[accion.bodega] = recibo;
  const difs = recibo.estado === "finalizado" ? diferencias(recibo.items, despachado).length : null;
  const motivo = accion.paso === "verificar" ? `${sede} terminó el conteo a ciegas`
    : accion.paso === "todo" ? `${sede} confirmó que todo llegó como se despachó, sin contar`
      : `${sede} envió el recibo ${difs ? `con ${difs} ${difs === 1 ? "diferencia" : "diferencias"}` : "sin diferencias"}`;
  return { estado: nuevo, evento: { antes: anterior, despues: recibo, motivo: `${motivo}.` } };
}

/** Lo que ve la sede. Lo despachado (cantidades) solo DESPUÉS del conteo a ciegas. */
export function vistaTienda(estado, bodega) {
  const sedes = estado.base.sedes.map((s) => {
    const r = estado.recibosTienda?.[s.codigo];
    return { codigo: s.codigo, nombre: s.nombre, despachados: despachadoTienda(estado, s.codigo).items.length, recibo: r?.estado || null };
  });
  if (!bodega) return { sedes };
  if (!estado.base.sedes.some((s) => s.codigo === bodega)) fallar("Seleccione una sede válida.");
  const recibo = estado.recibosTienda?.[bodega] || null;
  const { fuente, items } = recibo?.estado === "finalizado" ? { fuente: recibo.fuente, items: recibo.despachado } : despachadoTienda(estado, bodega);
  const cierre = estado.camiones?.[bodega];
  const revelar = ["verificando", "finalizado"].includes(recibo?.estado);
  const enLista = new Set(items.map((d) => d.item));
  return { sedes, vista: {
    bodega, sede: nombreSede(estado, bodega), fuente,
    camion: cierre ? { camion: cierre.camion, placa: cierre.placa, conductor: cierre.conductor, hora: cierre.hora } : null,
    productos: items.map(({ item, descripcion, um }) => ({ item, descripcion, um })),
    despachado: revelar ? Object.fromEntries(items.map((d) => [d.item, d.despachado])) : null,
    // «¿Llegó algo que no está en la lista?»: los demás productos de esta entrega.
    otros: estado.base.items.filter((p) => !enLista.has(p.item)).map(({ item, descripcion, um }) => ({ item, descripcion, um })),
    recibo,
  } };
}

const TIPO = (desp, rec) => {
  const dif = redondear(rec - desp);
  if (dif < 0) return rec === 0 ? "no_llego" : "faltante";
  if (dif > 0) return desp === 0 ? "sin_despacho" : "sobrante";
  return "ok";
};

/** Auditoría del recibo en las sedes (como «Auditoría recibo en sedes» de Tomás). */
export function auditoriaRecibosTienda(estado) {
  const costo = new Map();
  for (const p of estado.base.items) {
    const ls = estado.compras.filter((c) => c.item === p.item && c.costo != null && c.cantidad > 0);
    const q = ls.reduce((s, c) => s + c.cantidad, 0);
    if (q > 0) costo.set(p.item, ls.reduce((s, c) => s + c.costo * c.cantidad, 0) / q);
  }
  const info = new Map(estado.base.items.map((p) => [p.item, p]));
  const filas = [];
  const sedes = estado.base.sedes.map((s) => {
    const r = estado.recibosTienda?.[s.codigo] || null;
    const despachados = despachadoTienda(estado, s.codigo).items.length;
    if (r?.estado === "finalizado") {
      const desp = new Map(r.despachado.map((d) => [d.item, d.despachado]));
      for (const item of new Set([...desp.keys(), ...Object.keys(r.items)])) {
        const d = desp.get(item) || 0;
        const v = r.items[item] || 0;
        const p = info.get(item) || r.despachado.find((x) => x.item === item) || {};
        const notas = [];
        const ini = r.conteoInicial?.[item] ?? 0;
        if (r.modo === "conteo" && r.conteoInicial && ini !== v) notas.push(`A ciegas contó ${ini}; corrigió a ${v} al ver lo despachado`);
        if (redondear(v - d) !== 0 && r.confirmadas.includes(item)) notas.push("La sede confirmó la diferencia");
        filas.push({ bodega: s.codigo, sede: s.nombre, item, descripcion: p.descripcion || item, um: p.um || "", despachado: d, recibido: v,
          diferencia: redondear(v - d), tipo: TIPO(d, v), notas, cruce: false });
      }
    }
    return { bodega: s.codigo, sede: s.nombre, despachados,
      estado: r ? r.estado : despachados ? "sin_recibir" : "sin_despacho",
      modo: r?.modo || null, por: r?.por || null, finalizadoEn: r?.finalizadoEn || null, obs: r?.obs || "",
      camionCerrado: !!estado.camiones?.[s.codigo] };
  }).filter((s) => s.estado !== "sin_despacho");
  // Cruces entre sedes: el mismo producto sobró en una y faltó en otra.
  const porItem = agrupar(filas, (f) => f.item);
  for (const lista of porItem.values()) {
    const mas = lista.filter((f) => f.diferencia > 0);
    const menos = lista.filter((f) => f.diferencia < 0);
    if (mas.length && menos.length) {
      for (const f of menos) { f.cruce = true; f.notas.push(`Posible cruce: sobró en ${mas.map((x) => x.sede).join(", ")}`); }
      for (const f of mas) { f.cruce = true; f.notas.push(`Posible cruce: faltó en ${menos.map((x) => x.sede).join(", ")}`); }
    }
  }
  // Trocados dentro de la sede: llegó algo sin despachar y faltó otra cosa.
  for (const lista of agrupar(filas, (f) => f.bodega).values()) {
    const sin = lista.filter((f) => f.tipo === "sin_despacho");
    const no = lista.filter((f) => ["no_llego", "faltante"].includes(f.tipo));
    if (sin.length && no.length) {
      for (const f of sin) { f.cruce = true; f.notas.push(`Posible trocado por: ${no.map((x) => x.descripcion).join(", ")}`); }
      for (const f of no) { f.cruce = true; f.notas.push(`Posible trocado con: ${sin.map((x) => x.descripcion).join(", ")}`); }
    }
  }
  const menos = filas.filter((f) => f.diferencia < 0);
  const sinCosto = menos.filter((f) => !costo.has(f.item)).length;
  const valorFaltantes = Math.round(menos.reduce((s, f) => s + (costo.has(f.item) ? -f.diferencia * costo.get(f.item) : 0), 0));
  for (const s of sedes) s.diferencias = filas.filter((f) => f.bodega === s.bodega && f.tipo !== "ok").length;
  return { sedes, filas: filas.sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia)),
    resumen: { recibieron: sedes.filter((s) => s.estado === "finalizado").length, total: sedes.length,
      conFaltante: menos.length, conSobrante: filas.filter((f) => f.diferencia > 0).length, cruces: filas.filter((f) => f.cruce).length,
      corregidos: filas.filter((f) => f.notas.some((n) => n.startsWith("A ciegas"))).length, valorFaltantes, faltantesSinCosto: sinCosto } };
}
