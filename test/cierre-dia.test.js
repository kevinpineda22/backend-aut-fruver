import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { aplicarConteo, conteoAnterior, reabrirConteo, usarConteo } from "../src/operaciones/cierreDia.js";
import { aplicarAccion, aplicarDespachos, alertasEstado, leerAccion, reporteDespacho } from "../src/operaciones/reglas.js";
import { rutasOperaciones, seccionesDeAccion } from "../src/operaciones/rutas.js";

/* Cierre del día en el CEDI: el conteo físico de lo que quedó es el inventario
   inicial de la entrega siguiente (lógica de la app de Tomás). */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const conteo = (lineas, cerrar = true) => leerAccion({ solicitud: id(900), version: 1, tipo: "conteo_cedi", cerrar, lineas });
const cerrado = (fecha, lineas) => ({ fecha_entrega: fecha, cierre: { cerrado: true, cerradoEn: `${fecha}T22:00:00Z`, por: "viviana@test", lineas } });
const base = (inventarioOrigen) => ({
  sedes: [{ codigo: "001", nombre: "Plaza" }, { codigo: "002", nombre: "Llano" }],
  inventarioOrigen,
  items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 100, comprar: 70, acopioDisponible: 30, sedes: { "001": 60, "002": 40 } }],
});
const estado = (inventarioOrigen) => ({ base: base(inventarioOrigen), compras: [{ id: id(1), item: "181192", nit: "900", proveedor: "A", cantidad: 70, costo: 4000 }],
  recibos: [{ id: id(2), compraId: id(1), cantidad: 70 }], despachos: [] });
const despachar = (e, cantidades, motivo = "") => aplicarDespachos(e, leerAccion({ solicitud: id(50), version: 1, tipo: "despachos", bodega: "001", motivo,
  lineas: [{ solicitud: id(51), item: "181192", cantidad: cantidades }] }));

test("lee el conteo: cantidades ≥ 0, sin repetidos (A-000123 = 123) y con cerrar explícito", () => {
  const a = conteo([{ item: " 181192 ", descripcion: "TOMATE", um: "KL", cantidad: 12.5 }, { item: "5058", cantidad: 0 }]);
  assert.deepEqual(a.lineas, [{ item: "181192", descripcion: "TOMATE", um: "KL", cantidad: 12.5 }, { item: "5058", descripcion: "", um: "", cantidad: 0 }]);
  assert.equal(conteo([]).lineas.length, 0, "puede no quedar nada");
  assert.throws(() => conteo([{ item: "1", cantidad: -1 }]), /cantidad contada/);
  assert.throws(() => conteo([{ item: "123", cantidad: 1 }, { item: "A-000123", cantidad: 2 }]), /repetidos/);
  assert.throws(() => leerAccion({ solicitud: id(1), version: 1, tipo: "conteo_cedi", lineas: [] }), /cierra el día/);
  assert.throws(() => leerAccion({ solicitud: id(1), version: 1, tipo: "conteo_cedi_reabrir" }), /reabre/);
  assert.deepEqual(seccionesDeAccion({ tipo: "conteo_cedi" }), ["auditoria", "cierre"]);
  assert.deepEqual(seccionesDeAccion({ tipo: "conteo_cedi_reabrir" }), ["auditoria", "cierre"]);
});

test("usa el último cierre CERRADO anterior, hasta 7 días (el del domingo sirve el martes)", () => {
  const filas = [cerrado("2026-11-22", []), { fecha_entrega: "2026-11-23", cierre: { cerrado: false, lineas: [] } },
    cerrado("2026-11-24", []), cerrado("2026-11-10", []), { fecha_entrega: "2026-11-21", cierre: null }];
  assert.equal(conteoAnterior(filas, "2026-11-24").entrega, "2026-11-22");
  assert.equal(conteoAnterior([cerrado("2026-11-16", [])], "2026-11-24"), null, "más de 7 días no cuenta");
  assert.equal(conteoAnterior([{ fecha_entrega: "2026-11-23" }], "2026-11-24"), null);
});

test("compra = pedido − conteo; lo no contado queda en 0 y el inventario de SIESA se guarda aparte", () => {
  const b = base();
  b.items.push({ item: "A-005058", descripcion: "LIMON", um: "UND", pedidoTiendas: 20, comprar: 0, acopioDisponible: 500, sedes: { "001": 20 } });
  b.items.push({ item: "999", descripcion: "MANGO", um: "KL", pedidoTiendas: 10, comprar: 10, acopioDisponible: null, sedes: { "001": 10 } });
  usarConteo(b, { entrega: "2026-11-23", cerradoEn: "x", por: "v", lineas: [{ item: "181192", cantidad: 12 }, { item: "5058", cantidad: 5 }] });
  assert.deepEqual(b.items.map((p) => [p.item, p.acopioDisponible, p.comprar, p.acopioSiesa]),
    [["181192", 12, 88, 30], ["A-005058", 5, 15, 500], ["999", 0, 10, null]]);
  assert.deepEqual(b.inventarioOrigen, { tipo: "conteo", entrega: "2026-11-23", cerradoEn: "x", por: "v" });
  usarConteo(b, { entrega: "2026-11-23", cerradoEn: "y", por: "v", lineas: [] });
  assert.equal(b.items[0].acopioSiesa, 30, "volver a aplicar no pisa el dato de SIESA");
});

test("bloqueo de existencias: deja hasta 100 y rechaza 101, aunque traiga motivo", () => {
  const e = estado({ tipo: "conteo", entrega: "2026-11-23" });
  const { estado: conDespacho } = despachar(e, 60);
  assert.throws(() => aplicarDespachos(conDespacho, leerAccion({ solicitud: id(60), version: 2, tipo: "despachos", bodega: "002", motivo: "urgente",
    lineas: [{ solicitud: id(61), item: "181192", cantidad: 41 }] })), /Sin existencias de TOMATE.*100 KL.*101 KL/);
  const ok = aplicarDespachos(conDespacho, leerAccion({ solicitud: id(60), version: 2, tipo: "despachos", bodega: "002",
    lineas: [{ solicitud: id(61), item: "181192", cantidad: 40 }] })).estado;
  assert.equal(alertasEstado(ok).some((a) => a.codigo === "DESPACHO_SIN_EXISTENCIAS"), false);
  const fila = ok.despachos[1].id;
  assert.throws(() => aplicarAccion(ok, leerAccion({ solicitud: id(70), version: 3, tipo: "ajuste", coleccion: "despachos",
    objetivoId: fila, cantidad: 45, motivo: "subir" })), /Sin existencias/);
  assert.throws(() => aplicarAccion(ok, leerAccion({ solicitud: id(71), version: 3, tipo: "despacho", item: "181192", bodega: "001",
    cantidad: 1, motivo: "uno más" })), /Sin existencias/);
});

test("sin conteo usa el inventario de SIESA del acopio, y tampoco pasa de ahí (jefe del CEDI, 2026-11-27)", () => {
  const e = estado({ tipo: "siesa" });
  assert.equal(reporteDespacho(e)[0].disponible, 100, "30 de SIESA + 70 recibidos");
  assert.throws(() => despachar(e, 101, "Había más"), /Sin existencias de TOMATE: entre el inventario de SIESA del acopio y lo recibido hay 100 KL/);
  assert.equal(despachar(e, 100, "Autorizado por Adolfo").estado.despachos.length, 1);
});

test("un inventario de SIESA negativo o sin dato cuenta como 0: nunca suma de más", () => {
  for (const acopio of [-15, null]) {
    const e = estado({ tipo: "siesa" });
    e.base.items[0].acopioDisponible = acopio;
    assert.equal(reporteDespacho(e)[0].disponible, 70);
    assert.throws(() => despachar(e, 71, "x"), /hay 70 KL/);
  }
});

test("cerrar, no volver a cerrar, y reabrir con motivo conserva el historial", () => {
  const e = estado({ tipo: "siesa" });
  const guardado = aplicarConteo(e, conteo([{ item: "181192", cantidad: 3 }], false), "v", "t1").estado;
  assert.equal(guardado.cierreDia.cerrado, false);
  const cerradoE = aplicarConteo(guardado, conteo([{ item: "181192", cantidad: 4 }]), "v", "t2").estado;
  assert.deepEqual([cerradoE.cierreDia.cerrado, cerradoE.cierreDia.cerradoEn, cerradoE.cierreDia.lineas[0].cantidad], [true, "t2", 4]);
  assert.throws(() => aplicarConteo(cerradoE, conteo([]), "v"), /ya está cerrado/);
  const reabierto = reabrirConteo(cerradoE, leerAccion({ solicitud: id(5), version: 3, tipo: "conteo_cedi_reabrir", motivo: "Faltó la papa" }), "jefe", "t3").estado;
  assert.deepEqual(reabierto.cierreDia.reaperturas, [{ por: "jefe", en: "t3", motivo: "Faltó la papa", cerradoEn: "t2" }]);
  assert.equal(reabierto.cierreDia.lineas[0].cantidad, 4, "reabrir no borra el conteo");
  assert.throws(() => reabrirConteo(reabierto, { motivo: "x" }, "v"), /no está cerrado/);
});

/* De punta a punta por la ruta: abrir el día siguiente toma el conteo, y el día cerrado queda en consulta. */
async function servidor(filas, seccion) {
  const guardados = [];
  const supabase = {
    select: async (tabla, consulta) => {
      if (tabla !== "fruver_operaciones") return [];
      if (consulta.and) return filas.filter((f) => f.cierre).map(({ fecha_entrega, cierre }) => ({ fecha_entrega, cierre }));
      return filas.filter((f) => consulta.fecha_entrega === `eq.${f.fecha_entrega}` && f.estado);
    },
    rpc: async (nombre, args) => { guardados.push(args); return { version: 1 }; },
  };
  const calcular = async () => ({ sedes: [{ codigo: "001", nombre: "Plaza" }], inventario: { consultadoEn: "2026-11-24T10:00:00Z" },
    totales: {}, items: [{ item: "181192", descripcion: "TOMATE", um: "KL", armado: false, acopioDisponible: 500, sedes: {} }] });
  const leerEnvios = async () => [{ bodega: "001", lineas: [{ item: "181192", cantidad: 100 }] }];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "viviana@test" }; req.fruverSeccion = seccion; next(); });
  app.use("/o", rutasOperaciones({ supabase, pool: null, inventario: null, calcular, leerEnvios, catalogo: async () => [{ item: "1" }] }));
  return new Promise((resolve) => {
    const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/o`, cerrar: () => s.close(), guardados }));
  });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, cuerpo: await r.json() }));

test("ruta: abrir la entrega siguiente compra contra el CONTEO, no contra SIESA", async () => {
  const s = await servidor([cerrado("2026-11-23", [{ item: "181192", cantidad: 25 }])], "compra");
  try {
    const r = await post(s.url, { entrega: "2026-11-24", solicitud: id(1), version: 0, tipo: "abrir" });
    assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
    const [p] = s.guardados[0].p_estado.base.items;
    assert.deepEqual([p.acopioDisponible, p.comprar, p.acopioSiesa], [25, 75, 500]);
    assert.equal(s.guardados[0].p_estado.base.inventarioOrigen.entrega, "2026-11-23");
    assert.match(s.guardados[0].p_evento.motivo, /conteo físico/);
  } finally { s.cerrar(); }
});

test("ruta: sin cierre anterior se usa SIESA y queda dicho de dónde salió", async () => {
  const s = await servidor([], "compra");
  try {
    await post(s.url, { entrega: "2026-11-24", solicitud: id(1), version: 0, tipo: "abrir" });
    const { base: b } = s.guardados[0].p_estado;
    assert.deepEqual([b.items[0].acopioDisponible, b.items[0].comprar, b.inventarioOrigen.tipo], [500, 0, "siesa"]);
  } finally { s.cerrar(); }
});

test("ruta: Cierre del día como módulo propio: cuenta y cierra, pero no ve costos ni corrige nada más (reunión 2026-11-25)", async () => {
  const filas = [{ fecha_entrega: "2026-11-24", version: 1, estado: estado({ tipo: "siesa" }) }];
  const cierre = await servidor(filas, "cierre");
  try {
    const vista = await fetch(`${cierre.url}?entrega=2026-11-24`).then((x) => x.json());
    assert.deepEqual(vista.data, { version: 1, estado: { cierreDia: null } }); // ni compras, ni costos, ni lo despachado
    assert.equal((await fetch(`${cierre.url}/catalogo`).then((x) => x.json())).data.items.length, 1);
    const r = await post(cierre.url, { entrega: "2026-11-24", solicitud: id(20), version: 1, tipo: "conteo_cedi", cerrar: true,
      lineas: [{ item: "181192", descripcion: "TOMATE", um: "KL", cantidad: 12 }] });
    assert.equal(r.status, 201, JSON.stringify(r.cuerpo));
    assert.deepEqual(r.cuerpo.data, { guardado: true });
    assert.equal(cierre.guardados[0].p_estado.cierreDia.cerrado, true);
    const costo = await post(cierre.url, { entrega: "2026-11-24", solicitud: id(21), version: 1, tipo: "costo", coleccion: "compras",
      objetivoId: id(1), costo: 1, motivo: "x" });
    assert.equal(costo.status, 403);
    assert.equal((await fetch(`${cierre.url}/historial?entrega=2026-11-24`)).status, 403);
  } finally { cierre.cerrar(); }
});

test("ruta: con el día cerrado, recibo y despacho se rechazan; el costo de Auditoría sigue; el catálogo es de Auditoría y Compra, no de Recibo", async () => {
  const e = { ...estado({ tipo: "siesa" }), cierreDia: { cerrado: true, lineas: [] } };
  const filas = [{ fecha_entrega: "2026-11-24", version: 1, estado: e }];
  const recibo = await servidor(filas, "recibo");
  const auditoria = await servidor(filas, "auditoria");
  const compra = await servidor(filas, "compra");
  try {
    const r = await post(recibo.url, { entrega: "2026-11-24", solicitud: id(10), version: 1, tipo: "recibo_ciego", nit: "900",
      lineas: [{ solicitud: id(11), item: "181192", cantidad: 1 }] });
    assert.equal(r.status, 409);
    assert.match(r.cuerpo.error, /cerrado en el CEDI/);
    const vista = await fetch(`${recibo.url}?entrega=2026-11-24`).then((x) => x.json());
    assert.equal(vista.data.diaCerrado, true);
    const c = await post(auditoria.url, { entrega: "2026-11-24", solicitud: id(12), version: 1, tipo: "costo", coleccion: "compras",
      objetivoId: id(1), costo: 4100, motivo: "Factura" });
    assert.equal(c.status, 201);
    assert.equal((await fetch(`${auditoria.url}/catalogo`).then((x) => x.json())).data.items.length, 1);
    assert.equal((await fetch(`${compra.url}/catalogo`)).status, 200);
    assert.equal((await fetch(`${recibo.url}/catalogo`)).status, 403);
  } finally { recibo.cerrar(); auditoria.cerrar(); compra.cerrar(); }
});
