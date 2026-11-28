import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCierreCamion } from "../src/operaciones/camiones.js";
import { aplicarPlanoDespacho } from "../src/operaciones/planoDespacho.js";
import { leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";
import { CONSULTA_DESPACHOS, clasificar, crearEnvioDespacho, crearFlujoDespacho } from "../src/siesa/despachoEnvio.js";

/* Envío del despacho a SIESA (CTI 67): nunca dos veces, nunca a ciegas, nunca «enviado» sin verlo,
   y nunca encima de un despacho del día subido por fuera sin que Auditoría lo decida. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ENTREGA = "2026-11-24";
function conPlano() {
  const e = {
    base: { sedes: [{ codigo: "PV001", nombre: "Copacabana" }], items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 60, sedes: { PV001: 60 } }] },
    compras: [], recibos: [], despachos: [{ id: id(1), item: "181192", bodega: "PV001", cantidad: 60 }],
  };
  const cerrado = aplicarCierreCamion(e, leerAccion({ solicitud: id(50), version: 1, tipo: "cierre_camion", bodega: "PV001",
    camion: "NPR", placa: "abc123", conductor: "Pedro" }), "despacho@test", new Date("2026-11-24T10:00:00Z")).estado;
  return aplicarPlanoDespacho(cerrado, leerAccion({ solicitud: id(60), version: 1, tipo: "plano_despacho" }),
    { entrega: ENTREGA, usuario: "viviana@test", ahora: new Date("2026-11-24T12:00:00Z") }).estado;
}
const accion = (extra = {}) => leerAccion({ solicitud: id(10), version: 5, tipo: "despacho_siesa_enviar", bodega: "PV001", ...extra });

function baseDeDatos(estado) {
  const fila = { fecha_entrega: ENTREGA, version: 5, estado };
  const guardados = [];
  return {
    fila, guardados,
    select: async () => [structuredClone(fila)],
    rpc: async (_n, args) => {
      if (args.p_version !== fila.version) throw new Error("versión vieja");
      fila.estado = args.p_estado; fila.version += 1;
      guardados.push(args);
      return { version: fila.version };
    },
  };
}
const nuestro = (numero, estado = "1") => ({ tipo: "CTI", numero, fecha: ENTREGA, estado, notas: "… [FV 20261124 PV001]" });
const envioFalso = ({ sandbox = false, autorizado = true, verificable = true, antes = { nuestros: [], porFuera: [] }, despues,
  buscarFalla = false, resultado = { resultado: "aceptado", docto: "1901" } } = {}) => {
  let mandado = false;
  const enviados = [];
  return {
    enviados,
    sandbox: () => sandbox, autorizado: () => autorizado, verificable: () => verificable,
    buscar: async () => { if (buscarFalla) throw new Error("401"); return mandado ? (despues ?? antes) : antes; },
    enviar: async (payload) => { enviados.push(payload); mandado = true; return sandbox ? { resultado: "aceptado", sandbox: true, docto: "SANDBOX-CTI-PV001" } : resultado; },
  };
};
async function correr(envio, extra) {
  const db = baseDeDatos(conPlano());
  const flujo = crearFlujoDespacho({ supabase: db, envio, uuid: () => id(99), ahora: () => new Date("2026-11-24T13:00:00Z") });
  const r = await flujo.enviar({ entrega: ENTREGA, actual: structuredClone(db.fila), accion: accion(extra), usuario: "viviana@test" });
  return { r, db, plano: db.fila.estado.planosDespacho.PV001, flujo };
}

test("solo Auditoría; pide la sede; `forzar` solo con true", () => {
  assert.deepEqual(seccionesDeAccion({ tipo: "despacho_siesa_enviar" }), ["auditoria"]);
  assert.throws(() => accion({ bodega: " " }), /sede del despacho/);
  assert.equal(accion({ forzar: "true" }).forzar, false);
  assert.equal(accion({ forzar: true }).forzar, true);
});

test("enviado solo si la relectura lo ve; manda el JSON del plano y guarda dos veces", async () => {
  const envio = envioFalso({ despues: { nuestros: [nuestro("1901")], porFuera: [] } });
  const { r, db, plano } = await correr(envio);
  assert.equal(envio.enviados.length, 1);
  assert.equal(envio.enviados[0].Documentos[0].BODEGA_ENTRADA, "PV001");
  assert.deepEqual([plano.estado, plano.docto, plano.estadoSiesa, r.guardado], ["enviado", "CTI-00001901", "aprobada", true]);
  assert.deepEqual(db.guardados.map((g) => g.p_evento.tipo), ["despacho_siesa_enviar", "despacho_siesa_resultado"]);
  assert.equal(db.guardados[0].p_estado.planosDespacho.PV001.estado, "enviando");
  assert.equal(db.guardados[0].p_evento.despues.payload, undefined);
});

test("si ya está en SIESA (por la marca) se adopta y NO se manda", async () => {
  const envio = envioFalso({ antes: { nuestros: [nuestro("1800", "0")], porFuera: [] } });
  const { plano, db } = await correr(envio);
  assert.equal(envio.enviados.length, 0);
  assert.deepEqual([plano.estado, plano.externa, plano.docto, plano.estadoSiesa], ["enviado", true, "CTI-00001800", "elaboracion"]);
  assert.match(db.guardados.at(-1).p_evento.motivo, /se adoptó.*Quedó en elaboración/);
});

test("despachos del día subidos por fuera: frena y los muestra; con `forzar` se manda", async () => {
  const fuera = { nuestros: [], porFuera: [{ tipo: "CTI", numero: "1700", fecha: ENTREGA, estado: "1", notas: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026" }] };
  const frenado = envioFalso({ antes: fuera });
  const { plano } = await correr(frenado);
  assert.equal(frenado.enviados.length, 0);
  assert.deepEqual([plano.estado, plano.porFuera], ["fallido", ["CTI-00001700"]]);
  // La lista de productos del plano sobrevive al mensaje del envío (el Excel y la comparación la usan).
  assert.deepEqual(plano.detalle.map((d) => d.item), ["181192"]);
  assert.match(plano.mensajeSiesa, /1 despacho del fruver de ese día subido por fuera.*CTI-00001700.*Copacabana/);

  const forzado = envioFalso({ antes: fuera, despues: { nuestros: [nuestro("1902")], porFuera: fuera.porFuera } });
  const r = await correr(forzado, { forzar: true });
  assert.equal(forzado.enviados.length, 1);
  assert.deepEqual([r.plano.estado, r.plano.porFuera], ["enviado", undefined]);
  assert.equal(r.db.guardados.at(-1).p_evento.siesa.forzado, true);
});

test("si no se puede preguntar no se manda; aceptado sin verse es incierto; rechazo es fallido", async () => {
  const ciego = envioFalso({ buscarFalla: true });
  const a = await correr(ciego);
  assert.equal(ciego.enviados.length, 0);
  assert.deepEqual([a.plano.estado, /No se pudo verificar/.test(a.plano.mensajeSiesa)], ["fallido", true]);

  const b = await correr(envioFalso());
  assert.deepEqual([b.plano.estado, b.plano.docto], ["incierto", "CTI-00001901"]);
  assert.match(b.plano.mensajeSiesa, /todavía no aparece/);

  const c = await correr(envioFalso({ resultado: { resultado: "rechazado", detalle: "Bodega PV001 no existe" } }));
  assert.deepEqual([c.plano.estado, c.plano.mensajeSiesa], ["fallido", "SIESA rechazó el despacho: Bodega PV001 no existe"]);
});

test("apagado se niega antes de tocar nada; sandbox sin consulta no pregunta y no manda a SIESA", async () => {
  const apagado = envioFalso({ autorizado: false });
  await assert.rejects(correr(apagado), /todavía no está activado/);
  assert.equal(apagado.enviados.length, 0);
  await assert.rejects(correr(envioFalso({ verificable: false })), /Falta configurar la consulta/);

  const s = await correr(envioFalso({ sandbox: true, verificable: false, buscarFalla: true }));
  assert.deepEqual([s.plano.estado, s.plano.sandbox, s.plano.docto], ["enviado", true, "SANDBOX-CTI-PV001"]);
  // La trazabilidad no dice «enviado a SIESA» de algo simulado.
  assert.match(s.db.guardados.at(-1).p_evento.motivo, /^Sandbox: .*se simuló.*No se envió a SIESA\.$/);
  assert.deepEqual([s.flujo.modo(), crearFlujoDespacho({ supabase: null, envio: envioFalso({ autorizado: false }) }).modo()], ["sandbox", "apagado"]);
});

test("clasificar: lo nuestro por la marca; por fuera solo los del día sin marca; anulados y otros tipos no cuentan", () => {
  const filas = [
    { Tipo: "CTI", Nro: 1901, Fecha: "2026-11-24T00:00:00", Estado: "1", Notas: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026 - Copacabana [FV 20261124 PV001]" },
    { Tipo: "CTI", Nro: 1902, Fecha: "2026-11-24T00:00:00", Estado: "1", Notas: "DESPACHO … - Llano [FV 20261124 00401]" },
    { Tipo: "CTI", Nro: 1700, Fecha: "2026-11-24T00:00:00", Estado: "1", Notas: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026" },
    { Tipo: "CTI", Nro: 1701, Fecha: "2026-11-24T00:00:00", Estado: "2", Notas: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026" },
    { Tipo: "CTI", Nro: 1600, Fecha: "2026-11-23T00:00:00", Estado: "1", Notas: "DESPACHO DE CEDI FRUVER 23 DE NOVIEMBRE 2026" },
    { Tipo: "CTI", Nro: 1702, Fecha: "2026-11-24T00:00:00", Estado: "1", Notas: "TRASLADO DE CANASTILLAS" },
    { Tipo: "CEA", Nro: 360200, Fecha: "2026-11-24T00:00:00", Estado: "1", Notas: "DESPACHO FRUVER" },
  ];
  const { nuestros, porFuera } = clasificar(filas, { fecha: ENTREGA, bodega: "PV001" });
  assert.deepEqual(nuestros.map((d) => d.numero), ["1901"]);
  assert.deepEqual(porFuera.map((d) => d.numero), ["1700"]);
});

test("crearEnvioDespacho: lee la consulta de despachos de Connekta; sin FRUVER_DESPACHO_SIESA=1 no está autorizado", async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { ok: true, status: 200,
    json: async () => ({ codigo: 0, detalle: { Table: [{ Tipo: "CTI", Nro: 1901, Fecha: ENTREGA, Estado: "1", Notas: "x [FV 20261124 PV001]" }] } }) }; };
  const env = { CONNEKTA_BASE_URL: "https://connekta.test/api/", CONNI_KEY: "k", CONNI_TOKEN: "t" };
  const envio = crearEnvioDespacho({ env, fetchImpl });
  const r = await envio.buscar({ fecha: ENTREGA, bodega: "PV001" });
  assert.deepEqual(r.nuestros.map((d) => d.numero), ["1901"]);
  assert.match(urls[0], new RegExp(`^https://connekta\\.test/api/ejecutarconsulta\\?.*descripcion=${CONSULTA_DESPACHOS}`));
  assert.equal(envio.autorizado(), false);
  assert.equal(crearEnvioDespacho({ env: { ...env, FRUVER_DESPACHO_SIESA: "1" }, fetchImpl }).autorizado(), true);

  const sandbox = crearEnvioDespacho({ env: { ...env, FRUVER_SIESA_SANDBOX: "1" }, fetchImpl });
  const s = await sandbox.enviar({ Movimientos: [] }, { bodega: "PV001" });
  assert.deepEqual([s.resultado, s.sandbox, urls.length], ["aceptado", true, 1]);
  assert.equal(crearEnvioDespacho({ env: { ...env, FRUVER_SIESA_SANDBOX: "1", NODE_ENV: "production" }, fetchImpl }).sandbox(), false);
});
