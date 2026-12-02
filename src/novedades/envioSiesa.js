/* Envío de averías y transformaciones a SIESA (conector 264150 TRANFORMACIONES_FRUVER_DEV).

   Reemplaza los Excel que hoy sube Inventarios (§6.7). UN documento por día y por
   tipo, como ellos: medido 2026-12-02 con la consulta merkahorro_docs_novedades,
   cada día hay una CSA «TRANSFORMACIONES FRUVER …», su CEI y una CSA «AVERIAS FRUVER …».
   - Transformación: CSA (62/602, motivo 10) con lo que salió + CEI (61/601, motivo 06)
     con lo que entró y su costo, en UN solo envío: si SIESA rechaza, no queda ninguno.
   - Avería: CSA (62/602, motivo 03: el que se usa hoy).
   Fijo en el conector: C.O. 001 del documento, estado 1 (aprobado), U.N. 002.
   El C.O. del movimiento es el de la tienda. `COSTO_UNITARIO` se volvió variable
   (Johan, 2026-12-02): las entradas llevan el costo calculado; las salidas, 0
   (SIESA usa su promedio).

   La nota lleva una MARCA propia («[FV TRANSF 20261202]»): con ella el envío
   reconoce lo que ya mandó el sistema y lo adopta en vez de mandarlo dos veces. */

import { randomUUID } from "node:crypto";
import { ErrorPublico } from "../http.js";
import { crearConnekta } from "../siesa/connekta.js";
import { CO_POR_BODEGA, cantidadSiesa } from "../siesa/despachoDirecto.js";
import { filaDocumento, estadoSiesa } from "../siesa/despachoEnvio.js";
import { recorteSiesa } from "../siesa/entradaFlujo.js";
import { costearTransformacion } from "./reglas.js";

export const CONECTOR_NOVEDADES = Object.freeze({ id: "264150", nombre: "TRANFORMACIONES_FRUVER_DEV" });
export const CONSULTA_NOVEDADES = "merkahorro_docs_novedades";
const SALIDA_TRANSF = Object.freeze({ tipo: "CSA", clase: "62", concepto: "602", motivo: "10" });
const ENTRADA_TRANSF = Object.freeze({ tipo: "CEI", clase: "61", concepto: "601", motivo: "06" });
const SALIDA_AVERIA = Object.freeze({ tipo: "CSA", clase: "62", concepto: "602", motivo: "03" });
const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
const MAX_NOTA = 255;
const ENVIANDO_VENCE_MS = 10 * 60 * 1000;

const fallar = (m) => { throw new ErrorPublico(m, 400); };
const texto = (v) => String(v ?? "").trim();
const n8 = (fecha) => fecha.replaceAll("-", "");
const costoSiesa = (n) => String(Math.round((n + Number.EPSILON) * 100) / 100);
const nombreDocto = (tipo, numero) => (numero == null || numero === "" ? null : /^\d+$/.test(String(numero)) ? `${tipo}-${String(numero).padStart(8, "0")}` : String(numero));

/** La marca de UN día y UN tipo. Va al final de la nota y nunca se recorta. */
export const marcaNovedades = (tipo, fecha) => `[FV ${tipo === "averia" ? "AVERIA" : "TRANSF"} ${n8(fecha)}]`;

/** «TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026 [FV TRANSF 20261202]»: la nota de Inventarios + la marca. */
export function notaNovedades(tipo, fecha) {
  const [y, m, d] = fecha.split("-").map(Number);
  const marca = ` ${marcaNovedades(tipo, fecha)}`;
  return `${tipo === "averia" ? "AVERIAS" : "TRANSFORMACIONES"} FRUVER ${d} DE ${MESES[m - 1]} ${y}`.slice(0, MAX_NOTA - marca.length) + marca;
}

const coDe = (bodega) => CO_POR_BODEGA[bodega] || fallar(`La sede ${bodega} no tiene centro de operación configurado para SIESA.`);
function renglon(doc, n, { bodega, um, cantidad, item, descripcion }, costo) {
  const codigo = texto(item);
  if (!/^\d{1,7}$/.test(codigo)) fallar(`El producto ${descripcion || codigo} no tiene un código SIESA válido.`);
  const unidad = texto(um).toUpperCase();
  if (!unidad) fallar(`El producto ${descripcion || codigo} no tiene unidad de medida.`);
  if (!(cantidad > 0)) fallar(`La cantidad de ${descripcion || codigo} no es válida.`);
  if (unidad === "UND" && !Number.isInteger(Number(cantidadSiesa(cantidad)))) fallar(`${descripcion || codigo} se maneja en unidades: la cantidad no puede llevar decimales.`);
  return { TIPO_DTO: doc.tipo, CONSECUTIVO: 0, NRO_REGISTRO: String(n), BODEGA: bodega, CONCEPTO: doc.concepto, MOTIVO: doc.motivo,
    CENTRO_OPERA_MOVIMIENTO: coDe(bodega), UNIDAD_MEDIDA: unidad, CANTIDAD: cantidadSiesa(cantidad), ITEM: codigo, COSTO_UNITARIO: costoSiesa(costo) };
}
const documento = (doc, tipo, fecha) => ({ TIPO_DTO: doc.tipo, "FECHA_DOCUMENTO=8 (AAAAMMDD)": n8(fecha), CLASE_DTO: doc.clase,
  NOTA: notaNovedades(tipo, fecha), CONCEPTO: doc.concepto });

/** Transformaciones del día → CSA (salidas, costo 0) + CEI (entradas, con su costo). Sin costo no se arma. */
export function armarTransformaciones(fecha, transformaciones, costosCompra, costosFijos) {
  if (!transformaciones.length) fallar("No hay transformaciones para enviar en este día.");
  const salidas = [];
  const entradas = [];
  const sinCosto = new Set();
  for (const t of transformaciones) {
    const c = costearTransformacion(t.datos, costosCompra, costosFijos);
    for (const s of t.datos.salidas) salidas.push(renglon(SALIDA_TRANSF, salidas.length + 1, { ...s, bodega: t.bodega }, 0));
    for (const e of c.entradas) {
      if (e.costo == null) { sinCosto.add(e.descripcion || e.item); continue; }
      entradas.push(renglon(ENTRADA_TRANSF, entradas.length + 1, { ...e, bodega: t.bodega }, e.costo));
    }
  }
  // Una entrada a costo 0 hunde el costo promedio del producto: no sale nada hasta que todo tenga costo.
  if (sinCosto.size) fallar(`Entran sin costo: ${[...sinCosto].join(", ")}. Ponga su costo fijo de respaldo y guarde antes de enviar.`);
  return { Documentos: [documento(SALIDA_TRANSF, "transformacion", fecha), documento(ENTRADA_TRANSF, "transformacion", fecha)],
    Movimientos: [...salidas, ...entradas] };
}

/** Averías del día → una CSA (motivo 03), costo 0. */
export function armarAverias(fecha, averias) {
  if (!averias.length) fallar("No hay averías para enviar en este día.");
  return { Documentos: [documento(SALIDA_AVERIA, "averia", fecha)],
    Movimientos: averias.map((a, i) => renglon(SALIDA_AVERIA, i + 1, { ...a.datos, bodega: a.bodega }, 0)) };
}

const anulado = (d) => d.estado === "2" || /anulad/i.test(d.estado);
/** Lo que hay en SIESA para ese día y tipo: lo nuestro (por la marca) y lo subido con el Excel (sin marca). */
export function clasificarNovedades(filas, { fecha, tipo }) {
  const marca = marcaNovedades(tipo, fecha);
  const palabra = tipo === "averia" ? /AVERIA/i : /TRANSFORMACI/i;
  const docs = filas.map(filaDocumento).filter((d) => ["CSA", "CEI"].includes(d.tipo) && !anulado(d));
  return {
    nuestros: docs.filter((d) => d.notas.includes(marca)),
    porFuera: docs.filter((d) => d.fecha === fecha && !d.notas.includes("[FV ") && palabra.test(d.notas)),
  };
}

export function crearEnvioNovedades({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const connekta = crearConnekta({ env, fetchImpl, etiqueta: "novedades" });
  const consulta = () => env.FRUVER_CONSULTA_NOVEDADES || CONSULTA_NOVEDADES;
  const autorizado = () => String(env.FRUVER_NOVEDADES_SIESA || "") === "1";
  /** Lanza si no se puede preguntar: quien llama NO manda a ciegas. */
  const buscar = async ({ fecha, tipo }) => clasificarNovedades(await connekta.leerConsulta(consulta()), { fecha, tipo });
  async function enviar(payload, { tipo } = {}) {
    if (connekta.sandbox()) {
      console.warn(`[novedades] 🧪 SANDBOX — ${tipo} NO se envió a SIESA (${payload?.Movimientos?.length || 0} renglones).`);
      return { resultado: "aceptado", sandbox: true, docto: `SANDBOX-${tipo === "averia" ? "AVERIA" : "TRANSF"}`, respuesta: { sandbox: true } };
    }
    return connekta.importar(CONECTOR_NOVEDADES, payload);
  }
  return { buscar, enviar, sandbox: connekta.sandbox, autorizado, verificable: connekta.verificable, get consulta() { return consulta(); } };
}

const NOMBRE = { averia: "las averías", transformacion: "las transformaciones" };
const doctos = (lista) => lista.map((d) => nombreDocto(d.tipo, d.numero));

/**
 * Envío de un tipo y un día, ya cerrado para las sedes. El estado se guarda en
 * fruver_novedades_cierre.envio con compare-and-swap (sql/010_novedades_envio.sql).
 */
export function crearFlujoNovedades({ supabase, envio, ahora = () => new Date(), intentosCierre = 3, uuid = randomUUID }) {
  async function resolver({ fecha, tipo, payload, forzar = false }) {
    let hallado = { nuestros: [], porFuera: [] };
    if (!(envio.sandbox() && !envio.verificable())) {
      try { hallado = await envio.buscar({ fecha, tipo }); } catch (error) {
        return { estado: "sin_enviar", detalle: `No se pudo verificar en SIESA si ${NOMBRE[tipo]} ya están (${error.message}). No se envió nada.`,
          siesa: { paso: "verificar", resultado: "sin_consulta", detalle: error.message } };
      }
    }
    if (hallado.nuestros.length) {
      return { estado: "enviado", externa: true, doctos: doctos(hallado.nuestros), estadoSiesa: estadoSiesa(hallado.nuestros[0]),
        siesa: { paso: "verificar", resultado: "ya_existia", detalle: doctos(hallado.nuestros).join(", ") } };
    }
    if (hallado.porFuera.length && !forzar) {
      const nros = doctos(hallado.porFuera);
      return { estado: "sin_enviar", porFuera: nros,
        detalle: `En SIESA ya ${nros.length === 1 ? "está" : "están"} ${nros.join(", ")} de ese día, ${nros.length === 1 ? "subido" : "subidos"} con el Excel. Si son ${NOMBRE[tipo]} de este día, no las envíe: quedarían duplicadas.`,
        siesa: { paso: "verificar", resultado: "por_fuera", detalle: nros.join(", ") } };
    }
    const r = await envio.enviar(payload, { tipo });
    const siesa = { paso: "enviar", ...recorteSiesa(r), ...(r.sandbox && { sandbox: true }), ...(forzar && { forzado: true }) };
    if (r.resultado === "rechazado") return { estado: "fallido", detalle: `SIESA rechazó ${NOMBRE[tipo]}: ${r.detalle}`, siesa };
    if (r.resultado === "incierto") return { estado: "incierto", detalle: r.detalle, siesa };
    if (r.sandbox) return { estado: "enviado", sandbox: true, doctos: [r.docto], siesa };
    // SIESA contesta «Importacion exitosa» SIN número (medido en el despacho, 2026-12-02): el número sale de releer.
    try {
      const vistos = (await envio.buscar({ fecha, tipo })).nuestros;
      if (vistos.length) return { estado: "enviado", doctos: doctos(vistos), estadoSiesa: estadoSiesa(vistos[0]), siesa: { ...siesa, relectura: "encontrada" } };
    } catch (error) {
      return { estado: "incierto", detalle: `SIESA aceptó el envío, pero no se pudo releer: ${error.message}`, siesa: { ...siesa, relectura: "fallo" } };
    }
    return { estado: "incierto", detalle: `SIESA aceptó el envío, pero ${NOMBRE[tipo]} todavía no aparecen en la consulta.`, siesa: { ...siesa, relectura: "no_aparece" } };
  }

  const leerCierre = async (fecha, tipo) => (await supabase.select("fruver_novedades_cierre", { select: "*", fecha: `eq.${fecha}`, tipo: `eq.${tipo}` }))[0] || null;
  const guardar = (fecha, tipo, esperado, nuevo) => supabase.rpc("fruver_novedades_envio_guardar", { p_fecha: fecha, p_tipo: tipo, p_esperado: esperado, p_envio: nuevo });

  /** `armar()` devuelve el JSON del conector con lo reportado (el tipo ya está cerrado: no cambia). */
  async function enviar({ fecha, tipo, forzar = false, usuario, armar }) {
    if (!envio.autorizado() && !envio.sandbox()) {
      throw new ErrorPublico("El envío de averías y transformaciones a SIESA todavía no está activado. Mientras tanto, descargue el plano y súbalo como siempre.", 409);
    }
    if (!envio.sandbox() && !envio.verificable()) {
      throw new ErrorPublico("Falta configurar la consulta de documentos en SIESA: sin ella no se puede evitar un duplicado, y no se envía.", 503);
    }
    const fila = await leerCierre(fecha, tipo);
    if (!fila?.cerrado) throw new ErrorPublico("Genere primero el plano de este día: solo se envía a SIESA lo que ya está cerrado para las sedes.", 409);
    const previo = fila.envio || null;
    if (previo?.estado === "enviado") throw new ErrorPublico(`${NOMBRE[tipo][0].toUpperCase()}${NOMBRE[tipo].slice(1)} de este día ya están en SIESA (${(previo.doctos || []).join(", ")}).`, 409);
    if (previo?.estado === "enviando" && ahora() - new Date(previo.inicio) < ENVIANDO_VENCE_MS) {
      throw new ErrorPublico("Ya hay un envío en curso para este plano. Espere un momento y actualice la pantalla.", 409);
    }
    const payload = armar();
    const enviando = { estado: "enviando", id: uuid(), inicio: ahora().toISOString(), por: usuario, intentos: (previo?.intentos || 0) + 1,
      renglones: payload.Movimientos.length, ...(forzar && { forzado: true }) };
    await guardar(fecha, tipo, previo, enviando);

    const r = await resolver({ fecha, tipo, payload, forzar });
    const { detalle, siesa, estado, ...resto } = r;
    const final = { ...enviando, ...resto, estado: estado === "sin_enviar" ? "fallido" : estado, mensaje: detalle || null, siesa: siesa || null,
      resueltoEn: ahora().toISOString() };
    for (let intento = 1; intento <= intentosCierre; intento++) {
      try {
        const data = await guardar(fecha, tipo, enviando, final);
        return { guardado: true, envio: data?.envio || final };
      } catch (error) {
        // Si la respuesta se perdió pero quedó guardado, el reintento choca: se relee antes de insistir.
        try {
          const guardado = (await leerCierre(fecha, tipo))?.envio;
          if (guardado?.id === final.id && guardado.estado === final.estado) return { guardado: true, envio: guardado };
        } catch { /* se reintenta */ }
        console.error(`[novedades] no se pudo guardar el resultado del envío (intento ${intento}):`, error.message);
      }
    }
    console.error(`[novedades] ⚠️ Resultado SIN GUARDAR de ${tipo} ${fecha}: ${JSON.stringify(final)}`);
    return { guardado: false, envio: final };
  }

  /** Lo que la pantalla de Auditoría tiene que decir: "sandbox", "activo" o "apagado". */
  const modo = () => (envio.sandbox() ? "sandbox" : envio.autorizado() ? "activo" : "apagado");
  return { enviar, resolver, modo };
}
