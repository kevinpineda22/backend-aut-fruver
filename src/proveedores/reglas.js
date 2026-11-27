/* =============================================================================
   Proveedores de Fruver: SIESA manda, Fruver agrega (2026-11-23)

   Quién es proveedor, su NIT, razón social y sucursales: SIESA. Contabilidad los
   crea allá; desde Fruver NO se crea ni se borra un proveedor.
   Lo que agrega el administrador del sistema, y nada más:
     - el portafolio (qué productos de fruver vende),
     - el contacto principal y los contactos/teléfonos adicionales,
     - la dirección o el local.

   Por eso el cuerpo de un guardado NO trae `datos`: el backend los arma con lo
   de SIESA (`armarDatos`). Un front viejo que mande razón social o nombre
   comercial no cambia nada.

   El portafolio y los contactos siguen en `proveedores_fruver`, con las mismas
   funciones de antes (Compra y Recibo las usan). La ubicación va aparte:
   sql/006_proveedores_siesa.sql.
   ============================================================================= */

import { ErrorPublico } from "../http.js";

export const POR_PAGINA = 30;
export const ALCANCES = ["fruver", "siesa"];

const CAMPOS_PRODUCTO = ["referencia_producto", "descripcion_producto", "descripcion_maestra_pedido",
  "descripcion_catalogo", "unidad_medida", "fecha_asignacion"];
const REQUERIDOS = new Set(["referencia_producto", "descripcion_producto", "nombre_contacto", "telefono"]);
/** Datos de la ficha anterior que no vienen de SIESA ni se editan, pero no se pierden al guardar. */
const DATOS_HEREDADOS = ["telefono_whatsapp", "tipo_proveedor", "fecha_registro_proveedor"];

function texto(valor, campo, maximo = 2000) {
  if (valor != null && typeof valor !== "string") throw new ErrorPublico(`El campo ${campo} debe ser texto.`, 400);
  const limpio = (valor || "").trim();
  if (REQUERIDOS.has(campo) && !limpio) throw new ErrorPublico(`Complete el campo ${campo}.`, 400);
  if (limpio.length > maximo) throw new ErrorPublico(`El campo ${campo} es demasiado largo.`, 400);
  if (campo.startsWith("fecha_") && limpio && (!/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(limpio) || Number.isNaN(Date.parse(limpio)))) {
    throw new ErrorPublico(`La fecha ${campo} no es válida; use formato ISO con zona horaria.`, 400);
  }
  return limpio || null;
}

export function leerNit(valor) {
  const nit = texto(valor, "nit");
  if (!nit || nit.length > 100 || /[/\\]/.test(nit) || [...nit].some((c) => c.charCodeAt(0) < 32)) {
    throw new ErrorPublico("El NIT no es válido.", 400);
  }
  return nit;
}

export function leerVersion(valor) {
  if (typeof valor !== "string" || !/^[a-f0-9]{32}$/.test(valor)) {
    throw new ErrorPublico("Recargue la ficha antes de modificar el proveedor.", 400);
  }
  return valor;
}

/* Contacto para PEDIDOS (reunión 2026-11-25): no siempre es el mismo al que se
   le pide que al que se contacta para lo demás. Va en la misma lista JSON de
   contactos, marcado con `tipo: "pedido"`: sin cambio de tabla. Uno solo. */
export const esContactoPedido = (c) => c != null && typeof c === "object" && c.tipo === "pedido";
export const contactoPedidoDe = (contactos) => (contactos || []).find(esContactoPedido) || null;

function leerContactos(contactos) {
  if (contactos == null) return [];
  if (!Array.isArray(contactos)) throw new ErrorPublico("Los contactos adicionales deben ser una lista.", 400);
  if (contactos.length > 50) throw new ErrorPublico("Puede registrar hasta 50 contactos adicionales.", 400);
  if (contactos.filter(esContactoPedido).length > 1) throw new ErrorPublico("Registre un solo contacto para pedidos.", 400);
  return contactos.map((contacto, indice) => {
    // Los contactos importados con otra forma se conservan tal cual (solo lectura en pantalla).
    if (contacto == null || typeof contacto !== "object" || Array.isArray(contacto)) return contacto;
    if (Object.hasOwn(contacto, "tipo") && contacto.tipo !== "pedido") {
      throw new ErrorPublico(`El tipo de contactos[${indice + 1}] no es válido.`, 400);
    }
    if (esContactoPedido(contacto) && (!String(contacto.nombre_contacto ?? "").trim() || !String(contacto.telefono ?? "").trim())) {
      throw new ErrorPublico("Registre el nombre y el teléfono del contacto para pedidos.", 400);
    }
    const limpio = { ...contacto };
    for (const campo of ["nombre_contacto", "nombre", "telefono", "nombre_comercial"]) {
      if (!Object.hasOwn(contacto, campo)) continue;
      const valor = contacto[campo];
      if (valor != null && typeof valor !== "string" && typeof valor !== "number") {
        throw new ErrorPublico(`El campo contactos[${indice + 1}].${campo} debe ser texto.`, 400);
      }
      limpio[campo] = texto(valor == null ? null : String(valor), `contactos[${indice + 1}].${campo}`);
    }
    return limpio;
  });
}

function leerProductos(productos, conFicha) {
  if (!Array.isArray(productos)) throw new ErrorPublico("El portafolio debe ser una lista de productos.", 400);
  if (productos.length > 1000) throw new ErrorPublico("El portafolio supera los 1000 productos.", 400);
  const ids = new Set();
  const referencias = new Set();
  return productos.map((p) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new ErrorPublico("El producto no es válido.", 400);
    const producto = Object.fromEntries(CAMPOS_PRODUCTO.map((c) => [c, texto(p[c], c)]));
    if (referencias.has(producto.referencia_producto)) throw new ErrorPublico(`El producto ${producto.referencia_producto} está repetido en el portafolio.`, 400);
    referencias.add(producto.referencia_producto);
    if (p.id != null) {
      const id = String(p.id);
      if (!/^[1-9]\d*$/.test(id) || ids.has(id) || !conFicha) throw new ErrorPublico("Hay un ID de producto inválido o repetido.", 400);
      ids.add(id);
      producto.id = id;
    }
    for (const campo of ["id_producto_maestra", "id_producto_catalogo"]) {
      const valor = p[campo];
      if (valor == null || valor === "") producto[campo] = null;
      else {
        const numero = Number(valor);
        if (!Number.isInteger(numero) || numero < 1 || numero > 2147483647) throw new ErrorPublico(`El campo ${campo} debe ser un entero positivo.`, 400);
        producto[campo] = numero;
      }
    }
    const observaciones = p.observaciones ?? [];
    if (!Array.isArray(observaciones) || observaciones.some((o) => typeof o !== "string" || o.length > 2000)) {
      throw new ErrorPublico("Las observaciones deben ser una lista de textos.", 400);
    }
    producto.observaciones = observaciones.map((o) => o.trim()).filter(Boolean);
    return producto;
  });
}

function leerUbicacion(ubicacion) {
  if (ubicacion == null) return null;
  if (typeof ubicacion !== "object" || Array.isArray(ubicacion)) throw new ErrorPublico("La ubicación no es válida.", 400);
  return { direccion: texto(ubicacion.direccion, "direccion", 500), local: texto(ubicacion.local, "local", 200) };
}

/**
 * Lo que el administrador puede cambiar de un proveedor.
 * @param {object}  body
 * @param {boolean} conFicha  el proveedor ya tiene portafolio en Fruver (exige `version`)
 * @returns {{ version, productos, contacto, contactos, ubicacion }}
 *   `productos` vacío = no tocar el portafolio (solo se guarda la ubicación).
 */
export function leerCambios(body, conFicha) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ErrorPublico("La solicitud no es válida.", 400);
  const productos = leerProductos(body.productos ?? [], conFicha);
  if (conFicha && !productos.length) throw new ErrorPublico("El proveedor debe conservar al menos un producto.", 400);
  const ubicacion = leerUbicacion(body.ubicacion);
  if (!productos.length) {
    if (!ubicacion) throw new ErrorPublico("No hay cambios para guardar.", 400);
    if (body.contacto?.nombre_contacto || body.contacto?.telefono || body.contactos?.length) {
      throw new ErrorPublico("Agregue al menos un producto al portafolio para guardar los contactos.", 400);
    }
    return { version: null, productos, contacto: null, contactos: [], ubicacion };
  }
  const contacto = body.contacto;
  if (!contacto || typeof contacto !== "object" || Array.isArray(contacto)) {
    throw new ErrorPublico("Registre el contacto principal del proveedor (nombre y teléfono).", 400);
  }
  return {
    version: conFicha ? leerVersion(body.version) : null,
    productos,
    contacto: { nombre_contacto: texto(contacto.nombre_contacto, "nombre_contacto"), telefono: texto(contacto.telefono, "telefono") },
    contactos: leerContactos(body.contactos),
    ubicacion,
  };
}

/** Los datos que van a proveedores_fruver: identidad de SIESA, contacto del administrador. */
export function armarDatos(siesa, fichaActual, contacto) {
  const anteriores = fichaActual?.datos || {};
  return {
    nit: siesa.nit,
    razon_social: siesa.razon_social,
    nombre_comercial: siesa.razon_social,
    nombre_contacto: contacto.nombre_contacto,
    telefono: contacto.telefono,
    ...Object.fromEntries(DATOS_HEREDADOS.map((c) => [c, anteriores[c] ?? null])),
  };
}

/** Contactos adicionales de una ficha (vienen repetidos en cada producto). */
export function contactosDeFicha(ficha) {
  const vistos = new Set();
  return (ficha?.productos || []).flatMap((p) => (Array.isArray(p.contactos) ? p.contactos : [])).filter((c) => {
    const clave = JSON.stringify(c);
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

/** Ficha para la pantalla: SIESA (solo lectura) + lo que agrega Fruver. */
export function fichaCompleta({ nit, siesa, ficha, ubicacion }) {
  return {
    nit,
    siesa: siesa || null,
    enSiesa: Boolean(siesa),
    version: ficha?.version || null,
    contacto: {
      nombre_contacto: ficha?.datos?.nombre_contacto || "",
      telefono: ficha?.datos?.telefono || "",
    },
    contactos: contactosDeFicha(ficha),
    productos: ficha?.productos || [],
    ubicacion: { direccion: ubicacion?.direccion || "", local: ubicacion?.local || "" },
    // Título de la ficha: misma prioridad que el listado (listarProveedores), para que no cambie al abrirla.
    nombre: siesa?.razon_social || ficha?.datos?.razon_social || ficha?.datos?.nombre_comercial || nit,
    // Nombre con el que se conocía en el directorio anterior, si difiere del de SIESA.
    nombreAnterior: ficha?.datos?.nombre_comercial && ficha.datos.nombre_comercial !== siesa?.razon_social
      ? ficha.datos.nombre_comercial : null,
  };
}

export function leerListado(query) {
  const pagina = Number(query.pagina || 1);
  if (!Number.isSafeInteger(pagina) || pagina < 1 || pagina > 100000) throw new ErrorPublico("La página no es válida.", 400);
  const buscar = texto(query.buscar, "buscar", 200) || "";
  const alcance = query.alcance == null || query.alcance === "" ? "fruver" : String(query.alcance);
  if (!ALCANCES.includes(alcance)) throw new ErrorPublico("El alcance de la búsqueda no es válido.", 400);
  return { buscar, pagina, alcance };
}

const normalizar = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * @param {Array|null} siesa   proveedores de SIESA (agruparProveedores); null si SIESA no respondió
 * @param {Array}      fruver  filas de fruver_listar_proveedores (los que tienen portafolio)
 * @param {"fruver"|"siesa"} alcance  fruver: los que tienen portafolio · siesa: todos los de SIESA
 */
export function listarProveedores({ siesa, fruver, buscar = "", pagina = 1, alcance = "fruver" }) {
  const deSiesa = new Map((siesa || []).map((p) => [p.nit, p]));
  const deFruver = new Map((fruver || []).map((p) => [String(p.nit).trim(), p]));
  const fila = (nit) => {
    const s = deSiesa.get(nit);
    const f = deFruver.get(nit);
    return {
      nit,
      razon_social: s?.razon_social || f?.razon_social || f?.nombre_comercial || nit,
      enSiesa: siesa ? Boolean(s) : null,
      sucursales: s?.sucursales?.length || 0,
      productos: f ? Number(f.productos) || 0 : 0,
      nombre_contacto: f?.nombre_contacto || null,
      telefono: f?.telefono || null,
    };
  };
  const nits = alcance === "siesa" && siesa ? [...deSiesa.keys()] : [...deFruver.keys()];
  const consulta = normalizar(buscar);
  const filas = nits.map(fila)
    .filter((p) => !consulta || p.nit.includes(consulta) || normalizar(p.razon_social).includes(consulta)
      || normalizar(p.nombre_contacto).includes(consulta))
    .sort((a, b) => a.razon_social.localeCompare(b.razon_social, "es", { sensitivity: "base" }));
  const inicio = (pagina - 1) * POR_PAGINA;
  return { proveedores: filas.slice(inicio, inicio + POR_PAGINA), total: filas.length, pagina, porPagina: POR_PAGINA };
}
