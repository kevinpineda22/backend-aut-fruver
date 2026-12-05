import { ErrorPublico } from "../http.js";
import { alertasEstado, referenciaItem } from "./reglas.js";

/* Compra sin pedido (reunión 2026-12-04): Adolfo encuentra en la plaza un
   producto bueno y barato que ninguna sede pidió, y lo quiere comprar. Antes
   Compra solo dejaba comprar lo que alguna sede había pedido.

   Compra agrega el producto (del catálogo de Fruver) a la entrega, marcado
   `oportunidad`, sin pedido de ninguna sede (`comprar: 0`, `sedes: {}`). Desde
   ahí se compra, se recibe y se despacha común y corriente:
   - no hay «compra diferente»: no hay pedido contra el cual comparar;
   - Despacho lo puede repartir a cualquier sede que mandó pedido esta entrega,
     sin el motivo de exceso (nadie lo pidió: todo lo que sale es reparto);
   - al despachar a una sede, la sede entra a `producto.sedes` con pedido 0,
     así el camión, el plano a SIESA y el recibo en tienda lo ven igual que
     cualquier otro producto. */

const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };

export function leerOportunidad(body, a) {
  if (typeof body.item !== "string" || !body.item.trim() || body.item.length > 100) fallar("Seleccione el producto que va a comprar.");
  a.item = body.item.trim();
  return a;
}

/** Sedes a las que sale camión esta entrega: las que mandaron pedido. */
export function sedesDestino(estado) {
  const envios = estado.base.envios || [];
  return envios.length ? envios.map((e) => e.bodega) : (estado.base.sedes || []).map((s) => s.codigo);
}

/** Producto sin pedido que Despacho puede mandarle a esta sede (aunque todavía no le haya mandado nada). */
export const sedeDestinoOportunidad = (estado, producto, bodega) => Boolean(producto.oportunidad) && sedesDestino(estado).includes(bodega);

/** ¿Puede Despacho mandarle este producto a la sede? Si es de oportunidad, la sede entra con pedido 0. */
export function sedePuedeRecibir(estado, producto, bodega) {
  if (!producto) return false;
  if (Object.hasOwn(producto.sedes, bodega)) return true;
  if (!sedeDestinoOportunidad(estado, producto, bodega)) return false;
  producto.sedes[bodega] = 0;
  return true;
}

/** @param {{ item, descripcion, um }} catalogo el producto tal como lo trae el catálogo de Fruver */
export function aplicarProductoOportunidad(estado, accion, catalogo, usuario, ahora = new Date()) {
  const nuevo = structuredClone(estado);
  const item = referenciaItem(catalogo.item);
  const existente = nuevo.base.items.find((p) => referenciaItem(p.item) === item);
  if (existente) {
    fallar(`${existente.descripcion} ya está en la compra de esta entrega${existente.oportunidad ? " (sin pedido)" : ""}: cómprelo en su renglón.`, 409);
  }
  // Sin inventario inicial: Despacho reparte lo que se reciba de esta compra.
  const producto = { item, descripcion: catalogo.descripcion, um: catalogo.um || "", pedidoTiendas: 0, comprar: 0, acopioDisponible: 0,
    sedes: {}, oportunidad: { por: usuario, en: ahora.toISOString() } };
  nuevo.base.items.push(producto);
  return { estado: nuevo, evento: { antes: null, despues: producto, alertas: alertasEstado(nuevo),
    motivo: `Compra sin pedido: ${producto.descripcion} (ítem ${item}) se agregó a la entrega para comprarlo y repartirlo a las sedes.` } };
}
