import { test } from "node:test";
import assert from "node:assert/strict";
import { CONECTOR_ENTRADA, armarEntradaAlmacen, leerFactura, referenciaGenerica, valorEnPesos } from "../src/siesa/entradaAlmacen.js";
import {
  alertasEstado, anularEntradaSiesa, aplicarAccion, aplicarEntradaSiesa, aplicarNovedadesRecibo, aplicarReciboCiego,
  facturasProveedores, leerAccion, prepararEnvioEntrada, repartirRecibido,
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
  assert.deepEqual(p.Movimientos.map((m) => [m.Nro_registro, m.Camtidad, m.Valor_bruto]), [["1", "12.5", "1000"], ["2", "12.75", "1"]]);
});

test("el valor bruto va en pesos enteros: SIESA rechaza más decimales que los de la moneda (primer envío real, 2026-11-25)", () => {
  const p = armarEntradaAlmacen({ nit: "900", proveedor: "A", factura: "F1", fecha: "2026-11-24", lineas: [
    { item: "5098", um: "KL", cantidad: 80, valor: 379274.611 }] });
  assert.equal(p.Movimientos[0].Valor_bruto, "379275");
  assert.deepEqual(valorEnPesos({ Documentos: [], Movimientos: [{ ITEM: "5098", Valor_bruto: "379274.611" }] }).Movimientos[0].Valor_bruto, "379275");
});

test("rechaza lo que SIESA rechazaría", () => {
  const base = { nit: "900", proveedor: "A", factura: "F1", fecha: "2026-11-24", lineas: [{ item: "1", um: "KL", cantidad: 1, valor: 1 }] };
  assert.throws(() => leerFactura("FE-1234567890"), /12 caracteres/);
  assert.throws(() => leerFactura("  "), /número de la factura/);
  assert.throws(() => armarEntradaAlmacen({ ...base, nit: "900.123-4" }), /NIT/);
  assert.throws(() => armarEntradaAlmacen({ ...base, nit: "900123-4" }), /NIT/);
  assert.throws(() => armarEntradaAlmacen({ ...base, nit: "PVARIOS FRUVER" }), /NIT/);
  // El vendedor genérico (plaza, campesinos) entra con su tercero tal cual (CEA 368363, 2026-12-04).
  assert.equal(armarEntradaAlmacen({ ...base, nit: "PVARIOS-FRUVER", vendedor: "Wilson Mejia" }).Documentos[0].TerceroNIT, "PVARIOS-FRUVER");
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
  assert.throws(() => aplicarEntradaSiesa(aprobado, aprobar("FE 2", 401), ctx), /ya está en una entrada aprobada \(factura FE 36661\)/);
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

/* Contabilidad y Auditoría, 2026-11-27: cada compra entra con su costo («son cuentas diferentes»), y un
   proveedor puede traer varias facturas el mismo día: cada una es una entrada aparte. */
const conSegundaCompra = () => {
  const e = estado();
  e.compras.push({ id: id(3), item: "181192", nit: "900", proveedor: "Agro A", cantidad: 60, costo: 4500 });
  return e;
};
const motivoTomate = (e) => aplicarNovedadesRecibo(e, leerAccion({ solicitud: id(301), version: 1, tipo: "recibo_novedades", nit: "900",
  lineas: [{ item: "181192", motivo: "Faltante del proveedor" }] }), "recibo@test").estado;
const movimientos = (e, i = 0) => e.entradasSiesa[i].payload.Movimientos.map((m) => [m.ITEM, m.Camtidad, m.Valor_bruto]);
const aprobarCompras = (factura, compras, n) => leerAccion({ solicitud: id(n), version: 1, tipo: "entrada_siesa", nit: "900", factura, compras });

test("lo recibido se reparte en el orden en que se compró; lo de más queda en la última compra", () => {
  const compras = [{ id: "a", cantidad: 140 }, { id: "b", cantidad: 60 }];
  assert.deepEqual(repartirRecibido(compras, 180).map((c) => c.recibido), [140, 40]);
  assert.deepEqual(repartirRecibido(compras, 100).map((c) => c.recibido), [100, 0]);
  assert.deepEqual(repartirRecibido(compras, 230).map((c) => c.recibido), [140, 90]);
  assert.deepEqual(repartirRecibido(compras, 0).map((c) => c.recibido), [0, 0]);
});

test("dos compras del mismo producto a costos distintos: cada una en su renglón con su costo", () => {
  const { estado: nuevo } = aplicarEntradaSiesa(motivoTomate(recibir(conSegundaCompra(), [["181192", 180], ["5058", 116]])), aprobar(), ctx);
  assert.deepEqual(movimientos(nuevo), [["181192", "140", "588000"], ["181192", "40", "180000"], ["5058", "116", "232000"]]);
  assert.deepEqual(nuevo.entradasSiesa[0].compras, [id(1), id(3), id(2)]);
  const [f] = facturasProveedores(nuevo);
  assert.deepEqual([f.entradaDesactualizada, f.pendientes.length, f.valorRecibido], [false, 0, 1000000]);
});

test("dos compras al mismo costo van en un solo renglón", () => {
  const e = conSegundaCompra();
  e.compras[2].costo = 4200;
  const { estado: nuevo } = aplicarEntradaSiesa(motivoTomate(recibir(e, [["181192", 180], ["5058", 116]])), aprobar(), ctx);
  assert.deepEqual(movimientos(nuevo), [["181192", "180", "756000"], ["5058", "116", "232000"]]);
});

test("varias facturas del mismo proveedor el mismo día: cada una con sus compras; se envían y se anulan por separado", () => {
  const e = motivoTomate(recibir(conSegundaCompra(), [["181192", 180], ["5058", 116]]));
  const primera = aplicarEntradaSiesa(e, aprobarCompras("FE 1", [id(1), id(2)], 410), ctx).estado;
  let [f] = facturasProveedores(primera);
  assert.deepEqual(f.pendientes.map((c) => [c.id, c.recibido, c.valorRecibido]), [[id(3), 40, 180000]]);
  assert.throws(() => aplicarEntradaSiesa(primera, aprobarCompras("FE 2", [id(1)], 411), ctx), /ya está en otra entrada/);
  assert.throws(() => aplicarEntradaSiesa(primera, aprobarCompras("FE 1", [id(3)], 411), ctx), /ya se usó/);
  const segunda = aplicarEntradaSiesa(primera, aprobarCompras("FE 2", [id(3)], 411), ctx).estado;
  assert.deepEqual(movimientos(segunda, 1), [["181192", "40", "180000"]]);
  [f] = facturasProveedores(segunda);
  assert.deepEqual(f.entradas.map((x) => [x.factura, x.payload.Movimientos.length, x.desactualizada]), [["FE 1", 2, false], ["FE 2", 1, false]]);
  assert.deepEqual(f.pendientes, []);
  // Con dos entradas hay que decir cuál.
  assert.throws(() => prepararEnvioEntrada(segunda, "900", { usuario: "v" }), /varias entradas/);
  assert.equal(prepararEnvioEntrada(segunda, { nit: "900", entrada: id(411) }, { usuario: "v" }).entrada.factura, "FE 2");
  const anulada = anularEntradaSiesa(segunda, leerAccion({ solicitud: id(412), version: 3, tipo: "entrada_siesa_anular", nit: "900",
    entrada: id(410), motivo: "Era otra factura" }), "v").estado;
  [f] = facturasProveedores(anulada);
  assert.deepEqual(f.entradas.map((x) => x.factura), ["FE 2"]);
  assert.deepEqual(f.pendientes.map((c) => c.id), [id(1), id(2)]);
});

test("las compras de la factura y la entrada se validan al leer la acción", () => {
  const base = { solicitud: id(1), version: 1, tipo: "entrada_siesa", nit: "900", factura: "F1" };
  assert.throws(() => leerAccion({ ...base, compras: [] }), /Elija las compras/);
  assert.throws(() => leerAccion({ ...base, compras: [id(1), id(1)] }), /repetidas/);
  assert.throws(() => leerAccion({ ...base, tipo: "entrada_siesa_enviar", entrada: "x" }), /no es válida/);
  assert.deepEqual(leerAccion({ ...base, compras: [id(1)] }).compras, [id(1)]);
});

test("una entrada aprobada antes del cambio (sin lista de compras, a costo promedio) cubre todo el proveedor y no queda desactualizada", () => {
  const e = motivoTomate(recibir(conSegundaCompra(), [["181192", 180], ["5058", 116]]));
  // (140 × 4.200 + 60 × 4.500) / 200 = 4.290 el kilo × 180 recibidos
  e.entradasSiesa = [{ id: id(420), nit: "900", proveedor: "Agro A", factura: "FE V", estado: "prueba",
    payload: { Movimientos: [{ ITEM: "181192", Camtidad: "180", Valor_bruto: "772200" }, { ITEM: "5058", Camtidad: "116", Valor_bruto: "232000" }] } }];
  const [f] = facturasProveedores(e);
  assert.deepEqual([f.pendientes.length, f.entradaDesactualizada, f.entradas.length], [0, false, 1]);
  assert.equal(prepararEnvioEntrada(e, "900", { usuario: "v" }).entrada.estado, "enviando");
});

test("un producto en $0 (bonificación) entra en $0: no se bloquea (Contabilidad, 2026-11-27)", () => {
  const e = recibir(estado(), [["181192", 140], ["5058", 116]]);
  e.compras[1].costo = 0;
  const { estado: nuevo } = aplicarEntradaSiesa(e, aprobar(), ctx);
  assert.deepEqual(movimientos(nuevo), [["181192", "140", "588000"], ["5058", "116", "0"]]);
});

/* PVARIOS (plaza, fincas): DSE con el vendedor real en las notas y referencia del sistema (2026-12-04). */
test("PVARIOS arma una DSE con el vendedor en las notas; sin vendedor no arma", () => {
  const base = { nit: "PVARIOS-FRUVER", proveedor: "PVARIOS FRUVER", factura: "FV261204-01", fecha: "2026-12-04",
    lineas: [{ item: "181192", um: "KL", cantidad: 10, valor: 42000 }] };
  const p = armarEntradaAlmacen({ ...base, vendedor: "  Wilson   Mejia " });
  assert.equal(p.Documentos[0].Id_tipo_docto, "DSE");
  assert.equal(p.Movimientos[0].Id_tipo_docto, "DSE");
  assert.equal(p.Documentos[0].Notas_doc, "Wilson Mejia");
  assert.equal(p.Documentos[0].Documento_referencia, "FV261204-01");
  // Bodega, C.O. y unidad de negocio, iguales a la CEA («todo igual»).
  assert.deepEqual([p.Movimientos[0].Bodega, p.Movimientos[0].CO_movimiento, p.Movimientos[0].Unidad_negocio], ["PV009", "009", "002"]);
  assert.throws(() => armarEntradaAlmacen(base), /vendedor/);
  // Un proveedor con factura sigue por CEA y con su nombre en las notas.
  assert.equal(armarEntradaAlmacen({ ...base, nit: "900", vendedor: "X" }).Documentos[0].Notas_doc, "PVARIOS FRUVER");
  assert.equal(armarEntradaAlmacen({ ...base, nit: "900" }).Documentos[0].Id_tipo_docto, "CEA");
});

test("referencia de la DSE: FV + fecha + consecutivo del día, siempre de 12 o menos", () => {
  assert.equal(referenciaGenerica("2026-12-04"), "FV261204-01");
  assert.equal(referenciaGenerica("2026-12-04", ["FV261204-01", "fv261204-07", "FE 1", "FV261203-09", null]), "FV261204-08");
  assert.ok(referenciaGenerica("2026-12-04", Array.from({ length: 150 }, (_, i) => `FV261204-${i + 1}`)).length <= 12);
});

test("aprobar a PVARIOS: pide el vendedor en vez de la factura y numera una DSE por vendedor", () => {
  const pv = "PVARIOS-FRUVER";
  const e0 = { ...estado(), compras: [
    { id: id(11), item: "181192", nit: pv, proveedor: "PVARIOS FRUVER", cantidad: 140, costo: 4200 },
    { id: id(12), item: "5058", nit: pv, proveedor: "PVARIOS FRUVER", cantidad: 116, costo: 2000 },
  ] };
  const e = aplicarReciboCiego(e0, [["181192", 140], ["5058", 116]].map(([item, cantidad], i) => ({ solicitud: id(210 + i), item, cantidad })), pv).estado;
  const accion = (n, vendedor, compras) => leerAccion({ solicitud: id(n), version: 1, tipo: "entrada_siesa", nit: pv, vendedor, compras });
  assert.throws(() => accion(500, "  ", [id(11)]), /vendedor/);
  const uno = aplicarEntradaSiesa(e, accion(501, "Wilson Mejia", [id(11)]), ctx);
  const [a] = uno.estado.entradasSiesa;
  assert.deepEqual([a.factura, a.tipoDocto, a.vendedor], ["FV261124-01", "DSE", "Wilson Mejia"]);
  assert.equal(a.payload.Documentos[0].Notas_doc, "Wilson Mejia");
  assert.match(uno.evento.motivo, /documento soporte FV261124-01 \(vendedor Wilson Mejia\)/);
  const dos = aplicarEntradaSiesa(uno.estado, accion(502, "Finca La Esperanza", [id(12)]), ctx);
  assert.deepEqual(dos.estado.entradasSiesa.map((x) => x.factura), ["FV261124-01", "FV261124-02"]);
  // Un proveedor normal sigue pidiendo factura.
  assert.throws(() => leerAccion({ solicitud: id(503), version: 1, tipo: "entrada_siesa", nit: "900", vendedor: "X" }), /factura/);
});
