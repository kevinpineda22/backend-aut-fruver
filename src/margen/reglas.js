import { ErrorPublico } from "../http.js";
import { leerEntrega } from "../operaciones/reglas.js";

/* Margen de venta (Tomás: Margen.html). Margen SOBRE EL PRECIO de venta:
   precio = costo ÷ (1 − margen). Gemelo del front: margen/margenVista.js. */

export const REDONDEOS = [0, 10, 50, 100];
const MAX_ITEMS = 400;
const fallar = (mensaje) => { throw new ErrorPublico(mensaje, 400); };
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;

function porcentaje(v, que) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v >= 100) fallar(`${que}: el margen va de 0 a menos de 100 %.`);
  return r2(v);
}

/** Cuerpo del POST → { entrega, general, redondeo, items: { item: % } }. */
export function leerMargen(body) {
  const entrega = leerEntrega(body?.entrega);
  const general = porcentaje(body?.general, "Margen general");
  const redondeo = body?.redondeo == null ? 0 : body.redondeo;
  if (!REDONDEOS.includes(redondeo)) fallar("El redondeo no es válido.");
  const crudo = body?.items ?? {};
  if (typeof crudo !== "object" || Array.isArray(crudo)) fallar("Los márgenes por producto no son válidos.");
  const claves = Object.keys(crudo);
  if (claves.length > MAX_ITEMS) fallar("Demasiados productos con margen propio.");
  const items = {};
  for (const item of claves) {
    if (!/^\d{1,10}$/.test(item)) fallar("Hay un producto con código no válido.");
    const v = porcentaje(crudo[item], `Producto ${item}`);
    if (v !== null) items[item] = v;
  }
  return { entrega, general, redondeo, items };
}

/** Precio sugerido, entero en pesos. El costo ÷ (1 − m) se redondea a centavos ANTES del techo:
    700 ÷ 0,7 da 1000,0000000000001 en coma flotante y sin esto redondeaba a $1010 (pasaba en Tomás). */
export function precioVenta(costo, margen, redondeo = 0) {
  if (costo == null || margen == null) return null;
  let p = r2(costo / (1 - margen / 100));
  if (redondeo) p = Math.ceil(p / redondeo) * redondeo;
  return Math.round(p);
}

/** Una fila por producto comprado en la entrega: costo promedio ponderado de las compras con costo. */
export function filasMargen(estado, config) {
  const porItem = new Map();
  for (const c of estado?.compras || []) {
    if (!(c.cantidad > 0)) continue;
    const a = porItem.get(c.item) || { cantidad: 0, conCosto: 0, valor: 0, pendientes: 0 };
    a.cantidad += c.cantidad;
    if (c.costo == null) a.pendientes += 1; else { a.conCosto += c.cantidad; a.valor += c.costo * c.cantidad; }
    porItem.set(c.item, a);
  }
  const productos = new Map((estado?.base?.items || []).map((p) => [p.item, p]));
  return [...porItem.entries()].map(([item, a]) => {
    const p = productos.get(item) || {};
    const costo = a.conCosto > 0 ? r2(a.valor / a.conCosto) : null;
    const propio = config.items[item] != null;
    const margen = propio ? config.items[item] : config.general;
    const precio = precioVenta(costo, margen, config.redondeo);
    return { item, descripcion: p.descripcion || item, um: p.um || null, comprado: r3(a.cantidad), costo, pendientes: a.pendientes,
      margen, propio, precio, utilidad: precio != null ? r2(precio - costo) : null };
  }).sort((x, y) => x.descripcion.localeCompare(y.descripcion, "es"));
}

export function resumenMargen(filas) {
  const conPrecio = filas.filter((f) => f.precio != null);
  const compra = r2(conPrecio.reduce((s, f) => s + f.costo * f.comprado, 0));
  const venta = r2(conPrecio.reduce((s, f) => s + f.precio * f.comprado, 0));
  const utilidad = r2(venta - compra);
  return { compra, venta, utilidad, porcentaje: venta ? Math.round((utilidad * 1000) / venta) / 10 : null,
    sinCosto: filas.filter((f) => f.costo == null).length, sinMargen: filas.filter((f) => f.costo != null && f.margen == null).length };
}

export const configVacia = () => ({ general: null, redondeo: 0, items: {} });
export const configDeFila = (fila) => (fila ? { general: fila.general == null ? null : Number(fila.general), redondeo: Number(fila.redondeo) || 0,
  items: Object.fromEntries(Object.entries(fila.items || {}).map(([k, v]) => [k, Number(v)])) } : configVacia());
