import { test } from "node:test";
import assert from "node:assert/strict";
import { anularEntradaSiesa, aplicarEntradaSiesa, aplicarReciboCiego, cerrarEnvioEntrada, leerAccion, prepararEnvioEntrada } from "../src/operaciones/reglas.js";
import { crearFlujoEntrada } from "../src/siesa/entradaFlujo.js";

/* Envío de la entrada a SIESA: nunca dos veces, nunca a ciegas, nunca «enviado» sin verlo. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const base = () => ({
  base: { sedes: [{ codigo: "001", nombre: "Plaza" }], items: [{ item: "181192", descripcion: "TOMATE", um: "KL", comprar: 10, pedidoTiendas: 10, sedes: { "001": 10 }, acopioDisponible: 0 }] },
  compras: [{ id: id(1), item: "181192", nit: "900", proveedor: "Agro A", cantidad: 10, costo: 4200 }],
  recibos: [], despachos: [],
});
function aprobado() {
  const e = aplicarReciboCiego(base(), [{ solicitud: id(2), item: "181192", cantidad: 10 }], "900").estado;
  return aplicarEntradaSiesa(e, leerAccion({ solicitud: id(3), version: 1, tipo: "entrada_siesa", nit: "900", factura: "FE 101" }),
    { entrega: "2026-11-24", usuario: "viviana@test" }).estado;
}
const enviar = (version = 5) => leerAccion({ solicitud: id(10), version, tipo: "entrada_siesa_enviar", nit: "900" });

function base_de_datos(estado) {
  const fila = { fecha_entrega: "2026-11-24", version: 5, estado };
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
const envioFalso = ({ sandbox = false, existentes = [], despues = existentes, buscarFalla = false, resultado = { resultado: "aceptado", docto: "360200" } } = {}) => {
  let enviados = 0;
  let mandado = false;
  return {
    get enviados() { return enviados; },
    sandbox: () => sandbox, autorizado: () => true, verificable: () => true,
    buscar: async () => { if (buscarFalla) throw new Error("401"); return mandado ? despues : existentes; },
    enviar: async () => { enviados++; mandado = true; return sandbox ? { resultado: "aceptado", sandbox: true, docto: "SANDBOX-CEA-1" } : resultado; },
  };
};
const correr = async (envio, estado = aprobado()) => {
  const db = base_de_datos(estado);
  const flujo = crearFlujoEntrada({ supabase: db, envio, uuid: () => id(99) });
  const r = await flujo.enviar({ entrega: "2026-11-24", actual: structuredClone(db.fila), accion: enviar(), usuario: "viviana@test" });
  return { r, db, entrada: db.fila.estado.entradasSiesa[0] };
};

test("enviado solo si la relectura lo ve; guarda dos veces (enviando y resultado)", async () => {
  const envio = envioFalso({ despues: [{ numero: "360200" }] });
  const { r, db, entrada } = await correr(envio);
  assert.equal(envio.enviados, 1);
  assert.deepEqual([entrada.estado, entrada.docto, r.guardado], ["enviado", "CEA-00360200", true]);
  assert.deepEqual(db.guardados.map((g) => g.p_evento.tipo), ["entrada_siesa_enviar", "entrada_siesa_resultado"]);
  assert.equal(db.guardados[0].p_estado.entradasSiesa[0].estado, "enviando");
});

test("lee de SIESA si la entrada quedó aprobada o en elaboración (el estado lo fija el conector)", async () => {
  const aprobada = (await correr(envioFalso({ despues: [{ numero: "360200", estado: "1" }] }))).entrada;
  assert.equal(aprobada.estadoSiesa, "aprobada");
  const borrador = await correr(envioFalso({ despues: [{ numero: "360200", estado: "0" }] }));
  assert.equal(borrador.entrada.estadoSiesa, "elaboracion");
  assert.match(borrador.db.guardados.at(-1).p_evento.motivo, /elaboración: falta aprobarla/);
  const adoptada = (await correr(envioFalso({ existentes: [{ numero: "359999", estado: "1" }] }))).entrada;
  assert.deepEqual([adoptada.externa, adoptada.estadoSiesa], [true, "aprobada"]);
  assert.equal((await correr(envioFalso({ despues: [{ numero: "360200" }] }))).entrada.estadoSiesa, undefined);
});

test("si ya existe en SIESA se adopta y NO se manda", async () => {
  const envio = envioFalso({ existentes: [{ numero: "359999" }] });
  const { entrada } = await correr(envio);
  assert.equal(envio.enviados, 0);
  assert.deepEqual([entrada.estado, entrada.externa, entrada.docto], ["enviado", true, "CEA-00359999"]);
});

test("si no se puede preguntar no se manda; aceptado sin verse es incierto; rechazo es fallido", async () => {
  const ciego = envioFalso({ buscarFalla: true });
  assert.equal((await correr(ciego)).entrada.estado, "fallido");
  assert.equal(ciego.enviados, 0);
  assert.equal((await correr(envioFalso({ despues: [] }))).entrada.estado, "incierto");
  const rechazo = await correr(envioFalso({ resultado: { resultado: "rechazado", detalle: "NIT no existe" } }));
  assert.match(rechazo.entrada.detalle, /NIT no existe/);
  assert.equal(rechazo.entrada.estado, "fallido");
});

test("sandbox: no manda de verdad y queda marcado", async () => {
  const { entrada } = await correr(envioFalso({ sandbox: true }));
  assert.deepEqual([entrada.estado, entrada.sandbox, entrada.docto], ["enviado", true, "SANDBOX-CEA-1"]);
});

test("reglas: no se envía dos veces, un enviando colgado se puede reintentar, incierto no se anula", () => {
  const ahora = new Date("2026-11-24T12:00:00Z");
  const { estado: enviando } = prepararEnvioEntrada(aprobado(), "900", { usuario: "v", ahora });
  assert.throws(() => prepararEnvioEntrada(enviando, "900", { usuario: "v", ahora }), /se está enviando/);
  const colgado = prepararEnvioEntrada(enviando, "900", { usuario: "v", ahora: new Date("2026-11-24T12:11:00Z") });
  assert.equal(colgado.entrada.estadoPrevio, "incierto");
  const entradaId = enviando.entradasSiesa[0].id;
  const incierto = cerrarEnvioEntrada(enviando, entradaId, { estado: "incierto", detalle: "timeout" }).estado;
  const anular = leerAccion({ solicitud: id(20), version: 1, tipo: "entrada_siesa_anular", nit: "900", motivo: "x" });
  assert.throws(() => anularEntradaSiesa(incierto, anular, "v"), /Reintente el envío/);
  const enviado = cerrarEnvioEntrada(enviando, entradaId, { estado: "enviado", docto: "CEA-1" }).estado;
  assert.throws(() => prepararEnvioEntrada(enviado, "900", { usuario: "v" }), /ya está en SIESA/);
  assert.equal(cerrarEnvioEntrada(enviado, entradaId, { estado: "fallido" }), null);
  // Sin poder preguntar, un incierto sigue incierto (no se vuelve «fallido» y anulable).
  const reintento = prepararEnvioEntrada(incierto, "900", { usuario: "v" }).estado;
  assert.equal(cerrarEnvioEntrada(reintento, entradaId, { estado: "sin_enviar", detalle: "401" }).entrada.estado, "incierto");
});

test("el evento del resultado guarda lo que contestó SIESA (para el Seguimiento), no el estado", async () => {
  const envio = envioFalso({ resultado: { resultado: "rechazado", detalle: "NIT no existe", status: 400, respuesta: { mensaje: "NIT no existe" } } });
  const { db, entrada } = await correr(envio);
  const resultado = db.guardados.at(-1).p_evento;
  assert.deepEqual(resultado.siesa, { paso: "enviar", resultado: "rechazado", status: 400, detalle: "NIT no existe", respuesta: { mensaje: "NIT no existe" } });
  assert.equal(entrada.siesa, undefined);
  const adoptada = await correr(envioFalso({ existentes: [{ numero: "359999" }] }));
  assert.equal(adoptada.db.guardados.at(-1).p_evento.siesa.resultado, "ya_existia");
});

test("PVARIOS: el documento que se ve en la relectura se nombra DSE", async () => {
  const pv = "PVARIOS-FRUVER";
  const e0 = { ...base(), compras: [{ id: id(1), item: "181192", nit: pv, proveedor: "PVARIOS FRUVER", cantidad: 10, costo: 4200 }] };
  const recibido = aplicarReciboCiego(e0, [{ solicitud: id(2), item: "181192", cantidad: 10 }], pv).estado;
  const estado = aplicarEntradaSiesa(recibido, leerAccion({ solicitud: id(3), version: 1, tipo: "entrada_siesa", nit: pv, vendedor: "Wilson Mejia" }),
    { entrega: "2026-11-24", usuario: "viviana@test" }).estado;
  const envio = envioFalso({ despues: [{ numero: "32800", estado: "1" }] });
  const db = base_de_datos(estado);
  const flujo = crearFlujoEntrada({ supabase: db, envio, uuid: () => id(99) });
  await flujo.enviar({ entrega: "2026-11-24", actual: structuredClone(db.fila), usuario: "viviana@test",
    accion: leerAccion({ solicitud: id(10), version: 5, tipo: "entrada_siesa_enviar", nit: pv }) });
  const [entrada] = db.fila.estado.entradasSiesa;
  assert.deepEqual([entrada.estado, entrada.docto, entrada.factura], ["enviado", "DSE-00032800", "FV261124-01"]);
});
