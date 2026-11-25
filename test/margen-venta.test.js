import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { filasMargen, leerMargen, precioVenta, resumenMargen } from "../src/margen/reglas.js";
import { rutasMargen } from "../src/margen/rutas.js";

/* Margen de venta por entrega (como Margen.html de Tomás). */

const estado = () => ({
  base: { items: [{ item: "4736", descripcion: "PAPA CAPIRA KILO", um: "KL" }, { item: "5058", descripcion: "LIMON TAHITI", um: "UND" },
    { item: "5070", descripcion: "NARANJA EXTRA KILO", um: "KL" }] },
  compras: [
    { id: "c1", item: "4736", nit: "1", cantidad: 10, costo: 1000 },
    { id: "c2", item: "4736", nit: "2", cantidad: 30, costo: 2000 },
    { id: "c3", item: "5058", nit: "1", cantidad: 50, costo: null },
    { id: "c4", item: "5070", nit: "1", cantidad: 0, costo: 900 },
  ],
});

test("precio = costo ÷ (1 − margen), con redondeo hacia arriba y sin error de coma flotante", () => {
  assert.equal(precioVenta(700, 30), 1000);
  assert.equal(precioVenta(700, 30, 10), 1000); // 1000,0000000000001 no sube a 1010
  assert.equal(precioVenta(1234, 25, 50), 1650);
  assert.equal(precioVenta(1234, 25, 100), 1700);
  assert.equal(precioVenta(null, 30), null);
  assert.equal(precioVenta(1000, null), null);
});

test("filas: costo promedio ponderado, pendientes y margen propio sobre el general", () => {
  const filas = filasMargen(estado(), { general: 30, redondeo: 0, items: { 5058: 40 } });
  assert.deepEqual(filas.map((f) => f.item), ["5058", "4736"]); // por descripción; la naranja anulada (0) no entra
  const papa = filas.find((f) => f.item === "4736");
  assert.deepEqual([papa.comprado, papa.costo, papa.margen, papa.propio, papa.precio, papa.utilidad], [40, 1750, 30, false, 2500, 750]);
  const limon = filas.find((f) => f.item === "5058");
  assert.deepEqual([limon.costo, limon.pendientes, limon.margen, limon.propio, limon.precio], [null, 1, 40, true, null]);
  const r = resumenMargen(filas);
  assert.deepEqual(r, { compra: 70000, venta: 100000, utilidad: 30000, porcentaje: 30, sinCosto: 1, sinMargen: 0 });
  assert.equal(resumenMargen(filasMargen(estado(), { general: null, redondeo: 0, items: {} })).sinMargen, 1);
});

test("leerMargen valida porcentajes, redondeo y códigos; vacío = sin margen propio", () => {
  assert.deepEqual(leerMargen({ entrega: "2026-11-24", general: 30.456, redondeo: 50, items: { 4736: 25, 5058: null } }),
    { entrega: "2026-11-24", general: 30.46, redondeo: 50, items: { 4736: 25 } });
  assert.throws(() => leerMargen({ entrega: "2026-11-24", general: 100 }), /menos de 100/);
  assert.throws(() => leerMargen({ entrega: "2026-11-24", general: -1 }), /menos de 100/);
  assert.throws(() => leerMargen({ entrega: "2026-11-24", redondeo: 20 }), /redondeo/);
  assert.throws(() => leerMargen({ entrega: "2026-11-24", items: { "4736; drop": 10 } }), /código/);
  assert.throws(() => leerMargen({ entrega: "24/11/2026" }), /fecha/);
});

function servidor({ margen = [] } = {}) {
  const llamadas = [];
  const supabase = {
    select: async (tabla) => (tabla === "fruver_operaciones" ? [{ estado: estado() }] : tabla === "fruver_margen" ? margen : []),
    rpc: async (nombre, args) => { llamadas.push({ nombre, args }); return args; },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "gerencia@test" }; next(); });
  app.use("/m", rutasMargen({ supabase }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/m`, cerrar: () => s.close(), llamadas })); });
}

test("rutas: lee la configuración guardada y guarda con el usuario de la sesión", async () => {
  const s = await servidor({ margen: [{ fecha_entrega: "2026-11-24", general: "30", redondeo: 100, items: { 4736: "20" }, por: "x@test", actualizado: "2026-11-24T12:00:00Z" }] });
  try {
    const d = (await fetch(`${s.url}?entrega=2026-11-24`).then((r) => r.json())).data;
    assert.deepEqual(d.config, { general: 30, redondeo: 100, items: { 4736: 20 } });
    assert.equal(d.filas.find((f) => f.item === "4736").precio, 2200); // 1750 ÷ 0,8 = 2187,5 → 2200
    assert.equal(d.guardado.por, "x@test");
    const r = await fetch(s.url, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ entrega: "2026-11-24", general: 35, redondeo: 0, items: {} }) });
    assert.equal(r.status, 200);
    assert.deepEqual(s.llamadas[0], { nombre: "fruver_margen_guardar",
      args: { p_fecha: "2026-11-24", p_general: 35, p_redondeo: 0, p_items: {}, p_usuario: "gerencia@test" } });
    const mala = await fetch(s.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entrega: "2026-11-24", general: 120 }) });
    assert.equal(mala.status, 400);
  } finally { s.cerrar(); }
});
