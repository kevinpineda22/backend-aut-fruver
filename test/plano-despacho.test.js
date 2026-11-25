import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCierreCamion } from "../src/operaciones/camiones.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";
import { aplicarPlanoDespacho, resumenPlanos } from "../src/operaciones/planoDespacho.js";
import { leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";
import { armarDespachoTransito, consolidar, notaDespacho } from "../src/siesa/despachoTransito.js";

/* Plano de despacho a SIESA (conector 252844, en tránsito), modo prueba. */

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

test("arma salida CTS 65 desde PV009 y entrada CTE 66 a la sede, con los campos de Traslados", () => {
  const { salida, entrada } = armarDespachoTransito({ bodega: "PV001", sede: "Copacabana", fecha: "2026-11-24",
    lineas: [{ item: "181192", um: "KL", cantidad: 50.25 }, { item: "181192", um: "kl", cantidad: 10 }, { item: "5058", um: "UND", cantidad: 20 }] });
  assert.deepEqual(salida.Documentos[0], { "C.O DOCTO": "009", "TIPO DOCTO": "CTS", "FECHA_DOCUMENTO=8 (AAAAMMDD)": "20261124",
    NOTAS: "DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026 - Copacabana", BODEGA_SALIDA: "PV009", BODEGA_ENTRADA: "PV001",
    CLASE_DOCTO: "65", CO_BASE: "", TIPO_DOCTO: "", CONSECUTIVO: "" });
  assert.deepEqual(salida.Movimientos.map((m) => [m["NRO REGISTRO MOVIMIENTO"], m.ITEM, m.UNIDAD_MEDIDA, m.CANTIDAD, m.BODEGA_MOVIMIENTO, m.MOTIVO, m["C.O MOVIMIENTO"]]),
    [["1", "181192", "KL", "60.25", "PV009", "02", "009"], ["2", "5058", "UND", "20", "PV009", "02", "009"]]);
  const d = entrada.Documentos[0];
  assert.deepEqual([d["C.O DOCTO"], d["TIPO DOCTO"], d.CLASE_DOCTO, d.CO_BASE, d.TIPO_DOCTO, d.CONSECUTIVO], ["001", "CTE", "66", "009", "CTS", ""]);
  assert.deepEqual(entrada.Movimientos.map((m) => [m.BODEGA_MOVIMIENTO, m.MOTIVO, m["C.O_DOCUMENTO"]]), [["PV001", "01", "001"], ["PV001", "01", "001"]]);
});

test("rechaza UND con decimales, código SIESA inválido, sede sin C.O. y plano vacío", () => {
  assert.throws(() => consolidar([{ item: "5058", um: "UND", cantidad: 2.5, descripcion: "LIMON" }]), /UND con decimales.*LIMON \(2\.5\)/);
  assert.throws(() => consolidar([{ item: "A-12", um: "KL", cantidad: 1 }]), /código SIESA/);
  assert.throws(() => consolidar([{ item: "12", um: "", cantidad: 1 }]), /unidad de medida/);
  assert.throws(() => consolidar([{ item: "12", um: "KL", cantidad: 0 }]), /No hay productos/);
  assert.throws(() => armarDespachoTransito({ bodega: "XX", fecha: "2026-11-24", lineas: [{ item: "1", um: "KL", cantidad: 1 }] }), /centro de operación/);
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
  assert.deepEqual([p.estado, p.conector, p.versionCamion, p.generadoPor, p.historial[0].cambios], ["prueba", "252844", 1, "viviana@test", null]);
  assert.equal(p.payload.salida.Movimientos[0].CANTIDAD, "60.25");
  assert.equal(e2.planosDespacho["00401"], undefined);
  assert.match(evento.motivo, /no se envió a SIESA.*Copacabana \(2 productos\)/);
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
  assert.equal(p.payload.salida.Movimientos[0].CANTIDAD, "55.25");
});
