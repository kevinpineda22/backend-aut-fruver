import { ErrorPublico, fechaValida } from "../http.js";
import { sumarDias } from "../pedidos/reglas.js";
import { CO_POR_BODEGA } from "../siesa/despachoDirecto.js";
import { CONVERSIONES, TRANSFORMADOS, TRANSFORMADOS_AVERIA, destinoDe } from "./conversiones.js";

/* Averías y transformaciones de las sedes (como Novedades.html de la app de
   Tomás). Reglas puras: validar lo que manda la sede, costear las
   transformaciones y armar los planos de SIESA con el MISMO formato de los
   archivos que hoy sube Inventarios. */

const redondear = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };
const uuid = (v) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const DIAS_ATRAS_REPORTE = 7;
export const MOTIVOS_AVERIA = ["Maduro / sobremaduro", "Golpeado o maltratado", "Podrido o con hongos", "Daño en el transporte", "Deshidratado o marchito", "Exceso de mercancía", "Otro"];
export const TIPOS = { averia: "averías", transformacion: "transformaciones" };
const MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];

/** Día del reporte: hoy o hasta 7 días atrás (Colombia). */
export function leerFechaReporte(valor, hoy) {
  if (typeof valor !== "string" || !fechaValida(valor)) fallar("La fecha del reporte no es válida.");
  if (valor > hoy) fallar("No se reporta un día que todavía no pasó.");
  if (valor < sumarDias(hoy, -DIAS_ATRAS_REPORTE)) fallar(`Solo se reporta hasta ${DIAS_ATRAS_REPORTE} días atrás.`);
  return valor;
}

const texto = (v, etiqueta, max) => {
  if (v != null && typeof v !== "string") fallar(`${etiqueta} no es válida.`);
  const limpio = (v || "").trim().replace(/\s+/g, " ");
  if (limpio.length > max) fallar(`${etiqueta} admite hasta ${max} caracteres.`);
  return limpio;
};
const cantidad = (v, producto) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 100000 || Math.abs(redondear(v) - v) > 1e-9) {
    fallar(`Escriba la cantidad de ${producto.descripcion}: un número mayor que 0, con máximo tres decimales.`);
  }
  // Lo que se maneja en unidades no admite decimales (regla de Tomás).
  if (producto.um === "UND" && !Number.isInteger(v)) fallar(`${producto.descripcion} se maneja en unidades: escriba un número entero, sin decimales.`);
  return v;
};

/** Orígenes de transformación que no están en el catálogo (se buscan en el maestro de SIESA). */
export const origenesSinCatalogo = (mapa) => Object.keys(CONVERSIONES).filter((o) => !mapa.has(o));

/**
 * Productos que se pueden reportar: el fruver del catálogo + los transformados que admiten avería + los
 * orígenes de transformación que no se venden (`delMaestro`).
 *
 * El catálogo es lo que se VENDIÓ en las últimas semanas. Las OFERTA para paqueteo no se venden: existen
 * para volverse paquetes. Sin `delMaestro`, 26 de los 119 orígenes no se podían transformar (revisado
 * contra «Productos que se transforman.xlsx», 2026-11-27).
 */
export function productosReportables(catalogo, delMaestro = []) {
  const mapa = new Map((catalogo || []).map((p) => [String(p.item), { item: String(p.item), descripcion: p.descripcion, um: String(p.um || "").toUpperCase() || null }]));
  for (const t of TRANSFORMADOS) if (!mapa.has(t.item)) mapa.set(t.item, { ...t, transformado: true });
  for (const p of delMaestro || []) {
    const item = String(p.item);
    if (!CONVERSIONES[item] || mapa.has(item)) continue;
    mapa.set(item, { item, descripcion: p.descripcion || item, um: String(p.um || "").toUpperCase() || null });
  }
  return mapa;
}

export function leerReporte(body, productos) {
  if (!body || !uuid(body.id)) fallar("Recargue la pantalla: falta el identificador del reporte.");
  if (typeof body.bodega !== "string" || !body.bodega.trim() || body.bodega.length > 100) fallar("Seleccione la sede.");
  const r = { id: body.id, bodega: body.bodega.trim(), tipo: body.tipo };
  if (body.tipo === "anular") return r;
  r.obs = texto(body.obs, "La observación", 200);
  const producto = (item) => {
    const p = productos.get(String(item ?? "").trim());
    if (!p) fallar("Seleccione un producto de fruver válido.");
    if (!p.um) fallar(`${p.descripcion} no tiene unidad de medida en SIESA: no se puede reportar.`);
    return p;
  };
  if (body.tipo === "averia") {
    const p = producto(body.item);
    if (p.transformado && !TRANSFORMADOS_AVERIA.includes(p.item)) fallar(`${p.descripcion} no se reporta como avería.`);
    if (!MOTIVOS_AVERIA.includes(body.motivo)) fallar("Seleccione el motivo de la avería.");
    r.datos = { item: p.item, descripcion: p.descripcion, um: p.um, cantidad: cantidad(body.cantidad, p), motivo: body.motivo };
    return r;
  }
  if (body.tipo === "transformacion") {
    const origen = producto(body.salida?.item);
    if (!CONVERSIONES[origen.item]) fallar(`${origen.descripcion} no tiene conversiones permitidas.`);
    const salida = { item: origen.item, descripcion: origen.descripcion, um: origen.um, cantidad: cantidad(body.salida.cantidad, origen) };
    if (!Array.isArray(body.entradas) || !body.entradas.length || body.entradas.length > 20) fallar("Elija en qué se convirtió y la cantidad.");
    const vistos = new Set();
    const entradas = body.entradas.map((e) => {
      const d = destinoDe(origen.item, String(e?.item ?? ""));
      if (!d) fallar(`${origen.descripcion} no se puede convertir en ese producto.`);
      if (vistos.has(d.item)) fallar(`${d.descripcion} está repetido.`);
      vistos.add(d.item);
      return { item: d.item, descripcion: d.descripcion, um: d.um, cantidad: cantidad(e.cantidad, d) };
    });
    r.datos = { salidas: [salida], entradas };
    return r;
  }
  return fallar("El tipo de reporte no es válido.");
}

/** Último costo de compra conocido por ítem hasta la fecha: promedio ponderado de la entrega más reciente que lo tenga. */
export function costosDeCompra(operaciones) {
  const costos = {};
  for (const op of [...operaciones].sort((a, b) => b.fecha_entrega.localeCompare(a.fecha_entrega))) {
    const porItem = new Map();
    for (const c of op.compras || []) {
      if (c.costo == null || !(c.cantidad > 0) || costos[c.item]) continue;
      const a = porItem.get(c.item) || { valor: 0, cantidad: 0 };
      porItem.set(c.item, { valor: a.valor + c.costo * c.cantidad, cantidad: a.cantidad + c.cantidad });
    }
    for (const [item, a] of porItem) costos[item] = { costo: Math.round((a.valor / a.cantidad) * 100) / 100, fecha: op.fecha_entrega };
  }
  return costos;
}

/** Costo de entrada de una transformación (Tomás: costearTransf): costo de lo que salió ÷ unidades producidas.
    Si algo que salió no tiene costo, cada entrada usa su costo fijo de respaldo. Un transformado que sale (paquete → pulpa) se costea con su costo fijo. */
export function costearTransformacion(t, costosCompra, costosFijos) {
  const esTransformado = new Set(TRANSFORMADOS.map((x) => x.item));
  const det = t.salidas.map((s) => {
    const costo = esTransformado.has(s.item) ? costosFijos[s.item] ?? null : costosCompra[s.item]?.costo ?? null;
    return { ...s, costo, fuente: esTransformado.has(s.item) ? "fijo" : costosCompra[s.item]?.fecha || null };
  });
  const completo = det.every((d) => d.costo != null);
  const total = det.reduce((s, d) => s + (d.costo ?? 0) * d.cantidad, 0);
  const unidades = t.entradas.reduce((s, e) => s + e.cantidad, 0);
  const unitario = completo && unidades > 0 ? Math.round((total / unidades) * 100) / 100 : null;
  const entradas = t.entradas.map((e) => (unitario != null ? { ...e, costo: unitario, fuente: "compra" }
    : costosFijos[e.item] != null ? { ...e, costo: costosFijos[e.item], fuente: "fijo" } : { ...e, costo: null, fuente: "falta" }));
  return { salidas: det, total: completo ? Math.round(total * 100) / 100 : null, unidades, unitario, entradas };
}

const notaFecha = (fecha) => { const [y, m, d] = fecha.split("-").map(Number); return `${d} DE ${MESES[m - 1]} ${y}`; };
const coDe = (bodega) => CO_POR_BODEGA[bodega] || fallar(`La sede ${bodega} no tiene centro de operación configurado para SIESA.`);

/** Plano de averías: el Excel «PLANO_SALIDA_TIENDAS_AVERIAS_FRUVER» que sube Inventarios. */
export function planoAverias(fecha, averias) {
  return { archivo: `PLANO_SALIDA_TIENDAS_AVERIAS_FRUVER_${fecha.replaceAll("-", "")}.xlsx`,
    hojas: [
      { nombre: "Documentos", filas: [["FECHA_DOCUMENTO=8 (AAAAMMDD)", "NOTA"], [Number(fecha.replaceAll("-", "")), `AVERIAS FRUVER ${notaFecha(fecha)}`]] },
      { nombre: "Movimientos", texto: [0, 1, 2, 4], filas: [["C.O MOVIMIENTO", "BODEGA=5", "UNIDAD_MEDIDA=4", "CANTIDAD=20", "CODIGO_ITEM=7"],
        ...averias.map((a) => [coDe(a.bodega), a.bodega, a.datos.um, a.datos.cantidad, a.datos.item])] },
    ] };
}

/** Plano de transformaciones: salida CSA (602, motivo 10) y entrada CEI (601, motivo 06), U.N. 002 fruver. */
export function planoTransformaciones(fecha, transformaciones, costosCompra, costosFijos) {
  const n8 = Number(fecha.replaceAll("-", ""));
  const nota = `TRANSFORMACIONES FRUVER ${notaFecha(fecha)}`;
  const salidas = [];
  const entradas = [];
  const sinCosto = new Set();
  for (const t of transformaciones) {
    const co = coDe(t.bodega);
    const c = costearTransformacion(t.datos, costosCompra, costosFijos);
    for (const s of t.datos.salidas) salidas.push(["CSA", t.bodega, 602, 10, co, s.um, s.cantidad, 0, s.item, "002"]);
    for (const e of c.entradas) {
      if (e.costo == null) sinCosto.add(e.item);
      entradas.push(["CEI", t.bodega, 601, "06", co, e.um, e.cantidad, e.costo, e.item, "002"]);
    }
  }
  return { archivo: `PLANO_TRANSFORMACION_FRUVER_MK_${fecha.replaceAll("-", "")}.xlsx`, sinCosto: [...sinCosto],
    hojas: [
      { nombre: "Documentos", filas: [["id_tipo_docto (CEI-ENTRADA CSA-SALIDA)", "FECHA_DOCUMENTO=8 (AAAAMMDD)", "clase_docto (61=Entrada 62=Salida)", "NOTAS_DOC", "id_concepto (601=Entrada 602=Salida)"],
        ["CSA", n8, 62, nota, 602], ["CEI", n8, 61, nota, 601]] },
      { nombre: "Movimientos", texto: [1, 3, 4, 5, 8, 9], filas: [["d_tipo_docto (CEI-ENTRADA CSA-SALIDA)", "BODEGA=5", "id_concepto (601=Entrada 602=Salida)",
        "id_motivo (ENTRADA-06 SALIDA -10", "C.O_MOVI (001,002,ETC)", "UNIDAD_MEDIDA=4", "CANTIDAD=20", "COSTO_UNITARIO=20", "CODIGO_ITEM=7", "U.N_MOVI (003-CARNES--002-FRUVER)"],
      ...salidas, ...entradas] },
    ] };
}

export const vigentes = (filas, tipo) => filas.filter((f) => f.tipo === tipo && !f.anulada_en);
