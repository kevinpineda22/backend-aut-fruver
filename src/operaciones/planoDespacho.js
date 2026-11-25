import { ErrorPublico } from "../http.js";
import { CONECTOR_DESPACHO, ErrorPlano, armarDespachoTransito } from "../siesa/despachoTransito.js";
import { diferenciasDetalle, resumenCamiones } from "./camiones.js";

/* Plano de despacho a SIESA (como `planoDespacho` de la app de Tomás), en
   MODO PRUEBA: se arma el JSON del conector 252844 por sede y se guarda en
   `estado.planosDespacho[bodega]`, pero NO se envía nada a SIESA.

   Sale de la COPIA del cierre de camión (`estado.camiones[bodega].detalle`),
   no del despacho vivo: lleva lo que subió al camión. Igual que Tomás:
   - solo sedes con camión cerrado;
   - si el despacho cambió después del cierre, se rechaza hasta actualizarlo;
   - cada plano generado queda con lo que cambió frente al anterior.
   Lo genera Auditoría. */

const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const MAX_HISTORIAL = 30;

export function leerPlano(body, a) {
  if (body.bodegas == null) { a.bodegas = null; return a; }
  if (!Array.isArray(body.bodegas) || !body.bodegas.length || body.bodegas.length > 20
    || body.bodegas.some((b) => typeof b !== "string" || !b.trim() || b.length > 100)) fallar("Seleccione las sedes del plano.");
  a.bodegas = [...new Set(body.bodegas.map((b) => b.trim()))];
  return a;
}

/** Estado del plano por sede: sin_camion | camion_desactualizado | lista | plano_desactualizado | en_plano. */
export function resumenPlanos(estado) {
  return resumenCamiones(estado).filter((c) => c.despachados || c.cierre).map((c) => {
    const plano = estado.planosDespacho?.[c.bodega] || null;
    const version = c.cierre?.historial?.length || 0;
    const estadoPlano = !c.cierre ? "sin_camion" : c.estado === "desactualizado" ? "camion_desactualizado"
      : !plano ? "lista" : plano.versionCamion !== version ? "plano_desactualizado" : "en_plano";
    return { bodega: c.bodega, sede: c.sede, estado: estadoPlano, productos: c.cierre ? c.cierre.detalle.filter((d) => d.despachado > 0).length : c.despachados,
      camion: c.cierre ? { camion: c.cierre.camion, placa: c.cierre.placa, cerradoEn: c.cierre.cerradoEn } : null, plano };
  });
}

const POR_QUE = {
  sin_camion: "no tiene el camión cerrado",
  camion_desactualizado: "cambió el despacho después de cerrar el camión: actualice el cierre en Despacho",
  en_plano: "ya está en el plano y no cambió",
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
      payload = armarDespachoTransito({ bodega: r.bodega, sede: r.sede, fecha: entrega,
        lineas: detalle.map((d) => ({ item: d.item, descripcion: d.descripcion, um: d.um, cantidad: d.despachado })) });
    } catch (e) {
      if (e instanceof ErrorPlano) fallar(`${r.sede}: ${e.message}`);
      throw e;
    }
    const anterior = estado.planosDespacho?.[r.bodega] || null;
    const historial = [...(anterior?.historial || []), { n: (anterior?.historial?.length || 0) + 1, en, por: usuario,
      versionCamion: camion.historial.length, productos: detalle.length,
      cambios: anterior ? diferenciasDetalle(anterior.detalle, detalle).slice(0, 120) : null }].slice(-MAX_HISTORIAL);
    const plano = { bodega: r.bodega, estado: "prueba", conector: CONECTOR_DESPACHO.id, versionCamion: camion.historial.length,
      generadoEn: en, generadoPor: usuario, placa: camion.placa, detalle, payload, historial };
    nuevo.planosDespacho[r.bodega] = plano;
    generados.push({ bodega: r.bodega, sede: r.sede, productos: detalle.length, nuevo: !anterior });
  }
  return { estado: nuevo, evento: { generados, despues: generados.map((g) => nuevo.planosDespacho[g.bodega]),
    motivo: `Plano de despacho en modo prueba (no se envió a SIESA): ${generados.map((g) => `${g.sede} (${g.productos} productos)`).join(", ")}.` } };
}
