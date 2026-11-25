import { test } from "node:test";
import assert from "node:assert/strict";
import { CONECTOR_ENTRADA, armarEntradaAlmacen, leerFactura } from "../src/siesa/entradaAlmacen.js";
import {
  alertasEstado, anularEntradaSiesa, aplicarAccion, aplicarEntradaSiesa, aplicarNovedadesRecibo, aplicarReciboCiego,
  facturasProveedores, leerAccion,
} from "../src/operaciones/reglas.js";
import { seccionesDeAccion } from "../src/operaciones/rutas.js";

/* Entrada de almacén (conector 263231), en modo prueba: Viviana aprueba en
   Auditoría y el sistema arma el JSON del conector sin mandarlo. */

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const estado = () => ({
  base: {
    sedes: [{ codigo: "001", nombre: "Plaza" }],
    items: [
      { item: "181192", descripcion: "TOMATE", um: "KL", comprar: 140, pedidoTiendas: 140, sedes: { "001": 140 }, acopioDisponible: 0 },
      { item: "5058", descripcion: "LIMON", um: "UND", comprar: 116, pedidoTiendas: 116, sedes: { "001": 116 }, acopioDisponible: 0 },
    ],
  },
  compras: [
    { id: id(1), item: "181192", nit: "900", proveedor: "Agro A", cantidad: 140, costo: 4200 },
    { id: id(2), item: "5058", nit: "900", proveedor: "Agro A", cantidad: 116, costo: 2000 },
  ],
  recibos: [],
  despachos: [],
});
const recibir = (e, lineas) => aplicarReciboCiego(e, lineas.map(([item, cantidad], i) => ({ solicitud: id(200 + i), item, cantidad })), "900").estado;
const aprobar = (factura = "FE 36661", n = 400) => leerAccion({ solicitud: id(n), version: 1, tipo: "entrada_siesa", nit: "900", factura });
const ctx = { entrega: "2026-11-24", usuario: "viviana@test" };

test("arma el JSON con los nombres EXACTOS del conector, incluido «Camtidad»", () => {
  const p = armarEntradaAlmacen({ nit: "900", proveedor: "Agro A", factura: " FE  36661 ", fecha: "2026-11-24",
    lineas: [{ item: "181192", um: "kl", cantidad: 139, valor: 583800 }, { item: "5058", um: "UND", cantidad: 0, valor: 0 }] });
  assert.deepEqual(p.Documentos, [{ Id_tipo_docto: "CEA", Consecutivo_documento: "1", Fecha_AAAAMMDD: "20261124",
    TerceroNIT: "900", Notas_doc: "Agro A", sucursal: "001", Documento_referencia: "FE 36661" }]);
  assert.deepEqual(p.Movimientos, [{ Id_tipo_docto: "CEA", Nro_documento: "1", Nro_registro: "1", Bodega: "PV009",
    CO_movimiento: "009", Unidad_medida: "KL", Camtidad: "139", Valor_bruto: "583800", ITEM: "181192", Unidad_negocio: "002" }]);
  assert.equal(CONECTOR_ENTRADA.id, "263231");
});

test("el número de registro es 1, 2, 3… y no la cantidad (el Excel viejo ponía la cantidad truncada)", () => {
  const p = armarEntradaAlmacen({ nit: "900", proveedor: "A", factura: "F1", fecha: "2026-11-24", lineas: [
    { item: "1", um: "KL", cantidad: 12.5, valor: 1000.12345 }, { item: "2", um: "KL", cantidad: 12.75, valor: 1 }] });
  assert.deepEqual(p.Movimientos.map((m) => [m.Nro_registro, m.Camtidad, m.Valor_bruto]), [["1", "12.5", "1000.1235"], ["2", "12.75", "1"]]);
});

test("rechaza lo que SIESA rechazaría", () => {
  const base = { nit: "900", proveedor: "A", factura: "F1", fecha: "2026-11-24", lineas: [{ item: "1", um: "KL", cantidad: 1, valor: 1 }] };
  assert.throws(() => leerFactura("FE-1234567890"), /12 caracteres/);
  assert.throws(() => leerFactura("  "), /número de la factura/);
  assert.throws(() => armarEntradaAlmacen({ ...base, nit: "900.123-4" }), /NIT/);
  assert.throws(() => armarEntradaAlmacen({ ...base, lineas: [] }), /recibidos/);
  assert.throws(() => armarEntradaAlmacen({ ...base, lineas: [{ item: "A-1", um: "KL", cantidad: 1, valor: 1 }] }), /código SIESA/);
  assert.throws(() => armarEntradaAlmacen({ ...base, lineas: [{ item: "1", um: null, cantidad: 1, valor: 1 }] }), /unidad/);
  assert.throws(() => armarEntradaAlmacen({ ...base, lineas: [{ item: "1", um: "KL", cantidad: 1, valor: null }] }), /costo/);
});

test("solo Auditoría aprueba o anula la entrada", () => {
  assert.deepEqual(seccionesDeAccion({ tipo: "entrada_siesa" }), ["auditoria"]);
  assert.deepEqual(seccionesDeAccion({ tipo: "entrada_siesa_anular" }), ["auditoria"]);
  assert.throws(() => leerAccion({ solicitud: id(1), version: 1, tipo: "entrada_siesa_anular", nit: "900" }), /anula/);
});

test("va lo RECIBIDO al costo de la factura, y queda en modo prueba sin enviarse", () => {
  const e = recibir(estado(), [["181192", 139], ["5058", 116]]);
  const conMotivo = aplicarNovedadesRecibo(e, leerAccion({ solicitud: id(300), version: 1, tipo: "recibo_novedades", nit: "900",
    lineas: [{ item: "181192", motivo: "Diferencia de peso o de empaque" }] }), "recibo@test").estado;
  const { estado: nuevo, evento } = aplicarEntradaSiesa(conMotivo, aprobar(), ctx);
  const [entrada] = nuevo.entradasSiesa;
  assert.equal(entrada.estado, "prueba");
  assert.equal(entrada.aprobadaPor, "viviana@test");
  assert.deepEqual(entrada.payload.Movimientos.map((m) => [m.ITEM, m.Camtidad, m.Valor_bruto]),
    [["181192", "139", "583800"], ["5058", "116", "232000"]]);
  assert.match(evento.motivo, /aprobada.*Todavía no se envió a SIESA/);
  assert.equal(facturasProveedores(nuevo)[0].entrada.factura, "FE 36661");
});

test("no aprueba con costos pendientes ni con diferencias sin motivo", () => {
  const sinCosto = recibir(estado(), [["181192", 140], ["5058", 116]]);
  sinCosto.compras[1].costo = null;
  assert.throws(() => aplicarEntradaSiesa(sinCosto, aprobar(), ctx), /Faltan 1 costos/);
  const sinMotivo = recibir(estado(), [["181192", 139], ["5058", 116]]);
  assert.throws(() => aplicarEntradaSiesa(sinMotivo, aprobar(), ctx), /sin motivo/);
});

test("no aprueba dos veces el mismo proveedor ni repite factura; anular libera", () => {
  const e = recibir(estado(), [["181192", 140], ["5058", 116]]);
  const aprobado = aplicarEntradaSiesa(e, aprobar(), ctx).estado;
  assert.throws(() => aplicarEntradaSiesa(aprobado, aprobar("FE 2", 401), ctx), /ya está aprobada/);
  const anular = leerAccion({ solicitud: id(402), version: 2, tipo: "entrada_siesa_anular", nit: "900", motivo: "Factura mal digitada" });
  const anulado = anularEntradaSiesa(aprobado, anular, "viviana@test").estado;
  assert.equal(anulado.entradasSiesa[0].estado, "anulada");
  assert.equal(facturasProveedores(anulado)[0].entrada, null);
  assert.equal(aplicarEntradaSiesa(anulado, aprobar("FE 36662", 403), ctx).estado.entradasSiesa.length, 2);
  assert.throws(() => anularEntradaSiesa(anulado, anular, "x"), /no tiene una entrada aprobada/);
});

test("si después de aprobar cambia un costo, la entrada queda desactualizada y se avisa", () => {
  const e = recibir(estado(), [["181192", 140], ["5058", 116]]);
  const aprobado = aplicarEntradaSiesa(e, aprobar(), ctx).estado;
  assert.equal(alertasEstado(aprobado).some((a) => a.codigo === "ENTRADA_DESACTUALIZADA"), false);
  const cambiado = aplicarAccion(aprobado, leerAccion({ solicitud: id(500), version: 2, tipo: "costo", coleccion: "compras",
    objetivoId: id(1), costo: 4300, motivo: "Factura dice 4.300" })).estado;
  assert.deepEqual(alertasEstado(cambiado).filter((a) => a.codigo === "ENTRADA_DESACTUALIZADA")
    .map((a) => [a.nit, a.factura]), [["900", "FE 36661"]]);
  assert.equal(facturasProveedores(cambiado)[0].entradaDesactualizada, true);
});
