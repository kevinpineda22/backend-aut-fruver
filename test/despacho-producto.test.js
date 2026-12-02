import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarConteo } from "../src/operaciones/cierreDia.js";
import { aplicarDespachoProducto, leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";

/* Despacho por producto (como la app de Tomás): se elige un producto y se
   reparte entre las sedes que lo pidieron, sin pasar de lo que hay. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = (inventarioOrigen = { tipo: "conteo", entrega: "2026-11-23" }) => ({
  base: { sedes: [{ codigo: "001", nombre: "Plaza" }, { codigo: "002", nombre: "Llano" }, { codigo: "003", nombre: "Girardota" }], inventarioOrigen,
    items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 100, comprar: 80, acopioDisponible: 20, sedes: { "001": 60, "002": 40 } }] },
  compras: [{ id: id(1), item: "181192", nit: "900", proveedor: "A", cantidad: 80, costo: 4000 }],
  recibos: [{ id: id(2), compraId: id(1), cantidad: 80 }], despachos: [],
});
const accion = (lineas, motivo = "", n = 10) => leerAccion({ solicitud: id(n), version: 1, tipo: "despacho_producto", item: "181192", motivo,
  lineas: lineas.map(([bodega, cantidad], i) => ({ solicitud: id(n + 1 + i), bodega, cantidad })) });

test("valida la acción: producto, sedes sin repetir, cantidades > 0; solo Despacho", () => {
  assert.deepEqual(accion([["001", 60], ["002", 40]]).lineas.map((l) => [l.bodega, l.cantidad]), [["001", 60], ["002", 40]]);
  assert.throws(() => accion([["001", 1], ["001", 2]]), /repetidos/);
  assert.throws(() => accion([["001", 0]]), /cantidad válida/);
  assert.throws(() => accion([]), /al menos una sede/);
  assert.deepEqual(seccionesDeAccion({ tipo: "despacho_producto" }), ["despacho"]);
});

test("reparte un producto entre sedes y devuelve el reporte de ESE producto en todas las sedes", () => {
  const { estado: nuevo, evento } = aplicarDespachoProducto(estado(), accion([["001", 60], ["002", 40]]));
  assert.deepEqual(nuevo.despachos.map((d) => [d.bodega, d.cantidad, d.siesaEstado]), [["001", 60, "pendiente_conector"], ["002", 40, "pendiente_conector"]]);
  assert.deepEqual(evento.reporteDespacho.map((p) => [p.bodega, p.enEsteDespacho, p.diferenciaSede, p.disponible]),
    [["001", 60, 0, 0], ["002", 40, 0, 0]]);
});

test("sin stock: entre todas las sedes no pasa de conteo + recibido, aunque traiga motivo", () => {
  assert.throws(() => aplicarDespachoProducto(estado(), accion([["001", 61], ["002", 40]], "urgente")), /Sin existencias de TOMATE.*100 KL/);
});

test("una sede que no pidió se rechaza; menos de lo pedido no pide motivo; de más, solo «Autorizado por Adolfo» (2026-12-02)", () => {
  assert.throws(() => aplicarDespachoProducto(estado(), accion([["003", 5]])), /no pidió/);
  assert.equal(aplicarDespachoProducto(estado(), accion([["001", 50]])).estado.despachos.length, 1);
  assert.throws(() => aplicarDespachoProducto(estado(), accion([["001", 61]])), /Autorizado por Adolfo/);
  assert.throws(() => aplicarDespachoProducto(estado(), accion([["001", 61]], "Llegó dañado")), /Autorizado por Adolfo/);
  assert.equal(aplicarDespachoProducto(estado(), accion([["001", 61]], "Autorizado por Adolfo")).estado.despachos.length, 1);
});

test("sin conteo cuenta el inventario de SIESA del acopio (jefe del CEDI, 2026-11-27), y tampoco pasa de ahí", () => {
  const e = estado({ tipo: "siesa" });
  assert.equal(aplicarDespachoProducto(e, accion([["001", 60], ["002", 40]])).estado.despachos.length, 2, "20 de SIESA + 80 recibidos");
  assert.throws(() => aplicarDespachoProducto(e, accion([["001", 61], ["002", 40]], "urgente")), /Sin existencias.*inventario de SIESA.*100 KL/);
  e.base.items[0].acopioDisponible = -20; // SIESA en negativo: cuenta 0
  assert.throws(() => aplicarDespachoProducto(e, accion([["001", 60], ["002", 40]], "x")), /hay 80 KL/);
  assert.equal(aplicarDespachoProducto(e, accion([["001", 40], ["002", 40]])).estado.despachos.length, 2, "repartir menos no pide motivo");
});

test("con el día cerrado, el despacho por producto también queda en consulta", async () => {
  const { revisarDiaAbierto } = await import("../src/operaciones/cierreDia.js");
  const cerrado = aplicarConteo(estado(), leerAccion({ solicitud: id(90), version: 1, tipo: "conteo_cedi", cerrar: true, lineas: [] }), "v").estado;
  assert.throws(() => revisarDiaAbierto(cerrado, { tipo: "despacho_producto" }), /cerrado en el CEDI/);
});
