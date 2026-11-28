import { ErrorPublico } from "../http.js";
import { CONECTOR_DESPACHO, ErrorPlano, armarDespachoDirecto } from "../siesa/despachoDirecto.js";
import { diferenciasDetalle, resumenCamiones } from "./camiones.js";

/* Plano de despacho a SIESA (como `planoDespacho` de la app de Tomás): una
   TRANSFERENCIA DIRECTA (CTI clase 67, conector 249486) por sede, guardada en
   `estado.planosDespacho[bodega]`. Generarlo NO envía nada; enviarlo es otra
   acción (`despacho_siesa_enviar`, src/siesa/despachoEnvio.js).

   Sale de la COPIA del cierre de camión (`estado.camiones[bodega].detalle`),
   no del despacho vivo: lleva lo que subió al camión. Igual que Tomás:
   - solo sedes con camión cerrado;
   - si el despacho cambió después del cierre, se rechaza hasta actualizarlo;
   - cada plano generado queda con lo que cambió frente al anterior.
   Lo genera y lo envía Auditoría.

   Estado del envío del plano (como la entrada de almacén):
     prueba   generado, sin enviar          enviando  guardado ANTES de llamar a SIESA
     enviado  en SIESA (o ya estaba)        fallido   SIESA dijo que no / no se pudo verificar
     incierto se mandó y no se pudo comprobar que llegó
   Enviado, el plano ya no se regenera: si el despacho cambia después, la
   diferencia se corrige en SIESA (mandar otro documento duplicaría la sede). */

const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const MAX_HISTORIAL = 30;
const ENVIO_COLGADO_MS = 10 * 60_000;
/** Ya salió (o pudo salir) para SIESA: no se regenera ni se vuelve a mandar a ciegas. */
const EN_SIESA = new Set(["enviando", "enviado", "incierto"]);

const colgado = (plano, ahora = new Date()) => plano?.estado === "enviando"
  && !(ahora.getTime() - Date.parse(plano.enviandoDesde) < ENVIO_COLGADO_MS);

export function leerPlano(body, a) {
  if (body.bodegas == null) { a.bodegas = null; return a; }
  if (!Array.isArray(body.bodegas) || !body.bodegas.length || body.bodegas.length > 20
    || body.bodegas.some((b) => typeof b !== "string" || !b.trim() || b.length > 100)) fallar("Seleccione las sedes del plano.");
  a.bodegas = [...new Set(body.bodegas.map((b) => b.trim()))];
  return a;
}

export function leerEnvioDespacho(body, a) {
  if (typeof body.bodega !== "string" || !body.bodega.trim() || body.bodega.length > 100) fallar("Seleccione la sede del despacho.");
  a.bodega = body.bodega.trim();
  // Enviar aunque SIESA ya tenga despachos de ese día subidos por fuera (el Excel): lo decide Auditoría, mirando cuáles.
  a.forzar = body.forzar === true;
  return a;
}

/**
 * Estado del plano por sede:
 *   sin_camion | camion_desactualizado | lista | plano_desactualizado | en_plano | siesa_desactualizado
 * `siesa_desactualizado`: ya se mandó a SIESA y el despacho cambió después; se corrige allá.
 */
export function resumenPlanos(estado) {
  return resumenCamiones(estado).filter((c) => c.despachados || c.cierre).map((c) => {
    const plano = estado.planosDespacho?.[c.bodega] || null;
    const version = c.cierre?.historial?.length || 0;
    const cambio = c.estado === "desactualizado" || (plano && plano.versionCamion !== version);
    const estadoPlano = !c.cierre ? "sin_camion"
      : plano && EN_SIESA.has(plano.estado) ? (cambio ? "siesa_desactualizado" : "en_plano")
      : c.estado === "desactualizado" ? "camion_desactualizado"
      : !plano ? "lista"
      // Los planos en tránsito (252844) de antes del 2026-11-27 se generan de nuevo en el formato actual.
      : plano.versionCamion !== version || plano.conector !== CONECTOR_DESPACHO.id ? "plano_desactualizado" : "en_plano";
    return { bodega: c.bodega, sede: c.sede, estado: estadoPlano, productos: c.cierre ? c.cierre.detalle.filter((d) => d.despachado > 0).length : c.despachados,
      camion: c.cierre ? { camion: c.cierre.camion, placa: c.cierre.placa, cerradoEn: c.cierre.cerradoEn } : null, plano };
  });
}

const POR_QUE = {
  sin_camion: "no tiene el camión cerrado",
  camion_desactualizado: "cambió el despacho después de cerrar el camión: actualice el cierre en Despacho",
  en_plano: "ya está en el plano y no cambió",
  siesa_desactualizado: "ya se envió a SIESA y el despacho cambió después: corrija la diferencia en SIESA",
};

export function aplicarPlanoDespacho(estado, accion, { entrega, usuario, ahora = new Date() }) {
  const resumen = resumenPlanos(estado);
  const listas = (r) => ["lista", "plano_desactualizado"].includes(r.estado);
  let elegidas;
  if (accion.bodegas) {
    elegidas = accion.bodegas.map((b) => resumen.find((r) => r.bodega === b) || fallar("Seleccione sedes válidas para el plano."));
    const noListas = elegidas.filter((r) => !listas(r));
    if (noListas.length) fallar(`No se puede generar el plano: ${noListas.map((r) => `${r.sede} ${POR_QUE[r.estado]}`).join("; ")}.`, 409);
  } else {
    // Igual que Tomás: si algún camión cerrado quedó desactualizado, nada sale hasta corregirlo.
    const desactualizadas = resumen.filter((r) => r.estado === "camion_desactualizado");
    if (desactualizadas.length) fallar(`No se puede generar el plano: ${desactualizadas.map((r) => `${r.sede} ${POR_QUE.camion_desactualizado}`).join("; ")}.`, 409);
    elegidas = resumen.filter(listas);
  }
  if (!elegidas.length) fallar("No hay camiones cerrados pendientes de plano.", 409);

  const nuevo = structuredClone(estado);
  nuevo.planosDespacho ||= {};
  const en = ahora.toISOString();
  const generados = [];
  for (const r of elegidas) {
    const camion = estado.camiones[r.bodega];
    const detalle = camion.detalle.filter((d) => d.despachado > 0);
    let payload;
    try {
      payload = armarDespachoDirecto({ bodega: r.bodega, sede: r.sede, fecha: entrega,
        lineas: detalle.map((d) => ({ item: d.item, descripcion: d.descripcion, um: d.um, cantidad: d.despachado })) });
    } catch (e) {
      if (e instanceof ErrorPlano) fallar(`${r.sede}: ${e.message}`);
      throw e;
    }
    const anterior = estado.planosDespacho?.[r.bodega] || null;
    const historial = [...(anterior?.historial || []), { n: (anterior?.historial?.length || 0) + 1, en, por: usuario,
      versionCamion: camion.historial.length, productos: detalle.length,
      cambios: anterior ? diferenciasDetalle(anterior.detalle, detalle).slice(0, 120) : null }].slice(-MAX_HISTORIAL);
    const plano = { bodega: r.bodega, sede: r.sede, estado: "prueba", conector: CONECTOR_DESPACHO.id, versionCamion: camion.historial.length,
      generadoEn: en, generadoPor: usuario, placa: camion.placa, detalle, payload, historial };
    nuevo.planosDespacho[r.bodega] = plano;
    generados.push({ bodega: r.bodega, sede: r.sede, productos: detalle.length, nuevo: !anterior });
  }
  return { estado: nuevo, evento: { generados, despues: generados.map((g) => nuevo.planosDespacho[g.bodega]),
    motivo: `Plano de despacho generado (todavía no se envió a SIESA): ${generados.map((g) => `${g.sede} (${g.productos} productos)`).join(", ")}.` } };
}

/** Primer guardado del envío: marca «enviando» ANTES de tocar SIESA. Si otro ya está enviando, choca acá. */
export function prepararEnvioDespacho(estado, bodega, { usuario, ahora = new Date() }) {
  const r = resumenPlanos(estado).find((x) => x.bodega === bodega);
  const plano = estado.planosDespacho?.[bodega];
  if (!r || !plano) fallar("Genere primero el plano de esa sede.", 409);
  if (plano.estado === "enviado") fallar(`El despacho de ${r.sede} ya está en SIESA (${plano.docto}).`, 409);
  if (plano.estado === "enviando" && !colgado(plano, ahora)) fallar("El despacho se está enviando. Espere un momento y actualice.", 409);
  if (plano.conector !== CONECTOR_DESPACHO.id) fallar(`El plano de ${r.sede} se generó con el formato anterior. Genérelo de nuevo.`, 409);
  if (r.estado === "siesa_desactualizado") {
    fallar(`El despacho de ${r.sede} cambió después del envío que no se pudo comprobar. Revise en SIESA si el documento llegó antes de seguir.`, 409);
  }
  if (r.estado !== "en_plano") fallar(`El despacho de ${r.sede} cambió después de generar el plano. Genérelo de nuevo antes de enviarlo.`, 409);
  const nuevo = structuredClone(estado);
  const p = nuevo.planosDespacho[bodega];
  const antes = { ...p };
  Object.assign(p, { estado: "enviando", estadoPrevio: p.estado === "enviando" ? "incierto" : p.estado,
    enviandoDesde: ahora.toISOString(), enviadoPor: usuario, intentos: (p.intentos || 0) + 1 });
  return { estado: nuevo, plano: { ...p }, evento: { antes: sinDetalle(antes), despues: sinDetalle(p), bodega,
    motivo: `Envío del despacho a SIESA iniciado: ${r.sede}.` } };
}

/** El evento no repite el detalle ni el JSON: ya están en el estado y en el evento del plano. */
const sinDetalle = ({ detalle, payload, historial, ...resto }) => resto;

const MOTIVOS_ENVIO = {
  enviado: (p) => (p.sandbox ? `Sandbox: el despacho de ${p.sede} se simuló (${p.docto}). No se envió a SIESA.`
    : p.externa ? `El despacho de ${p.sede} ya estaba en SIESA (${p.docto}): se adoptó, no se creó otro.` : `Despacho de ${p.sede} enviado a SIESA: ${p.docto}.`)
    + (p.estadoSiesa === "elaboracion" ? " Quedó en elaboración: falta aprobarlo en SIESA." : ""),
  fallido: (p) => `No se envió a SIESA el despacho de ${p.sede}: ${p.mensajeSiesa}`,
  incierto: (p) => `Se envió a SIESA el despacho de ${p.sede} y no se pudo comprobar que llegó: ${p.mensajeSiesa}`,
};

/** Segundo guardado: el resultado. Si el plano ya no está «enviando» (otro guardado ganó), devuelve null. */
export function cerrarEnvioDespacho(estado, bodega, r, { ahora = new Date() } = {}) {
  const nuevo = structuredClone(estado);
  const p = nuevo.planosDespacho?.[bodega];
  if (!p || p.estado !== "enviando") return null;
  const antes = { ...p };
  // Sin enviar (no se pudo preguntar, o hay despachos del día por fuera) vuelve a lo que era: un incierto sigue incierto.
  const final = r.estado === "sin_enviar" ? (p.estadoPrevio === "incierto" ? "incierto" : "fallido") : r.estado;
  delete p.estadoPrevio;
  delete p.enviandoDesde;
  // `detalle` del plano es la lista de productos del camión: el mensaje de SIESA va en `mensajeSiesa`, nunca encima.
  Object.assign(p, { estado: final, mensajeSiesa: r.detalle || null, docto: r.docto || p.docto || null, externa: Boolean(r.externa),
    sandbox: Boolean(r.sandbox), estadoSiesa: r.estadoSiesa || null, porFuera: r.porFuera || null, resueltoEn: ahora.toISOString() });
  for (const k of ["mensajeSiesa", "docto", "externa", "sandbox", "estadoSiesa", "porFuera"]) if (!p[k]) delete p[k];
  return { estado: nuevo, plano: sinDetalle(p), evento: { antes: sinDetalle(antes), despues: sinDetalle(p), bodega,
    motivo: MOTIVOS_ENVIO[final]({ ...p, sede: p.sede || bodega }) } };
}
