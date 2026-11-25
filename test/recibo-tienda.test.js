import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarCierreCamion } from "../src/operaciones/camiones.js";
import { revisarDiaAbierto } from "../src/operaciones/cierreDia.js";
import { aplicarReciboTienda, auditoriaRecibosTienda, vistaTienda } from "../src/operaciones/reciboTienda.js";
import { leerAccion } from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";
import { RUTAS } from "../app.js";

/* Recibo en tienda a ciegas (como «Recibir mercancía del CEDI» de Tomás). */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = () => ({
  base: { sedes: [{ codigo: "PV001", nombre: "Copacabana" }, { codigo: "00401", nombre: "Llano" }, { codigo: "00601", nombre: "Vegas" }],
    items: [{ item: "181192", descripcion: "TOMATE", um: "KL", pedidoTiendas: 100, sedes: { PV001: 60, "00401": 40 } },
      { item: "5058", descripcion: "LIMON", um: "UND", pedidoTiendas: 20, sedes: { PV001: 20 } },
      { item: "777", descripcion: "PAPA", um: "KL", pedidoTiendas: 10, sedes: { "00401": 10 } }] },
  compras: [{ item: "181192", cantidad: 100, costo: 2000 }, { item: "5058", cantidad: 20, costo: null }], recibos: [],
  despachos: [{ id: id(1), item: "181192", bodega: "PV001", cantidad: 60 }, { id: id(2), item: "5058", bodega: "PV001", cantidad: 20 },
    { id: id(3), item: "181192", bodega: "00401", cantidad: 40 }, { id: id(4), item: "777", bodega: "00401", cantidad: 10 }],
});
const recibo = (extra) => leerAccion({ solicitud: id(70), version: 1, tipo: "recibo_tienda", bodega: "PV001", obs: "", ...extra });
const ahora = new Date("2026-11-24T14:00:00Z");
const aplicar = (e, extra) => aplicarReciboTienda(e, recibo(extra), "lider@test", ahora).estado;

test("solo la sección tienda, que cuelga del permiso del líder (Sugerido); valida el conteo; no es acción física", () => {
  assert.deepEqual(seccionesDeAccion({ tipo: "recibo_tienda" }), ["tienda"]);
  assert.ok(RUTAS.tienda.startsWith(`${RUTAS.sugerido}/`));
  assert.throws(() => recibo({ paso: "otro" }), /paso/);
  assert.throws(() => recibo({ paso: "verificar", lineas: [{ item: "1", cantidad: -1 }] }), /no negativos/);
  assert.throws(() => recibo({ paso: "verificar", lineas: [{ item: "1", cantidad: 1 }, { item: "1", cantidad: 2 }] }), /repetido/);
  assert.doesNotThrow(() => revisarDiaAbierto({ cierreDia: { cerrado: true } }, recibo({ paso: "todo" })));
});

test("a ciegas: la vista da los productos pero NO las cantidades hasta verificar", () => {
  const e = estado();
  const { sedes, vista } = vistaTienda(e, "PV001");
  assert.deepEqual(sedes.map((s) => [s.codigo, s.despachados]), [["PV001", 2], ["00401", 2], ["00601", 0]]);
  assert.deepEqual(vista.productos.map((p) => p.item), ["181192", "5058"]);
  assert.equal(vista.despachado, null);
  assert.equal(JSON.stringify(vista).includes("60"), false);
  assert.deepEqual(vista.otros.map((p) => p.item), ["777"]);
  assert.equal(vista.fuente, "despacho");
  const e2 = aplicar(e, { paso: "verificar", lineas: [{ item: "181192", cantidad: 55 }] });
  assert.deepEqual(vistaTienda(e2, "PV001").vista.despachado, { 181192: 60, 5058: 20 });
});

test("verificar llena con 0 lo no contado y guarda el conteo inicial; sin despacho no se recibe", () => {
  assert.throws(() => aplicarReciboTienda(estado(), recibo({ bodega: "00601", paso: "todo" }), "x", ahora), /Todavía no hay mercancía despachada para Vegas/);
  assert.throws(() => aplicarReciboTienda(estado(), recibo({ paso: "verificar", lineas: [{ item: "999", cantidad: 1 }] }), "x", ahora), /no está en la operación/);
  const r = aplicar(estado(), { paso: "verificar", lineas: [{ item: "181192", cantidad: 55 }] }).recibosTienda.PV001;
  assert.deepEqual([r.estado, r.items, r.conteoInicial], ["verificando", { 181192: 55, 5058: 0 }, { 181192: 55, 5058: 0 }]);
});

test("finalizar exige verificar antes y confirmar cada diferencia; guarda copia de lo despachado; después no se cambia", () => {
  assert.throws(() => aplicar(estado(), { paso: "finalizar", lineas: [] }), /Primero cuente a ciegas/);
  const e1 = aplicar(estado(), { paso: "verificar", lineas: [{ item: "181192", cantidad: 55 }, { item: "5058", cantidad: 2 }] });
  assert.throws(() => aplicar(e1, { paso: "finalizar", lineas: [{ item: "181192", cantidad: 55 }, { item: "5058", cantidad: 20 }] }),
    /confirme las diferencias.*TOMATE/);
  assert.throws(() => aplicar(e1, { paso: "todo" }), /Ya contó a ciegas/);
  const { estado: e2, evento } = aplicarReciboTienda(e1, recibo({ paso: "finalizar", lineas: [{ item: "181192", cantidad: 55 }, { item: "5058", cantidad: 20 }],
    confirmadas: ["181192"], obs: "Tomate golpeado" }), "lider@test", ahora);
  const r = e2.recibosTienda.PV001;
  assert.deepEqual([r.estado, r.modo, r.confirmadas, r.conteoInicial["5058"], r.obs], ["finalizado", "conteo", ["181192"], 2, "Tomate golpeado"]);
  assert.match(evento.motivo, /Copacabana envió el recibo con 1 diferencia/);
  e2.despachos.push({ id: id(9), item: "181192", bodega: "PV001", cantidad: 5 });
  assert.deepEqual(vistaTienda(e2, "PV001").vista.despachado, { 181192: 60, 5058: 20 });
  assert.throws(() => aplicar(e2, { paso: "todo" }), /ya se envió/);
});

test("«Todo llegó» confirma sin contar contra la copia del camión si está cerrado", () => {
  const cerrado = aplicarCierreCamion(estado(), leerAccion({ solicitud: id(50), version: 1, tipo: "cierre_camion", bodega: "PV001",
    camion: "NPR", placa: "abc123", conductor: "Pedro" }), "despacho@test", ahora).estado;
  cerrado.despachos.push({ id: id(9), item: "181192", bodega: "PV001", cantidad: 5 });
  const r = aplicar(cerrado, { paso: "todo" }).recibosTienda.PV001;
  assert.deepEqual([r.modo, r.fuente, r.items], ["confirmado", "camion", { 181192: 60, 5058: 20 }]);
  assert.equal(vistaTienda(cerrado, "PV001").vista.camion.placa, "ABC123");
});

test("auditoría: diferencias por tipo, corregido al ver lo despachado, cruces entre sedes y trocados, valor de faltantes", () => {
  let e = aplicar(estado(), { paso: "verificar", lineas: [{ item: "181192", cantidad: 50 }, { item: "5058", cantidad: 20 }] });
  e = aplicar(e, { paso: "finalizar", lineas: [{ item: "181192", cantidad: 55 }, { item: "5058", cantidad: 20 }], confirmadas: ["181192"] });
  e = aplicar(e, { bodega: "00401", paso: "verificar", lineas: [{ item: "181192", cantidad: 45 }, { item: "777", cantidad: 0 }, { item: "5058", cantidad: 3 }] });
  e = aplicar(e, { bodega: "00401", paso: "finalizar", lineas: [{ item: "181192", cantidad: 45 }, { item: "777", cantidad: 0 }, { item: "5058", cantidad: 3 }],
    confirmadas: ["181192", "777", "5058"] });
  const a = auditoriaRecibosTienda(e);
  const fila = (bodega, item) => a.filas.find((f) => f.bodega === bodega && f.item === item);
  assert.equal(fila("PV001", "181192").tipo, "faltante");
  assert.ok(fila("PV001", "181192").notas.includes("A ciegas contó 50; corrigió a 55 al ver lo despachado"));
  assert.ok(fila("PV001", "181192").notas.some((n) => n === "Posible cruce: sobró en Llano"));
  assert.equal(fila("00401", "777").tipo, "no_llego");
  assert.equal(fila("00401", "5058").tipo, "sin_despacho");
  assert.ok(fila("00401", "777").notas.includes("Posible trocado con: LIMON"));
  assert.equal(fila("PV001", "5058").tipo, "ok");
  assert.deepEqual([a.resumen.recibieron, a.resumen.total, a.resumen.conFaltante, a.resumen.valorFaltantes, a.resumen.faltantesSinCosto], [2, 2, 2, 10000, 1]);
  assert.deepEqual(a.sedes.map((s) => [s.sede, s.estado, s.diferencias]), [["Copacabana", "finalizado", 1], ["Llano", "finalizado", 3]]);
});
