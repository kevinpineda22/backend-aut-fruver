/* Plano de despacho del CEDI a las sedes (conector 252844
   TRANSFERENCIA_TRANSITO_DEV_REQUISICIONES, el mismo de Traslados).

   SIESA ya NO acepta la transferencia directa (un documento con bodega de
   salida y de entrada, que es el formato del Excel de la app de Tomás). El
   modelo es EN TRÁNSITO, dos documentos encadenados (ver backend-traslado
   src/services/siesaRequisicion.service.js):
     1. SALIDA  CTS clase 65: PV009 → tránsito. SIESA le asigna un consecutivo.
     2. ENTRADA CTE clase 66: tránsito → bodega de la sede. Referencia la salida
        por ese consecutivo (CO_BASE + TIPO_DOCTO=CTS + CONSECUTIVO).
   Por eso la entrada solo se puede armar completa DESPUÉS de mandar la salida.
   En modo prueba se arma con CONSECUTIVO vacío.

   Fijo en el conector (no viaja): compañía, consecutivo automático, estado.
   Nombres de campo: EXACTOS como los manda Traslados (con espacios y puntos). */

export const CONECTOR_DESPACHO = Object.freeze({ id: "252844", nombre: "TRANSFERENCIA_TRANSITO_DEV_REQUISICIONES" });
export const DESPACHO_FRUVER = Object.freeze({
  bodegaSalida: "PV009",
  coSalida: "009", // C.O. del acopio fruver (Tomás: C.O_DESPACHO y C.O_MOVIMIENTO = 009)
  tipoSalida: "CTS", claseSalida: "65", motivoSalida: "02",
  tipoEntrada: "CTE", claseEntrada: "66", motivoEntrada: "01",
});

/** C.O. de cada bodega destino (copia de CENTROS_OPERACION de backend-traslado). */
export const CO_POR_BODEGA = Object.freeze({
  PV001: "001", "00201": "002", "00301": "003", "00401": "004", "00601": "006", "00701": "007", "00801": "008", "01201": "012",
});

const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];

export class ErrorPlano extends Error {}
const fallar = (m) => { throw new ErrorPlano(m); };

/** `f470_cant_base`: hasta 4 decimales, sin ceros de relleno. */
const cantidadSiesa = (n) => String(Number((Math.round((n + Number.EPSILON) * 10000) / 10000).toFixed(4)));

/** Nota del documento, como la de Tomás: «DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026». */
export function notaDespacho(fecha, sede) {
  const [y, m, d] = fecha.split("-").map(Number);
  return `DESPACHO DE CEDI FRUVER ${d} DE ${MESES[m - 1]} ${y}${sede ? ` - ${sede}` : ""}`.slice(0, 255);
}

/** Un movimiento por (ítem, unidad): el mismo código en dos filas hace que SIESA rechace la ENTRADA. */
export function consolidar(lineas) {
  const porItem = new Map();
  for (const l of lineas) {
    if (!(l.cantidad > 0)) continue;
    const item = String(l.item ?? "").trim();
    if (!/^\d{1,7}$/.test(item)) fallar(`El producto ${l.descripcion || item} no tiene un código SIESA válido.`);
    const um = String(l.um ?? "").trim().toUpperCase();
    if (!um) fallar(`El producto ${l.descripcion || item} no tiene unidad de medida.`);
    const llave = `${item}|${um}`;
    if (porItem.has(llave)) porItem.get(llave).cantidad += l.cantidad;
    else porItem.set(llave, { item, um, descripcion: l.descripcion || "", cantidad: l.cantidad });
  }
  const filas = [...porItem.values()];
  if (!filas.length) fallar("No hay productos despachados para el plano.");
  // UND es un conteo: un decimal es un dato mal cargado y redondearlo movería inventario que nadie contó.
  const conDecimales = filas.filter((f) => f.um === "UND" && !Number.isInteger(Number(cantidadSiesa(f.cantidad))));
  if (conDecimales.length) {
    fallar(`Hay productos en UND con decimales (UND va en enteros): ${conDecimales.map((f) => `${f.descripcion || f.item} (${cantidadSiesa(f.cantidad)})`).join(", ")}. Corrija el despacho.`);
  }
  return filas;
}

const movimientos = (filas, { co, tipo, bodega, motivo }) => filas.map((f, i) => ({
  "C.O_DOCUMENTO": co, "TIPO DOCTO": tipo, "NRO DOCTO": 0, "NRO REGISTRO MOVIMIENTO": String(i + 1),
  BODEGA_MOVIMIENTO: bodega, MOTIVO: motivo, "C.O MOVIMIENTO": co, UNIDAD_MEDIDA: f.um, CANTIDAD: cantidadSiesa(f.cantidad), ITEM: f.item,
}));

/** Salida y entrada en tránsito de UNA sede. `consecutivoSalida` vacío en modo prueba. */
export function armarDespachoTransito({ bodega, sede, fecha, lineas, consecutivoSalida = "" }) {
  const D = DESPACHO_FRUVER;
  const coDestino = CO_POR_BODEGA[bodega];
  if (!coDestino) fallar(`La sede ${sede || bodega} no tiene centro de operación configurado para SIESA.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) fallar("La fecha del despacho no es válida.");
  const filas = consolidar(lineas);
  const comun = { "FECHA_DOCUMENTO=8 (AAAAMMDD)": fecha.replaceAll("-", ""), NOTAS: notaDespacho(fecha, sede),
    BODEGA_SALIDA: D.bodegaSalida, BODEGA_ENTRADA: bodega };
  return {
    salida: {
      Documentos: [{ "C.O DOCTO": D.coSalida, "TIPO DOCTO": D.tipoSalida, ...comun, CLASE_DOCTO: D.claseSalida, CO_BASE: "", TIPO_DOCTO: "", CONSECUTIVO: "" }],
      Movimientos: movimientos(filas, { co: D.coSalida, tipo: D.tipoSalida, bodega: D.bodegaSalida, motivo: D.motivoSalida }),
    },
    entrada: {
      Documentos: [{ "C.O DOCTO": coDestino, "TIPO DOCTO": D.tipoEntrada, ...comun, CLASE_DOCTO: D.claseEntrada,
        CO_BASE: D.coSalida, TIPO_DOCTO: D.tipoSalida, CONSECUTIVO: String(consecutivoSalida ?? "") }],
      Movimientos: movimientos(filas, { co: coDestino, tipo: D.tipoEntrada, bodega, motivo: D.motivoEntrada }),
    },
  };
}
