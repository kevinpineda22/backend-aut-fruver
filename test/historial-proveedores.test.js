import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { crearHistorialProveedores, historialPorItem } from "../src/operaciones/historialProveedores.js";
import { rutasOperaciones } from "../src/operaciones/rutas.js";

/* Proveedor sugerido: a quién le compra el CEDI cada producto, por NIT. */

test("ordena por veces y calcula el porcentaje sobre todo el historial del ítem", () => {
  const h = historialPorItem([
    { item: 5061, nit: "98525943  ", veces: 12, ultima: "2026-11-10" },
    { item: 5061, nit: "1036637600", veces: 76, ultima: "2026-11-18" },
    { item: 5061, nit: "901763187", veces: 12, ultima: "2026-11-17" },
    { item: 4736, nit: "", veces: 3 },
  ]);
  assert.deepEqual(h["5061"].map((x) => [x.nit, x.veces, x.porcentaje]), [["1036637600", 76, 76], ["901763187", 12, 12], ["98525943", 12, 12]]);
  assert.equal(h["4736"], undefined);
});

test("una lectura por ventana de 30 min, aunque pidan varios a la vez", async () => {
  let lecturas = 0;
  let reloj = 0;
  const historial = crearHistorialProveedores({ pool: {}, ahora: () => reloj, consultar: async () => { lecturas++; return [{ item: 1, nit: "9", veces: 1 }]; } });
  await Promise.all([historial(), historial()]);
  reloj = 29 * 60_000; await historial();
  assert.equal(lecturas, 1);
  reloj = 31 * 60_000; await historial();
  assert.equal(lecturas, 2);
});

function servidor(seccion, historialProveedores) {
  const app = express();
  app.use((req, _res, next) => { req.usuario = { email: "x@test" }; req.fruverSeccion = seccion; next(); });
  app.use("/o", rutasOperaciones({ supabase: {}, pool: null, inventario: null, historialProveedores }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/o`, cerrar: () => s.close() })); });
}

test("ruta: solo Compra; si la réplica falla responde sin sugerencias y con aviso", async () => {
  const caida = await servidor("compra", async () => { throw new Error("timeout"); });
  const recibo = await servidor("recibo", async () => ({ porItem: {} }));
  try {
    const r = await fetch(`${caida.url}/historial-proveedores`).then((x) => x.json());
    assert.deepEqual(r.data.porItem, {});
    assert.match(r.data.aviso, /a mano/);
    assert.equal((await fetch(`${recibo.url}/historial-proveedores`)).status, 403);
  } finally { caida.cerrar(); recibo.cerrar(); }
});
