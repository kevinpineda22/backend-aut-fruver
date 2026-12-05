/* Envío de la entrada de almacén del fruver a SIESA (conector 263231).

   Mismo patrón que Traslados (backend-traslado/src/services/siesaRequisicion.service.js):

   - UN solo POST, sin reintento interno. Reintentar en memoria podría mandar dos
     veces sin registro de la primera: con una escritura al ERP, «no sé si llegó»
     es peor que «falló». El reintento pasa por el estado guardado (entradaFlujo).
   - Antes de mandar se PREGUNTA a SIESA si ya hay una CEA (o DSE, si el tercero es
     PVARIOS: entradaAlmacen.js) de ese proveedor con ese número de factura (consulta de Connekta, docs/CONSULTA_ENTRADAS_CONNEKTA.md).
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

import { crearConnekta, detalleError, doctoDe, respuestaOk } from "./connekta.js";
import { CONECTOR_ENTRADA, tipoDoctoDe } from "./entradaAlmacen.js";

export { detalleError, doctoDe, respuestaOk };
export const CONSULTA_ENTRADAS = "merkahorro_fruver_entradas";

const texto = (v) => String(v ?? "").trim();
/** La factura se compara como la guarda SIESA: sin espacios de más y en mayúsculas. */
export const normalizarFactura = (v) => texto(v).replace(/\s+/g, " ").toUpperCase();
/* Para comparar el tercero de la consulta con el nuestro. Un NIT numérico se compara
   por sus dígitos (como siempre); uno con letras (PVARIOS-FRUVER) se compara
   ENTERO. Antes se dejaban solo los dígitos y todos los terceros con letras
   quedaban en "": la CEA de PVARIOS-CARNES con la misma referencia se habría
   tomado como nuestra y la entrada no se mandaba. */
export const terceroComparable = (v) => {
  const t = texto(v).toUpperCase().replace(/\s+/g, "");
  return /[A-Z]/.test(t) ? t : t.replace(/\D/g, "");
};

/** Fila de la consulta → CEA comparable. Acepta las columnas con o sin mayúsculas. */
export function filaEntrada(f) {
  const v = (...claves) => { for (const c of claves) if (f?.[c] != null) return f[c]; return null; };
  return {
    tipo: texto(v("Tipo", "tipo")).toUpperCase(),
    numero: texto(v("Nro", "nro", "Numero", "numero")),
    nit: terceroComparable(v("Nit", "nit", "NIT")),
    factura: normalizarFactura(v("Referencia", "referencia", "Docto_referencia")),
    estado: texto(v("Estado", "estado")),
    fecha: texto(v("Fecha", "fecha")).slice(0, 10),
  };
}

export const documentoEntrada = (numero, tipo = "CEA") => `${tipo}-${String(numero).padStart(8, "0")}`;

/** `f350_ind_estado` que devuelve la consulta → lo que la pantalla dice. 1 = aprobada, 0 = en elaboración. */
export function estadoSiesa(fila) {
  const e = texto(fila?.estado);
  return e === "1" ? "aprobada" : e === "0" ? "elaboracion" : null;
}

export function crearEnvioEntrada({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const connekta = crearConnekta({ env, fetchImpl, etiqueta: "entrada" });
  const consulta = () => env.FRUVER_CONSULTA_ENTRADAS || CONSULTA_ENTRADAS;
  const autorizado = () => String(env.FRUVER_ENTRADA_SIESA || "") === "1";

  /** CEA (o DSE) de SIESA de ese NIT con esa factura. Lanza si no se puede preguntar: quien llama NO manda a ciegas. */
  async function buscar({ nit, factura }) {
    const objetivoNit = terceroComparable(nit);
    if (!objetivoNit) throw new Error("La entrada no tiene tercero: no se puede buscar en SIESA.");
    const tipo = tipoDoctoDe(nit);
    const filas = (await connekta.leerConsulta(consulta())).map(filaEntrada);
    /* La consulta se escribió para CEA (WHERE tipo = 'CEA'). Si no trae NINGUNA DSE, no
       sabe buscarlas: «no existe» sería mentira y un reintento duplicaría la DSE. Hay
       ~10 DSE de PVARIOS-FRUVER por día, así que en la ventana de 7 días siempre aparece alguna. */
    if (tipo !== "CEA" && !filas.some((e) => e.tipo === tipo)) {
      throw new Error(`la consulta ${consulta()} no trae documentos ${tipo}; agréguelos en Connekta`);
    }
    const objetivoFactura = normalizarFactura(factura);
    return filas.filter((e) => e.tipo === tipo && e.nit === objetivoNit && e.factura === objetivoFactura
      && !/anulad/i.test(e.estado));
  }

  async function enviar(payload, { id } = {}) {
    if (connekta.sandbox()) {
      const tipo = texto(payload?.Documentos?.[0]?.Id_tipo_docto) || "CEA";
      const docto = `SANDBOX-${tipo}-${texto(id).slice(0, 8).toUpperCase()}`;
      console.warn(`[entrada] 🧪 SANDBOX — la entrada ${id} NO se envió a SIESA (${payload?.Movimientos?.length || 0} renglones). Docto simulado ${docto}.`);
      return { resultado: "aceptado", sandbox: true, docto, respuesta: { sandbox: true } };
    }
    return connekta.importar(CONECTOR_ENTRADA, payload);
  }

  return { buscar, enviar, sandbox: connekta.sandbox, autorizado, verificable: connekta.verificable, get consulta() { return consulta(); } };
}
