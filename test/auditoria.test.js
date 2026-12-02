import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { MOTIVOS_RECIBO, alertasEstado, aplicarNovedadesRecibo, aplicarReciboCiego, facturasProveedores, leerAccion } from "../src/operaciones/reglas.js";
import { rutasOperaciones, seccionesDeAccion } from "../src/operaciones/rutas.js";

/* Puntos 3, 4 y 5: motivos en el recibo, Auditoría (Viviana) revisa facturas y
   consolidado de despacho, y corrige costos pero NUNCA cantidades. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = () => ({
  base: {
    sedes: [{ codigo: "001", nombre: "Plaza" }],
    items: [
      { item: "10", descripcion: "TOMATE", um: "KL", comprar: 100, pedidoTiendas: 100, sedes: { "001": 100 }, acopioDisponible: 0 },
      { item: "20", descripcion: "PAPA", um: "KL", comprar: 50, pedidoTiendas: 50, sedes: { "001": 50 }, acopioDisponible: 0 },
    ],
  },
  compras: [
    { id: id(1), item: "10", nit: "900", proveedor: "Agro A", cantidad: 60, costo: 2000 },
    { id: id(2), item: "10", nit: "800", proveedor: "Agro B", cantidad: 40, costo: null },
    { id: id(3), item: "20", nit: "900", proveedor: "Agro A", cantidad: 50, costo: 1500 },
  ],
  recibos: [],
  despachos: [],
});
const recibir = (e, nit, lineas) => aplicarReciboCiego(e, lineas.map(([item, cantidad], i) => ({ solicitud: id(200 + i), item, cantidad })), nit).estado;
const novedades = (nit, lineas) => leerAccion({ solicitud: id(300), version: 1, tipo: "recibo_novedades", nit, lineas });

test("motivos del recibo: solo de la lista (2026-12-02: sin «Otro» ni «Entrega parcial»)", () => {
  assert.deepEqual(MOTIVOS_RECIBO, ["Producto rechazado por calidad", "Faltante del proveedor", "Diferencia de peso o de empaque", "Autorizado por Adolfo"]);
  for (const viejo of ["Porque sí", "Otro", "Entrega parcial: el resto llega en otro recibo", "Exceso enviado por el proveedor"]) {
    assert.throws(() => novedades("900", [{ item: "10", motivo: viejo }]), /motivo de la lista/);
  }
  assert.throws(() => novedades("900", [{ item: "10", motivo: "Faltante del proveedor" }, { item: "10", motivo: "Autorizado por Adolfo" }]), /repetidos/);
  assert.deepEqual(novedades(" 900 ", [{ item: "10", motivo: "Faltante del proveedor", observacion: "  llegó mojado " }]).lineas,
    [{ item: "10", motivo: "Faltante del proveedor", observacion: "llegó mojado" }]);
});

test("el motivo va con el sentido de la diferencia: faltante o «Autorizado por Adolfo»", () => {
  const faltan = recibir(estado(), "900", [["10", 55]]);
  assert.throws(() => aplicarNovedadesRecibo(faltan, novedades("900", [{ item: "10", motivo: "Autorizado por Adolfo" }]), "x"), /llegó menos.*Faltante del proveedor/);
  const sobran = recibir(estado(), "900", [["10", 65]]);
  assert.throws(() => aplicarNovedadesRecibo(sobran, novedades("900", [{ item: "10", motivo: "Faltante del proveedor" }]), "x"), /llegó más.*Autorizado por Adolfo/);
  assert.equal(aplicarNovedadesRecibo(sobran, novedades("900", [{ item: "10", motivo: "Autorizado por Adolfo" }]), "x").estado.novedadesRecibo.length, 1);
  const completo = recibir(estado(), "900", [["10", 60]]);
  assert.throws(() => aplicarNovedadesRecibo(completo, novedades("900", [{ item: "10", motivo: "Faltante del proveedor" }]), "x"), /ya no tiene diferencia/);
});

test("motivo al digitar: viaja en el recibo y queda como novedad, sin pasar por el resumen", () => {
  const a = leerAccion({ solicitud: id(400), version: 1, tipo: "recibo_ciego", nit: "900", lineas: [
    { solicitud: id(401), item: "10", cantidad: 55, motivo: "Producto rechazado por calidad" }, { solicitud: id(402), item: "20", cantidad: 50, motivo: "Faltante del proveedor" }] });
  assert.equal(a.lineas[0].motivo, "Producto rechazado por calidad");
  assert.throws(() => leerAccion({ solicitud: id(400), version: 1, tipo: "recibo_ciego", nit: "900",
    lineas: [{ solicitud: id(401), item: "10", cantidad: 55, motivo: "Otro" }] }), /motivo de la lista/);
  const { estado: e, evento } = aplicarReciboCiego(estado(), a.lineas, "900", new Date("2026-12-03T12:00:00Z"), "recibo@test");
  // La papa llegó completa: su motivo no se guarda (no hay nada que explicar).
  assert.deepEqual(e.novedadesRecibo.map((n) => [n.item, n.motivo, n.usuario]), [["10", "Producto rechazado por calidad", "recibo@test"]]);
  assert.equal(alertasEstado(e).filter((x) => x.codigo === "RECIBO_SIN_MOTIVO").length, 0);
  assert.match(evento.motivo, /10: Producto rechazado por calidad/);
  // Motivo al revés: frena el recibo entero (no queda medio guardado).
  assert.throws(() => aplicarReciboCiego(estado(), [{ solicitud: id(401), item: "10", cantidad: 55, motivo: "Autorizado por Adolfo" }], "900"), /llegó menos/);
});

test("una diferencia de recibo sin motivo es una alerta; con motivo desaparece", () => {
  const e = recibir(estado(), "900", [["10", 55], ["20", 50]]);
  const sinMotivo = alertasEstado(e).filter((a) => a.codigo === "RECIBO_SIN_MOTIVO");
  assert.deepEqual(sinMotivo.map((a) => [a.item, a.nit, a.esperado, a.actual]), [["10", "900", 60, 55]]);
  const { estado: conMotivo, evento } = aplicarNovedadesRecibo(e, novedades("900", [{ item: "10", motivo: "Faltante del proveedor" }]), "recibo@test");
  assert.equal(alertasEstado(conMotivo).filter((a) => a.codigo === "RECIBO_SIN_MOTIVO").length, 0);
  assert.equal(evento.despues[0].usuario, "recibo@test");
  // Las alertas viejas no cambian: la de cantidad sigue (el motivo explica, no corrige).
  assert.ok(alertasEstado(conMotivo).some((a) => a.codigo === "RECIBO_PRODUCTO_DIFERENTE"));
});

test("el último motivo reemplaza al anterior y el evento conserva ambos", () => {
  const e = recibir(estado(), "900", [["10", 55]]);
  const primero = aplicarNovedadesRecibo(e, novedades("900", [{ item: "10", motivo: "Faltante del proveedor" }]), "a@test").estado;
  const { estado: segundo, evento } = aplicarNovedadesRecibo(primero,
    { ...novedades("900", [{ item: "10", motivo: "Diferencia de peso o de empaque" }]), solicitud: id(301) }, "b@test");
  assert.equal(segundo.novedadesRecibo.length, 1);
  assert.equal(segundo.novedadesRecibo[0].motivo, "Diferencia de peso o de empaque");
  assert.equal(evento.antes[0].motivo, "Faltante del proveedor");
});

test("no se registra motivo de un producto que no se le compró al proveedor", () => {
  assert.throws(() => aplicarNovedadesRecibo(estado(), novedades("800", [{ item: "20", motivo: "Faltante del proveedor" }]), "x"), /no se le compró/);
  assert.throws(() => aplicarNovedadesRecibo(estado(), novedades("777", [{ item: "10", motivo: "Faltante del proveedor" }]), "x"), /no tiene compras/);
});

test("operaciones viejas sin novedades no rompen las alertas", () => {
  const e = recibir(estado(), "900", [["10", 55]]);
  delete e.novedadesRecibo;
  assert.doesNotThrow(() => alertasEstado(e));
  assert.doesNotThrow(() => facturasProveedores(e));
});

test("facturas por proveedor: comprado, recibido, valor y motivo", () => {
  let e = recibir(estado(), "900", [["10", 55], ["20", 50]]);
  e = aplicarNovedadesRecibo(e, novedades("900", [{ item: "10", motivo: "Producto rechazado por calidad" }]), "r@test").estado;
  const [agroA, agroB] = facturasProveedores(e);
  assert.equal(agroA.proveedor, "Agro A");
  const tomate = agroA.lineas.find((l) => l.item === "10");
  assert.deepEqual([tomate.comprado, tomate.recibido, tomate.diferencia, tomate.valorComprado, tomate.valorRecibido],
    [60, 55, -5, 120000, 110000]);
  assert.equal(tomate.novedad.motivo, "Producto rechazado por calidad");
  assert.deepEqual([agroA.valorComprado, agroA.valorRecibido, agroA.sinMotivo, agroA.costosPendientes], [195000, 185000, 0, 0]);
  // Costo pendiente: no se inventa un valor.
  assert.equal(agroB.valorComprado, null);
  assert.equal(agroB.costosPendientes, 1);
});

test("Auditoría puede corregir costos; las cantidades nunca", () => {
  assert.deepEqual(seccionesDeAccion({ tipo: "costo" }), ["compra", "auditoria"]);
  for (const coleccion of ["compras", "recibos", "despachos"]) {
    assert.ok(!seccionesDeAccion({ tipo: "ajuste", coleccion }).includes("auditoria"));
  }
  for (const tipo of ["abrir", "compra", "compras", "recibo", "recibo_ciego", "recibo_novedades", "despacho", "despachos"]) {
    assert.ok(!seccionesDeAccion({ tipo }).includes("auditoria"), tipo);
  }
});

async function servidor(seccion, inicial) {
  const guardados = [];
  let operacion = { fecha_entrega: "2026-11-24", version: 3, estado: inicial };
  const supabase = {
    select: async (tabla) => (tabla === "fruver_operaciones" ? [operacion] : []),
    rpc: async (nombre, args) => {
      assert.equal(nombre, "fruver_guardar_operacion");
      guardados.push(args);
      operacion = { ...operacion, version: operacion.version + 1, estado: args.p_estado };
      return { version: operacion.version };
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "viviana@test" }; req.fruverSeccion = seccion; next(); });
  app.use("/o", rutasOperaciones({ supabase, pool: null, inventario: null }));
  return new Promise((resolve) => {
    const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/o`, cerrar: () => s.close(), guardados }));
  });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, cuerpo: await r.json() }));

test("ruta: Auditoría ve facturas y despacho, corrige un costo y no puede ajustar cantidades", async () => {
  const s = await servidor("auditoria", recibir(estado(), "900", [["10", 55]]));
  try {
    const vista = await fetch(`${s.url}?entrega=2026-11-24`).then((r) => r.json());
    assert.ok(Array.isArray(vista.data.facturas) && vista.data.facturas.length === 2);
    assert.ok(Array.isArray(vista.data.reporteDespacho));

    const costo = await post(s.url, { entrega: "2026-11-24", solicitud: id(400), version: 3, tipo: "costo",
      coleccion: "compras", objetivoId: id(2), costo: 2150, motivo: "Costo según factura FV-123." });
    assert.equal(costo.status, 201);
    assert.equal(s.guardados[0].p_estado.compras.find((c) => c.id === id(2)).costo, 2150);
    assert.equal(s.guardados[0].p_estado.compras.find((c) => c.id === id(2)).cantidad, 40, "el costo no toca la cantidad");

    const ajuste = await post(s.url, { entrega: "2026-11-24", solicitud: id(401), version: 4, tipo: "ajuste",
      coleccion: "compras", objetivoId: id(2), cantidad: 10, motivo: "intento" });
    assert.equal(ajuste.status, 403);
    assert.match(ajuste.cuerpo.error, /costos, no cantidades/);
    const recibo = await post(s.url, { entrega: "2026-11-24", solicitud: id(402), version: 4, tipo: "recibo_ciego",
      nit: "900", lineas: [{ solicitud: id(403), item: "10", cantidad: 1 }] });
    assert.equal(recibo.status, 403);
    assert.equal(s.guardados.length, 1);
  } finally { s.cerrar(); }
});

test("ruta: Recibo registra los motivos con el usuario de la sesión", async () => {
  const s = await servidor("recibo", recibir(estado(), "900", [["10", 55]]));
  try {
    const r = await post(s.url, { entrega: "2026-11-24", solicitud: id(500), version: 3, tipo: "recibo_novedades",
      nit: "900", lineas: [{ item: "10", motivo: "Faltante del proveedor" }] });
    assert.equal(r.status, 201);
    assert.equal(s.guardados[0].p_estado.novedadesRecibo[0].usuario, "viviana@test");
    assert.equal(s.guardados[0].p_evento.tipo, "recibo_novedades");
  } finally { s.cerrar(); }
});

test("dos compras y dos llegadas del mismo producto se ven por separado (reunión 2026-11-25)", () => {
  const e = estado();
  e.compras.push({ id: id(4), item: "10", nit: "900", proveedor: "Agro A", cantidad: 55.8, costo: 5000 });
  let r = aplicarReciboCiego(e, [{ solicitud: id(210), item: "10", cantidad: 50 }], "900", new Date("2026-11-25T10:15:00Z")).estado;
  r = aplicarReciboCiego(r, [{ solicitud: id(211), item: "10", cantidad: 30 }], "900", new Date("2026-11-25T14:30:00Z")).estado;
  const tomate = facturasProveedores(r)[0].lineas.find((l) => l.item === "10");
  assert.deepEqual(tomate.compras.map((c) => [c.cantidad, c.costo]), [[60, 2000], [55.8, 5000]]);
  assert.deepEqual(tomate.recibos, [{ cantidad: 50, en: "2026-11-25T10:15:00.000Z" }, { cantidad: 30, en: "2026-11-25T14:30:00.000Z" }]);
  // Cada compra con su costo (Contabilidad, 2026-11-27): los 80 recibidos llenan primero la compra 1 (60 a $2.000)
  // y el resto va a la compra 2 (20 a $5.000). Ya no se valoriza al costo promedio.
  assert.deepEqual(tomate.compras.map((c) => [c.recibido, c.valorRecibido]), [[60, 120000], [20, 100000]]);
  assert.equal(tomate.valorRecibido, 220000);
});
