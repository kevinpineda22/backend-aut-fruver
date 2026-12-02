/* Plano de despacho del CEDI fruver a las sedes: TRANSFERENCIA DIRECTA, CTI
   clase 67, un documento por sede (PV009 → bodega de la sede).

   Así entra HOY (medido 2026-11-27 con la consulta merkahorro_fruver_docs_co009,
   docs/CONSULTA_DESPACHO_CONNEKTA.md): 226 CTI clase 67 del C.O. 009 en 30
   días, aprobados, uno por sede y por día, con la nota «DESPACHO DE CEDI FRUVER
   24 DE NOVIEMBRE 2026». Los sube Viviana con el Excel de la app de Tomás.
   Johan eligió mandarlo igual (2026-11-27), no en tránsito (CTS/CTE) como
   Traslados: así Contabilidad ve lo mismo de siempre.

   Conector 264092 DEV_FRUVER_TRANSFERENCIAS (María José, 2026-12): copia
   propia del fruver del 249486 DEV_REQUISICIONES (el de transferencia directa
   que usaba Traslados hasta el 2026-08-18), con el motivo 02 y la UN 002 con los
   que entra hoy el despacho. El 249486 fija motivo 03 / UN 001: no usarlo.
   Nombres de campo EXACTOS: `Documentos` usa "NRO DOCTO" (con espacio) y
   `Movimientos` "NRO_DOCTO" (con guión bajo); si se «corrigen», SIESA los rechaza.
   Fijo en el conector (no viaja): compañía, CTI, clase 67, estado 1, consecutivo
   automático, concepto 607, motivo 02, UN 002. El JSON no puede elegirlos.

   La nota lleva la sede y una MARCA propia («[FV 20261124 PV001]»): la de hoy
   no dice la sede, y la consulta no trae la bodega. Con la marca, el envío
   encuentra lo que ya mandó el sistema y no lo manda dos veces. */

export const CONECTOR_DESPACHO = Object.freeze({ id: "264092", nombre: "DEV_FRUVER_TRANSFERENCIAS" });
export const DESPACHO_FRUVER = Object.freeze({ bodegaSalida: "PV009", co: "009", tipo: "CTI", clase: "67" });

/** Sedes que reciben fruver del CEDI (copia de CENTROS_OPERACION de backend-traslado). */
export const CO_POR_BODEGA = Object.freeze({
  PV001: "001", "00201": "002", "00301": "003", "00401": "004", "00601": "006", "00701": "007", "00801": "008", "01201": "012",
});

const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
const MAX_NOTA = 255;

export class ErrorPlano extends Error {}
const fallar = (m) => { throw new ErrorPlano(m); };

/** `f470_cant_base`: hasta 4 decimales, sin ceros de relleno. */
export const cantidadSiesa = (n) => String(Number((Math.round((n + Number.EPSILON) * 10000) / 10000).toFixed(4)));

/** La marca que identifica el despacho de UNA sede en UNA entrega. Va al final de la nota y nunca se recorta. */
export const marcaDespacho = (fecha, bodega) => `[FV ${fecha.replaceAll("-", "")} ${bodega}]`;

/** Nota del documento, como la de Tomás + la sede + la marca: «DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026 - Copacabana [FV 20261124 PV001]». */
export function notaDespacho(fecha, sede, bodega) {
  const [y, m, d] = fecha.split("-").map(Number);
  const marca = bodega ? ` ${marcaDespacho(fecha, bodega)}` : "";
  return `DESPACHO DE CEDI FRUVER ${d} DE ${MESES[m - 1]} ${y}${sede ? ` - ${sede}` : ""}`.slice(0, MAX_NOTA - marca.length) + marca;
}

/** Un movimiento por (ítem, unidad): el mismo código en dos renglones es un dato que SIESA no sabe aparear. */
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

/** Transferencia directa PV009 → sede. Un documento. */
export function armarDespachoDirecto({ bodega, sede, fecha, lineas }) {
  const D = DESPACHO_FRUVER;
  if (!CO_POR_BODEGA[bodega]) fallar(`La sede ${sede || bodega} no recibe fruver del CEDI en SIESA (bodega sin configurar).`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) fallar("La fecha del despacho no es válida.");
  const filas = consolidar(lineas);
  return {
    Documentos: [{ "C.O_DESPACHO": D.co, "NRO DOCTO": 0, "FECHA_DOCUMENTO=8 (AAAAMMDD)": fecha.replaceAll("-", ""),
      NOTA_DOCUMENTO: notaDespacho(fecha, sede, bodega), BODEGA_SALIDA: D.bodegaSalida, BODEGA_ENTRADA: bodega }],
    Movimientos: filas.map((f, i) => ({ "C.O_OPERACION": D.co, NRO_DOCTO: 0, NRO_REGISTRO_MOVIMIENTO: String(i + 1),
      BODEGA_SALIDA: D.bodegaSalida, "C.O_MOVIMIENTO": D.co, UNIDAD_MEDIDA: f.um, CANTIDAD: cantidadSiesa(f.cantidad), CODIGO_ITEM: f.item })),
  };
}
