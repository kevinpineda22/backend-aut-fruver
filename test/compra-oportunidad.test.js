import { test } from "node:test";
import assert from "node:assert/strict";
import { alertasEstado, aplicarAccion, aplicarDespachoProducto, aplicarDespachos, leerAccion, reporteDespacho } from "../src/operaciones/reglas.js";
import { aplicarProductoOportunidad } from "../src/operaciones/oportunidad.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";
import { detalleSede } from "../src/operaciones/camiones.js";

/* Compra sin pedido (reunión 2026-12-04): Adolfo compra en la plaza algo que ninguna
   sede pidió, y Despacho lo reparte común y corriente. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const estado = () => ({
  base: {
    sedes: [{ codigo: "00101", nombre: "Copacabana" }, { codigo: "00201", nombre: "Girardota" }, { codigo: "00301", nombre: "Barbosa" }],
    // Barbosa no mandó pedido: no sale camión para ella.
    envios: [{ bodega: "00101" }, { bodega: "00201" }],
    items: [{ item: "10", descripcion: "TOMATE", um: "KL", pedidoTiendas: 20, comprar: 20, acopioDisponible: 0, sedes: { "00101": 20 } }],
  },
  compras: [], recibos: [], despachos: [],
});
const mango = { item: "A-000555", descripcion: "MANGO TOMMY", um: "KL" };
const proveedor = { datos: { nit: "900", razon_social: "Plaza" }, productos: [{ referencia_producto: "555" }, { referencia_producto: "10" }] };

const conMango = () => aplicarProductoOportunidad(estado(), { item: "555" }, mango, "adolfo@x", new Date("2026-12-04T10:00:00Z")).estado;
const comprarYRecibir = (e, cantidad = 30) => {
  let s = aplicarAccion(e, { tipo: "compra", solicitud: id(1), item: "555", cantidad, costo: 1000 }, proveedor).estado;
  s = aplicarAccion(s, { tipo: "recibo", solicitud: id(2), compraId: id(1), cantidad }).estado;
  return s;
};

test("pide el producto", () => {
  assert.throws(() => leerAccion({ solicitud: id(9), version: 1, tipo: "producto_oportunidad" }), /producto/);
  assert.equal(leerAccion({ solicitud: id(9), version: 1, tipo: "producto_oportunidad", item: " 555 " }).item, "555");
});

test("agrega el producto del catálogo sin pedido y no lo deja repetir", () => {
  const e = conMango();
  const p = e.base.items.find((x) => x.item === "555");
  assert.deepEqual([p.descripcion, p.um, p.pedidoTiendas, p.comprar, p.acopioDisponible, p.sedes], ["MANGO TOMMY", "KL", 0, 0, 0, {}]);
  assert.deepEqual(p.oportunidad, { por: "adolfo@x", en: "2026-12-04T10:00:00.000Z" });
  assert.throws(() => aplicarProductoOportunidad(e, { item: "555" }, mango, "adolfo@x"), /ya está en la compra.*sin pedido/);
  assert.throws(() => aplicarProductoOportunidad(e, { item: "10" }, { item: "10", descripcion: "TOMATE", um: "KL" }, "adolfo@x"), /TOMATE ya está/);
});

test("se compra sin motivo y sin «compra diferente»", () => {
  const e = comprarYRecibir(conMango());
  assert.equal(e.compras[0].cantidad, 30);
  assert.equal(alertasEstado(e).some((a) => a.item === "555" && a.codigo === "COMPRA_DIFERENTE"), false);
});

test("Despacho lo ve para las sedes que mandaron pedido, con pedido 0", () => {
  const filas = reporteDespacho(comprarYRecibir(conMango())).filter((f) => f.item === "555");
  assert.deepEqual(filas.map((f) => [f.bodega, f.pedido, f.disponible, f.oportunidad]), [["00101", 0, 30, true], ["00201", 0, 30, true]]);
});

test("se reparte por producto sin motivo de exceso, y la sede queda en el camión", () => {
  const { estado: e } = aplicarDespachoProducto(comprarYRecibir(conMango()), { solicitud: id(3), item: "555", motivo: "",
    lineas: [{ solicitud: id(4), bodega: "00101", cantidad: 18 }, { solicitud: id(5), bodega: "00201", cantidad: 12 }] });
  assert.deepEqual(e.base.items.find((p) => p.item === "555").sedes, { "00101": 0, "00201": 0 });
  assert.equal(alertasEstado(e).some((a) => a.item === "555" && a.codigo === "DESPACHO_DIFERENTE"), false);
  assert.deepEqual(detalleSede(e, "00101").filter((d) => d.item === "555").map((d) => [d.pedido, d.despachado]), [[0, 18]]);
});

test("por sede también, y nunca a una sede sin camión ni por encima de lo recibido", () => {
  const e = comprarYRecibir(conMango());
  const { estado: s } = aplicarDespachos(e, { solicitud: id(6), bodega: "00201", motivo: "", lineas: [{ solicitud: id(7), item: "555", cantidad: 10 }] });
  assert.equal(s.despachos[0].cantidad, 10);
  assert.throws(() => aplicarDespachos(e, { solicitud: id(6), bodega: "00301", motivo: "", lineas: [{ solicitud: id(7), item: "555", cantidad: 1 }] }),
    /no pidió/);
  assert.throws(() => aplicarAccion(e, { tipo: "despacho", solicitud: id(8), item: "555", bodega: "00101", cantidad: 31 }), /Sin existencias/);
});

test("lo que sí tiene pedido no se reparte a una sede que no lo pidió", () => {
  let e = aplicarAccion(estado(), { tipo: "compra", solicitud: id(1), item: "10", cantidad: 20, costo: 1 }, proveedor).estado;
  e = aplicarAccion(e, { tipo: "recibo", solicitud: id(2), compraId: id(1), cantidad: 20 }).estado;
  assert.throws(() => aplicarAccion(e, { tipo: "despacho", solicitud: id(3), item: "10", bodega: "00201", cantidad: 5 }), /no pidió/);
});

test("con el día cerrado no se agrega", () => {
  assert.throws(() => revisarDiaAbierto({ cierreDia: { cerrado: true } }, { tipo: "producto_oportunidad" }), /día está cerrado/);
});
