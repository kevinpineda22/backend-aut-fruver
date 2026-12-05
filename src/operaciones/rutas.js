import express from "express";
import { isDeepStrictEqual } from "node:util";
import { ErrorPublico, respuestaError } from "../http.js";
import { enviosEntre } from "../envios/servicio.js";
import { aplicarEnvios } from "../envios/reglas.js";
import { calcularSugerido, consultarCatalogoFruver } from "../pedidos/servicio.js";
import { aplicarCierreCamion, resumenCamiones } from "./camiones.js";
import { aplicarPlanoDespacho, resumenPlanos } from "./planoDespacho.js";
import { aplicarReciboTienda, auditoriaRecibosTienda, vistaTienda } from "./reciboTienda.js";
import { aplicarRechazoRecibo } from "./rechazoRecibo.js";
import { aplicarProductoOportunidad } from "./oportunidad.js";
import { consultarSeguimiento, leerRango } from "./seguimientoSiesa.js";
import { aplicarConteo, buscarConteoAnterior, reabrirConteo, revisarDiaAbierto, usarConteo } from "./cierreDia.js";
import { contactoPedidoDe, contactosDeFicha, leerNit } from "../proveedores/reglas.js";
import { crearVerificadorNit, nitsDeSiesa } from "./nitSiesa.js";
import { crearHistorialProveedores } from "./historialProveedores.js";
import { alertasEstado, anularEntradaSiesa, aplicarAccion, aplicarCompras, aplicarDespachoProducto, aplicarDespachos, aplicarEntradaSiesa, aplicarNovedadesRecibo, aplicarReciboCiego, baseDeCompra, facturasProveedores, leerAccion, leerEntrega, productoProveedor, referenciaItem, reporteDespacho, vistaRecibo } from "./reglas.js";

/* Qué sección puede registrar cada acción. Auditoría (Viviana) solo corrige
   COSTOS: un `ajuste` (cantidades) nunca le corresponde, aunque lo intente. */
const permisos = { abrir: ["compra"], pedidos: ["compra"], producto_oportunidad: ["compra"], compra: ["compra"], compras: ["compra"], costo: ["compra", "auditoria"],
  recibo: ["recibo"], recibo_ciego: ["recibo"], recibo_novedades: ["recibo"], recibo_rechazo: ["recibo"], despacho: ["despacho"], despachos: ["despacho"], despacho_producto: ["despacho"], cierre_camion: ["despacho"],
  entrada_siesa: ["auditoria"], entrada_siesa_anular: ["auditoria"], entrada_siesa_enviar: ["auditoria"],
  // Cierre del día: módulo propio (reunión 2026-11-25) para quien cuenta en el CEDI; Auditoría lo sigue viendo.
  conteo_cedi: ["auditoria", "cierre"], conteo_cedi_reabrir: ["auditoria", "cierre"],
  plano_despacho: ["auditoria"], despacho_siesa_enviar: ["auditoria"], recibo_tienda: ["tienda"] };
export const seccionesDeAccion = (a) => a.tipo === "ajuste"
  ? [({ compras: "compra", recibos: "recibo", despachos: "despacho" })[a.coleccion]] : permisos[a.tipo] || [];
const tabla = "fruver_operaciones";

export function rutasOperaciones({ supabase, pool, inventario, calcular = calcularSugerido, leerEnvios = enviosEntre,
  catalogo = consultarCatalogoFruver, proveedoresSiesa = null, flujoEntrada = null, flujoDespacho = null, historialProveedores = null }) {
  const router = express.Router();
  const verificarNits = crearVerificadorNit(proveedoresSiesa);
  const historial = historialProveedores || (pool ? crearHistorialProveedores({ pool }) : null);
  // El catálogo sale de la réplica (varios segundos): una copia por instancia, 30 min (como Novedades).
  let catalogoGuardado = null;
  const catalogoFruver = async () => {
    if (catalogoGuardado && Date.now() - catalogoGuardado.en < 30 * 60_000) return catalogoGuardado.items;
    const items = await catalogo({ pool });
    catalogoGuardado = { items, en: Date.now() };
    return items;
  };
  const manejar = (accion) => async (req, res) => {
    try { await accion(req, res); }
    catch (error) {
      const conflictos = ["OPERACION_CAMBIO", "SOLICITUD_REUTILIZADA"];
      const publico = conflictos.some((c) => error.message?.includes(c))
        ? new ErrorPublico("La operación cambió o el identificador fue reutilizado. Recargue antes de continuar.", 409) : error;
      respuestaError(res, publico, "No fue posible consultar o guardar la operación Fruver.");
    }
  };
  // El prefijo se monta por sección, con permiso enforce; el tipo también se valida.
  router.get("/", manejar(async (req, res) => {
    const entrega = leerEntrega(req.query.entrega);
    const filas = await supabase.select(tabla, { select: "*", fecha_entrega: `eq.${entrega}` });
    const operacion = filas[0] || null;
    if (req.fruverSeccion === "recibo") {
      return res.json({ ok: true, data: operacion ? { version: operacion.version, estado: vistaRecibo(operacion.estado),
        diaCerrado: !!operacion.estado.cierreDia?.cerrado } : null });
    }
    // Quien cuenta el CEDI escribe lo que ve: solo su conteo, nunca costos ni un "teórico".
    if (req.fruverSeccion === "cierre") {
      return res.json({ ok: true, data: operacion ? { version: operacion.version, estado: { cierreDia: operacion.estado.cierreDia || null } } : null });
    }
    // La sede cuenta a ciegas: nunca el estado completo (trae costos y lo despachado).
    if (req.fruverSeccion === "tienda") {
      const bodega = req.query.bodega == null ? null : String(req.query.bodega).trim();
      if (bodega !== null && (!bodega || bodega.length > 100)) throw new ErrorPublico("Seleccione una sede válida.", 400);
      return res.json({ ok: true, data: operacion ? { version: operacion.version, ...vistaTienda(operacion.estado, bodega) } : null });
    }
    res.json({ ok: true, data: operacion ? { ...operacion, alertas: alertasEstado(operacion.estado),
      ...(["despacho", "auditoria"].includes(req.fruverSeccion) && { reporteDespacho: reporteDespacho(operacion.estado),
        camiones: resumenCamiones(operacion.estado), planos: resumenPlanos(operacion.estado) }),
      ...(req.fruverSeccion === "auditoria" && { facturas: facturasProveedores(operacion.estado), recibosTienda: auditoriaRecibosTienda(operacion.estado),
        envioEntrada: flujoEntrada?.modo() || "apagado", envioDespacho: flujoDespacho?.modo() || "apagado" }) } : null });
  }));
  // Productos de fruver para el conteo del CEDI (cualquiera puede haber quedado, no solo los pedidos hoy)
  // y para la compra sin pedido de Compra (reunión 2026-12-04).
  router.get("/catalogo", manejar(async (req, res) => {
    if (!["auditoria", "cierre", "compra"].includes(req.fruverSeccion)) throw new ErrorPublico("No tiene permiso para consultar el catálogo.", 403);
    res.json({ ok: true, data: { items: await catalogoFruver() } });
  }));
  // Proveedor sugerido: a quién le compra el CEDI cada producto. Si la réplica falla, Compra sigue sin sugerencias.
  router.get("/historial-proveedores", manejar(async (req, res) => {
    if (req.fruverSeccion !== "compra") throw new ErrorPublico("No tiene permiso para consultar el historial de compras.", 403);
    if (!historial) return res.json({ ok: true, data: { porItem: {}, aviso: "El historial de compras no está configurado." } });
    try {
      res.json({ ok: true, data: await historial() });
    } catch (error) {
      console.error("[compra] no se pudo leer el historial de proveedores:", error.message);
      res.json({ ok: true, data: { porItem: {}, aviso: "No se pudo consultar a quién se le ha comprado cada producto. Elija el proveedor a mano." } });
    }
  }));
  router.get("/proveedores", manejar(async (req, res) => {
    if (req.fruverSeccion !== "compra") throw new ErrorPublico("No tiene permiso para consultar portafolios.", 403);
    const item = req.query.item == null ? null : String(req.query.item).trim();
    if (item !== null && (!item || item.length > 100)) throw new ErrorPublico("Seleccione un producto válido.", 400);
    // Se usa el contrato del directorio existente, sin depender de su tabla privada.
    const proveedores = [];
    const siesa = await nitsDeSiesa(proveedoresSiesa);
    for (let pagina = 1; ; pagina += 1) {
      const lista = await supabase.rpc("fruver_listar_proveedores", { p_buscar: "", p_pagina: pagina });
      if (!Array.isArray(lista?.proveedores) || !Number.isFinite(lista.total) || !lista.porPagina) {
        throw new ErrorPublico("El directorio de proveedores devolvió una respuesta inválida.", 502);
      }
      for (let i = 0; i < lista.proveedores.length; i += 8) {
        const fichas = await Promise.all(lista.proveedores.slice(i, i + 8)
          .map((p) => supabase.rpc("fruver_ficha_proveedor", { p_nit: p.nit })));
        for (const ficha of fichas) {
          if (!ficha?.datos || !Array.isArray(ficha.productos)) throw new ErrorPublico("El portafolio de un proveedor no se pudo consultar.", 502);
          if (item === null ? ficha.productos.length > 0 : productoProveedor(ficha, item)) {
          const pedido = contactoPedidoDe(contactosDeFicha(ficha));
          proveedores.push({ nit: ficha.datos.nit, nombre: ficha.datos.nombre_comercial || ficha.datos.razon_social,
            // A quién mandarle la imagen del pedido por WhatsApp (contacto de pedidos del módulo Proveedores).
            contactoPedido: pedido ? { nombre: pedido.nombre_contacto, telefono: pedido.telefono } : null,
            // null = no se pudo preguntar a SIESA; el front solo excluye los false.
            enSiesa: siesa ? siesa.has(String(ficha.datos.nit).trim()) : null,
            productos: ficha.productos.map((p) => ({
              referencia: p.referencia_producto, descripcion: p.descripcion_producto, um: p.unidad_medida,
            })) });
          }
        }
      }
      if (pagina * lista.porPagina >= lista.total) break;
      if (!lista.proveedores.length) throw new ErrorPublico("El directorio cambió durante la consulta. Intente de nuevo.", 409);
    }
    res.json({ ok: true, data: proveedores });
  }));
  router.post("/", manejar(async (req, res) => {
    const entrega = leerEntrega(req.body?.entrega);
    const accion = leerAccion(req.body);
    if (!seccionesDeAccion(accion).includes(req.fruverSeccion)) {
      throw new ErrorPublico(req.fruverSeccion === "auditoria" && accion.tipo === "ajuste"
        ? "Auditoría puede corregir costos, no cantidades. Las cantidades las ajusta Compra, Recibo o Despacho." : "No tiene permiso para esta acción.", 403);
    }
    if (!req.usuario?.email) throw new ErrorPublico("Inicie sesión para registrar operaciones.", 401);
    const solicitud = { ...accion, entrega };
    // Reintentar una respuesta perdida no vuelve a sumar cantidades.
    const previos = await supabase.select("fruver_operacion_eventos", {
      select: "solicitud,evento", id: `eq.${accion.solicitud}`,
    });
    if (previos.length) {
      const mismas = isDeepStrictEqual(solicitud, previos[0].solicitud);
      if (!mismas) throw new ErrorPublico("El identificador ya corresponde a otra solicitud.", 409);
      if (accion.tipo === "recibo_ciego" && !Array.isArray(previos[0].evento?.resumen)) {
        throw new ErrorPublico("El recibo está guardado, pero no se pudo recuperar su resumen. Consulte Seguimiento.", 409);
      }
      if (["despachos", "despacho_producto"].includes(accion.tipo) && !Array.isArray(previos[0].evento?.reporteDespacho)) {
        throw new ErrorPublico("El despacho está guardado, pero no se pudo recuperar su reporte. Consulte Seguimiento.", 409);
      }
      return res.json({ ok: true, data: { guardado: true, repetido: true,
        ...(accion.tipo === "recibo_ciego" && { resumen: previos[0].evento.resumen }),
        ...(["despachos", "despacho_producto"].includes(accion.tipo) && { reporteDespacho: previos[0].evento.reporteDespacho, siesaEstado: "pendiente_conector" }) } });
    }
    const filas = await supabase.select(tabla, { select: "*", fecha_entrega: `eq.${entrega}` });
    const actual = filas[0];
    if ((actual?.version || 0) !== accion.version) throw new ErrorPublico("Otra persona registró cambios. Recargue antes de continuar.", 409);
    revisarDiaAbierto(actual?.estado, accion);
    if (accion.tipo === "entrada_siesa_enviar") {
      if (!actual) throw new ErrorPublico("Todavía no hay operación para esta entrega.", 409);
      if (!flujoEntrada) throw new ErrorPublico("El envío a SIESA no está configurado en este servidor.", 503);
      const data = await flujoEntrada.enviar({ entrega, actual, accion, usuario: req.usuario.email, usuarioId: req.usuario.userId || null });
      return res.status(201).json({ ok: true, data });
    }
    if (accion.tipo === "despacho_siesa_enviar") {
      if (!actual) throw new ErrorPublico("Todavía no hay operación para esta entrega.", 409);
      if (!flujoDespacho) throw new ErrorPublico("El envío a SIESA no está configurado en este servidor.", 503);
      const data = await flujoDespacho.enviar({ entrega, actual, accion, usuario: req.usuario.email, usuarioId: req.usuario.userId || null });
      return res.status(201).json({ ok: true, data });
    }
    let estado;
    let evento;
    if (["abrir", "pedidos"].includes(accion.tipo)) {
      if (accion.tipo === "abrir" && actual) throw new ErrorPublico("La operación ya está abierta.", 409);
      if (accion.tipo === "pedidos" && !actual) throw new ErrorPublico("Abra primero la operación.", 409);
      const envios = await leerEnvios({ supabase, desde: entrega, hasta: entrega });
      if (!envios.length) throw new ErrorPublico("Ninguna sede ha enviado pedido para esta fecha.", 400);
      const datos = await calcular({ pool, inventario, entrega, dias: 1 });
      const base = baseDeCompra(aplicarEnvios(datos, envios));
      if (!base.items.length) throw new ErrorPublico("No hay productos comprables en los pedidos enviados.", 400);
      const conteo = await buscarConteoAnterior(supabase, entrega);
      const origenAntes = actual?.estado.base.inventarioOrigen;
      if (actual) {
        for (const p of base.items) {
          const anterior = actual.estado.base.items.find((i) => i.item === p.item);
          if (anterior) {
            // Era compra sin pedido y ahora una sede lo pidió: las sedes a las que ya se despachó siguen en el reparto.
            if (anterior.oportunidad) for (const b of Object.keys(anterior.sedes)) if (!Object.hasOwn(p.sedes, b)) p.sedes[b] = 0;
            p.acopioDisponible = anterior.acopioDisponible;
            if (Object.hasOwn(anterior, "acopioSiesa")) p.acopioSiesa = anterior.acopioSiesa;
            p.comprar = p.acopioDisponible == null ? null : Math.max(0, p.pedidoTiendas - p.acopioDisponible);
          }
        }
        for (const p of actual.estado.base.items) if (!base.items.some((i) => i.item === p.item)) base.items.push(p);
        base.inventarioEn = actual.estado.base.inventarioEn;
        if (origenAntes) base.inventarioOrigen = origenAntes;
      }
      // El conteo físico del cierre anterior manda sobre SIESA; si se cerró después de abrir, se adopta al recargar.
      if (conteo) usarConteo(base, conteo);
      else base.inventarioOrigen ||= { tipo: "siesa", consultadoEn: base.inventarioEn };
      const conteoNuevo = conteo && !(origenAntes?.tipo === "conteo" && origenAntes.entrega === conteo.entrega
        && origenAntes.cerradoEn === conteo.cerradoEn);
      estado = actual ? { ...actual.estado, base } : { base, compras: [], recibos: [], despachos: [] };
      evento = { antes: actual?.estado.base || null, despues: base, alertas: alertasEstado(estado),
        motivo: conteoNuevo ? `${actual ? "Actualización de pedidos" : "Apertura"} con el conteo físico del CEDI del cierre de la entrega ${conteo.entrega}`
          : actual ? "Actualización de pedidos; se conserva el inventario inicial" : "Apertura con pedidos e inventario del acopio según SIESA" };
    } else if (accion.tipo === "compras") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      const nits = [...new Set(accion.lineas.map((l) => leerNit(l.nit)))];
      const proveedores = new Map();
      for (let i = 0; i < nits.length; i += 8) {
        const lote = nits.slice(i, i + 8);
        const fichas = await Promise.all(lote.map((nit) => supabase.rpc("fruver_ficha_proveedor", { p_nit: nit })));
        lote.forEach((nit, indice) => proveedores.set(nit, fichas[indice]));
      }
      await verificarNits(nits, new Map([...proveedores].map(([nit, f]) => [nit, f?.datos?.nombre_comercial || f?.datos?.razon_social])));
      ({ estado, evento } = aplicarCompras(actual.estado, accion.lineas, proveedores));
    } else if (accion.tipo === "despachos") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarDespachos(actual.estado, accion));
    } else if (accion.tipo === "cierre_camion") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarCierreCamion(actual.estado, accion, req.usuario.email));
      evento.alertas = alertasEstado(estado);
    } else if (accion.tipo === "recibo_tienda") {
      if (!actual) throw new ErrorPublico("Todavía no hay operación para esta entrega.", 409);
      ({ estado, evento } = aplicarReciboTienda(actual.estado, accion, req.usuario.email));
    } else if (accion.tipo === "plano_despacho") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarPlanoDespacho(actual.estado, accion, { entrega, usuario: req.usuario.email }));
    } else if (accion.tipo === "despacho_producto") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarDespachoProducto(actual.estado, accion));
    } else if (accion.tipo === "recibo_ciego") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarReciboCiego(actual.estado, accion.lineas, accion.nit, new Date(), req.usuario.email));
    } else if (accion.tipo === "producto_oportunidad") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      const producto = (await catalogoFruver()).find((p) => referenciaItem(p.item) === referenciaItem(accion.item));
      if (!producto) throw new ErrorPublico("El producto no está en el catálogo de Fruver.", 400);
      ({ estado, evento } = aplicarProductoOportunidad(actual.estado, accion, producto, req.usuario.email));
    } else if (accion.tipo === "recibo_rechazo") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarRechazoRecibo(actual.estado, accion, req.usuario.email));
    } else if (accion.tipo === "recibo_novedades") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarNovedadesRecibo(actual.estado, accion, req.usuario.email));
    } else if (accion.tipo === "entrada_siesa") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = aplicarEntradaSiesa(actual.estado, accion, { entrega, usuario: req.usuario.email }));
    } else if (["conteo_cedi", "conteo_cedi_reabrir"].includes(accion.tipo)) {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = accion.tipo === "conteo_cedi"
        ? aplicarConteo(actual.estado, accion, req.usuario.email) : reabrirConteo(actual.estado, accion, req.usuario.email));
      evento.alertas = alertasEstado(estado);
    } else if (accion.tipo === "entrada_siesa_anular") {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      ({ estado, evento } = anularEntradaSiesa(actual.estado, accion, req.usuario.email));
    } else {
      if (!actual) throw new ErrorPublico("Compras debe abrir la operación para esta entrega.", 409);
      const proveedor = accion.tipo === "compra"
        ? await supabase.rpc("fruver_ficha_proveedor", { p_nit: leerNit(accion.nit) }) : null;
      if (accion.tipo === "compra") {
        await verificarNits([leerNit(accion.nit)], new Map([[leerNit(accion.nit), proveedor?.datos?.nombre_comercial || proveedor?.datos?.razon_social]]));
      }
      ({ estado, evento } = aplicarAccion(actual.estado, accion, proveedor));
    }
    const data = await supabase.rpc("fruver_guardar_operacion", {
      p_entrega: entrega, p_version: accion.version, p_estado: estado,
      p_solicitud: solicitud, p_evento: { ...evento, tipo: accion.tipo, usuario: req.usuario.email, usuario_id: req.usuario.userId || null },
    });
    const resultado = req.fruverSeccion === "cierre" ? { guardado: true }
      : accion.tipo === "recibo_ciego" ? { guardado: true, resumen: evento.resumen }
      : ["despachos", "despacho_producto"].includes(accion.tipo) ? { guardado: true, reporteDespacho: evento.reporteDespacho, siesaEstado: "pendiente_conector" } : data;
    res.status(201).json({ ok: true, data: resultado });
  }));
  // Seguimiento SIESA: todas las entradas de un rango, con cada intento y lo que contestó SIESA. Solo Auditoría.
  router.get("/seguimiento-siesa", manejar(async (req, res) => {
    if (req.fruverSeccion !== "auditoria") throw new ErrorPublico("El seguimiento SIESA es de Auditoría.", 403);
    const rango = leerRango(req.query);
    res.json({ ok: true, data: { ...(await consultarSeguimiento(supabase, rango)), envioEntrada: flujoEntrada?.modo() || "apagado" } });
  }));
  router.get("/historial", manejar(async (req, res) => {
    if (["recibo", "tienda", "cierre"].includes(req.fruverSeccion)) throw new ErrorPublico("El historial completo se consulta en Seguimiento.", 403);
    const entrega = leerEntrega(req.query.entrega);
    const pagina = Number(req.query.pagina || 1);
    if (!Number.isSafeInteger(pagina) || pagina < 1 || pagina > 100000) throw new ErrorPublico("La página no es válida.", 400);
    const eventos = await supabase.select("fruver_operacion_eventos", {
      select: "id,fecha_entrega,version,creado_en,evento", fecha_entrega: `eq.${entrega}`,
      order: "version.desc", limit: 50, offset: (pagina - 1) * 50,
    });
    res.json({ ok: true, data: eventos });
  }));
  return router;
}
