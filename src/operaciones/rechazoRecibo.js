import { ErrorPublico } from "../http.js";
import { MOTIVOS_RECIBO_FALTANTE, alertasEstado } from "./reglas.js";

/* Rechazar la entrega de un producto (reunión 2026-12-04, el caso del coco).

   Se le compraron 50 kg de coco a un proveedor, llegaron chiquitos y Adolfo
   consiguió otro proveedor con mejor producto. Antes la única salida era
   «Ajustar cantidad» a 0 en Seguimiento: la compra quedaba anulada SIN motivo
   y el proveedor salía limpio en su cumplimiento.

   Rechazar un (proveedor, producto):
   - deja en 0 sus compras vigentes, guardando la cantidad y el motivo en
     `compra.rechazo` (el cumplimiento lo cuenta como pedido y no recibido);
   - deja en 0 lo que ya se había recibido de ese producto a ese proveedor
     (la mercancía se devuelve);
   - con eso, Compra vuelve a mostrar la cantidad como pendiente, para
     comprarla a otro proveedor sin que salte «compra diferente».
   Es por el producto completo: si se acepta una parte, eso es un recibo menor
   con su motivo de faltante, no un rechazo.

   No se puede rechazar lo que ya está en una entrada de almacén aprobada:
   Auditoría la anula primero (si no, SIESA quedaría con mercancía devuelta). */

const fallar = (mensaje, status = 400) => { throw new ErrorPublico(mensaje, status); };

export function leerRechazo(body, a) {
  if (typeof body.nit !== "string" || !body.nit.trim() || body.nit.length > 100) fallar("Seleccione el proveedor de la entrega.");
  if (typeof body.item !== "string" || !body.item.trim() || body.item.length > 100) fallar("Seleccione el producto que rechaza.");
  if (!MOTIVOS_RECIBO_FALTANTE.includes(body.motivo)) fallar(`Elija uno de estos motivos: ${MOTIVOS_RECIBO_FALTANTE.join(", ")}.`);
  if (body.observacion != null && (typeof body.observacion !== "string" || body.observacion.length > 500)) {
    fallar("La observación admite hasta 500 caracteres.");
  }
  a.nit = body.nit.trim();
  a.item = body.item.trim();
  a.motivo = body.motivo;
  a.observacion = body.observacion?.trim() || "";
  return a;
}

export function aplicarRechazoRecibo(estado, accion, usuario, ahora = new Date()) {
  const nuevo = structuredClone(estado);
  const compras = nuevo.compras.filter((c) => c.nit === accion.nit && c.item === accion.item && c.cantidad > 0);
  if (!compras.length) fallar("Ese producto ya no tiene compra vigente con este proveedor. Actualice la pantalla.", 409);
  const ids = new Set(compras.map((c) => c.id));
  const entrada = (nuevo.entradasSiesa || []).find((e) => e.estado !== "anulada" && e.compras?.some((id) => ids.has(id)));
  if (entrada) {
    fallar(`Esta compra ya está en la entrada de almacén aprobada (factura ${entrada.factura}). Auditoría debe anularla antes de rechazar.`, 409);
  }
  const producto = nuevo.base.items.find((p) => p.item === accion.item);
  const descripcion = producto?.descripcion || accion.item;
  const um = producto?.um || "";
  const proveedor = compras[0].proveedor;
  const en = ahora.toISOString();

  const delRenglon = (r) => r.cantidad > 0 && ((r.compraId && ids.has(r.compraId))
    || (!r.compraId && r.nit === accion.nit && r.item === accion.item));
  const recibosAntes = nuevo.recibos.filter(delRenglon).map((r) => ({ ...r }));
  for (const r of nuevo.recibos.filter(delRenglon)) { r.cantidad = 0; r.rechazo = accion.solicitud; }

  const comprasAntes = compras.map((c) => ({ ...c }));
  const cantidad = compras.reduce((s, c) => s + c.cantidad, 0);
  for (const c of compras) {
    c.rechazo = { id: accion.solicitud, cantidad: c.cantidad, motivo: accion.motivo, observacion: accion.observacion, por: usuario, en };
    c.cantidad = 0;
  }
  // Ya no hay diferencia que explicar: el motivo ahora vive en el rechazo.
  const novedadesAntes = (nuevo.novedadesRecibo || []).filter((n) => n.nit === accion.nit && n.item === accion.item);
  if (novedadesAntes.length) nuevo.novedadesRecibo = nuevo.novedadesRecibo.filter((n) => !novedadesAntes.includes(n));

  const recibido = recibosAntes.reduce((s, r) => s + r.cantidad, 0);
  return { estado: nuevo, evento: {
    antes: { compras: comprasAntes, recibos: recibosAntes, novedades: novedadesAntes },
    despues: { compras: compras.map((c) => ({ ...c })), recibos: nuevo.recibos.filter((r) => r.rechazo === accion.solicitud) },
    alertas: alertasEstado(nuevo), nit: accion.nit, proveedor,
    motivo: `Entrega rechazada: ${descripcion} de ${proveedor} (comprado ${cantidad} ${um}${recibido ? `, recibido ${recibido} ${um} y devuelto` : ""}). `
      + `Motivo: ${accion.motivo}${accion.observacion ? ` (${accion.observacion})` : ""}. La cantidad vuelve a quedar pendiente en Compra.`,
  } };
}

/** Rechazos de la entrega, para mostrarlos en Recibo (el proveedor ya no aparece si era su único producto). */
export function rechazosDe(estado) {
  return (estado.compras || []).filter((c) => c.rechazo).map((c) => {
    const p = estado.base.items.find((b) => b.item === c.item);
    return { compraId: c.id, nit: c.nit, proveedor: c.proveedor, item: c.item, descripcion: p?.descripcion || c.item, um: p?.um || "",
      cantidad: c.rechazo.cantidad, motivo: c.rechazo.motivo, observacion: c.rechazo.observacion, por: c.rechazo.por, en: c.rechazo.en };
  });
}
