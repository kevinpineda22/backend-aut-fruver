import express from "express";
import { ErrorPublico, respuestaError } from "../http.js";
import { armarDatos, fichaCompleta, leerCambios, leerListado, leerNit, listarProveedores } from "./reglas.js";
import { consultarCatalogoFruver } from "../pedidos/servicio.js";

/* Proveedores: SIESA manda (proveedores/siesa.js), Fruver agrega portafolio,
   contactos y ubicación (proveedores/reglas.js). Crear y borrar proveedores ya
   no existen acá: los administra Contabilidad en SIESA. */

const ERRORES = {
  PROVEEDOR_NO_EXISTE: [404, "El proveedor ya no existe."],
  PROVEEDOR_EXISTE: [409, "Otra persona acaba de registrar el portafolio de este proveedor. Cierre y vuelva a abrir la ficha."],
  PROVEEDOR_CAMBIO: [409, "Otra persona cambió esta ficha. Cierre y vuelva a abrirla antes de guardar."],
  PRODUCTO_INVALIDO: [400, "Hay productos que no pertenecen a este proveedor."],
  PORTAFOLIO_VACIO: [400, "El proveedor debe conservar al menos un producto."],
  CONTACTOS_INVALIDOS: [400, "Los contactos adicionales deben ser una lista."],
};
const SIN_UBICACION = "Falta crear la tabla de ubicaciones de proveedores (sql/006_proveedores_siesa.sql).";
const SOLO_SIESA = "Los proveedores los crea y modifica Contabilidad en SIESA. Aquí solo se agrega su portafolio, contactos y ubicación.";

/** La tabla de ubicaciones puede no existir todavía (SQL sin correr): eso no tumba la ficha. */
const tablaFaltante = (error) => error?.status === 404 || /fruver_proveedores_ubicacion|does not exist|schema cache/i.test(error?.message || "");

export function rutasProveedores({ supabase, pool, proveedoresSiesa, catalogo = consultarCatalogoFruver }) {
  const router = express.Router();
  const manejar = (mensaje, accion) => async (request, response) => {
    try {
      await accion(request, response);
    } catch (error) {
      const codigo = Object.keys(ERRORES).find((c) => error.message?.includes(c));
      const publico = codigo ? new ErrorPublico(ERRORES[codigo][1], ERRORES[codigo][0]) : error;
      return respuestaError(response, publico, mensaje);
    }
  };

  /** Todos los que tienen portafolio en Fruver (pocas decenas; la función pagina de a 30). */
  async function conPortafolio() {
    const filas = [];
    for (let pagina = 1; pagina <= 1000; pagina += 1) {
      const lista = await supabase.rpc("fruver_listar_proveedores", { p_buscar: "", p_pagina: pagina });
      if (!Array.isArray(lista?.proveedores) || !Number.isFinite(lista.total) || !lista.porPagina) {
        throw new ErrorPublico("El directorio de proveedores devolvió una respuesta inválida.", 502);
      }
      filas.push(...lista.proveedores);
      if (pagina * lista.porPagina >= lista.total || !lista.proveedores.length) break;
    }
    return filas;
  }

  async function leerUbicacion(nit) {
    try {
      const [fila] = await supabase.select("fruver_proveedores_ubicacion", { select: "direccion,local", nit: `eq.${nit}` });
      return { ubicacion: fila || null, aviso: null };
    } catch (error) {
      if (!tablaFaltante(error)) throw error;
      return { ubicacion: null, aviso: SIN_UBICACION };
    }
  }

  async function siesaDe(nit) {
    try {
      return await proveedoresSiesa.buscarNit(nit);
    } catch (error) {
      console.error("[proveedores] SIESA no respondió para la ficha:", error.message);
      return null;
    }
  }

  async function ficha(nit) {
    const [siesa, fruver, { ubicacion, aviso }] = await Promise.all([
      siesaDe(nit), supabase.rpc("fruver_ficha_proveedor", { p_nit: nit }), leerUbicacion(nit),
    ]);
    return { siesa, fruver: fruver || null, ubicacion, aviso };
  }

  router.get("/", manejar("No fue posible consultar los proveedores.", async (req, res) => {
    const { buscar, pagina, alcance } = leerListado(req.query);
    const [siesa, fruver] = await Promise.all([
      proveedoresSiesa.consultar().catch((error) => {
        console.error("[proveedores] SIESA no respondió para el listado:", error.message);
        return null;
      }),
      conPortafolio(),
    ]);
    res.json({ ok: true, data: {
      ...listarProveedores({ siesa: siesa?.proveedores || null, fruver, buscar, pagina, alcance }),
      alcance,
      siesa: siesa ? { disponible: true, consultadoEn: siesa.consultadoEn, desactualizado: siesa.desactualizado }
        : { disponible: false, consultadoEn: null, desactualizado: true },
    } });
  }));

  // «Actualizar desde SIESA»: para ver un proveedor que Contabilidad acaba de crear.
  router.post("/siesa/actualizar", manejar("No fue posible actualizar los proveedores de SIESA.", async (_req, res) => {
    const siesa = await proveedoresSiesa.consultar({ forzar: true });
    res.json({ ok: true, data: { consultadoEn: siesa.consultadoEn, desactualizado: siesa.desactualizado, total: siesa.proveedores.length } });
  }));

  router.get("/catalogo", manejar("No fue posible consultar el catálogo de Fruver.", async (_req, res) => {
    res.json({ ok: true, data: { items: await catalogo({ pool }) } });
  }));

  router.get("/:nit", manejar("No fue posible consultar el proveedor.", async (req, res) => {
    const nit = leerNit(req.params.nit);
    const { siesa, fruver, ubicacion, aviso } = await ficha(nit);
    if (!siesa?.proveedor && !fruver) {
      throw new ErrorPublico(siesa ? "Ese NIT no está registrado como proveedor en SIESA." : "No fue posible consultar SIESA. Intente de nuevo.", siesa ? 404 : 503);
    }
    res.json({ ok: true, data: {
      ...fichaCompleta({ nit, siesa: siesa?.proveedor, ficha: fruver, ubicacion }),
      siesaDisponible: Boolean(siesa), avisos: [aviso].filter(Boolean),
    } });
  }));

  router.put("/:nit", manejar("No fue posible guardar el proveedor.", async (req, res) => {
    const nit = leerNit(req.params.nit);
    const actual = await ficha(nit);
    if (!actual.siesa) throw new ErrorPublico("No fue posible confirmar el proveedor en SIESA. Intente de nuevo en unos minutos.", 503);
    if (!actual.siesa.proveedor) {
      throw new ErrorPublico("Este NIT no está registrado como proveedor en SIESA. Contabilidad debe crearlo allá antes de agregarle portafolio.", 409);
    }
    const cambios = leerCambios(req.body, Boolean(actual.fruver));
    if (cambios.productos.length) {
      await supabase.rpc("fruver_guardar_proveedor_con_contactos", {
        p_nit: nit, p_version: cambios.version, p_datos: armarDatos(actual.siesa.proveedor, actual.fruver, cambios.contacto),
        p_productos: cambios.productos, p_contactos: cambios.contactos,
      });
    }
    if (cambios.ubicacion) {
      try {
        await supabase.rpc("fruver_guardar_ubicacion_proveedor", {
          p_nit: nit, p_direccion: cambios.ubicacion.direccion, p_local: cambios.ubicacion.local, p_usuario: req.usuario?.email || null,
        });
      } catch (error) {
        if (!tablaFaltante(error)) throw error;
        throw new ErrorPublico(`${cambios.productos.length ? "El portafolio se guardó, pero la dirección no: " : ""}${SIN_UBICACION}`, 503);
      }
    }
    const guardada = await ficha(nit);
    res.json({ ok: true, data: {
      ...fichaCompleta({ nit, siesa: guardada.siesa?.proveedor, ficha: guardada.fruver, ubicacion: guardada.ubicacion }),
      siesaDisponible: Boolean(guardada.siesa), avisos: [guardada.aviso].filter(Boolean),
    } });
  }));

  // Crear y borrar proveedores es de SIESA. Se responde claro en vez de un 404 mudo.
  router.post("/", (_req, res) => res.status(405).json({ ok: false, error: SOLO_SIESA }));
  router.delete("/:nit", (_req, res) => res.status(405).json({ ok: false, error: SOLO_SIESA }));
  return router;
}
