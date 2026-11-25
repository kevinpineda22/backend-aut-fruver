import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { crearVerificadorNit, nitsDeSiesa } from "../src/operaciones/nitSiesa.js";
import { rutasOperaciones } from "../src/operaciones/rutas.js";

/* Compra solo registra a proveedores creados en SIESA. */

const siesa = (nits, { falla = false } = {}) => ({
  configurado: true,
  buscarNit: async (nit) => { if (falla) throw new Error("Connekta caído"); return { proveedor: nits.includes(nit) ? { nit } : null }; },
  consultar: async () => { if (falla) throw new Error("Connekta caído"); return { porNit: new Map(nits.map((n) => [n, { nit: n }])) }; },
});

test("verificador: rechaza el NIT que no está en SIESA, con el nombre", async () => {
  const verificar = crearVerificadorNit(siesa(["900123"]));
  await verificar(["900123"]);
  await assert.rejects(verificar(["900123", "1111"], new Map([["1111", "aa"]])), (e) => e.status === 400 && /aa \(NIT 1111\) no está creado como proveedor en SIESA/.test(e.message));
});

test("verificador: si SIESA no responde, no frena la compra; sin Connekta configurado, no valida", async () => {
  await crearVerificadorNit(siesa([], { falla: true }))(["1111"]);
  await crearVerificadorNit({ configurado: false })(["1111"]);
  await crearVerificadorNit(null)(["1111"]);
  assert.equal(await nitsDeSiesa(siesa([], { falla: true })), null);
  assert.equal((await nitsDeSiesa(siesa(["900123"]))).has("900123"), true);
});

function servidor(proveedoresSiesa) {
  const guardados = [];
  const ficha = (nit) => ({ datos: { nit, nombre_comercial: nit === "1111" ? "aa" : "AGRO SAS" }, productos: [{ referencia_producto: "4736" }] });
  const supabase = {
    select: async (tabla) => (tabla === "fruver_operacion_eventos" ? [] : [{ fecha_entrega: "2026-11-25", version: 3, estado: { base: { items: [{ item: "4736", descripcion: "PAPA", um: "KL" }] }, compras: [], recibos: [], despachos: [] } }]),
    rpc: async (nombre, args) => {
      if (nombre === "fruver_listar_proveedores") return { proveedores: [{ nit: "900123" }, { nit: "1111" }], total: 2, porPagina: 50 };
      if (nombre === "fruver_ficha_proveedor") return ficha(args.p_nit);
      guardados.push({ nombre, args });
      return { version: 4 };
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "compras@test" }; req.fruverSeccion = "compra"; next(); });
  app.use("/o", rutasOperaciones({ supabase, pool: null, inventario: null, proveedoresSiesa }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/o`, cerrar: () => s.close(), guardados })); });
}

test("ruta: la lista marca enSiesa y la compra a un NIT fuera de SIESA no se guarda", async () => {
  const s = await servidor(siesa(["900123"]));
  try {
    const lista = (await fetch(`${s.url}/proveedores`).then((r) => r.json())).data;
    assert.deepEqual(lista.map((p) => [p.nit, p.enSiesa]), [["900123", true], ["1111", false]]);
    const r = await fetch(s.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      tipo: "compra", entrega: "2026-11-25", version: 3, solicitud: "00000000-0000-4000-8000-000000000001", item: "4736", nit: "1111", cantidad: 10, costo: 1000 }) });
    const cuerpo = await r.json();
    assert.equal(r.status, 400);
    assert.match(cuerpo.error, /aa \(NIT 1111\) no está creado como proveedor en SIESA/);
    assert.equal(s.guardados.length, 0);
  } finally { s.cerrar(); }
});
