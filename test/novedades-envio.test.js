import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { ErrorBase } from "../src/config/supabaseAdmin.js";
import { CONECTOR_NOVEDADES, armarAverias, armarTransformaciones, clasificarNovedades, crearEnvioNovedades, crearFlujoNovedades,
  marcaNovedades, notaNovedades } from "../src/novedades/envioSiesa.js";
import { rutasNovedades } from "../src/novedades/rutas.js";

/* Averías y transformaciones a SIESA (conector 264150): un documento por día y por tipo,
   nunca dos veces, nunca a ciegas, nunca «enviado» sin verlo en la consulta, y nunca
   encima de lo que Inventarios ya subió con el Excel sin que Auditoría lo decida. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const F = "2026-12-02";
const PAPA = { item: "4736", descripcion: "PAPA CAPIRA KILO", um: "KL", cantidad: 10 };
const BULTICO = { item: "187330", descripcion: "BULTICO PAPA", um: "UND", cantidad: 4 };
const transf = (bodega = "PV001", datos = { salidas: [PAPA], entradas: [BULTICO] }) => ({ bodega, datos });
const averia = (bodega, datos = { item: "5005", descripcion: "BANANO KILO", um: "KL", cantidad: 2.5, motivo: "Golpeado o maltratado" }) => ({ bodega, datos });
const COMPRAS = { 4736: { costo: 1750, fecha: "2026-11-30" } };

test("nota de Inventarios + marca del día y del tipo; la marca nunca se recorta", () => {
  assert.equal(notaNovedades("transformacion", F), "TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026 [FV TRANSF 20261202]");
  assert.equal(notaNovedades("averia", F), "AVERIAS FRUVER 2 DE DICIEMBRE 2026 [FV AVERIA 20261202]");
  assert.deepEqual(CONECTOR_NOVEDADES, { id: "264150", nombre: "TRANFORMACIONES_FRUVER_DEV" });
});

test("transformaciones: CSA (602/10) con lo que salió a costo 0 + CEI (601/06) con su costo, renglones por documento", () => {
  const p = armarTransformaciones(F, [transf("PV001"), transf("00301")], COMPRAS, {});
  assert.deepEqual(p.Documentos, [
    { TIPO_DTO: "CSA", "FECHA_DOCUMENTO=8 (AAAAMMDD)": "20261202", CLASE_DTO: "62", NOTA: notaNovedades("transformacion", F), CONCEPTO: "602" },
    { TIPO_DTO: "CEI", "FECHA_DOCUMENTO=8 (AAAAMMDD)": "20261202", CLASE_DTO: "61", NOTA: notaNovedades("transformacion", F), CONCEPTO: "601" }]);
  assert.deepEqual(p.Movimientos[0], { TIPO_DTO: "CSA", CONSECUTIVO: 0, NRO_REGISTRO: "1", BODEGA: "PV001", CONCEPTO: "602", MOTIVO: "10",
    CENTRO_OPERA_MOVIMIENTO: "001", UNIDAD_MEDIDA: "KL", CANTIDAD: "10", ITEM: "4736", COSTO_UNITARIO: "0" });
  assert.deepEqual(p.Movimientos[3], { TIPO_DTO: "CEI", CONSECUTIVO: 0, NRO_REGISTRO: "2", BODEGA: "00301", CONCEPTO: "601", MOTIVO: "06",
    CENTRO_OPERA_MOVIMIENTO: "003", UNIDAD_MEDIDA: "UND", CANTIDAD: "4", ITEM: "187330", COSTO_UNITARIO: "4375" });
  assert.deepEqual(p.Movimientos.map((m) => `${m.TIPO_DTO}${m.NRO_REGISTRO}`), ["CSA1", "CSA2", "CEI1", "CEI2"]);
});

test("transformaciones: sin costo de entrada no se arma nada (hundiría el costo promedio); vacío tampoco", () => {
  assert.throws(() => armarTransformaciones(F, [transf()], {}, {}), /Entran sin costo: BULTICO PAPA/);
  assert.equal(armarTransformaciones(F, [transf()], {}, { 187330: 7593.468 }).Movimientos[1].COSTO_UNITARIO, "7593.47");
  assert.throws(() => armarTransformaciones(F, [], COMPRAS, {}), /No hay transformaciones/);
  assert.throws(() => armarTransformaciones(F, [transf("PV001", { salidas: [PAPA], entradas: [{ ...BULTICO, cantidad: 1.5 }] })], COMPRAS, {}), /decimales/);
});

test("averías: una CSA motivo 03, costo 0, C.O. de cada sede", () => {
  const p = armarAverias(F, [averia("PV001"), averia("01201")]);
  assert.deepEqual(p.Documentos.map((d) => [d.TIPO_DTO, d.CLASE_DTO, d.CONCEPTO]), [["CSA", "62", "602"]]);
  assert.deepEqual(p.Movimientos.map((m) => [m.NRO_REGISTRO, m.MOTIVO, m.CENTRO_OPERA_MOVIMIENTO, m.CANTIDAD, m.COSTO_UNITARIO]),
    [["1", "03", "001", "2.5", "0"], ["2", "03", "012", "2.5", "0"]]);
  assert.throws(() => armarAverias(F, []), /No hay averías/);
  assert.throws(() => armarAverias(F, [averia("XX")]), /centro de operación/);
  assert.throws(() => armarAverias(F, [averia("PV001", { item: "51A", um: "KL", cantidad: 1 })]), /código SIESA/);
});

const filaConsulta = (Tipo, Nro, Notas, { Fecha = `${F}T00:00:00`, Estado = "1" } = {}) => ({ Tipo, Nro, Clase: Tipo === "CEI" ? "61" : "62", Fecha, Estado, Notas });
test("clasificar: lo nuestro por la marca; por fuera = mismo día, sin marca, de ese tipo; anulados no cuentan", () => {
  const filas = [
    filaConsulta("CSA", "16300", notaNovedades("transformacion", F)),
    filaConsulta("CEI", "5100", notaNovedades("transformacion", F)),
    filaConsulta("CSA", "16301", "TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026"),
    filaConsulta("CSA", "16302", "AVERIAS FRUVER 2 DE DICIEMBRE 2026"),
    filaConsulta("CSA", "16303", "TRANSFORMACIONES FRUVER 1 DE DICIEMBRE 2026", { Fecha: "2026-12-01T00:00:00" }),
    filaConsulta("CSA", "16304", "SALIDA SALDOS GENERADOS POR DIFERENCIAS DE DESPACHO Y COMPRAS EN EL CEDI FRUVER"),
    filaConsulta("CSA", "16305", "TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026", { Estado: "2" }),
  ];
  const t = clasificarNovedades(filas, { fecha: F, tipo: "transformacion" });
  assert.deepEqual([t.nuestros.map((d) => d.numero), t.porFuera.map((d) => d.numero)], [["16300", "5100"], ["16301"]]);
  const a = clasificarNovedades(filas, { fecha: F, tipo: "averia" });
  assert.deepEqual([a.nuestros.length, a.porFuera.map((d) => d.numero)], [0, ["16302"]]);
  assert.equal(marcaNovedades("averia", F), "[FV AVERIA 20261202]");
});

test("envío: sin FRUVER_NOVEDADES_SIESA=1 no está autorizado; la consulta se puede cambiar por entorno", () => {
  assert.equal(crearEnvioNovedades({ env: {} }).autorizado(), false);
  assert.equal(crearEnvioNovedades({ env: { FRUVER_NOVEDADES_SIESA: "1" } }).autorizado(), true);
  assert.equal(crearEnvioNovedades({ env: {} }).consulta, "merkahorro_docs_novedades");
  assert.equal(crearEnvioNovedades({ env: { FRUVER_CONSULTA_NOVEDADES: "otra" } }).consulta, "otra");
});

/* ---------- flujo ---------- */

/** fruver_novedades_cierre de un día y un tipo, con el compare-and-swap de sql/010. `pierde`: llamadas cuya respuesta se pierde DESPUÉS de guardar. */
function baseDeDatos({ cerrado = true, envio = null, pierde = [] } = {}) {
  const fila = { fecha: F, tipo: "transformacion", cerrado, envio };
  const guardados = [];
  let llamada = 0;
  return {
    fila, guardados,
    select: async () => [structuredClone(fila)],
    rpc: async (_n, a) => {
      llamada += 1;
      if (!fila.cerrado) throw new ErrorBase("NOVEDADES_ABIERTAS");
      if (JSON.stringify(fila.envio ?? null) !== JSON.stringify(a.p_esperado ?? null)) throw new ErrorBase("ENVIO_NOVEDADES_CAMBIO");
      fila.envio = structuredClone(a.p_envio);
      guardados.push(a.p_envio);
      if (pierde.includes(llamada)) throw new Error("timeout de red");
      return structuredClone(fila);
    },
  };
}
const nuestro = (tipo, numero, estado = "1") => ({ tipo, numero, fecha: F, estado, notas: notaNovedades("transformacion", F) });
const NADA = { nuestros: [], porFuera: [] };
const envioFalso = ({ sandbox = false, autorizado = true, verificable = true, antes = NADA, despues, buscarFalla = false,
  resultado = { resultado: "aceptado" } } = {}) => {
  let mandado = false;
  const enviados = [];
  return {
    enviados,
    sandbox: () => sandbox, autorizado: () => autorizado, verificable: () => verificable,
    buscar: async () => { if (buscarFalla) throw new Error("401"); return mandado ? (despues ?? antes) : antes; },
    enviar: async (payload, { tipo }) => { enviados.push({ payload, tipo }); mandado = true;
      return sandbox ? { resultado: "aceptado", sandbox: true, docto: "SANDBOX-TRANSF" } : resultado; },
  };
};
const armar = () => armarTransformaciones(F, [transf()], COMPRAS, {});
async function correr(envio, { db = baseDeDatos(), forzar = false, ahora = "2026-12-02T20:00:00Z" } = {}) {
  const flujo = crearFlujoNovedades({ supabase: db, envio, uuid: () => id(99), ahora: () => new Date(ahora) });
  const r = await flujo.enviar({ fecha: F, tipo: "transformacion", forzar, usuario: "viviana@test", armar });
  return { r, db, envio: db.fila.envio, flujo };
}

test("enviado solo si la relectura lo ve: guarda «enviando» y después el resultado con los dos documentos", async () => {
  const envio = envioFalso({ despues: { nuestros: [nuestro("CSA", "16300"), nuestro("CEI", "5100")], porFuera: [] } });
  const { r, db, envio: e } = await correr(envio);
  assert.equal(envio.enviados.length, 1);
  assert.equal(envio.enviados[0].payload.Movimientos.length, 2);
  assert.deepEqual([e.estado, e.doctos, e.estadoSiesa, e.por, e.renglones, r.guardado], ["enviado", ["CSA-00016300", "CEI-00005100"], "aprobada", "viviana@test", 2, true]);
  assert.deepEqual(db.guardados.map((g) => g.estado), ["enviando", "enviado"]);
  assert.equal(db.guardados[0].id, db.guardados[1].id);
});

test("si ya está en SIESA (por la marca) se adopta y NO se manda", async () => {
  const envio = envioFalso({ antes: { nuestros: [nuestro("CSA", "16300", "0")], porFuera: [] } });
  const { envio: e } = await correr(envio);
  assert.equal(envio.enviados.length, 0);
  assert.deepEqual([e.estado, e.externa, e.doctos, e.estadoSiesa, e.siesa.resultado], ["enviado", true, ["CSA-00016300"], "elaboracion", "ya_existia"]);
});

test("lo subido con el Excel frena el envío; «forzar» lo manda igual y queda anotado", async () => {
  const antes = { nuestros: [], porFuera: [{ tipo: "CSA", numero: "16301", fecha: F, estado: "1", notas: "TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026" }] };
  const frenado = envioFalso({ antes });
  const { envio: e } = await correr(frenado);
  assert.equal(frenado.enviados.length, 0);
  assert.deepEqual([e.estado, e.porFuera], ["fallido", ["CSA-00016301"]]);
  assert.match(e.mensaje, /subido con el Excel/);

  const forzado = envioFalso({ antes, despues: { nuestros: [nuestro("CSA", "16310")], porFuera: antes.porFuera } });
  const { envio: f } = await correr(forzado, { db: baseDeDatos({ envio: e }), forzar: true });
  assert.equal(forzado.enviados.length, 1);
  assert.deepEqual([f.estado, f.forzado, f.siesa.forzado, f.intentos], ["enviado", true, true, 2]);
});

test("sin poder consultar SIESA no se manda nada", async () => {
  const envio = envioFalso({ buscarFalla: true });
  const { envio: e } = await correr(envio);
  assert.equal(envio.enviados.length, 0);
  assert.deepEqual([e.estado, e.siesa.resultado], ["fallido", "sin_consulta"]);
});

test("rechazo de SIESA → fallido con el motivo; se puede reintentar", async () => {
  const envio = envioFalso({ resultado: { resultado: "rechazado", detalle: "Ítem 4736, bodega PV001: Item sin cantidad disponible" } });
  const { envio: e } = await correr(envio);
  assert.equal(e.estado, "fallido");
  assert.match(e.mensaje, /SIESA rechazó las transformaciones: Ítem 4736/);
  const otra = envioFalso({ despues: { nuestros: [nuestro("CSA", "16300")], porFuera: [] } });
  assert.equal((await correr(otra, { db: baseDeDatos({ envio: e }) })).envio.estado, "enviado");
});

test("aceptado pero no aparece, o timeout → incierto (y el reintento adopta si ya aparece)", async () => {
  const { envio: e } = await correr(envioFalso());
  assert.deepEqual([e.estado, e.siesa.relectura], ["incierto", "no_aparece"]);
  const { envio: t } = await correr(envioFalso({ resultado: { resultado: "incierto", detalle: "SIESA no respondió a tiempo." } }));
  assert.equal(t.estado, "incierto");
  const luego = envioFalso({ antes: { nuestros: [nuestro("CSA", "16300")], porFuera: [] } });
  const { envio: a } = await correr(luego, { db: baseDeDatos({ envio: e }) });
  assert.deepEqual([luego.enviados.length, a.estado, a.externa], [0, "enviado", true]);
});

test("frenos antes de mandar: apagado, sin consulta, sin cerrar, ya enviado, envío en curso", async () => {
  await assert.rejects(correr(envioFalso({ autorizado: false })), /todavía no está activado/);
  await assert.rejects(correr(envioFalso({ verificable: false })), /consulta de documentos/);
  await assert.rejects(correr(envioFalso(), { db: baseDeDatos({ cerrado: false }) }), /Genere primero el plano/);
  await assert.rejects(correr(envioFalso(), { db: baseDeDatos({ envio: { estado: "enviado", doctos: ["CSA-00016300"] } }) }), /ya están en SIESA \(CSA-00016300\)/);
  const enCurso = { estado: "enviando", id: id(1), inicio: "2026-12-02T19:55:00Z", intentos: 1 };
  await assert.rejects(correr(envioFalso(), { db: baseDeDatos({ envio: enCurso }) }), /envío en curso/);
  // Un «enviando» de hace más de 10 min es un envío que murió: se puede retomar (y busca antes de mandar).
  const viejo = envioFalso({ antes: { nuestros: [nuestro("CSA", "16300")], porFuera: [] } });
  assert.equal((await correr(viejo, { db: baseDeDatos({ envio: { ...enCurso, inicio: "2026-12-02T19:40:00Z" } }) })).envio.estado, "enviado");
});

test("dos personas a la vez: el compare-and-swap deja pasar a una sola", async () => {
  const db = baseDeDatos({ envio: { estado: "fallido", id: id(5), intentos: 1 } });
  const desactualizado = crearFlujoNovedades({ supabase: { ...db, select: async () => [{ ...db.fila, envio: null }] }, envio: envioFalso() });
  await assert.rejects(desactualizado.enviar({ fecha: F, tipo: "transformacion", usuario: "x", armar }), (e) => e.codigo === "ENVIO_NOVEDADES_CAMBIO");
});

test("si se pierde la respuesta del guardado final pero quedó, cuenta como guardado; si no se puede, lo dice", async () => {
  const db = baseDeDatos({ pierde: [2] });
  const { r } = await correr(envioFalso({ despues: { nuestros: [nuestro("CSA", "16300")], porFuera: [] } }), { db });
  assert.deepEqual([r.guardado, r.envio.estado, db.fila.envio.estado], [true, "enviado", "enviado"]);

  const roto = baseDeDatos();
  let llamadas = 0;
  const rpc = roto.rpc;
  roto.rpc = async (n, a) => { llamadas += 1; if (llamadas > 1) throw new Error("caída"); return rpc(n, a); };
  const flujo = crearFlujoNovedades({ supabase: roto, envio: envioFalso({ despues: { nuestros: [nuestro("CSA", "16300")], porFuera: [] } }), uuid: () => id(99) });
  const s = await flujo.enviar({ fecha: F, tipo: "transformacion", usuario: "x", armar });
  assert.deepEqual([s.guardado, s.envio.estado, roto.fila.envio.estado], [false, "enviado", "enviando"]);
});

test("sandbox: no toca SIESA ni la consulta si no está configurada; el modo lo dice", async () => {
  const envio = envioFalso({ sandbox: true, autorizado: false, verificable: false });
  const { envio: e, flujo } = await correr(envio);
  assert.deepEqual([e.estado, e.sandbox, e.doctos], ["enviado", true, ["SANDBOX-TRANSF"]]);
  assert.deepEqual([flujo.modo(), crearFlujoNovedades({ supabase: null, envio: envioFalso({ autorizado: false }) }).modo(),
    crearFlujoNovedades({ supabase: null, envio: envioFalso() }).modo()], ["sandbox", "apagado", "activo"]);
});

/* ---------- ruta de Auditoría ---------- */

function servidor({ flujoNovedades } = {}) {
  const filas = [{ id: id(1), fecha: F, bodega: "PV001", tipo: "averia", datos: averia("PV001").datos, anulada_en: null },
    { id: id(2), fecha: F, bodega: "PV001", tipo: "averia", datos: averia("PV001").datos, anulada_en: "2026-12-02T16:00:00Z" },
    { id: id(3), fecha: F, bodega: "PV001", tipo: "transformacion", datos: transf().datos, anulada_en: null }];
  const supabase = {
    select: async (tabla) => (tabla === "fruver_novedades" ? filas : tabla === "fruver_operaciones"
      ? [{ fecha_entrega: "2026-11-30", compras: [{ item: "4736", cantidad: 10, costo: 1750 }] }] : []),
    rpc: async () => ({}),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "viviana@test" }; next(); });
  app.use("/n", rutasNovedades({ supabase, catalogo: async () => [], maestro: async () => [], flujoNovedades }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/n`, cerrar: () => s.close() })); });
}
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test("ruta: «enviar» arma con lo vigente del día y pasa el tipo, el usuario y forzar; el GET dice el modo", async () => {
  const pedidos = [];
  const flujoNovedades = {
    modo: () => "activo",
    enviar: async (a) => { pedidos.push({ ...a, payload: a.armar() }); return { guardado: true, envio: { estado: "enviado" } }; },
  };
  const s = await servidor({ flujoNovedades });
  try {
    const r = await post(`${s.url}/auditoria`, { tipo: "enviar", panel: "averias", fecha: F });
    assert.deepEqual([r.status, r.body.data.envio.estado], [201, "enviado"]);
    assert.deepEqual([pedidos[0].tipo, pedidos[0].usuario, pedidos[0].forzar, pedidos[0].payload.Movimientos.length], ["averia", "viviana@test", false, 1]);
    await post(`${s.url}/auditoria`, { tipo: "enviar", panel: "transformaciones", fecha: F, forzar: true });
    assert.deepEqual([pedidos[1].tipo, pedidos[1].forzar, pedidos[1].payload.Documentos.length], ["transformacion", true, 2]);
    assert.equal((await post(`${s.url}/auditoria`, { tipo: "enviar", panel: "averias", fecha: F, forzar: "si" })).status, 400);
    assert.equal((await fetch(`${s.url}/auditoria?fecha=${F}`).then((x) => x.json())).data.envioNovedades, "activo");
  } finally { s.cerrar(); }
});

test("ruta: sin flujo configurado responde 503 y el GET dice «apagado»; resultado sin guardar → 202", async () => {
  const sin = await servidor();
  try {
    assert.equal((await post(`${sin.url}/auditoria`, { tipo: "enviar", panel: "averias", fecha: F })).status, 503);
    assert.equal((await fetch(`${sin.url}/auditoria?fecha=${F}`).then((x) => x.json())).data.envioNovedades, "apagado");
  } finally { sin.cerrar(); }
  const con = await servidor({ flujoNovedades: { modo: () => "activo", enviar: async () => ({ guardado: false, envio: { estado: "incierto" } }) } });
  try {
    assert.equal((await post(`${con.url}/auditoria`, { tipo: "enviar", panel: "averias", fecha: F })).status, 202);
  } finally { con.cerrar(); }
});
