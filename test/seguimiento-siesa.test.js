import { test } from "node:test";
import assert from "node:assert/strict";
import { armarSeguimiento, consultarSeguimiento, leerRango } from "../src/operaciones/seguimientoSiesa.js";
import { recorteSiesa, MAX_RESPUESTA } from "../src/siesa/entradaFlujo.js";

/* Seguimiento SIESA: el estado actual de cada entrada + cada intento con lo que contestó SIESA. */

const payload = { Documentos: [{}], Movimientos: [{ Valor_bruto: "210000" }, { Valor_bruto: "90000" }] };
const operaciones = [
  { fecha_entrega: "2026-11-24", entradas: [
    { id: "e1", nit: "900", proveedor: "Agro B", factura: "FE1", estado: "fallido", detalle: "SIESA rechazó la entrada: NIT no existe", intentos: 1, payload },
    { id: "e2", nit: "800", proveedor: "Agro A", factura: "FE2", estado: "enviado", docto: "CEA-00007540", intentos: 2, externa: true },
  ] },
  { fecha_entrega: "2026-11-23", entradas: null },
];
const ev = (version, creado_en, tipo, entrada, extra = {}) => ({ fecha_entrega: "2026-11-24", version, creado_en, tipo, entrada, usuario: "viviana@test", ...extra });
const eventos = [
  ev(3, "2026-11-24T14:00:00Z", "entrada_siesa_resultado", "e1", { estado: "fallido", siesa: { paso: "enviar", resultado: "rechazado", status: 400, respuesta: { mensaje: "NIT no existe" } } }),
  ev(1, "2026-11-24T13:00:00Z", "entrada_siesa", "e1", { estado: "prueba" }),
  ev(2, "2026-11-24T13:59:00Z", "entrada_siesa_enviar", "e1", { estado: "enviando" }),
  ev(4, "2026-11-24T15:00:00Z", "entrada_siesa_resultado", "e2", { estado: "enviado", docto: "CEA-00007540" }),
  ev(5, "2026-11-24T15:01:00Z", "entrada_siesa_resultado", null),
];

test("une el estado de cada entrada con su historial, en orden, y conserva la respuesta de SIESA", () => {
  const s = armarSeguimiento(operaciones, eventos);
  assert.deepEqual(s.map((e) => e.proveedor), ["Agro A", "Agro B"]);
  const b = s.find((e) => e.id === "e1");
  assert.deepEqual(b.historial.map((h) => h.accion), ["Aprobada", "Envío iniciado", "Resultado del envío"]);
  assert.deepEqual(b.historial[2].siesa.respuesta, { mensaje: "NIT no existe" });
  assert.deepEqual([b.renglones, b.valor, b.detalle], [2, 300000, "SIESA rechazó la entrada: NIT no existe"]);
  const a = s.find((e) => e.id === "e2");
  assert.deepEqual([a.estado, a.docto, a.externa, a.historial.length, a.historial[0].siesa], ["enviado", "CEA-00007540", true, 1, null]);
});

test("el rango exige fechas válidas, en orden y de máximo 31 días", () => {
  assert.deepEqual(leerRango({ desde: "2026-11-01", hasta: "2026-11-24" }), { desde: "2026-11-01", hasta: "2026-11-24" });
  assert.throws(() => leerRango({ desde: "2026-11-24", hasta: "2026-11-01" }), /posterior/);
  assert.throws(() => leerRango({ desde: "2026-10-01", hasta: "2026-11-24" }), /31 días/);
  assert.throws(() => leerRango({ desde: "ayer", hasta: "2026-11-24" }), /fecha/);
});

test("consulta solo la llave entradasSiesa y solo eventos de entrada, en el rango", async () => {
  const consultas = [];
  const supabase = { select: async (tabla, q) => { consultas.push([tabla, q]); return tabla === "fruver_operaciones" ? operaciones : eventos; } };
  const r = await consultarSeguimiento(supabase, { desde: "2026-11-20", hasta: "2026-11-24" });
  assert.equal(r.entradas.length, 2);
  assert.equal(r.historialCompleto, true);
  const [ops, evs] = consultas.map(([, q]) => q);
  assert.match(ops.select, /entradas:estado->entradasSiesa/);
  assert.ok(!/\*/.test(ops.select), "nunca el estado completo: trae costos de todo el día");
  assert.equal(ops.and, "(fecha_entrega.gte.2026-11-20,fecha_entrega.lte.2026-11-24)");
  assert.match(evs["evento->>tipo"], /^in\.\(entrada_siesa,/);
});

test("la respuesta de SIESA se recorta si es enorme", () => {
  const r = recorteSiesa({ resultado: "rechazado", status: 400, detalle: "x", respuesta: { texto: "a".repeat(MAX_RESPUESTA * 2) } });
  assert.equal(typeof r.respuesta, "string");
  assert.match(r.respuesta, /recortada/);
  assert.ok(r.respuesta.length < MAX_RESPUESTA + 60);
  assert.deepEqual(recorteSiesa({ resultado: "aceptado", respuesta: { codigo: 0 } }).respuesta, { codigo: 0 });
});
