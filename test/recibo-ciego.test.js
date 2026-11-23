import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarReciboCiego, leerAccion, vistaRecibo } from "../src/operaciones/reglas.js";

/* Contrato vigente del recibo a ciegas: UN proveedor por recibo (`nit` arriba,
   no por línea). El test anterior probaba el contrato de líneas con `nit` propio. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const estado = () => ({
  base: { items: [
    { item: "10", descripcion: "TOMATE", um: "KL", comprar: 100, sedes: {}, acopioDisponible: 0 },
    { item: "20", descripcion: "PAPA", um: "KL", comprar: 50, sedes: {}, acopioDisponible: 0 },
  ] },
  compras: [
    { id: id(1), item: "10", nit: "900", proveedor: "Agro A", cantidad: 60, costo: 2000 },
    { id: id(2), item: "10", nit: "800", proveedor: "Agro B", cantidad: 40, costo: 2100 },
    { id: id(3), item: "20", nit: "900", proveedor: "Agro A", cantidad: 50, costo: 1500 },
  ],
  recibos: [],
  despachos: [],
});

const accion = (nit, lineas) => leerAccion({ solicitud: id(100), version: 1, tipo: "recibo_ciego", nit, lineas });

test("el recibo a ciegas exige el proveedor", () => {
  assert.throws(() => accion(undefined, [{ solicitud: id(101), item: "10", cantidad: 1 }]), /proveedor/);
  assert.throws(() => accion("  ", [{ solicitud: id(101), item: "10", cantidad: 1 }]), /proveedor/);
});

test("guarda el nit del proveedor en cada recibo y resume solo lo de ese proveedor", () => {
  const a = accion(" 900 ", [{ solicitud: id(101), item: "10", cantidad: 58 }, { solicitud: id(102), item: "20", cantidad: 50 }]);
  assert.equal(a.nit, "900");
  const { estado: nuevo, evento } = aplicarReciboCiego(estado(), a.lineas, a.nit);
  assert.deepEqual(nuevo.recibos.map((r) => [r.item, r.nit, r.cantidad]), [["10", "900", 58], ["20", "900", 50]]);
  const tomate = evento.resumen.find((p) => p.item === "10");
  assert.deepEqual([tomate.comprado, tomate.recibido, tomate.diferencia], [60, 58, -2]);
});

test("un producto repetido en el mismo recibo se rechaza", () => {
  assert.throws(() => accion("900", [
    { solicitud: id(101), item: "10", cantidad: 1 },
    { solicitud: id(102), item: "10", cantidad: 1 },
  ]), /repetidos/);
});

test("rechaza un producto que no se le compró a ese proveedor", () => {
  const a = accion("800", [{ solicitud: id(101), item: "20", cantidad: 10 }]);
  assert.throws(() => aplicarReciboCiego(estado(), a.lineas, a.nit), /disponible para recibir de este proveedor/);
});

test("la vista del recibo lista proveedores y productos, sin cantidades compradas", () => {
  const v = vistaRecibo(estado());
  assert.deepEqual(v.proveedores, [
    { nit: "900", nombre: "Agro A", items: ["10", "20"] },
    { nit: "800", nombre: "Agro B", items: ["10"] },
  ]);
  assert.ok(!JSON.stringify(v.base).includes("comprar"), "el recibo a ciegas no puede mostrar lo comprado");
  assert.ok(!JSON.stringify(v).includes("costo"));
});
