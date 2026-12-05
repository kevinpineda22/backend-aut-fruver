/* Flujo del envío de una entrada de almacén a SIESA (2026-11-24).

   Dos guardados alrededor de la llamada a SIESA, porque la llamada no se puede
   deshacer y la base sí puede chocar:

   1. «enviando» con la versión que tiene la pantalla. Si otra persona guardó
      antes (o ya hay otro envío en curso), choca ACÁ y a SIESA no se le manda nada.
   2. Preguntar a SIESA si ya existe esa CEA (proveedor + factura). Si existe, se
      ADOPTA y no se crea otra. Si no se puede preguntar, no se manda.
   3. Un solo POST (src/siesa/entradaEnvio.js).
   4. Releer la consulta: «aceptado» sin verla es «incierto», no «enviado».
   5. Guardar el resultado sobre la versión MÁS NUEVA (entre 1 y 5 pudo guardar
      otra sección). Se reintenta: lo de SIESA ya pasó y no se puede perder. Si
      aun así no se guarda, la entrada queda «enviando»; a los 10 minutos se puede
      reintentar y el paso 2 encuentra la CEA. */

import { randomUUID } from "node:crypto";
import { ErrorPublico } from "../http.js";
import { cerrarEnvioEntrada, prepararEnvioEntrada } from "../operaciones/reglas.js";
import { tipoDoctoDe } from "./entradaAlmacen.js";
import { documentoEntrada, estadoSiesa } from "./entradaEnvio.js";

const tabla = "fruver_operaciones";
/** Lo que contestó SIESA, para el Seguimiento. Va en el EVENTO, no en el estado: el estado se reescribe en cada guardado. */
export const MAX_RESPUESTA = 4000;
export function recorteSiesa(r) {
  if (!r) return null;
  let respuesta = r.respuesta ?? null;
  if (respuesta != null) {
    const json = JSON.stringify(respuesta);
    if (json.length > MAX_RESPUESTA) respuesta = `${json.slice(0, MAX_RESPUESTA)}… (recortada, ${json.length} caracteres)`;
  }
  return { resultado: r.resultado, status: r.status ?? null, detalle: r.detalle ?? null, respuesta };
}
const nombreDocto = (d, tipo = "CEA") => (d == null || d === "" ? null : /^\d+$/.test(String(d)) ? documentoEntrada(d, tipo) : String(d));

export function crearFlujoEntrada({ supabase, envio, ahora = () => new Date(), uuid = randomUUID, intentosCierre = 3 }) {
  const guardar = (entrega, version, estado, solicitud, evento) => supabase.rpc("fruver_guardar_operacion", {
    p_entrega: entrega, p_version: version, p_estado: estado, p_solicitud: solicitud, p_evento: evento,
  });

  async function resolver(entrada) {
    const { nit, factura } = entrada;
    const tipo = tipoDoctoDe(nit); // CEA, o DSE para PVARIOS
    let existentes = [];
    if (!(envio.sandbox() && !envio.verificable())) {
      try { existentes = await envio.buscar({ nit, factura }); } catch (error) {
        return { estado: "sin_enviar", detalle: `No se pudo verificar en SIESA si la entrada ya existe (${error.message}). No se envió nada.`,
        siesa: { paso: "verificar", resultado: "sin_consulta", detalle: error.message } };
      }
    }
    if (existentes.length) {
      if (existentes.length > 1) console.warn(`[entrada] SIESA tiene ${existentes.length} ${tipo} de ${nit} con la factura ${factura}: duplicado en el ERP, revisar.`);
      return { estado: "enviado", externa: true, docto: nombreDocto(existentes[0].numero, tipo), estadoSiesa: estadoSiesa(existentes[0]),
        siesa: { paso: "verificar", resultado: "ya_existia", detalle: `${existentes.length} ${tipo} con esa factura: ${existentes.map((e) => e.numero).join(", ")}` } };
    }
    const r = await envio.enviar(entrada.payload, { id: entrada.id });
    const siesa = { paso: "enviar", ...recorteSiesa(r), ...(r.sandbox && { sandbox: true }) };
    if (r.resultado === "rechazado") return { estado: "fallido", detalle: `SIESA rechazó la entrada: ${r.detalle}`, siesa };
    if (r.resultado === "incierto") return { estado: "incierto", detalle: r.detalle, siesa };
    if (r.sandbox) return { estado: "enviado", sandbox: true, docto: r.docto, siesa };
    try {
      const vistas = await envio.buscar({ nit, factura });
      // El estado (aprobada / en elaboración) lo fija el conector: se lee para que la pantalla diga la verdad.
      if (vistas.length) return { estado: "enviado", docto: nombreDocto(vistas[0].numero, tipo), estadoSiesa: estadoSiesa(vistas[0]),
        siesa: { ...siesa, relectura: "encontrada" } };
    } catch (error) {
      return { estado: "incierto", docto: nombreDocto(r.docto, tipo), detalle: `SIESA aceptó el envío, pero no se pudo releer: ${error.message}`, siesa: { ...siesa, relectura: "fallo" } };
    }
    return { estado: "incierto", docto: nombreDocto(r.docto, tipo), detalle: "SIESA aceptó el envío, pero la entrada todavía no aparece en la consulta.", siesa: { ...siesa, relectura: "no_aparece" } };
  }

  /** `actual` = fila de fruver_operaciones ya leída y con la versión revisada por la ruta. */
  async function enviar({ entrega, actual, accion, usuario, usuarioId = null }) {
    if (!envio.autorizado() && !envio.sandbox()) {
      throw new ErrorPublico("El envío de entradas a SIESA todavía no está activado. Mientras tanto, la entrada se sube con el Excel de siempre.", 409);
    }
    if (!envio.sandbox() && !envio.verificable()) {
      throw new ErrorPublico("Falta configurar la consulta de entradas en SIESA: sin ella no se puede evitar un duplicado, y no se envía.", 503);
    }
    const prep = prepararEnvioEntrada(actual.estado, { nit: accion.nit, entrada: accion.entrada }, { usuario, ahora: ahora() });
    await guardar(entrega, accion.version, prep.estado, { ...accion, entrega },
      { ...prep.evento, tipo: accion.tipo, usuario, usuario_id: usuarioId });

    const r = await resolver(prep.entrada);
    for (let intento = 1; intento <= intentosCierre; intento++) {
      try {
        const fila = (await supabase.select(tabla, { select: "*", fecha_entrega: `eq.${entrega}` }))[0];
        const cierre = cerrarEnvioEntrada(fila.estado, prep.entrada.id, r, { ahora: ahora() });
        if (!cierre) return { guardado: true, entrada: (fila.estado.entradasSiesa || []).find((e) => e.id === prep.entrada.id), version: fila.version };
        const solicitud = uuid();
        const data = await guardar(entrega, fila.version, cierre.estado,
          { solicitud, version: fila.version, tipo: "entrada_siesa_resultado", nit: accion.nit, entrega },
          { ...cierre.evento, tipo: "entrada_siesa_resultado", usuario, usuario_id: usuarioId, siesa: r.siesa || null });
        return { guardado: true, entrada: cierre.entrada, version: data?.version ?? fila.version + 1 };
      } catch (error) {
        console.error(`[entrada] no se pudo guardar el resultado del envío (intento ${intento}):`, error.message);
      }
    }
    console.error(`[entrada] ⚠️ Resultado SIN GUARDAR de la entrada ${prep.entrada.id} (${accion.nit}): ${JSON.stringify(r)}`);
    return { guardado: false, entrada: { ...prep.entrada, ...r, estado: r.estado === "sin_enviar" ? "fallido" : r.estado } };
  }

  /** Lo que la pantalla de Auditoría tiene que decir: "sandbox", "activo" o "apagado". */
  const modo = () => (envio.sandbox() ? "sandbox" : envio.autorizado() ? "activo" : "apagado");
  return { enviar, resolver, modo };
}
