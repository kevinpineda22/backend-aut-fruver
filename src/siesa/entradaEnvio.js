/* Envío de la entrada de almacén del fruver a SIESA (conector 263231).

   Mismo patrón que Traslados (backend-traslado/src/services/siesaRequisicion.service.js):

   - UN solo POST, sin reintento interno. Reintentar en memoria podría mandar dos
     veces sin registro de la primera: con una escritura al ERP, «no sé si llegó»
     es peor que «falló». El reintento pasa por el estado guardado (entradaFlujo).
   - Antes de mandar se PREGUNTA a SIESA si ya hay una CEA de ese proveedor con
     ese número de factura (consulta de Connekta, docs/CONSULTA_ENTRADAS_CONNEKTA.md).
     Hoy Viviana las sube a mano con el Excel: crear una segunda duplica el
     inventario del acopio. La réplica NO sirve para esto: va horas atrás
     (medido 2026-11-24: compras sincronizada a las 13:00 Z, consulta a las 19:18 Z).
   - Después de mandar se RELEE la consulta. `codigo: 0` no prueba que la CEA
     exista (portal de proveedores, ya pasó): si no aparece, queda «incierto».

   Tres llaves, ninguna prendida por defecto:
     FRUVER_ENTRADA_SIESA=1   el envío real está autorizado (sin esto, se niega)
     FRUVER_SIESA_SANDBOX=1   corta JUSTO ANTES del POST, con el JSON ya armado;
                              se IGNORA con NODE_ENV=production
     FRUVER_CONSULTA_ENTRADAS nombre de la consulta en Connekta
                              (por defecto merkahorro_fruver_entradas)

   Credenciales: CONNEKTA_BASE_URL, CONNEKTA_ID_COMPANIA, CONNI_KEY, CONNI_TOKEN
   (las mismas del inventario). SIESA_IMPORTAR_URL / SIESA_IMPORTAR_ID_SISTEMA
   como en Traslados. */

import { CONECTOR_ENTRADA } from "./entradaAlmacen.js";

export const CONSULTA_ENTRADAS = "merkahorro_fruver_entradas";
const TAM_PAGINA = 1000;
const MAXIMO_PAGINAS = 20;

const texto = (v) => String(v ?? "").trim();
/** La factura se compara como la guarda SIESA: sin espacios de más y en mayúsculas. */
export const normalizarFactura = (v) => texto(v).replace(/\s+/g, " ").toUpperCase();
const soloDigitos = (v) => texto(v).replace(/\D/g, "");

export function respuestaOk(data) {
  if (data == null) return false;
  if (typeof data === "object") {
    if (data.codigo != null && Number(data.codigo) !== 0) return false;
    const errores = data.Errores ?? data.errores;
    if (Array.isArray(errores) && errores.length > 0) return false;
    if (data.error) return false;
  }
  return true;
}

const aTexto = (v) => {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};

export function detalleError(data) {
  if (data == null) return "sin respuesta";
  if (typeof data === "string") return data.slice(0, 800);
  const errores = data.Errores ?? data.errores;
  if (Array.isArray(errores) && errores.length) return aTexto(errores).slice(0, 800);
  const d = data.detalle ?? data.mensaje ?? data.error;
  if (d != null && aTexto(d)) return aTexto(d).slice(0, 800);
  return aTexto(data).slice(0, 800);
}

function buscarConsecutivo(obj, prof = 0) {
  if (obj == null || prof > 4) return "";
  if (Array.isArray(obj)) {
    for (const x of obj) { const r = buscarConsecutivo(x, prof + 1); if (r) return r; }
    return "";
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (/^(nro_?docto|consecutivo|consec_docto)$/i.test(k)) {
        const s = texto(v);
        if (s && s !== "0") return s;
      }
    }
    for (const v of Object.values(obj)) { const r = buscarConsecutivo(v, prof + 1); if (r) return r; }
  }
  return "";
}

export function doctoDe(data) {
  const directo = texto(data?.detalle?.NroDocto || data?.NroDocto || data?.nro_docto);
  if (directo && directo !== "0") return directo;
  return buscarConsecutivo(data);
}

/** Fila de la consulta → CEA comparable. Acepta las columnas con o sin mayúsculas. */
export function filaEntrada(f) {
  const v = (...claves) => { for (const c of claves) if (f?.[c] != null) return f[c]; return null; };
  return {
    tipo: texto(v("Tipo", "tipo")).toUpperCase(),
    numero: texto(v("Nro", "nro", "Numero", "numero")),
    nit: soloDigitos(v("Nit", "nit", "NIT")),
    factura: normalizarFactura(v("Referencia", "referencia", "Docto_referencia")),
    estado: texto(v("Estado", "estado")),
    fecha: texto(v("Fecha", "fecha")).slice(0, 10),
  };
}

export const documentoCea = (numero) => `CEA-${String(numero).padStart(8, "0")}`;

export function crearEnvioEntrada({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cfg = {
    url: () => env.SIESA_IMPORTAR_URL || "https://servicios.siesacloud.com/api/siesa/v3.1/conectoresimportar",
    base: () => String(env.CONNEKTA_BASE_URL || "").replace(/\/$/, ""),
    idCompania: () => env.CONNEKTA_ID_COMPANIA || "7375",
    idSistema: () => env.SIESA_IMPORTAR_ID_SISTEMA || "1",
    consulta: () => env.FRUVER_CONSULTA_ENTRADAS || CONSULTA_ENTRADAS,
    key: () => env.CONNI_KEY || "",
    token: () => env.CONNI_TOKEN || "",
  };
  const credenciales = () => Boolean(cfg.key() && cfg.token());

  /** Sandbox prendido Y permitido: en producción se ignora y se grita. */
  function sandbox() {
    if (String(env.FRUVER_SIESA_SANDBOX || "") !== "1") return false;
    if (env.NODE_ENV === "production") {
      console.error("[entrada] ⛔ FRUVER_SIESA_SANDBOX está prendido en PRODUCCIÓN. Se IGNORA. Saque la variable del entorno.");
      return false;
    }
    return true;
  }
  const autorizado = () => String(env.FRUVER_ENTRADA_SIESA || "") === "1";
  const verificable = () => Boolean(cfg.base() && credenciales());

  async function pagina(numero) {
    const params = new URLSearchParams({ idCompania: cfg.idCompania(), descripcion: cfg.consulta(),
      paginacion: `numPag=${numero}|tamPag=${TAM_PAGINA}` });
    const respuesta = await fetchImpl(`${cfg.base()}/ejecutarconsulta?${params}`, {
      headers: { conniKey: cfg.key(), conniToken: cfg.token() }, signal: AbortSignal.timeout(60_000) });
    const cuerpo = await respuesta.json().catch(() => null);
    if (respuesta.status === 400 && /No se encontraron registros/i.test(aTexto(cuerpo?.detalle))) return { filas: [], total: 1 };
    // Connekta da el mismo 401 para «sin permiso» y para «esa consulta no existe».
    if (respuesta.status === 401) throw new Error(`Connekta no deja leer la consulta ${cfg.consulta()} (401: no existe o el consumidor no la tiene asignada).`);
    if (!respuesta.ok || cuerpo?.codigo !== 0) throw new Error(`Connekta respondió ${respuesta.status} (${cuerpo?.mensaje || "sin mensaje"}).`);
    const d = cuerpo.detalle || {};
    const filas = d.Table ?? d.Datos ?? [];
    if (!Array.isArray(filas)) throw new Error("Connekta devolvió un detalle sin filas.");
    return { filas, total: Number(d["total_páginas"] ?? d.total_paginas ?? 1) || 1 };
  }

  /** CEA de SIESA de ese NIT con esa factura. Lanza si no se puede preguntar: quien llama NO manda a ciegas. */
  async function buscar({ nit, factura }) {
    if (!verificable()) throw new Error("Falta la configuración de Connekta para verificar la entrada en SIESA.");
    const primera = await pagina(1);
    if (primera.total > MAXIMO_PAGINAS) throw new Error(`La consulta ${cfg.consulta()} trae ${primera.total} páginas: revísela (ventana de fechas).`);
    const filas = [...primera.filas];
    for (let n = 2; n <= primera.total; n++) filas.push(...(await pagina(n)).filas);
    const objetivoNit = soloDigitos(nit);
    const objetivoFactura = normalizarFactura(factura);
    return filas.map(filaEntrada).filter((e) => e.tipo === "CEA" && e.nit === objetivoNit && e.factura === objetivoFactura
      && !/anulad/i.test(e.estado));
  }

  /**
   * Un solo POST. Nunca lanza: devuelve
   *   { resultado: "aceptado", docto, respuesta }
   *   { resultado: "rechazado", detalle, status }      → SIESA dijo que no; no quedó nada
   *   { resultado: "incierto", detalle }               → se cayó la red o SIESA no contestó claro
   */
  async function enviar(payload, { id } = {}) {
    if (sandbox()) {
      const docto = `SANDBOX-CEA-${texto(id).slice(0, 8).toUpperCase()}`;
      console.warn(`[entrada] 🧪 SANDBOX — la entrada ${id} NO se envió a SIESA (${payload?.Movimientos?.length || 0} renglones). Docto simulado ${docto}.`);
      return { resultado: "aceptado", sandbox: true, docto, respuesta: { sandbox: true } };
    }
    if (!credenciales()) return { resultado: "rechazado", detalle: "Faltan CONNI_KEY / CONNI_TOKEN en el servidor.", status: 0 };
    const params = new URLSearchParams({ idCompania: cfg.idCompania(), idSistema: cfg.idSistema(),
      idDocumento: CONECTOR_ENTRADA.id, nombreDocumento: CONECTOR_ENTRADA.nombre });
    let respuesta;
    try {
      respuesta = await fetchImpl(`${cfg.url()}?${params}`, { method: "POST", body: JSON.stringify(payload),
        headers: { conniKey: cfg.key(), conniToken: cfg.token(), "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60_000) });
    } catch (error) {
      return { resultado: "incierto", detalle: `SIESA no respondió: ${error.message}` };
    }
    const data = await respuesta.json().catch(() => null);
    // 5xx o cuerpo ilegible: el conector pudo haber escrito igual.
    if (respuesta.status >= 500 || data == null) return { resultado: "incierto", detalle: `SIESA respondió ${respuesta.status} sin un resultado claro.`, status: respuesta.status, respuesta: data };
    if (!respuestaOk(data) || respuesta.status >= 400) return { resultado: "rechazado", detalle: detalleError(data), status: respuesta.status, respuesta: data };
    return { resultado: "aceptado", docto: doctoDe(data) || null, status: respuesta.status, respuesta: data };
  }

  return { buscar, enviar, sandbox, autorizado, verificable, get consulta() { return cfg.consulta(); } };
}
