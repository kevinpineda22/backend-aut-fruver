import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ErrorBase } from "../src/config/supabaseAdmin.js";
import { TEXTO_CANTIDAD_MAXIMO, leerBorrador, respuestaBorrador } from "../src/envios/borrador.js";
import { rutasBorrador, rutasEnvio } from "../src/envios/rutas.js";

/* Borrador del pedido de la sede en el servidor (Líderes, 2026-11-27: «supongo que podrían cambiar de
   equipo»). sql/009_borrador_sugerido.sql; la base se simula con las mismas reglas que la función. */

const ENTREGA = "2099-01-10";
const base = { bodega: "00301", entrega: ENTREGA, version: 0, dias: "2", cambios: { 5098: "12", 5076: 0, 5138: "" }, revisar: ["5098"], nota: "Faltó cilantro" };

test("leerBorrador guarda lo que lleva escrito tal cual, a medio escribir incluido", () => {
  assert.deepEqual(leerBorrador(base), {
    bodega: "00301", entrega: ENTREGA, version: 0,
    datos: { dias: "2", cambios: { 5098: "12", 5076: 0, 5138: "" }, revisar: ["5098"], nota: "Faltó cilantro" },
  });
  assert.deepEqual(leerBorrador({ ...base, dias: null, cambios: undefined, revisar: ["1", "1"], nota: undefined }).datos,
    { dias: null, cambios: {}, revisar: ["1"], nota: "" });
});

test("leerBorrador rechaza lo que no es un borrador de la pantalla", () => {
  assert.match(leerBorrador({ ...base, bodega: "x" }).error, /sede/);
  assert.match(leerBorrador({ ...base, entrega: "mañana" }).error, /fecha/);
  assert.match(leerBorrador({ ...base, version: -1 }).error, /Actualice/);
  assert.match(leerBorrador({ ...base, version: "3" }).error, /Actualice/);
  assert.match(leerBorrador({ ...base, dias: 7 }).error, /días/);
  assert.match(leerBorrador({ ...base, cambios: [] }).error, /Actualice/);
  assert.match(leerBorrador({ ...base, cambios: { abc: "1" } }).error, /código/);
  assert.match(leerBorrador({ ...base, cambios: { 1: -2 } }).error, /cantidad del producto 1/);
  assert.match(leerBorrador({ ...base, cambios: { 1: "9".repeat(TEXTO_CANTIDAD_MAXIMO + 1) } }).error, /cantidad/);
  assert.match(leerBorrador({ ...base, cambios: { 1: { x: 1 } } }).error, /cantidad/);
  assert.match(leerBorrador({ ...base, revisar: ["x"] }).error, /código/);
  assert.match(leerBorrador({ ...base, nota: "a".repeat(501) }).error, /500/);
});

test("respuestaBorrador: la fila de la base como la espera la pantalla", () => {
  assert.equal(respuestaBorrador(undefined), null);
  assert.deepEqual(respuestaBorrador({ datos: { dias: "1", cambios: { 1: "3" }, revisar: ["1"], nota: "n" }, version: 4,
    actualizado_en: "2026-11-27T17:00:00Z", actualizado_por: "lider@x" }), {
    dias: "1", cambios: { 1: "3" }, revisar: ["1"], nota: "n", version: 4, actualizadoEn: "2026-11-27T17:00:00Z", actualizadoPor: "lider@x",
  });
  // Un dato raro guardado no rompe la pantalla.
  assert.deepEqual(respuestaBorrador({ datos: null, version: 1 }), {
    dias: null, cambios: {}, revisar: [], nota: "", version: 1, actualizadoEn: undefined, actualizadoPor: undefined,
  });
});

/** Base simulada: fruver_borrador_guardar / _borrar con sus reglas, y fruver_envios. */
function baseSimulada({ enviados = new Set(), fallaLectura = false, fallaBorrar = false } = {}) {
  const filas = new Map();
  const llamadas = [];
  return {
    filas, llamadas, enviados,
    select: async (tabla, consulta) => {
      if (tabla === "fruver_envios") return [{ id: 1, bodega: "00301", fecha_entrega: ENTREGA, dias: 1, parametros: {}, fruver_envio_lineas: [] }];
      assert.equal(tabla, "fruver_borradores_sugerido");
      if (fallaLectura) throw new Error("caída");
      const fila = filas.get(`${consulta.bodega.slice(3)}|${consulta.fecha_entrega.slice(3)}`);
      return fila ? [fila] : [];
    },
    rpc: async (nombre, a) => {
      llamadas.push([nombre, a]);
      if (nombre === "fruver_registrar_envio") return 1;
      const clave = `${a.p_bodega}|${a.p_entrega}`;
      if (nombre === "fruver_borrador_borrar") {
        if (fallaBorrar) throw new ErrorBase("ERROR_BASE", "Could not find the function", 404);
        filas.delete(clave);
        return null;
      }
      assert.equal(nombre, "fruver_borrador_guardar");
      if (enviados.has(clave)) throw new ErrorBase("PEDIDO_YA_ENVIADO", "PEDIDO_YA_ENVIADO", 400);
      if ((filas.get(clave)?.version ?? 0) !== a.p_version) throw new ErrorBase("BORRADOR_DESACTUALIZADO", "BORRADOR_DESACTUALIZADO", 400);
      const fila = { bodega: a.p_bodega, fecha_entrega: a.p_entrega, datos: a.p_datos, version: a.p_version + 1,
        actualizado_por: a.p_usuario, actualizado_en: `2026-11-27T17:0${a.p_version}:00Z` };
      filas.set(clave, fila);
      return fila;
    },
  };
}

function servidor(supabase, { usuario = "lider@x" } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (usuario) req.usuario = { email: usuario }; next(); });
  app.use("/b", rutasBorrador({ supabase, reloj: () => new Date("2026-11-27T17:00:00Z") }));
  app.use("/e", rutasEnvio({ supabase }));
  return new Promise((resolve) => {
    const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}`, cerrar: () => s.close() }));
  });
}
const pedir = (url, method, body) => fetch(url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, cuerpo: await r.json() }));

test("ruta: lo que se guarda en un equipo aparece en otro; la versión vieja no pisa lo nuevo", async () => {
  const supabase = baseSimulada();
  const s = await servidor(supabase);
  try {
    const consulta = `${s.url}/b?bodega=00301&entrega=${ENTREGA}`;
    assert.equal((await pedir(consulta, "GET")).cuerpo.data, null);

    // Equipo 1 guarda dos veces.
    const primero = await pedir(`${s.url}/b`, "PUT", base);
    assert.deepEqual([primero.status, primero.cuerpo.data.version, primero.cuerpo.data.actualizadoPor], [200, 1, "lider@x"]);
    const segundo = await pedir(`${s.url}/b`, "PUT", { ...base, version: 1, cambios: { 5098: "15" } });
    assert.equal(segundo.cuerpo.data.version, 2);

    // Equipo 2 lo trae.
    const leido = (await pedir(consulta, "GET")).cuerpo.data;
    assert.deepEqual([leido.cambios, leido.nota, leido.version], [{ 5098: "15" }, "Faltó cilantro", 2]);

    // Una pestaña vieja (versión 1) no lo pisa: recibe lo último para cargarlo.
    const viejo = await pedir(`${s.url}/b`, "PUT", { ...base, version: 1, cambios: { 5098: "1" } });
    assert.equal(viejo.status, 409);
    assert.equal(viejo.cuerpo.codigo, "BORRADOR_DESACTUALIZADO");
    assert.match(viejo.cuerpo.error, /otro equipo/);
    assert.deepEqual([viejo.cuerpo.actual.version, viejo.cuerpo.actual.cambios], [2, { 5098: "15" }]);
    assert.equal(supabase.filas.get(`00301|${ENTREGA}`).datos.cambios[5098], "15");
  } finally { s.cerrar(); }
});

test("ruta: si tampoco se puede leer lo último, el 409 va sin `actual` (la pantalla reintenta)", async () => {
  const supabase = baseSimulada({ fallaLectura: true });
  const s = await servidor(supabase);
  try {
    await pedir(`${s.url}/b`, "PUT", base);
    const r = await pedir(`${s.url}/b`, "PUT", base);
    assert.equal(r.status, 409);
    assert.equal("actual" in r.cuerpo, false);
  } finally { s.cerrar(); }
});

test("ruta: sin usuario, con la entrega de hoy o con el pedido ya enviado no se guarda", async () => {
  const sinUsuario = await servidor(baseSimulada(), { usuario: null });
  try {
    const r = await pedir(`${sinUsuario.url}/b`, "PUT", base);
    assert.deepEqual([r.status, r.cuerpo.error], [401, "Inicie sesión para guardar el pedido de su sede."]);
  } finally { sinUsuario.cerrar(); }

  const supabase = baseSimulada({ enviados: new Set([`00301|${ENTREGA}`]) });
  const s = await servidor(supabase);
  try {
    assert.equal((await pedir(`${s.url}/b`, "PUT", { ...base, entrega: "2026-11-27" })).status, 400);
    assert.equal((await pedir(`${s.url}/b`, "PUT", { ...base, bodega: "x" })).status, 400);
    const enviado = await pedir(`${s.url}/b`, "PUT", base);
    assert.deepEqual([enviado.status, enviado.cuerpo.codigo], [409, "PEDIDO_YA_ENVIADO"]);
    assert.equal(supabase.filas.size, 0);
  } finally { s.cerrar(); }
});

const envio = { bodega: "00301", sedeNombre: "Girardota Parque", entrega: ENTREGA, dias: 1, lineas: [{ item: "5098", descripcion: "TOMATE", sugerido: 5, cantidad: 5 }] };

test("ruta: al enviar el pedido se borra el borrador", async () => {
  const supabase = baseSimulada();
  const s = await servidor(supabase);
  try {
    await pedir(`${s.url}/b`, "PUT", base);
    assert.equal(supabase.filas.size, 1);
    assert.equal((await pedir(`${s.url}/e`, "POST", envio)).status, 201);
    assert.equal(supabase.filas.size, 0);
    assert.deepEqual(supabase.llamadas.at(-1), ["fruver_borrador_borrar", { p_bodega: "00301", p_entrega: ENTREGA }]);
  } finally { s.cerrar(); }
});

test("ruta: si no se puede borrar el borrador (009 sin correr), el pedido igual queda enviado", async () => {
  const s = await servidor(baseSimulada({ fallaBorrar: true }));
  const error = console.error;
  console.error = () => {};
  try {
    assert.equal((await pedir(`${s.url}/e`, "POST", envio)).status, 201);
  } finally { console.error = error; s.cerrar(); }
});
