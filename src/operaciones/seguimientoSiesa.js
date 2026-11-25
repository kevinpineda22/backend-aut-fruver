/* Seguimiento SIESA de las entradas de almacén (2026-11-24). Solo lectura.

   De dónde sale cada cosa:
   - El estado ACTUAL de cada entrada: `fruver_operaciones.estado.entradasSiesa`
     (solo esa llave, no el estado completo, que trae costos y todo el día).
   - El HISTORIAL: `fruver_operacion_eventos` de tipo entrada_siesa*. Cada
     intento de envío deja dos eventos («enviando» y el resultado); el del
     resultado trae `siesa` = lo que contestó SIESA (desde 2026-11-24; los
     anteriores no lo tienen).

   Reintentar NO va aquí: sigue en la tarjeta de la factura, que verifica antes. */

import { ErrorPublico } from "../http.js";
import { leerEntrega } from "./reglas.js";

export const MAX_DIAS = 31;
export const TIPOS_ENTRADA = ["entrada_siesa", "entrada_siesa_enviar", "entrada_siesa_resultado", "entrada_siesa_anular"];
const MAX_EVENTOS = 2000;

const dia = (iso) => new Date(`${iso}T00:00:00Z`);

export function leerRango({ desde, hasta } = {}) {
  const d = leerEntrega(desde);
  const h = leerEntrega(hasta);
  const dias = (dia(h) - dia(d)) / 86_400_000;
  if (dias < 0) throw new ErrorPublico("La fecha inicial no puede ser posterior a la final.", 400);
  if (dias >= MAX_DIAS) throw new ErrorPublico(`Consulte máximo ${MAX_DIAS} días a la vez.`, 400);
  return { desde: d, hasta: h };
}

const ACCION = {
  entrada_siesa: "Aprobada",
  entrada_siesa_enviar: "Envío iniciado",
  entrada_siesa_resultado: "Resultado del envío",
  entrada_siesa_anular: "Aprobación anulada",
};

const totalPayload = (payload) => (payload?.Movimientos || []).reduce((s, m) => s + (Number(m.Valor_bruto) || 0), 0);

/** `operaciones`: [{fecha_entrega, entradas}] · `eventos`: filas planas del select de abajo. */
export function armarSeguimiento(operaciones, eventos) {
  const historial = new Map();
  for (const e of eventos) {
    if (!e.entrada) continue;
    if (!historial.has(e.entrada)) historial.set(e.entrada, []);
    historial.get(e.entrada).push({
      en: e.creado_en, version: e.version, tipo: e.tipo, accion: ACCION[e.tipo] || e.tipo, usuario: e.usuario || null,
      estado: e.estado || null, docto: e.docto || null, detalle: e.detalle || null, motivo: e.motivo || null, siesa: e.siesa || null,
    });
  }
  const entradas = [];
  for (const op of operaciones) {
    for (const x of Array.isArray(op.entradas) ? op.entradas : []) {
      const pasos = (historial.get(x.id) || []).sort((a, b) => String(a.en).localeCompare(String(b.en)) || a.version - b.version);
      entradas.push({
        entrega: op.fecha_entrega, id: x.id, nit: x.nit, proveedor: x.proveedor, factura: x.factura,
        estado: x.estado, docto: x.docto || null, detalle: x.detalle || null, intentos: x.intentos || 0,
        aprobadaPor: x.aprobadaPor || null, enviadaPor: x.enviadaPor || null,
        enviandoDesde: x.enviandoDesde || null, resueltoEn: x.resueltoEn || null,
        sandbox: Boolean(x.sandbox), externa: Boolean(x.externa), conector: x.conector || null,
        renglones: x.payload?.Movimientos?.length || 0, valor: totalPayload(x.payload),
        payload: x.payload || null, historial: pasos,
      });
    }
  }
  return entradas.sort((a, b) => b.entrega.localeCompare(a.entrega) || String(a.proveedor).localeCompare(String(b.proveedor), "es"));
}

export async function consultarSeguimiento(supabase, rango) {
  const enRango = `(fecha_entrega.gte.${rango.desde},fecha_entrega.lte.${rango.hasta})`;
  const [operaciones, eventos] = await Promise.all([
    supabase.select("fruver_operaciones", { select: "fecha_entrega,entradas:estado->entradasSiesa", and: enRango }),
    supabase.select("fruver_operacion_eventos", {
      select: "fecha_entrega,version,creado_en,tipo:evento->>tipo,usuario:evento->>usuario,motivo:evento->>motivo,"
        + "entrada:evento->despues->>id,estado:evento->despues->>estado,docto:evento->despues->>docto,"
        + "detalle:evento->despues->>detalle,siesa:evento->siesa",
      "evento->>tipo": `in.(${TIPOS_ENTRADA.join(",")})`, and: enRango, order: "creado_en.asc", limit: MAX_EVENTOS,
    }),
  ]);
  return { ...rango, entradas: armarSeguimiento(operaciones || [], eventos || []), historialCompleto: (eventos || []).length < MAX_EVENTOS };
}
