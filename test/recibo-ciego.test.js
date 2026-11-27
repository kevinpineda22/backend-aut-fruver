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

test("la vista del recibo lista proveedores, productos y lo que se le pidió a cada uno, sin costos (reunión 2026-11-25)", () => {
  const e = estado();
  e.compras.push({ id: id(4), item: "10", nit: "900", proveedor: "Agro A", cantidad: 15.5, costo: 2500 });
  const v = vistaRecibo(e);
  assert.deepEqual(v.proveedores, [
    { nit: "900", nombre: "Agro A", items: ["10", "20"], pedido: { 10: 75.5, 20: 50 }, recibidoHoy: [] },
    { nit: "800", nombre: "Agro B", items: ["10"], pedido: { 10: 40 }, recibidoHoy: [] },
  ]);
  assert.ok(!JSON.stringify(v.base).includes("comprar"), "el total a comprar de todos los proveedores no se muestra");
  assert.ok(!JSON.stringify(v).includes("costo"));
});

test("la vista del recibo muestra lo ya recibido hoy de cada proveedor con la hora", () => {
  const a = accion("900", [{ solicitud: id(101), item: "20", cantidad: 50 }]);
  const { estado: e1 } = aplicarReciboCiego(estado(), a.lineas, a.nit, new Date("2026-11-24T11:02:00Z"));
  const b = accion("900", [{ solicitud: id(102), item: "10", cantidad: 30 }]);
  const { estado: e2 } = aplicarReciboCiego(e1, b.lineas, b.nit, new Date("2026-11-24T14:00:00Z"));
  e2.recibos.push({ id: id(103), item: "10", cantidad: 5, nit: "900", proveedor: "Agro A" }); // recibo viejo, sin hora
  const v = vistaRecibo(e2);
  const agroA = v.proveedores.find((p) => p.nit === "900");
  assert.deepEqual(agroA.recibidoHoy, [
    { item: "10", descripcion: "TOMATE", um: "KL", cantidad: 5, en: null },
    { item: "20", descripcion: "PAPA", um: "KL", cantidad: 50, en: "2026-11-24T11:02:00.000Z" },
    { item: "10", descripcion: "TOMATE", um: "KL", cantidad: 30, en: "2026-11-24T14:00:00.000Z" },
  ]);
  assert.deepEqual(v.proveedores.find((p) => p.nit === "800").recibidoHoy, []);
  assert.ok(!JSON.stringify(v.proveedores).includes("comprar"));
  assert.deepEqual(agroA.pedido, { 10: 60, 20: 50 }, "lo pedido a este proveedor, para no recibir de más");
});
