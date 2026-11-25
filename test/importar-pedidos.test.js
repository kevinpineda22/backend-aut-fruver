import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ErrorBase } from "../src/config/supabaseAdmin.js";
import { leerImportacion, rutasImportar } from "../src/envios/importar.js";

/* Importar pedidos de las tiendas desde Excel (como Importar.html de Tomás). */

const catalogo = [{ item: "4736", descripcion: "PAPA CAPIRA KILO", um: "KL", subgrupo: "TUBERCULOS" },
  { item: "5058", descripcion: "LIMON TAHITI", um: "UND", subgrupo: "CITRICOS" }];
const productos = new Map(catalogo.map((p) => [p.item, p]));
const pedido = (extra) => ({ bodega: "PV001", entrega: "2026-11-25", lineas: [{ item: "4736", cantidad: 50 }, { item: "5058", cantidad: 20 }], ...extra });

test("leerImportacion valida sede, fecha de entrega, catálogo, repetidos y cantidades", () => {
  const r = leerImportacion({ archivo: "pedidos.xlsx", pedidos: [pedido()] }, { productos, hoy: "2026-11-24" });
  assert.equal(r.archivo, "pedidos.xlsx");
  assert.deepEqual(r.pedidos[0].lineas.map((l) => [l.producto.item, l.cantidad]), [["4736", 50], ["5058", 20]]);
  const hoy = { productos, hoy: "2026-11-24" };
  assert.throws(() => leerImportacion({ pedidos: [] }, hoy), /No hay pedidos/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ bodega: "XX" })] }, hoy), /sede/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ entrega: "2026-11-23" })] }, hoy), /de hoy a 7/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ entrega: "2026-12-05" })] }, hoy), /de hoy a 7/);
  assert.throws(() => leerImportacion({ pedidos: [pedido(), pedido()] }, hoy), /dos veces/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ lineas: [{ item: "999", cantidad: 1 }] })] }, hoy), /no está en el catálogo/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ lineas: [{ item: "4736", cantidad: 1 }, { item: "4736", cantidad: 2 }] })] }, hoy), /repetido/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ lineas: [{ item: "4736", cantidad: 0 }] })] }, hoy), /cantidad/);
  assert.throws(() => leerImportacion({ pedidos: [pedido({ lineas: [{ item: "4736", cantidad: "5" }] })] }, hoy), /cantidad/);
});

function servidor({ yaEnviada = null, cerradas = [] } = {}) {
  const llamadas = [];
  const supabase = {
    select: async (tabla, consulta) => {
      if (tabla === "fruver_operaciones") return cerradas.map((f) => ({ fecha_entrega: f, cerrado: true }));
      if (tabla === "fruver_envios") return [{ id: Number(consulta.id.slice(3)), bodega: "x", fruver_envio_lineas: [] }];
      return [];
    },
    rpc: async (nombre, args) => {
      llamadas.push({ nombre, args });
      if (args.p_envio.bodega === yaEnviada) throw new ErrorBase("PEDIDO_YA_ENVIADO");
      return llamadas.length;
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "compras@test" }; next(); });
  app.use("/i", rutasImportar({ supabase, catalogo: async () => catalogo, reloj: () => new Date("2026-11-24T15:00:00Z") }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/i`, cerrar: () => s.close(), llamadas })); });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test("importa por el mismo RPC del envío, marcado; salta la sede que ya envió y el día cerrado", async () => {
  const s = await servidor({ yaEnviada: "00301", cerradas: ["2026-11-26"] });
  try {
    const r = await post(s.url, { archivo: "pedidos.xlsx", pedidos: [pedido(), pedido({ bodega: "00301" }), pedido({ bodega: "00401", entrega: "2026-11-26" })] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.resultados.map((x) => [x.bodega, x.estado]), [["PV001", "importado"], ["00301", "ya_enviado"], ["00401", "dia_cerrado"]]);
    assert.equal(s.llamadas.length, 2); // al día cerrado ni se intenta
    const { p_envio: envio, p_lineas: lineas } = s.llamadas[0].args;
    assert.deepEqual([envio.bodega, envio.fecha_entrega, envio.dias, envio.enviado_por, envio.parametros],
      ["PV001", "2026-11-25", 1, "compras@test", { importado: true, archivo: "pedidos.xlsx" }]);
    assert.deepEqual(lineas[0], { item: "4736", descripcion: "PAPA CAPIRA KILO", subgrupo: "TUBERCULOS", um: "KL", sugerido: null, cantidad: 50,
      origen: "agregado", disponible: null, venta_esperada: null, merma: null, ultimo_precio: null });
    const mala = await post(s.url, { pedidos: [pedido({ lineas: [{ item: "999", cantidad: 1 }] })] });
    assert.equal(mala.status, 400);
    const cat = (await fetch(`${s.url}/catalogo`).then((x) => x.json())).data;
    assert.deepEqual([cat.productos.length, cat.sedes.some((x) => x.codigo === "PV001")], [2, true]);
  } finally { s.cerrar(); }
});
