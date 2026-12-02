import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCTOS_QUE_SE_PIDEN, sePide } from "../src/pedidos/productosQueSePiden.js";
import { calcularSugerido } from "../src/pedidos/servicio.js";
import { sumarDias } from "../src/pedidos/reglas.js";

/* El sugerido muestra SOLO lo que se pide al CEDI («Producto que se compra.xlsx», 2026-12-02). */

test("la lista: 178 códigos SIESA válidos; lo que se vende pero no se pide queda afuera", () => {
  assert.equal(PRODUCTOS_QUE_SE_PIDEN.size, 178);
  assert.ok([...PRODUCTOS_QUE_SE_PIDEN.keys()].every((c) => /^\d{1,7}$/.test(c)));
  assert.deepEqual([sePide("4736"), sePide(4736), sePide(" 188435 ")], [true, true, true]); // papa capira; OFERTA para paqueteo
  // Paquete de verduras (armado en tienda), pulpa, zumo: se venden, no se piden.
  assert.deepEqual([sePide("181101"), sePide("17481"), sePide("185895"), sePide(null)], [false, false, false, false]);
});

test("calcularSugerido: deja afuera lo que no se pide, y ni siquiera lo consulta en SIESA", async () => {
  // PV001 abrió y vendió todos los días: papa (se pide), paquete de verduras y pulpa (no).
  const fechas = (desde, hasta) => { const f = []; for (let d = desde; d <= hasta; d = sumarDias(d, 1)) f.push(d); return f; };
  const pool = {
    query: async (sql, [desde, hasta] = []) => {
      if (/AS ultimo/.test(sql)) return { rows: [{ ultimo: "2026-12-01" }] };
      const dias = fechas(desde, hasta);
      const venta = (item, descripcion) => ({ bodega: "PV001", item, descripcion, subgrupo: "4004-VERDURA", dias: dias.map((_, i) => i), unidades: dias.map(() => 10) });
      if (/MAX\(desc_item\) AS descripcion, MAX\(subgrupo\)/.test(sql)) {
        return { rows: [venta("4736", "PAPA CAPIRA KILO"), venta("181101", "PAQUETES DE VERDURAS DE $2500"), venta("17481", "PULPA MERKAHORRO")] };
      }
      if (/fecha::text AS fecha, bodega/.test(sql)) return { rows: dias.map((fecha) => ({ fecha, bodega: "PV001" })) };
      return { rows: [] };
    },
  };
  const consultados = [];
  const inventario = { consultar: async (items) => { consultados.push(...items); return { porItem: new Map(), fallidos: new Set(), consultadoEn: "x" }; } };
  const r = await calcularSugerido({ pool, inventario, entrega: "2026-12-03", dias: 1, momento: new Date("2026-12-02T15:00:00Z") });
  assert.deepEqual(consultados, ["4736"]);
  assert.deepEqual(r.items.map((i) => i.item), ["4736"]);
});
