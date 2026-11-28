import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCierreCamion } from "../src/operaciones/camiones.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";
import { aplicarPlanoDespacho, cerrarEnvioDespacho, prepararEnvioDespacho, resumenPlanos } from "../src/operaciones/planoDespacho.js";
import { leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";
import { armarDespachoDirecto, consolidar, marcaDespacho, notaDespacho } from "../src/siesa/despachoDirecto.js";

/* Plano de despacho a SIESA transferencia directa CTI 67 (conector 249486), como entra hoy. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = () => ({
  base: { sedes: [{ codigo: "PV001", nombre: "Copacabana" }, { codigo: "00401", nombre: "Llano" }],
    items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 100, sedes: { PV001: 60, "00401": 40 } },
      { item: "5058", descripcion: "LIMON", um: "UND", pedidoTiendas: 20, sedes: { PV001: 20 } }] },
  compras: [], recibos: [],
  despachos: [{ id: id(1), item: "181192", bodega: "PV001", cantidad: 50.25 }, { id: id(2), item: "181192", bodega: "PV001", cantidad: 10 },
    { id: id(3), item: "5058", bodega: "PV001", cantidad: 20 }, { id: id(4), item: "181192", bodega: "00401", cantidad: 40 }],
});
const cerrar = (e, bodega) => aplicarCierreCamion(e, leerAccion({ solicitud: id(50), version: 1, tipo: "cierre_camion", bodega,
  camion: "NPR", placa: "abc123", conductor: "Pedro" }), "despacho@test", new Date("2026-11-24T10:00:00Z")).estado;
const plano = (extra = {}) => leerAccion({ solicitud: id(60), version: 1, tipo: "plano_despacho", ...extra });
const opciones = { entrega: "2026-11-24", usuario: "viviana@test", ahora: new Date("2026-11-24T12:00:00Z") };

test("arma UNA transferencia directa PV009 → sede, con los campos del conector 249486 y la marca en la nota", () => {
  const p = armarDespachoDirecto({ bodega: "PV001", sede: "Copacabana", fecha: "2026-11-24",
    lineas: [{ item: "181192", um: "KL", cantidad: 50.25 }, { item: "181192", um: "kl", cantidad: 10 }, { item: "5058", um: "UND", cantidad: 20 }] });
  assert.deepEqual(p.Documentos, [{ "C.O_DESPACHO": "009", "NRO DOCTO": 0, "FECHA_DOCUMENTO=8 (AAAAMMDD)": "20261124",
    NOTA_DOCUMENTO: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026 - Copacabana [FV 20261124 PV001]", BODEGA_SALIDA: "PV009", BODEGA_ENTRADA: "PV001" }]);
  assert.deepEqual(p.Movimientos, [
    { "C.O_OPERACION": "009", NRO_DOCTO: 0, NRO_REGISTRO_MOVIMIENTO: "1", BODEGA_SALIDA: "PV009", "C.O_MOVIMIENTO": "009", UNIDAD_MEDIDA: "KL", CANTIDAD: "60.25", CODIGO_ITEM: "181192" },
    { "C.O_OPERACION": "009", NRO_DOCTO: 0, NRO_REGISTRO_MOVIMIENTO: "2", BODEGA_SALIDA: "PV009", "C.O_MOVIMIENTO": "009", UNIDAD_MEDIDA: "UND", CANTIDAD: "20", CODIGO_ITEM: "5058" }]);
  // La marca nunca se recorta, aunque la sede tenga un nombre larguísimo.
  const larga = notaDespacho("2026-11-24", "X".repeat(400), "00301");
  assert.equal(larga.length, 255);
  assert.ok(larga.endsWith(marcaDespacho("2026-11-24", "00301")));
});

test("rechaza UND con decimales, código SIESA inválido, sede sin C.O. y plano vacío", () => {
  assert.throws(() => consolidar([{ item: "5058", um: "UND", cantidad: 2.5, descripcion: "LIMON" }]), /UND con decimales.*LIMON \(2\.5\)/);
  assert.throws(() => consolidar([{ item: "A-12", um: "KL", cantidad: 1 }]), /código SIESA/);
  assert.throws(() => consolidar([{ item: "12", um: "", cantidad: 1 }]), /unidad de medida/);
  assert.throws(() => consolidar([{ item: "12", um: "KL", cantidad: 0 }]), /No hay productos/);
  assert.throws(() => armarDespachoDirecto({ bodega: "XX", fecha: "2026-11-24", lineas: [{ item: "1", um: "KL", cantidad: 1 }] }), /no recibe fruver del CEDI/);
  assert.equal(notaDespacho("2026-01-05"), "DESPACHO DE CEDI FRUVER 5 DE ENERO 2026");
});

test("solo Auditoría; valida las sedes pedidas; no es una acción física (sigue con el día cerrado)", () => {
  assert.deepEqual(seccionesDeAccion({ tipo: "plano_despacho" }), ["auditoria"]);
  assert.equal(plano().bodegas, null);
  assert.deepEqual(plano({ bodegas: [" PV001", "PV001"] }).bodegas, ["PV001"]);
  assert.throws(() => plano({ bodegas: [] }), /sedes del plano/);
  assert.doesNotThrow(() => revisarDiaAbierto({ cierreDia: { cerrado: true } }, plano()));
});

test("sale de la COPIA del camión: sin camión no hay plano; genera solo las sedes cerradas y no envía nada", () => {
  const e0 = estado();
  assert.throws(() => aplicarPlanoDespacho(e0, plano(), opciones), /No hay camiones cerrados/);
  assert.deepEqual(resumenPlanos(e0).map((r) => r.estado), ["sin_camion", "sin_camion"]);
  const e1 = cerrar(e0, "PV001");
  assert.throws(() => aplicarPlanoDespacho(e1, plano({ bodegas: ["00401"] }), opciones), /Llano no tiene el camión cerrado/);
  const { estado: e2, evento } = aplicarPlanoDespacho(e1, plano(), opciones);
  const p = e2.planosDespacho.PV001;
  assert.deepEqual([p.estado, p.conector, p.versionCamion, p.generadoPor, p.sede, p.historial[0].cambios], ["prueba", "249486", 1, "viviana@test", "Copacabana", null]);
  assert.equal(p.payload.Movimientos[0].CANTIDAD, "60.25");
  assert.equal(e2.planosDespacho["00401"], undefined);
  assert.match(evento.motivo, /todavía no se envió a SIESA.*Copacabana \(2 productos\)/);
  assert.deepEqual(resumenPlanos(e2).map((r) => r.estado), ["en_plano", "sin_camion"]);
  assert.throws(() => aplicarPlanoDespacho(e2, plano(), opciones), /No hay camiones cerrados pendientes/);
});

test("si el despacho cambia después del cierre, se rechaza; al actualizar el camión, el plano nuevo registra qué cambió", () => {
  const e1 = aplicarPlanoDespacho(cerrar(estado(), "PV001"), plano(), opciones).estado;
  e1.despachos.push({ id: id(9), item: "181192", bodega: "PV001", cantidad: -5 });
  assert.deepEqual(resumenPlanos(e1).map((r) => r.estado), ["camion_desactualizado", "sin_camion"]);
  assert.throws(() => aplicarPlanoDespacho(e1, plano(), opciones), /Copacabana cambió el despacho después de cerrar el camión/);
  const e2 = cerrar(e1, "PV001");
  assert.equal(resumenPlanos(e2)[0].estado, "plano_desactualizado");
  const p = aplicarPlanoDespacho(e2, plano(), opciones).estado.planosDespacho.PV001;
  assert.deepEqual([p.versionCamion, p.historial.length, p.historial[1].cambios], [2, 2,
    [{ item: "181192", descripcion: "TOMATE", um: "KL", antes: 60.25, ahora: 55.25 }]]);
  assert.equal(p.payload.Movimientos[0].CANTIDAD, "55.25");
});

test("un plano viejo (en tránsito, 252844) se genera de nuevo; uno ya enviado no se regenera y si cambia el despacho lo dice", () => {
  const e1 = aplicarPlanoDespacho(cerrar(estado(), "PV001"), plano(), opciones).estado;
  const viejo = structuredClone(e1);
  viejo.planosDespacho.PV001.conector = "252844";
  assert.equal(resumenPlanos(viejo)[0].estado, "plano_desactualizado");
  assert.throws(() => prepararEnvioDespacho(viejo, "PV001", { usuario: "a@test" }), /formato anterior/);
  const enviado = structuredClone(e1);
  Object.assign(enviado.planosDespacho.PV001, { estado: "enviado", docto: "CTI-00001900" });
  assert.equal(resumenPlanos(enviado)[0].estado, "en_plano");
  assert.throws(() => prepararEnvioDespacho(enviado, "PV001", { usuario: "a@test" }), /ya está en SIESA \(CTI-00001900\)/);
  enviado.despachos.push({ id: id(9), item: "181192", bodega: "PV001", cantidad: -5 });
  const e2 = cerrar(enviado, "PV001");
  assert.equal(resumenPlanos(e2)[0].estado, "siesa_desactualizado");
  assert.throws(() => aplicarPlanoDespacho(e2, plano({ bodegas: ["PV001"] }), opciones), /ya se envió a SIESA.*corrija la diferencia en SIESA/);
  assert.throws(() => aplicarPlanoDespacho(e2, plano(), opciones), /No hay camiones cerrados pendientes/);
});

test("envío: «enviando» antes de SIESA, choca si ya hay uno en curso; el resultado se cierra y «sin enviar» no pisa un incierto", () => {
  const e1 = aplicarPlanoDespacho(cerrar(estado(), "PV001"), plano(), opciones).estado;
  const ahora = new Date("2026-11-24T13:00:00Z");
  assert.throws(() => prepararEnvioDespacho(e1, "00401", { usuario: "a@test", ahora }), /Genere primero el plano/);
  const prep = prepararEnvioDespacho(e1, "PV001", { usuario: "a@test", ahora });
  assert.deepEqual([prep.plano.estado, prep.plano.intentos, prep.evento.antes.payload], ["enviando", 1, undefined]);
  assert.throws(() => prepararEnvioDespacho(prep.estado, "PV001", { usuario: "b@test", ahora }), /se está enviando/);
  // Colgado más de 10 minutos: se puede reintentar.
  assert.doesNotThrow(() => prepararEnvioDespacho(prep.estado, "PV001", { usuario: "b@test", ahora: new Date("2026-11-24T13:11:00Z") }));

  const ok = cerrarEnvioDespacho(prep.estado, "PV001", { estado: "enviado", docto: "CTI-00001901", estadoSiesa: "aprobada" }, { ahora });
  assert.deepEqual([ok.plano.estado, ok.plano.docto, ok.plano.estadoSiesa, ok.plano.enviandoDesde], ["enviado", "CTI-00001901", "aprobada", undefined]);
  assert.match(ok.evento.motivo, /Despacho de Copacabana enviado a SIESA: CTI-00001901\.$/);
  assert.equal(cerrarEnvioDespacho(ok.estado, "PV001", { estado: "enviado" }), null);

  const fuera = cerrarEnvioDespacho(prep.estado, "PV001", { estado: "sin_enviar", porFuera: ["CTI-00001800"], detalle: "por fuera" });
  assert.deepEqual([fuera.plano.estado, fuera.plano.porFuera], ["fallido", ["CTI-00001800"]]);
  const inc = structuredClone(prep.estado);
  inc.planosDespacho.PV001.estadoPrevio = "incierto";
  assert.equal(cerrarEnvioDespacho(inc, "PV001", { estado: "sin_enviar", detalle: "sin consulta" }).plano.estado, "incierto");
});
