import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { agruparProveedores, crearClienteProveedoresSiesa } from "../src/proveedores/siesa.js";
import { armarDatos, contactoPedidoDe, contactosDeFicha, fichaCompleta, leerCambios, leerListado, listarProveedores } from "../src/proveedores/reglas.js";
import { rutasProveedores } from "../src/proveedores/rutas.js";

const fila = (nit, razon, sucursal = "001", cia = 1, desc = "PRINCIPAL") =>
  ({ NitTercero: nit, RazonSocial: razon, Sucursal: sucursal, IdCia: cia, DescSucursal: desc, TipoTercero: "PROVEEDOR" });

test("agrupa por NIT: gana el nombre de la compañía 1 y junta las sucursales", () => {
  const proveedores = agruparProveedores([
    fila("900", "COPA ZONA 2 RAMA", "001", 2),
    fila("900", "ZONA 2 DISTRIBUCIONES SAS", "001", 1),
    fila("900", "ZONA 2 DISTRIBUCIONES SAS", "002", 1, "BODEGA"),
    fila(" 1041 ", "HOYOS GIRALDO WILMER"),
    fila("", "SIN NIT"),
  ]);
  assert.deepEqual(proveedores.map((p) => p.nit), ["1041", "900"]);
  const zona = proveedores.find((p) => p.nit === "900");
  assert.equal(zona.razon_social, "ZONA 2 DISTRIBUCIONES SAS");
  assert.deepEqual(zona.sucursales, [{ sucursal: "001", descripcion: "PRINCIPAL" }, { sucursal: "002", descripcion: "BODEGA" }]);
});

const env = { CONNEKTA_BASE_URL: "https://siesa.test/api", CONNI_KEY: "k", CONNI_TOKEN: "t" };
const connekta = (paginas, contador = { n: 0 }) => async (url) => {
  contador.n += 1;
  const numero = Number(/numPag%3D(\d+)/.exec(url)[1]);
  return { ok: true, status: 200, json: async () => ({ codigo: 0, detalle: { "total_páginas": paginas.length, Datos: paginas[numero - 1] } }) };
};

test("lee todas las páginas de SIESA y reusa la copia hasta que vence", async () => {
  const contador = { n: 0 };
  let reloj = 0;
  const cliente = crearClienteProveedoresSiesa({ env, ahora: () => reloj,
    fetchImpl: connekta([[fila("1", "A")], [fila("2", "B")]], contador) });
  const primera = await cliente.consultar();
  assert.equal(primera.proveedores.length, 2);
  assert.equal(contador.n, 2);
  reloj = 60 * 60_000;
  await cliente.consultar();
  assert.equal(contador.n, 2, "dentro de las 12 h no vuelve a SIESA");
  await cliente.consultar({ forzar: true });
  assert.equal(contador.n, 4, "Actualizar sí vuelve");
});

test("un NIT que la copia no conoce vuelve a SIESA una vez (proveedor recién creado)", async () => {
  let paginas = [[fila("1", "A")]];
  let reloj = 0;
  const cliente = crearClienteProveedoresSiesa({ env, ahora: () => reloj, fetchImpl: (url) => connekta(paginas)(url) });
  await cliente.consultar();
  paginas = [[fila("1", "A"), fila("2", "NUEVO")]];
  reloj = 2 * 60_000;
  const { proveedor } = await cliente.buscarNit("2");
  assert.equal(proveedor.razon_social, "NUEVO");
});

test("si SIESA falla, usa la copia y lo dice; sin copia, error claro", async () => {
  let falla = false;
  let reloj = 0;
  const cliente = crearClienteProveedoresSiesa({ env, ahora: () => reloj,
    fetchImpl: async (url) => { if (falla) throw new Error("caído"); return connekta([[fila("1", "A")]])(url); } });
  await cliente.consultar();
  falla = true;
  reloj = 13 * 60 * 60_000;
  const datos = await cliente.consultar();
  assert.equal(datos.desactualizado, true);
  assert.equal(datos.proveedores.length, 1);
  const vacio = crearClienteProveedoresSiesa({ env, fetchImpl: async () => { throw new Error("caído"); } });
  await assert.rejects(() => vacio.consultar(), /No fue posible consultar los proveedores de SIESA/);
});

test("el guardado ignora razón social y nombre comercial que mande el front", () => {
  const cambios = leerCambios({
    version: "a".repeat(32),
    datos: { razon_social: "INVENTADO", nombre_comercial: "INVENTADO" },
    contacto: { nombre_contacto: "Ana", telefono: "300" },
    productos: [{ id: 5, referencia_producto: "10", descripcion_producto: "PAPA" }],
  }, true);
  const datos = armarDatos({ nit: "900", razon_social: "ZONA 2 SAS" },
    { datos: { nombre_comercial: "Zona vieja", tipo_proveedor: "campesino" } }, cambios.contacto);
  assert.equal(datos.razon_social, "ZONA 2 SAS");
  assert.equal(datos.nombre_comercial, "ZONA 2 SAS");
  assert.equal(datos.tipo_proveedor, "campesino", "lo heredado no se pierde");
  assert.equal(datos.nombre_contacto, "Ana");
});

test("reglas del guardado", () => {
  const producto = { referencia_producto: "10", descripcion_producto: "PAPA" };
  const contacto = { nombre_contacto: "Ana", telefono: "300" };
  assert.throws(() => leerCambios({ productos: [], contacto }, true), /al menos un producto/);
  assert.throws(() => leerCambios({ productos: [producto] }, false), /contacto principal/);
  assert.throws(() => leerCambios({ productos: [producto], contacto }, true), /Recargue la ficha/);
  assert.throws(() => leerCambios({ productos: [producto, { ...producto }], contacto }, false), /repetido/);
  assert.throws(() => leerCambios({ productos: [], contactos: [{ telefono: "1" }], ubicacion: { direccion: "x" } }, false), /al menos un producto/);
  // Sin portafolio todavía: se puede anotar solo la dirección.
  const solo = leerCambios({ ubicacion: { direccion: " Plaza Minorista ", local: "L-12" } }, false);
  assert.deepEqual(solo.ubicacion, { direccion: "Plaza Minorista", local: "L-12" });
  assert.equal(solo.productos.length, 0);
  assert.equal(leerCambios({ productos: [producto], contacto }, false).version, null);
});

test("listado: por defecto los que tienen portafolio, con el nombre de SIESA y aviso de los que no están", () => {
  const siesa = agruparProveedores([fila("900", "ZONA 2 SAS"), fila("800", "AGRO ÁLVAREZ"), fila("700", "OTRO")]);
  const fruver = [
    { nit: "900", razon_social: "zona vieja", productos: 3, nombre_contacto: "Ana" },
    { nit: "1111", razon_social: "PRUEBA", productos: 1 },
  ];
  const conPortafolio = listarProveedores({ siesa, fruver });
  assert.deepEqual(conPortafolio.proveedores.map((p) => [p.nit, p.razon_social, p.enSiesa, p.productos]),
    [["1111", "PRUEBA", false, 1], ["900", "ZONA 2 SAS", true, 3]]);
  const todos = listarProveedores({ siesa, fruver, alcance: "siesa", buscar: "alvarez" });
  assert.deepEqual(todos.proveedores.map((p) => p.nit), ["800"], "busca sin tildes");
  assert.equal(listarProveedores({ siesa: null, fruver }).proveedores[0].enSiesa, null, "SIESA caído: no se afirma nada");
  assert.throws(() => leerListado({ alcance: "otro" }), /alcance/);
});

test("la ficha separa lo de SIESA de lo que agrega Fruver", () => {
  const f = fichaCompleta({
    nit: "900",
    siesa: { nit: "900", razon_social: "ZONA 2 SAS", sucursales: [] },
    ficha: { version: "v", datos: { nombre_contacto: "Ana", telefono: "300", nombre_comercial: "Zona vieja" },
      productos: [{ id: 1, contactos: [{ telefono: "1" }] }, { id: 2, contactos: [{ telefono: "1" }] }] },
    ubicacion: { direccion: "Plaza", local: null },
  });
  assert.equal(f.enSiesa, true);
  assert.deepEqual(f.contacto, { nombre_contacto: "Ana", telefono: "300" });
  assert.deepEqual(f.contactos, [{ telefono: "1" }], "contactos repetidos por producto salen una vez");
  assert.equal(f.nombreAnterior, "Zona vieja");
  assert.deepEqual(f.ubicacion, { direccion: "Plaza", local: "" });
});

/* --- Rutas, con Supabase y SIESA de mentira ---------------------------------- */

function servidor({ fichas = {}, siesaNits = ["900"], ubicacionFalta = false } = {}) {
  const llamadas = [];
  const supabase = {
    rpc: async (nombre, args) => {
      llamadas.push([nombre, args]);
      if (nombre === "fruver_ficha_proveedor") return fichas[args.p_nit] || null;
      if (nombre === "fruver_listar_proveedores") {
        const lista = Object.values(fichas).map((f) => ({ nit: f.nit, razon_social: f.datos.razon_social, productos: f.productos.length }));
        return { proveedores: lista, total: lista.length, pagina: 1, porPagina: 30 };
      }
      if (nombre === "fruver_guardar_proveedor_con_contactos") {
        fichas[args.p_nit] = { nit: args.p_nit, version: "b".repeat(32), datos: args.p_datos, productos: args.p_productos };
        return fichas[args.p_nit];
      }
      if (nombre === "fruver_guardar_ubicacion_proveedor") {
        if (ubicacionFalta) throw Object.assign(new Error("Could not find the function in the schema cache"), { status: 404 });
        return {};
      }
      throw new Error(`rpc inesperada ${nombre}`);
    },
    select: async () => { if (ubicacionFalta) throw Object.assign(new Error("relation does not exist"), { status: 404 }); return []; },
  };
  const proveedoresSiesa = {
    consultar: async () => ({ proveedores: siesaNits.map((n) => ({ nit: n, razon_social: `SIESA ${n}`, sucursales: [] })), consultadoEn: "2026-11-23T10:00:00Z", desactualizado: false }),
    buscarNit: async (nit) => ({ proveedor: siesaNits.includes(nit) ? { nit, razon_social: `SIESA ${nit}`, sucursales: [] } : null }),
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.usuario = { email: "adolfo@test" }; next(); });
  app.use("/p", rutasProveedores({ supabase, pool: null, proveedoresSiesa, catalogo: async () => [] }));
  return new Promise((resolve) => {
    const s = app.listen(0, () => resolve({ url: `http://127.0.0.1:${s.address().port}/p`, cerrar: () => s.close(), llamadas }));
  });
}
const pedir = async (url, method = "GET", body) => {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, cuerpo: await r.json() };
};

test("no se crean ni borran proveedores desde Fruver", async () => {
  const s = await servidor();
  try {
    assert.equal((await pedir(s.url, "POST", {})).status, 405);
    const borrar = await pedir(`${s.url}/900`, "DELETE", {});
    assert.equal(borrar.status, 405);
    assert.match(borrar.cuerpo.error, /Contabilidad en SIESA/);
  } finally { s.cerrar(); }
});

test("agregar portafolio a un proveedor de SIESA lo guarda con su nombre de SIESA", async () => {
  const s = await servidor();
  try {
    const r = await pedir(`${s.url}/900`, "PUT", {
      contacto: { nombre_contacto: "Ana", telefono: "300" }, contactos: [{ nombre_contacto: "Luis", telefono: "301" }],
      productos: [{ referencia_producto: "10", descripcion_producto: "PAPA" }], ubicacion: { direccion: "Plaza", local: "" },
    });
    assert.equal(r.status, 200, JSON.stringify(r.cuerpo));
    const [, args] = s.llamadas.find(([n]) => n === "fruver_guardar_proveedor_con_contactos");
    assert.equal(args.p_version, null);
    assert.equal(args.p_datos.razon_social, "SIESA 900");
    const [, ubic] = s.llamadas.find(([n]) => n === "fruver_guardar_ubicacion_proveedor");
    assert.deepEqual([ubic.p_direccion, ubic.p_local, ubic.p_usuario], ["Plaza", null, "adolfo@test"]);
  } finally { s.cerrar(); }
});

test("un NIT que no es proveedor en SIESA no se puede guardar", async () => {
  const s = await servidor({ siesaNits: [] });
  try {
    const r = await pedir(`${s.url}/123`, "PUT", { contacto: { nombre_contacto: "A", telefono: "1" },
      productos: [{ referencia_producto: "10", descripcion_producto: "PAPA" }] });
    assert.equal(r.status, 409);
    assert.match(r.cuerpo.error, /Contabilidad debe crearlo/);
    assert.equal(s.llamadas.some(([n]) => n.startsWith("fruver_guardar")), false);
  } finally { s.cerrar(); }
});

test("sin la tabla de ubicaciones la ficha abre igual y avisa", async () => {
  const fichas = { 900: { nit: "900", version: "a".repeat(32), datos: { razon_social: "x", nombre_contacto: "A", telefono: "1" }, productos: [{ id: 1 }] } };
  const s = await servidor({ fichas, ubicacionFalta: true });
  try {
    const r = await pedir(`${s.url}/900`);
    assert.equal(r.status, 200);
    assert.match(r.cuerpo.data.avisos[0], /006_proveedores_siesa/);
    const listado = await pedir(`${s.url}?alcance=siesa`);
    assert.equal(listado.cuerpo.data.total, 1);
  } finally { s.cerrar(); }
});

test("contacto para pedidos: uno solo, con nombre y teléfono, en la misma lista de contactos (reunión 2026-11-25)", () => {
  const base = { productos: [{ referencia_producto: "10", descripcion_producto: "PAPA" }], contacto: { nombre_contacto: "Ana", telefono: "300" } };
  const pedido = { tipo: "pedido", nombre_contacto: "Luis", telefono: "311" };
  const cambios = leerCambios({ ...base, contactos: [pedido, { nombre_contacto: "Otro", telefono: "1" }] }, false);
  assert.deepEqual(contactoPedidoDe(cambios.contactos), pedido);
  assert.equal(contactoPedidoDe(contactosDeFicha({ productos: [{ contactos: cambios.contactos }, { contactos: cambios.contactos }] })).telefono, "311");
  assert.throws(() => leerCambios({ ...base, contactos: [pedido, { ...pedido }] }, false), /un solo contacto para pedidos/);
  assert.throws(() => leerCambios({ ...base, contactos: [{ ...pedido, telefono: "" }] }, false), /contacto para pedidos/);
  assert.throws(() => leerCambios({ ...base, contactos: [{ tipo: "jefe", nombre_contacto: "X", telefono: "1" }] }, false), /tipo/);
});
