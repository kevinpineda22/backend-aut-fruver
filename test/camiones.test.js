import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCierreCamion, resumenCamiones } from "../src/operaciones/camiones.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";
import { aplicarAccion, alertasEstado, leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";

/* Cierre de camión por sede (como "Cierre y camiones" de la app de Tomás). */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = () => ({
  base: { sedes: [{ codigo: "001", nombre: "Plaza" }, { codigo: "002", nombre: "Llano" }],
    items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 100, sedes: { "001": 60, "002": 40 } },
      { item: "5058", descripcion: "LIMON", um: "UND", pedidoTiendas: 20, sedes: { "001": 20 } }] },
  compras: [], recibos: [],
  despachos: [{ id: id(1), item: "181192", bodega: "001", cantidad: 50 }, { id: id(2), item: "181192", bodega: "001", cantidad: 10 },
    { id: id(3), item: "5058", bodega: "001", cantidad: 20 }],
});
const camion = (extra = {}) => leerAccion({ solicitud: id(50), version: 1, tipo: "cierre_camion", bodega: "001",
  camion: " Camión  1 ", placa: "abc123", conductor: "Pedro", responsable: "", precinto: "004335", hora: "05:40", ...extra });
const ahora = new Date("2026-11-24T10:15:00Z");

test("valida el camión: placa en mayúscula, campos obligatorios y hora HH:MM; solo Despacho", () => {
  const a = camion();
  assert.deepEqual([a.camion, a.placa, a.hora], ["Camión 1", "ABC123", "05:40"]);
  assert.throws(() => camion({ placa: "  " }), /placa/);
  assert.throws(() => camion({ conductor: undefined }), /conductor/);
  assert.throws(() => camion({ hora: "5:40" }), /HH:MM/);
  assert.deepEqual(seccionesDeAccion({ tipo: "cierre_camion" }), ["despacho"]);
});

test("guarda la COPIA de lo despachado (sumando eventos), hora de Colombia si no se escribe, y el responsable por defecto", () => {
  const { estado: nuevo, evento } = aplicarCierreCamion(estado(), camion({ hora: "" }), "despacho@test", ahora);
  const c = nuevo.camiones["001"];
  assert.deepEqual(c.detalle.map((d) => [d.item, d.pedido, d.despachado]), [["181192", 60, 60], ["5058", 20, 20]]);
  assert.deepEqual([c.hora, c.responsable, c.historial.length, c.historial[0].cambios], ["05:15", "despacho@test", 1, null]);
  assert.match(evento.motivo, /Plaza sale en Camión 1 \(ABC123\) con 2 productos/);
});

test("sin nada despachado no se cierra", () => {
  assert.throws(() => aplicarCierreCamion(estado(), camion({ bodega: "002" }), "d", ahora), /no tiene productos despachados/);
  assert.throws(() => aplicarCierreCamion(estado(), camion({ bodega: "999" }), "d", ahora), /sede válida/);
});

test("si el despacho cambia después del cierre: alerta, y al actualizar el historial dice qué cambió", () => {
  const cerrado = aplicarCierreCamion(estado(), camion(), "d", ahora).estado;
  assert.equal(alertasEstado(cerrado).some((a) => a.codigo === "CAMION_DESACTUALIZADO"), false);
  assert.equal(resumenCamiones(cerrado).find((c) => c.bodega === "001").estado, "cerrado");
  const cambiado = aplicarAccion(cerrado, leerAccion({ solicitud: id(60), version: 2, tipo: "ajuste", coleccion: "despachos",
    objetivoId: id(3), cantidad: 15, motivo: "Llegaron 5 malos" })).estado;
  assert.deepEqual(alertasEstado(cambiado).filter((a) => a.codigo === "CAMION_DESACTUALIZADO"), [{ codigo: "CAMION_DESACTUALIZADO", bodega: "001", cambios: 1 }]);
  const resumen = resumenCamiones(cambiado).find((c) => c.bodega === "001");
  assert.equal(resumen.estado, "desactualizado");
  assert.deepEqual(resumen.cambios, [{ item: "5058", descripcion: "LIMON", um: "UND", antes: 20, ahora: 15 }]);
  const actualizado = aplicarCierreCamion(cambiado, camion({ placa: "XYZ987" }), "d2", new Date("2026-11-24T11:00:00Z")).estado.camiones["001"];
  assert.deepEqual(actualizado.historial.map((h) => [h.n, h.placa, h.cambios?.length ?? null]), [[1, "ABC123", null], [2, "XYZ987", 1]]);
  assert.equal(resumenCamiones({ ...cambiado, camiones: { "001": actualizado } }).find((c) => c.bodega === "001").estado, "cerrado");
});

test("resumen: Llano pidió pero no tiene despacho; el día cerrado bloquea cerrar camiones", () => {
  assert.deepEqual(resumenCamiones(estado()).map((c) => [c.bodega, c.estado, c.despachados]), [["001", "abierto", 2], ["002", "sin_despacho", 0]]);
  assert.throws(() => revisarDiaAbierto({ cierreDia: { cerrado: true } }, { tipo: "cierre_camion" }), /cerrado en el CEDI/);
});
