import { test } from "node:test";
import assert from "node:assert/strict";
import { crearEnvioEntrada, normalizarFactura } from "../src/siesa/entradaEnvio.js";

/* Envío de la entrada a SIESA: sandbox, rechazo, incierto y anti-duplicado. */

const env = { CONNEKTA_BASE_URL: "https://c.test/api", CONNI_KEY: "k", CONNI_TOKEN: "t" };
const respuesta = (status, cuerpo) => ({ status, ok: status < 400, json: async () => cuerpo });

test("sandbox corta antes del POST; en producción se ignora", async () => {
  let llamadas = 0;
  const fetchImpl = async () => { llamadas++; return respuesta(200, { codigo: 0 }); };
  const r = await crearEnvioEntrada({ env: { ...env, FRUVER_SIESA_SANDBOX: "1" }, fetchImpl }).enviar({ Movimientos: [] }, { id: "abcd1234-x" });
  assert.equal(r.resultado, "aceptado");
  assert.equal(r.docto, "SANDBOX-CEA-ABCD1234");
  assert.equal(llamadas, 0);
  const prod = crearEnvioEntrada({ env: { ...env, FRUVER_SIESA_SANDBOX: "1", NODE_ENV: "production" }, fetchImpl });
  assert.equal(prod.sandbox(), false);
});

test("rechazo, incierto por red y por 5xx", async () => {
  const con = (fetchImpl) => crearEnvioEntrada({ env, fetchImpl });
  assert.equal((await con(async () => respuesta(200, { codigo: 1, Errores: [{ m: "NIT" }] })).enviar({})).resultado, "rechazado");
  assert.equal((await con(async () => { throw new Error("timeout"); }).enviar({})).resultado, "incierto");
  assert.equal((await con(async () => respuesta(502, null)).enviar({})).resultado, "incierto");
  const ok = await con(async () => respuesta(200, { codigo: 0, detalle: { NroDocto: "360200" } })).enviar({});
  assert.deepEqual([ok.resultado, ok.docto], ["aceptado", "360200"]);
});

test("buscar: aparea por NIT y factura normalizada, ignora anuladas; sin Connekta lanza", async () => {
  const filas = [
    { Tipo: "CEA", Nro: 1, Nit: "900123", Referencia: " fe 101 ", Estado: "En elaboración" },
    { Tipo: "CEA", Nro: 2, Nit: "900123", Referencia: "FE 101", Estado: "Anulado" },
    { Tipo: "CEA", Nro: 3, Nit: "800999", Referencia: "FE 101", Estado: "Facturado" },
  ];
  const envio = crearEnvioEntrada({ env, fetchImpl: async () => respuesta(200, { codigo: 0, detalle: { Table: filas, "total_páginas": 1 } }) });
  assert.deepEqual((await envio.buscar({ nit: "900123", factura: "FE  101" })).map((e) => e.numero), ["1"]);
  assert.equal(normalizarFactura(" fe  101 "), "FE 101");
  await assert.rejects(crearEnvioEntrada({ env: {} }).buscar({ nit: "1", factura: "x" }));
});

test("buscar con un tercero con letras (PVARIOS-FRUVER) busca su DSE y no la confunde con otro genérico", async () => {
  const filas = [
    { Tipo: "DSE", Nro: 10, Nit: "PVARIOS-CARNES", Referencia: "FV261204-01", Estado: "1" },
    { Tipo: "DSE", Nro: 11, Nit: "PVARIOS", Referencia: "FV261204-01", Estado: "1" },
    { Tipo: "CEA", Nro: 13, Nit: "PVARIOS-FRUVER", Referencia: "FV261204-01", Estado: "1" },
    { Tipo: "DSE", Nro: 12, Nit: "pvarios-fruver ", Referencia: "fv261204-01", Estado: "1" },
  ];
  const envio = crearEnvioEntrada({ env, fetchImpl: async () => respuesta(200, { codigo: 0, detalle: { Table: filas, "total_páginas": 1 } }) });
  // La CEA 13 tiene el mismo tercero y referencia, pero no es el documento que se manda.
  assert.deepEqual((await envio.buscar({ nit: "PVARIOS-FRUVER", factura: "FV261204-01" })).map((e) => e.numero), ["12"]);
  assert.deepEqual(await envio.buscar({ nit: "PVARIOS-FRUVER", factura: "FV261204-02" }), []);
  // Sin tercero no se pregunta: devolver «no existe» haría mandar a ciegas.
  await assert.rejects(envio.buscar({ nit: "", factura: "BARBO-1" }), /tercero/);
});

test("si la consulta no trae ninguna DSE, buscar a PVARIOS lanza (no se manda a ciegas); la CEA sigue igual", async () => {
  const filas = [{ Tipo: "CEA", Nro: 1, Nit: "900123", Referencia: "FE 1", Estado: "1" }];
  const envio = crearEnvioEntrada({ env, fetchImpl: async () => respuesta(200, { codigo: 0, detalle: { Table: filas, "total_páginas": 1 } }) });
  await assert.rejects(envio.buscar({ nit: "PVARIOS-FRUVER", factura: "FV261204-01" }), /no trae documentos DSE/);
  assert.equal((await envio.buscar({ nit: "900123", factura: "FE 1" })).length, 1);
});

test("sandbox de una DSE dice DSE", async () => {
  const r = await crearEnvioEntrada({ env: { ...env, FRUVER_SIESA_SANDBOX: "1" }, fetchImpl: async () => { throw new Error("no"); } })
    .enviar({ Documentos: [{ Id_tipo_docto: "DSE" }], Movimientos: [] }, { id: "abcd1234-x" });
  assert.equal(r.docto, "SANDBOX-DSE-ABCD1234");
});
