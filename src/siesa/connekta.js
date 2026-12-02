/* Lo común a los envíos del fruver a SIESA (entrada de almacén y despacho).

   - Leer una consulta registrada en Connekta, completa o nada: si no se puede
     leer, LANZA. Quien llama no manda a ciegas (el anti-duplicado depende de esto).
   - UN POST a un conector, sin reintento interno. Reintentar en memoria podría
     mandar dos veces sin registro de la primera: «no sé si llegó» es peor que
     «falló». El reintento pasa por el estado guardado de cada flujo.
   - Sandbox (FRUVER_SIESA_SANDBOX=1): corta JUSTO ANTES del POST, con el JSON ya
     armado. Se IGNORA con NODE_ENV=production.

   Credenciales: CONNEKTA_BASE_URL, CONNEKTA_ID_COMPANIA, CONNI_KEY, CONNI_TOKEN
   (las mismas del inventario). SIESA_IMPORTAR_URL / SIESA_IMPORTAR_ID_SISTEMA
   como en Traslados. */

const TAM_PAGINA = 1000; // tope de Connekta
const MAXIMO_PAGINAS = 20;

const texto = (v) => String(v ?? "").trim();
const aTexto = (v) => {
  if (v == null) return "";
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};

/** El conector responde 200 aunque rechace: hay que leer el cuerpo. */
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

/* El rechazo del conector viene como renglones del plano:
   { f_valor: "Item:0005068Bodega:PV009", f_detalle: "Movto Inventario: Item sin cantidad disponible Faltante Inv.: -2.000000 …" }.
   Medido 2026-12-02 (prueba real del despacho). En pantalla lo lee un auditor: se dice en claro, no el JSON. */
const valorSiesa = (v) => texto(v).replace(/Item:\s*0*(\S+?)\s*Bodega:\s*(\S+)/i, "Ítem $1, bodega $2");
const detalleSiesa = (v) => texto(v).replace(/(-?\d+)\.0+(?!\d)/g, "$1").replace(/(-?\d+\.\d*?)0+(?!\d)/g, "$1");
const esRenglonSiesa = (e) => e != null && typeof e === "object" && ("f_detalle" in e || "f_valor" in e);
const errorEnClaro = (v) => (Array.isArray(v) && v.length && v.every(esRenglonSiesa)
  ? v.map((e) => [valorSiesa(e.f_valor), detalleSiesa(e.f_detalle)].filter(Boolean).join(": ")).join(" · ")
  : aTexto(v));

export function detalleError(data) {
  if (data == null) return "sin respuesta";
  if (typeof data === "string") return data.slice(0, 800);
  const errores = data.Errores ?? data.errores;
  if (Array.isArray(errores) && errores.length) return errorEnClaro(errores).slice(0, 800);
  const d = data.detalle ?? data.mensaje ?? data.error;
  if (d != null && aTexto(d)) return errorEnClaro(d).slice(0, 800);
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

export function crearConnekta({ env = process.env, fetchImpl = globalThis.fetch, etiqueta = "siesa" } = {}) {
  const cfg = {
    url: () => env.SIESA_IMPORTAR_URL || "https://servicios.siesacloud.com/api/siesa/v3.1/conectoresimportar",
    base: () => String(env.CONNEKTA_BASE_URL || "").replace(/\/$/, ""),
    idCompania: () => env.CONNEKTA_ID_COMPANIA || "7375",
    idSistema: () => env.SIESA_IMPORTAR_ID_SISTEMA || "1",
    key: () => env.CONNI_KEY || "",
    token: () => env.CONNI_TOKEN || "",
  };
  const credenciales = () => Boolean(cfg.key() && cfg.token());
  const verificable = () => Boolean(cfg.base() && credenciales());

  /** Sandbox prendido Y permitido: en producción se ignora y se grita. */
  function sandbox() {
    if (String(env.FRUVER_SIESA_SANDBOX || "") !== "1") return false;
    if (env.NODE_ENV === "production") {
      console.error(`[${etiqueta}] ⛔ FRUVER_SIESA_SANDBOX está prendido en PRODUCCIÓN. Se IGNORA. Saque la variable del entorno.`);
      return false;
    }
    return true;
  }

  async function pagina(nombre, numero) {
    const params = new URLSearchParams({ idCompania: cfg.idCompania(), descripcion: nombre, paginacion: `numPag=${numero}|tamPag=${TAM_PAGINA}` });
    const respuesta = await fetchImpl(`${cfg.base()}/ejecutarconsulta?${params}`, {
      headers: { conniKey: cfg.key(), conniToken: cfg.token() }, signal: AbortSignal.timeout(60_000) });
    const cuerpo = await respuesta.json().catch(() => null);
    if (respuesta.status === 400 && /No se encontraron registros/i.test(aTexto(cuerpo?.detalle))) return { filas: [], total: 1 };
    // Connekta da el mismo 401 para «sin permiso» y para «esa consulta no existe».
    if (respuesta.status === 401) throw new Error(`Connekta no deja leer la consulta ${nombre} (401: no existe o el consumidor no la tiene asignada).`);
    if (!respuesta.ok || cuerpo?.codigo !== 0) throw new Error(`Connekta respondió ${respuesta.status} (${cuerpo?.mensaje || "sin mensaje"}).`);
    const d = cuerpo.detalle || {};
    const filas = d.Table ?? d.Datos ?? [];
    if (!Array.isArray(filas)) throw new Error("Connekta devolvió un detalle sin filas.");
    return { filas, total: Number(d["total_páginas"] ?? d.total_paginas ?? 1) || 1 };
  }

  /** Todas las filas de la consulta. Lanza si no se puede leer completa. */
  async function leerConsulta(nombre) {
    if (!verificable()) throw new Error("Falta la configuración de Connekta para verificar en SIESA.");
    const primera = await pagina(nombre, 1);
    if (primera.total > MAXIMO_PAGINAS) throw new Error(`La consulta ${nombre} trae ${primera.total} páginas: revísela (ventana de fechas).`);
    const filas = [...primera.filas];
    for (let n = 2; n <= primera.total; n++) filas.push(...(await pagina(nombre, n)).filas);
    return filas;
  }

  /**
   * Un solo POST. Nunca lanza: devuelve
   *   { resultado: "aceptado", docto, respuesta }
   *   { resultado: "rechazado", detalle, status }      → SIESA dijo que no; no quedó nada
   *   { resultado: "incierto", detalle }               → se cayó la red o SIESA no contestó claro
   */
  async function importar(conector, payload) {
    if (!credenciales()) return { resultado: "rechazado", detalle: "Faltan CONNI_KEY / CONNI_TOKEN en el servidor.", status: 0 };
    const params = new URLSearchParams({ idCompania: cfg.idCompania(), idSistema: cfg.idSistema(),
      idDocumento: conector.id, nombreDocumento: conector.nombre });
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

  return { leerConsulta, importar, sandbox, verificable };
}
