import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { CONVERSIONES } from "../src/novedades/conversiones.js";
import { costearTransformacion, costosDeCompra, leerFechaReporte, leerReporte, planoAverias, planoTransformaciones,
  productosReportables } from "../src/novedades/reglas.js";
import { rutasNovedades } from "../src/novedades/rutas.js";

/* Averías y transformaciones de las sedes (como Novedades.html de Tomás). */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const catalogo = [{ item: "5070", descripcion: "NARANJA EXTRA KILO", um: "KL" }, { item: "4736", descripcion: "PAPA CAPIRA KILO", um: "KL" },
  { item: "5005", descripcion: "BANANO KILO", um: "KL" }, { item: "9999", descripcion: "SIN UNIDAD", um: null }, { item: "123456", descripcion: "FRUTA RARA", um: "KL" }];
const productos = productosReportables(catalogo);
const averia = (extra) => leerReporte({ id: id(1), bodega: "PV001", tipo: "averia", item: "5005", cantidad: 2.5, motivo: "Golpeado o maltratado", obs: "", ...extra }, productos);
const transf = (extra) => leerReporte({ id: id(2), bodega: "PV001", tipo: "transformacion", salida: { item: "4736", cantidad: 10 },
  entradas: [{ item: "187330", cantidad: 4 }], ...extra }, productos);

test("conversiones de Tomás traducidas a ítems SIESA", () => {
  assert.ok(Object.keys(CONVERSIONES).length > 100);
  assert.deepEqual(CONVERSIONES["4736"].map((d) => d.item), ["187330"]);
  assert.deepEqual(CONVERSIONES["181101"].map((d) => d.item), ["17481"]);
});

test("fecha del reporte: hoy o hasta 7 días atrás", () => {
  assert.equal(leerFechaReporte("2026-11-20", "2026-11-24"), "2026-11-20");
  assert.throws(() => leerFechaReporte("2026-11-25", "2026-11-24"), /todavía no pasó/);
  assert.throws(() => leerFechaReporte("2026-11-10", "2026-11-24"), /7 días/);
});

test("avería: producto del catálogo o transformado permitido, motivo de la lista, UND sin decimales", () => {
  assert.deepEqual(averia().datos, { item: "5005", descripcion: "BANANO KILO", um: "KL", cantidad: 2.5, motivo: "Golpeado o maltratado" });
  assert.equal(averia({ item: "181101", cantidad: 3 }).datos.descripcion, "PAQUETES DE VERDURAS DE $2500");
  assert.throws(() => averia({ item: "181101", cantidad: 1.5 }), /entero/);
  assert.throws(() => averia({ item: "187330", cantidad: 1 }), /no se reporta como avería/);
  assert.throws(() => averia({ motivo: "Me dio pereza" }), /motivo/);
  assert.throws(() => averia({ item: "9999" }), /unidad de medida/);
  assert.throws(() => averia({ cantidad: 0 }), /mayor que 0/);
  assert.throws(() => averia({ id: "x" }), /identificador/);
});

test("transformación: solo a lo permitido, sin repetir, UND entero", () => {
  assert.deepEqual(transf().datos.entradas, [{ item: "187330", descripcion: "BULTICO PAPA", um: "UND", cantidad: 4 }]);
  assert.throws(() => transf({ entradas: [{ item: "17481", cantidad: 1 }] }), /no se puede convertir/);
  assert.throws(() => transf({ entradas: [{ item: "187330", cantidad: 1 }, { item: "187330", cantidad: 2 }] }), /repetido/);
  assert.throws(() => transf({ entradas: [{ item: "187330", cantidad: 1.5 }] }), /entero/);
  assert.throws(() => transf({ salida: { item: "123456", cantidad: 1 }, entradas: [{ item: "181101", cantidad: 1 }] }), /no tiene conversiones/);
});

test("costo de entrada = costo de lo que salió ÷ unidades; sin costo de compra, el fijo; el paquete que sale usa su fijo", () => {
  const compras = costosDeCompra([{ fecha_entrega: "2026-11-20", compras: [{ item: "4736", cantidad: 10, costo: 1000 }] },
    { fecha_entrega: "2026-11-23", compras: [{ item: "4736", cantidad: 30, costo: 2000 }, { item: "4736", cantidad: 10, costo: 1000 }, { item: "5005", cantidad: 5, costo: null }] }]);
  assert.deepEqual(compras, { 4736: { costo: 1750, fecha: "2026-11-23" } });
  const c = costearTransformacion(transf().datos, compras, {});
  assert.deepEqual([c.total, c.unitario, c.entradas[0].costo, c.entradas[0].fuente], [17500, 4375, 4375, "compra"]);
  const sinCompra = costearTransformacion(transf().datos, {}, { 187330: 7593.47 });
  assert.deepEqual([sinCompra.unitario, sinCompra.entradas[0].fuente, sinCompra.entradas[0].costo], [null, "fijo", 7593.47]);
  assert.equal(costearTransformacion(transf().datos, {}, {}).entradas[0].fuente, "falta");
  const pulpa = leerReporte({ id: id(3), bodega: "PV001", tipo: "transformacion", salida: { item: "181101", cantidad: 10 }, entradas: [{ item: "17481", cantidad: 5 }] }, productos);
  assert.equal(costearTransformacion(pulpa.datos, {}, { 181101: 1731.37 }).unitario, 3462.74);
});

test("planos con el formato de los archivos de Inventarios", () => {
  const a = planoAverias("2026-11-24", [{ bodega: "00301", datos: averia().datos }]);
  assert.equal(a.archivo, "PLANO_SALIDA_TIENDAS_AVERIAS_FRUVER_20261124.xlsx");
  assert.deepEqual(a.hojas[0].filas[1], [20261124, "AVERIAS FRUVER 24 DE NOVIEMBRE 2026"]);
  assert.deepEqual(a.hojas[1].filas[1], ["003", "00301", "KL", 2.5, "5005"]);
  const t = planoTransformaciones("2026-11-24", [{ bodega: "PV001", datos: transf().datos }], { 4736: { costo: 1750 } }, {});
  assert.deepEqual(t.hojas[1].filas.slice(1), [["CSA", "PV001", 602, 10, "001", "KL", 10, 0, "4736", "002"], ["CEI", "PV001", 601, "06", "001", "UND", 4, 4375, "187330", "002"]]);
  assert.deepEqual(planoTransformaciones("2026-11-24", [{ bodega: "PV001", datos: transf().datos }], {}, {}).sinCosto, ["187330"]);
});

// Las OFERTA para paqueteo no se venden: no están en el catálogo, salen del maestro de SIESA.
const OFERTA = { item: "188435", descripcion: "PAPA CRIOLLA OFERTA", um: "KL" };

test("orígenes de transformación que no se venden (OFERTA para paqueteo) se pueden reportar", () => {
  assert.equal(productos.has(OFERTA.item), false);
  const conMaestro = productosReportables(catalogo, [OFERTA, { item: "777", descripcion: "NO SE TRANSFORMA", um: "KL" }]);
  assert.deepEqual(conMaestro.get(OFERTA.item), OFERTA);
  assert.equal(conMaestro.has("777"), false); // del maestro solo entran orígenes de CONVERSIONES
  const r = leerReporte({ id: id(9), bodega: "PV001", tipo: "transformacion", salida: { item: OFERTA.item, cantidad: 5 },
    entradas: [{ item: "181101", cantidad: 10 }] }, conMaestro);
  assert.equal(r.datos.salidas[0].descripcion, "PAPA CRIOLLA OFERTA");
  assert.throws(() => leerReporte({ id: id(9), bodega: "PV001", tipo: "transformacion", salida: { item: OFERTA.item, cantidad: 5 },
    entradas: [{ item: "181101", cantidad: 10 }] }, productos), /válido/);
});

function servidor({ filas = [], cierres = [] } = {}) {
  const llamadas = [];
  const pedidosAlMaestro = [];
  const supabase = {
    select: async (tabla) => (tabla === "fruver_novedades" ? filas : tabla === "fruver_novedades_cierre" ? cierres
      : tabla === "fruver_operaciones" ? [{ fecha_entrega: "2026-11-23", compras: [{ item: "4736", cantidad: 10, costo: 1750 }] }] : []),
    rpc: async (nombre, args) => { llamadas.push({ nombre, args }); return { id: args.p_id, ...args }; },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "lider@test" }; next(); });
  const maestro = async (items) => { pedidosAlMaestro.push(items); return [OFERTA].filter((p) => items.includes(p.item)); };
  app.use("/n", rutasNovedades({ supabase, catalogo: async () => catalogo, maestro, reloj: () => new Date("2026-11-24T15:00:00Z") }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/n`, cerrar: () => s.close(), llamadas, pedidosAlMaestro })); });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test("ruta sede: registra con el usuario de la sesión y la fecha del reporte; valida la sede", async () => {
  const s = await servidor();
  try {
    const r = await post(`${s.url}/sede`, { id: id(1), fecha: "2026-11-24", bodega: "PV001", tipo: "averia", item: "5005", cantidad: 2, motivo: "Otro" });
    assert.equal(r.status, 201);
    assert.deepEqual([s.llamadas[0].nombre, s.llamadas[0].args.p_usuario, s.llamadas[0].args.p_tipo, s.llamadas[0].args.p_fecha],
      ["fruver_novedad_registrar", "lider@test", "averia", "2026-11-24"]);
    const mala = await post(`${s.url}/sede`, { id: id(2), fecha: "2026-11-24", bodega: "XX", tipo: "averia", item: "5005", cantidad: 2, motivo: "Otro" });
    assert.equal(mala.status, 400);
    await post(`${s.url}/sede`, { id: id(1), fecha: "2026-11-24", bodega: "PV001", tipo: "anular" });
    assert.equal(s.llamadas[1].nombre, "fruver_novedad_anular");
  } finally { s.cerrar(); }
});

test("ruta sede: la OFERTA sale en la lista y se transforma; el maestro se consulta una vez", async () => {
  const s = await servidor();
  try {
    const lista = (await fetch(`${s.url}/sede/productos`).then((r) => r.json())).data.productos;
    assert.ok(lista.some((p) => p.item === OFERTA.item && p.um === "KL"));
    const r = await post(`${s.url}/sede`, { id: id(3), fecha: "2026-11-24", bodega: "PV001", tipo: "transformacion",
      salida: { item: OFERTA.item, cantidad: 5 }, entradas: [{ item: "181101", cantidad: 10 }] });
    assert.equal(r.status, 201);
    assert.equal(s.pedidosAlMaestro.length, 1);
    assert.ok(s.pedidosAlMaestro[0].includes(OFERTA.item) && !s.pedidosAlMaestro[0].includes("4736")); // lo vendido no se pide
  } finally { s.cerrar(); }
});

test("ruta auditoría: sedes, costeo, planos y cierre", async () => {
  const filas = [{ id: id(1), fecha: "2026-11-24", bodega: "PV001", tipo: "averia", datos: averia().datos, anulada_en: null },
    { id: id(2), fecha: "2026-11-24", bodega: "PV001", tipo: "transformacion", datos: transf().datos, anulada_en: null },
    { id: id(3), fecha: "2026-11-24", bodega: "00301", tipo: "averia", datos: averia().datos, anulada_en: "2026-11-24T16:00:00Z" }];
  const s = await servidor({ filas, cierres: [{ fecha: "2026-11-24", tipo: "averia", cerrado: true, por: "viviana@test", en: "x" }] });
  try {
    const d = (await fetch(`${s.url}/auditoria?fecha=2026-11-24`).then((r) => r.json())).data;
    assert.deepEqual([d.averias.length, d.anuladas, d.sedes.find((x) => x.codigo === "PV001").transformaciones], [1, 1, 1]);
    assert.equal(d.transformaciones[0].costeo.unitario, 4375);
    assert.equal(d.cierre.averia.cerrado, true);
    assert.equal(d.planos.averia.hojas[1].filas.length, 2);
    assert.ok(d.costosFijos.some((c) => c.item === "181101" && c.costo === 1731.37 && c.porDefecto));
    const c = await post(`${s.url}/auditoria`, { tipo: "cerrar", panel: "transformaciones", fecha: "2026-11-24" });
    assert.equal(c.status, 201);
    assert.deepEqual(s.llamadas.at(-1).args, { p_fecha: "2026-11-24", p_tipo: "transformacion", p_cerrar: true, p_usuario: "lider@test" });
    assert.equal((await post(`${s.url}/auditoria`, { tipo: "costos", costos: { 181101: -1 } })).status, 400);
  } finally { s.cerrar(); }
});
