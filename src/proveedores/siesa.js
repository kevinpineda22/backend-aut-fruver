/* =============================================================================
   Proveedores de SIESA (consulta dinámica de Connekta)

   SIESA es la fuente de verdad de QUIÉN es proveedor: Contabilidad los crea allá.
   Fruver no crea ni borra proveedores; solo les agrega portafolio, dirección o
   local y teléfonos (proveedores/rutas.js).

   Consulta: la MISMA del Portal de Proveedores, `merkahorro_terceros_dev_cotiz`
   (copia versionada en backend-proveedores/docs/CONSULTA-TERCEROS.sql). Filtra
   por TIPO de tercero (join contra t202_mm_proveedores), no por la forma del NIT:
   así entran los proveedores que son personas naturales — comunes en fruver.
   Trae una fila por (NIT, sucursal, compañía); acá se agrupa por NIT.
   Medido 2026-11-23: 3.642 NIT en ~4.000 filas (5 páginas de 1000).

   Columnas opcionales: si algún día la consulta trae `Telefono`, `Direccion`,
   `Contacto` o `Correo`, se muestran como datos de SIESA sin tocar este código
   más que `CAMPOS_OPCIONALES`.

   Copia: como en precios (precios/copia.js), la última lectura vive en memoria y
   en Supabase (sql/006_proveedores_siesa.sql), así una instancia nueva de Vercel
   no espera a Connekta. Vale 12 h: los proveedores cambian poco, y quien acaba
   de crear uno en SIESA tiene «Actualizar desde SIESA» (forzar) — y abrir la
   ficha de un NIT que la copia no conoce también vuelve a SIESA.

   Variables: las mismas de precios/inventario (CONNEKTA_BASE_URL, CONNEKTA_ID_COMPANIA,
   CONNI_KEY, CONNI_TOKEN). Opcional: FRUVER_PROVEEDORES_CONSULTA.
   ============================================================================= */

import { ErrorPublico } from "../http.js";

export const CONSULTA_POR_DEFECTO = "merkahorro_terceros_dev_cotiz";
export const TABLA_COPIA = "fruver_proveedores_siesa_copia";
export const TAM_PAGINA = 1000;
export const MAXIMO_PAGINAS = 30;
export const TTL_MS = 12 * 60 * 60_000;
export const FORZAR_MINIMO_MS = 60_000;
/** La compañía donde viven los precios (backend-proveedores, CONSULTA-TERCEROS.sql):
    si un NIT está en dos compañías con nombres distintos, gana esta. */
export const COMPANIA_PREFERIDA = "1";
const CAMPOS_OPCIONALES = { Telefono: "telefono", Direccion: "direccion", Contacto: "contacto", Correo: "correo" };

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const texto = (v) => (v == null ? "" : String(v).trim());

/** NIT tal como lo guarda Fruver: sin espacios. SIESA no trae dígito de verificación en f200_nit. */
export const nitSiesa = (valor) => texto(valor);

/**
 * Filas de Connekta → un proveedor por NIT.
 * @returns {Array<{ nit, razon_social, sucursales: Array<{ sucursal, descripcion }>, telefono?, direccion?, contacto?, correo? }>}
 */
export function agruparProveedores(filas) {
  const porNit = new Map();
  for (const f of filas || []) {
    const nit = nitSiesa(f.NitTercero);
    const razon = texto(f.RazonSocial);
    if (!nit || !razon) continue;
    const preferida = texto(f.IdCia) === COMPANIA_PREFERIDA;
    let p = porNit.get(nit);
    if (!p) {
      p = { nit, razon_social: razon, preferida, sucursales: new Map() };
      porNit.set(nit, p);
    } else if (preferida && !p.preferida) {
      p.razon_social = razon;
      p.preferida = true;
    }
    for (const [columna, campo] of Object.entries(CAMPOS_OPCIONALES)) {
      const valor = texto(f[columna]);
      if (valor && (!p[campo] || preferida)) p[campo] = valor;
    }
    const sucursal = texto(f.Sucursal);
    if (sucursal && (!p.sucursales.has(sucursal) || preferida)) {
      p.sucursales.set(sucursal, { sucursal, descripcion: texto(f.DescSucursal) || null });
    }
  }
  return [...porNit.values()].map(({ preferida: _p, sucursales, ...resto }) => ({
    ...resto,
    sucursales: [...sucursales.values()].sort((a, b) => a.sucursal.localeCompare(b.sucursal)),
  })).sort((a, b) => a.razon_social.localeCompare(b.razon_social, "es", { sensitivity: "base" }));
}

/** Copia en Supabase. null si no está configurado (queda solo en memoria). */
export function crearAlmacenProveedores({ supabase }) {
  if (!supabase?.configurado) return null;
  return {
    async leer() {
      const [fila] = (await supabase.select(TABLA_COPIA, { select: "filas,consultado_en", id: "eq.1" })) || [];
      return fila && Array.isArray(fila.filas) ? { proveedores: fila.filas, consultadoEn: fila.consultado_en } : null;
    },
    guardar: ({ proveedores, consultadoEn }) =>
      supabase.rpc("fruver_guardar_copia_proveedores", { p_filas: proveedores, p_consultado_en: consultadoEn }),
  };
}

export function crearClienteProveedoresSiesa({
  env = process.env, fetchImpl = globalThis.fetch, ahora = Date.now, almacen = null, ttlMs = TTL_MS,
} = {}) {
  const base = String(env.CONNEKTA_BASE_URL || "").replace(/\/$/, "");
  const consulta = env.FRUVER_PROVEEDORES_CONSULTA || CONSULTA_POR_DEFECTO;
  const key = env.CONNI_KEY;
  const token = env.CONNI_TOKEN;
  const idCompania = env.CONNEKTA_ID_COMPANIA || "7375";
  const configurado = Boolean(base && key && token);

  let guardado = null; // { proveedores, porNit, consultadoEn, en }
  let enCurso = null;

  async function pagina(numero) {
    const params = new URLSearchParams({ idCompania, descripcion: consulta, paginacion: `numPag=${numero}|tamPag=${TAM_PAGINA}` });
    for (let intento = 1; ; intento++) {
      let respuesta;
      try {
        respuesta = await fetchImpl(`${base}/ejecutarconsulta?${params}`, {
          headers: { conniKey: key, conniToken: token }, signal: AbortSignal.timeout(60_000),
        });
      } catch (error) {
        if (intento < 3) { await dormir(1000 * intento); continue; }
        throw error;
      }
      const cuerpo = await respuesta.json().catch(() => null);
      if ((respuesta.status === 429 || respuesta.status >= 500) && intento < 3) { await dormir(1500 * intento); continue; }
      if (respuesta.status === 400 && /No se encontraron registros/i.test(JSON.stringify(cuerpo?.detalle || ""))) {
        return { filas: [], total: 0 };
      }
      if (respuesta.status === 401) throw new ErrorPublico("SIESA rechazó las credenciales de la consulta de proveedores.", 502);
      if (!respuesta.ok || cuerpo?.codigo !== 0) {
        throw new Error(`Connekta respondió ${respuesta.status} (${cuerpo?.mensaje || "sin mensaje"}) en la página ${numero} de proveedores`);
      }
      const d = cuerpo.detalle || {};
      const filas = d.Datos ?? d.Table ?? [];
      if (!Array.isArray(filas)) throw new Error("Connekta devolvió proveedores sin filas.");
      // La clave viene CON tilde: sin tilde se cortaría en la página 1 sin avisar.
      return { filas, total: Number(d["total_páginas"] ?? d.total_paginas ?? 1) || 1 };
    }
  }

  async function traerTodo() {
    const primera = await pagina(1);
    if (primera.total > MAXIMO_PAGINAS) {
      throw new Error(`La consulta de proveedores dice ${primera.total} páginas; el máximo es ${MAXIMO_PAGINAS}. Revisar la consulta.`);
    }
    const filas = [...primera.filas];
    // Secuencial: son pocas páginas y el servidor de SIESA se pone lento en paralelo.
    for (let n = 2; n <= primera.total; n++) filas.push(...(await pagina(n)).filas);
    const proveedores = agruparProveedores(filas);
    if (!proveedores.length) throw new Error("La consulta de proveedores de SIESA no devolvió proveedores.");
    return proveedores;
  }

  const recordar = (proveedores, consultadoEn, en) => {
    guardado = { proveedores, porNit: new Map(proveedores.map((p) => [p.nit, p])), consultadoEn, en };
    return guardado;
  };
  const alDia = (copia, ms = ttlMs) => Boolean(copia) && ahora() - copia.en < ms;

  async function copiaGuardada() {
    if (!almacen || alDia(guardado)) return guardado;
    try {
      const leida = await almacen.leer();
      const en = Date.parse(leida?.consultadoEn);
      if (leida?.proveedores?.length && Number.isFinite(en) && (!guardado || en > guardado.en)) {
        recordar(leida.proveedores, leida.consultadoEn, en);
      }
    } catch (error) {
      console.error("[proveedores] no se pudo leer la copia guardada:", error.message);
    }
    return guardado;
  }

  function leerSiesa() {
    enCurso ||= traerTodo()
      .then(async (proveedores) => {
        const consultadoEn = new Date(ahora()).toISOString();
        const copia = recordar(proveedores, consultadoEn, ahora());
        if (almacen) {
          await Promise.resolve(almacen.guardar({ proveedores, consultadoEn }))
            .catch((error) => console.error("[proveedores] no se pudo guardar la copia:", error.message));
        }
        return copia;
      })
      .finally(() => { enCurso = null; });
    return enCurso;
  }

  /**
   * @param {{ forzar?: boolean }} [opciones] forzar: ir a SIESA aunque la copia esté al día (salvo < 1 min).
   * @returns {Promise<{ proveedores, porNit: Map, consultadoEn, desactualizado: boolean }>}
   */
  async function consultar({ forzar = false } = {}) {
    if (!configurado) throw new ErrorPublico("El servidor no tiene configurada la consulta de proveedores de SIESA.", 503);
    const copia = await copiaGuardada();
    if (forzar ? alDia(copia, FORZAR_MINIMO_MS) : alDia(copia)) return { ...copia, desactualizado: false };
    try {
      return { ...(await leerSiesa()), desactualizado: false };
    } catch (error) {
      if (!copia) throw new ErrorPublico("No fue posible consultar los proveedores de SIESA. Intente de nuevo en unos minutos.", 503);
      console.error("[proveedores] SIESA falló; se usa la copia de", copia.consultadoEn, error.message);
      return { ...copia, desactualizado: true };
    }
  }

  /** Un NIT puntual. Si la copia no lo conoce, vuelve a SIESA una vez (un proveedor recién creado). */
  async function buscarNit(nit) {
    let datos = await consultar();
    if (!datos.porNit.has(nit)) datos = await consultar({ forzar: true });
    return { proveedor: datos.porNit.get(nit) || null, consultadoEn: datos.consultadoEn, desactualizado: datos.desactualizado };
  }

  return { configurado, consultar, buscarNit };
}
