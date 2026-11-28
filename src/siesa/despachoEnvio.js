/* Envío del despacho del fruver a SIESA: transferencia directa CTI clase 67,
   una por sede (conector 249486, src/siesa/despachoDirecto.js).

   Mismo patrón que la entrada de almacén (entradaEnvio.js / entradaFlujo.js):

   1. «enviando» con la versión que tiene la pantalla. Si otra persona guardó
      antes (o ya hay otro envío en curso), choca ACÁ y a SIESA no se le manda nada.
   2. Preguntar a SIESA (consulta merkahorro_fruver_docs_co009,
      docs/CONSULTA_DESPACHO_CONNEKTA.md):
      - ¿ya está NUESTRO documento? Lo busca por la marca de la nota
        («[FV 20261124 PV001]»). Si está, se ADOPTA y no se manda otro.
      - ¿hay despachos del fruver de ese día subidos POR FUERA (el Excel de
        Viviana)? La consulta no trae la bodega y esa nota no dice la sede: no se
        puede saber si es el de esta sede. Se FRENA y se muestran; Auditoría
        decide si igual lo envía (`forzar`). Mandarlo duplicaría la sede.
      Si no se puede preguntar, no se manda.
   3. Un solo POST.
   4. Releer: «aceptado» sin verlo es «incierto», no «enviado».
   5. Guardar el resultado sobre la versión MÁS NUEVA, con reintentos.

   Llaves, ninguna prendida por defecto:
     FRUVER_DESPACHO_SIESA=1    el envío real está autorizado (sin esto, se niega)
     FRUVER_SIESA_SANDBOX=1     corta justo antes del POST (ignorado en producción)
     FRUVER_CONSULTA_DESPACHOS  nombre de la consulta (por defecto merkahorro_fruver_docs_co009) */

import { randomUUID } from "node:crypto";
import { ErrorPublico } from "../http.js";
import { cerrarEnvioDespacho, prepararEnvioDespacho } from "../operaciones/planoDespacho.js";
import { crearConnekta } from "./connekta.js";
import { CONECTOR_DESPACHO, DESPACHO_FRUVER, marcaDespacho } from "./despachoDirecto.js";
import { recorteSiesa } from "./entradaFlujo.js";

export const CONSULTA_DESPACHOS = "merkahorro_fruver_docs_co009";
const tabla = "fruver_operaciones";
const texto = (v) => String(v ?? "").trim();

export const documentoCti = (numero) => `${DESPACHO_FRUVER.tipo}-${String(numero).padStart(8, "0")}`;
const nombreDocto = (d) => (d == null || d === "" ? null : /^\d+$/.test(String(d)) ? documentoCti(d) : String(d));

/** Fila de la consulta → documento comparable. */
export function filaDocumento(f) {
  const v = (...claves) => { for (const c of claves) if (f?.[c] != null) return f[c]; return null; };
  return { tipo: texto(v("Tipo", "tipo")).toUpperCase(), numero: texto(v("Nro", "nro")), fecha: texto(v("Fecha", "fecha")).slice(0, 10),
    estado: texto(v("Estado", "estado")), notas: texto(v("Notas", "notas")).replace(/\s+/g, " ") };
}
const anulado = (d) => d.estado === "2" || /anulad/i.test(d.estado);
/** 1 = aprobado, 0 = en elaboración (lo fija el conector, no el JSON). */
export const estadoSiesa = (d) => (d?.estado === "1" ? "aprobada" : d?.estado === "0" ? "elaboracion" : null);

/** Lo que hay en SIESA para esa sede y esa fecha: lo nuestro (por la marca) y los despachos del día subidos por fuera. */
export function clasificar(filas, { fecha, bodega }) {
  const marca = marcaDespacho(fecha, bodega);
  const docs = filas.map(filaDocumento).filter((d) => d.tipo === DESPACHO_FRUVER.tipo && !anulado(d));
  return {
    nuestros: docs.filter((d) => d.notas.includes(marca)),
    porFuera: docs.filter((d) => d.fecha === fecha && !d.notas.includes("[FV ") && /DESPACHO/i.test(d.notas) && /FRUVER/i.test(d.notas)),
  };
}

export function crearEnvioDespacho({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const connekta = crearConnekta({ env, fetchImpl, etiqueta: "despacho" });
  const consulta = () => env.FRUVER_CONSULTA_DESPACHOS || CONSULTA_DESPACHOS;
  const autorizado = () => String(env.FRUVER_DESPACHO_SIESA || "") === "1";

  /** Lanza si no se puede preguntar: quien llama NO manda a ciegas. */
  const buscar = async ({ fecha, bodega }) => clasificar(await connekta.leerConsulta(consulta()), { fecha, bodega });

  async function enviar(payload, { bodega } = {}) {
    if (connekta.sandbox()) {
      const docto = `SANDBOX-CTI-${texto(bodega)}`;
      console.warn(`[despacho] 🧪 SANDBOX — el despacho de ${bodega} NO se envió a SIESA (${payload?.Movimientos?.length || 0} renglones).`);
      return { resultado: "aceptado", sandbox: true, docto, respuesta: { sandbox: true } };
    }
    return connekta.importar(CONECTOR_DESPACHO, payload);
  }

  return { buscar, enviar, sandbox: connekta.sandbox, autorizado, verificable: connekta.verificable, get consulta() { return consulta(); } };
}

export function crearFlujoDespacho({ supabase, envio, ahora = () => new Date(), uuid = randomUUID, intentosCierre = 3 }) {
  const guardar = (entrega, version, estado, solicitud, evento) => supabase.rpc("fruver_guardar_operacion", {
    p_entrega: entrega, p_version: version, p_estado: estado, p_solicitud: solicitud, p_evento: evento,
  });

  async function resolver(plano, { fecha, forzar = false }) {
    const { bodega } = plano;
    const sede = plano.sede || bodega;
    let hallado = { nuestros: [], porFuera: [] };
    if (!(envio.sandbox() && !envio.verificable())) {
      try { hallado = await envio.buscar({ fecha, bodega }); } catch (error) {
        return { estado: "sin_enviar", detalle: `No se pudo verificar en SIESA si el despacho ya existe (${error.message}). No se envió nada.`,
          siesa: { paso: "verificar", resultado: "sin_consulta", detalle: error.message } };
      }
    }
    if (hallado.nuestros.length) {
      if (hallado.nuestros.length > 1) console.warn(`[despacho] SIESA tiene ${hallado.nuestros.length} CTI de ${bodega} del ${fecha}: duplicado en el ERP, revisar.`);
      const d = hallado.nuestros[0];
      return { estado: "enviado", externa: true, docto: nombreDocto(d.numero), estadoSiesa: estadoSiesa(d),
        siesa: { paso: "verificar", resultado: "ya_existia", detalle: `${hallado.nuestros.length} CTI con la marca: ${hallado.nuestros.map((x) => x.numero).join(", ")}` } };
    }
    if (hallado.porFuera.length && !forzar) {
      const nros = hallado.porFuera.map((d) => nombreDocto(d.numero));
      return { estado: "sin_enviar", porFuera: nros,
        detalle: `En SIESA ya hay ${nros.length} ${nros.length === 1 ? "despacho del fruver de ese día subido" : "despachos del fruver de ese día subidos"} por fuera del sistema (${nros.join(", ")}). SIESA no dice a qué sede fueron: si el de ${sede} está entre ellos, no lo envíe.`,
        siesa: { paso: "verificar", resultado: "por_fuera", detalle: nros.join(", ") } };
    }
    const r = await envio.enviar(plano.payload, { bodega });
    const siesa = { paso: "enviar", ...recorteSiesa(r), ...(r.sandbox && { sandbox: true }), ...(forzar && { forzado: true }) };
    if (r.resultado === "rechazado") return { estado: "fallido", detalle: `SIESA rechazó el despacho: ${r.detalle}`, siesa };
    if (r.resultado === "incierto") return { estado: "incierto", detalle: r.detalle, siesa };
    if (r.sandbox) return { estado: "enviado", sandbox: true, docto: r.docto, siesa };
    try {
      const vistos = (await envio.buscar({ fecha, bodega })).nuestros;
      if (vistos.length) return { estado: "enviado", docto: nombreDocto(vistos[0].numero), estadoSiesa: estadoSiesa(vistos[0]), siesa: { ...siesa, relectura: "encontrada" } };
    } catch (error) {
      return { estado: "incierto", docto: nombreDocto(r.docto), detalle: `SIESA aceptó el envío, pero no se pudo releer: ${error.message}`, siesa: { ...siesa, relectura: "fallo" } };
    }
    return { estado: "incierto", docto: nombreDocto(r.docto), detalle: "SIESA aceptó el envío, pero el despacho todavía no aparece en la consulta.", siesa: { ...siesa, relectura: "no_aparece" } };
  }

  /** `actual` = fila de fruver_operaciones ya leída y con la versión revisada por la ruta. */
  async function enviar({ entrega, actual, accion, usuario, usuarioId = null }) {
    if (!envio.autorizado() && !envio.sandbox()) {
      throw new ErrorPublico("El envío del despacho a SIESA todavía no está activado. Mientras tanto, se sube con el Excel de siempre.", 409);
    }
    if (!envio.sandbox() && !envio.verificable()) {
      throw new ErrorPublico("Falta configurar la consulta de despachos en SIESA: sin ella no se puede evitar un duplicado, y no se envía.", 503);
    }
    const prep = prepararEnvioDespacho(actual.estado, accion.bodega, { usuario, ahora: ahora() });
    await guardar(entrega, accion.version, prep.estado, { ...accion, entrega }, { ...prep.evento, tipo: accion.tipo, usuario, usuario_id: usuarioId });

    const r = await resolver(prep.plano, { fecha: entrega, forzar: accion.forzar });
    for (let intento = 1; intento <= intentosCierre; intento++) {
      try {
        const fila = (await supabase.select(tabla, { select: "*", fecha_entrega: `eq.${entrega}` }))[0];
        const cierre = cerrarEnvioDespacho(fila.estado, accion.bodega, r, { ahora: ahora() });
        if (!cierre) {
          const { detalle, payload, historial, ...plano } = fila.estado.planosDespacho?.[accion.bodega] || {};
          return { guardado: true, plano, version: fila.version };
        }
        const solicitud = uuid();
        const data = await guardar(entrega, fila.version, cierre.estado,
          { solicitud, version: fila.version, tipo: "despacho_siesa_resultado", bodega: accion.bodega, entrega },
          { ...cierre.evento, tipo: "despacho_siesa_resultado", usuario, usuario_id: usuarioId, siesa: r.siesa || null });
        return { guardado: true, plano: cierre.plano, version: data?.version ?? fila.version + 1 };
      } catch (error) {
        console.error(`[despacho] no se pudo guardar el resultado del envío (intento ${intento}):`, error.message);
      }
    }
    console.error(`[despacho] ⚠️ Resultado SIN GUARDAR del despacho ${accion.bodega} (${entrega}): ${JSON.stringify(r)}`);
    const { detalle, siesa, ...resto } = r;
    return { guardado: false, plano: { bodega: accion.bodega, ...resto, mensajeSiesa: detalle, estado: r.estado === "sin_enviar" ? "fallido" : r.estado } };
  }

  /** Lo que la pantalla de Auditoría tiene que decir: "sandbox", "activo" o "apagado". */
  const modo = () => (envio.sandbox() ? "sandbox" : envio.autorizado() ? "activo" : "apagado");
  return { enviar, resolver, modo };
}
