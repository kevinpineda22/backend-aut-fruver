import { test } from "node:test";
import assert from "node:assert/strict";
import { alertasEstado, leerAccion, vistaRecibo } from "../src/operaciones/reglas.js";
import { aplicarRechazoRecibo } from "../src/operaciones/rechazoRecibo.js";
import { atribuir } from "../src/cumplimiento/reglas.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";

/* Rechazar la entrega (reunión 2026-12-04): 50 kg de coco llegaron chiquitos,
   se devuelven y se le compran a otro proveedor. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const estado = () => ({
  base: { items: [
    { item: "30", descripcion: "COCO", um: "KL", comprar: 50, sedes: {}, acopioDisponible: 0 },
    { item: "10", descripcion: "TOMATE", um: "KL", comprar: 20, sedes: {}, acopioDisponible: 0 },
  ] },
  compras: [
    { id: id(1), item: "30", nit: "900", proveedor: "Cocos Chicos", cantidad: 50, costo: 3000 },
    { id: id(2), item: "10", nit: "900", proveedor: "Cocos Chicos", cantidad: 20, costo: 2000 },
  ],
  recibos: [
    { id: id(11), item: "30", nit: "900", proveedor: "Cocos Chicos", cantidad: 48 },
    { id: id(12), item: "10", nit: "900", proveedor: "Cocos Chicos", cantidad: 20 },
  ],
  despachos: [],
  novedadesRecibo: [{ id: id(13), nit: "900", item: "30", motivo: "Diferencia de peso o de empaque" }],
});

const accion = (extra = {}) => leerAccion({ solicitud: id(100), version: 1, tipo: "recibo_rechazo", nit: "900", item: "30",
  motivo: "Producto rechazado por calidad", observacion: "Llegaron chiquitos", ...extra });

test("pide proveedor, producto y un motivo de faltante", () => {
  assert.throws(() => accion({ nit: " " }), /proveedor/);
  assert.throws(() => accion({ item: undefined }), /producto/);
  assert.throws(() => accion({ motivo: "Autorizado por Adolfo" }), /motivos/);
  assert.deepEqual([accion().nit, accion().item, accion().observacion], ["900", "30", "Llegaron chiquitos"]);
});

test("deja en 0 la compra y lo recibido, guarda el motivo y libera la cantidad para Compra", () => {
  const { estado: nuevo, evento } = aplicarRechazoRecibo(estado(), accion(), "adolfo@x", new Date("2026-12-04T12:00:00Z"));
  const coco = nuevo.compras.find((c) => c.id === id(1));
  assert.equal(coco.cantidad, 0);
  assert.deepEqual(coco.rechazo, { id: id(100), cantidad: 50, motivo: "Producto rechazado por calidad", observacion: "Llegaron chiquitos",
    por: "adolfo@x", en: "2026-12-04T12:00:00.000Z" });
  assert.equal(nuevo.recibos.find((r) => r.id === id(11)).cantidad, 0);
  // El tomate del mismo proveedor no se toca.
  assert.equal(nuevo.compras.find((c) => c.id === id(2)).cantidad, 20);
  assert.equal(nuevo.recibos.find((r) => r.id === id(12)).cantidad, 20);
  // La novedad vieja sobraba: ya no hay diferencia.
  assert.equal(nuevo.novedadesRecibo.length, 0);
  assert.equal(evento.antes.novedades.length, 1);
  assert.match(evento.motivo, /recibido 48 KL y devuelto/);
  // Compra ve el coco pendiente otra vez (comprado 0 de 50).
  const compraDiferente = alertasEstado(nuevo).find((a) => a.codigo === "COMPRA_DIFERENTE" && a.item === "30");
  assert.deepEqual([compraDiferente.esperado, compraDiferente.actual], [50, 0]);
});

test("al comprarle a otro proveedor no queda diferencia de compra", () => {
  const { estado: nuevo } = aplicarRechazoRecibo(estado(), accion(), "adolfo@x");
  nuevo.compras.push({ id: id(3), item: "30", nit: "800", proveedor: "Cocos Grandes", cantidad: 50, costo: 2800 });
  assert.equal(alertasEstado(nuevo).some((a) => a.codigo === "COMPRA_DIFERENTE" && a.item === "30"), false);
});

test("Recibo muestra el rechazo aunque el proveedor ya no tenga ese producto", () => {
  const { estado: nuevo } = aplicarRechazoRecibo(estado(), accion(), "adolfo@x");
  const vista = vistaRecibo(nuevo);
  assert.deepEqual(vista.proveedores.find((p) => p.nit === "900").items, ["10"]);
  assert.equal(vista.proveedores.find((p) => p.nit === "900").recibidoHoy.some((r) => r.item === "30"), false);
  assert.deepEqual(vista.rechazos.map((r) => [r.descripcion, r.cantidad, r.motivo]), [["COCO", 50, "Producto rechazado por calidad"]]);
});

test("el cumplimiento del proveedor cuenta lo rechazado como pedido y no recibido", () => {
  const { estado: nuevo } = aplicarRechazoRecibo(estado(), accion(), "adolfo@x");
  const coco = atribuir(nuevo).lineas.find((l) => l.item === "30");
  assert.deepEqual([coco.pedido, coco.recibido, coco.recibos, coco.rechazado], [50, 0, 1, true]);
});

test("no rechaza dos veces ni lo que ya está en una entrada aprobada", () => {
  const { estado: nuevo } = aplicarRechazoRecibo(estado(), accion(), "adolfo@x");
  assert.throws(() => aplicarRechazoRecibo(nuevo, accion(), "adolfo@x"), /ya no tiene compra vigente/);
  const conEntrada = { ...estado(), entradasSiesa: [{ id: id(50), estado: "prueba", factura: "FE-1", compras: [id(1)] }] };
  assert.throws(() => aplicarRechazoRecibo(conEntrada, accion(), "adolfo@x"), /FE-1.*Auditoría debe anularla/);
  const anulada = { ...estado(), entradasSiesa: [{ id: id(50), estado: "anulada", factura: "FE-1", compras: [id(1)] }] };
  assert.doesNotThrow(() => aplicarRechazoRecibo(anulada, accion(), "adolfo@x"));
});

test("con el día cerrado no se rechaza", () => {
  assert.throws(() => revisarDiaAbierto({ cierreDia: { cerrado: true } }, { tipo: "recibo_rechazo" }), /día está cerrado/);
});
