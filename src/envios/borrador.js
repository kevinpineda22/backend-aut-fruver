/* =============================================================================
   Borrador del pedido de la sede, en el servidor (sql/009_borrador_sugerido.sql)

   El líder va escribiendo el pedido durante el día y puede cambiar de equipo
   (Líderes, 2026-11-27). La pantalla guarda sola lo que lleva; acá se valida
   antes de la base. Se guarda TAL COMO lo escribe: `cambios` puede tener un
   texto a medio escribir («12,» o "" en un producto recién agregado), así que
   no se interpreta, solo se acota. Lo que vale es lo que llega al enviar
   (leerEnvio).

   `version` es la que tenía la pantalla: si otro equipo guardó después, la
   base responde BORRADOR_DESACTUALIZADO y la pantalla carga lo último.
   ============================================================================= */

import { fechaValida } from "../http.js";
import { CANTIDAD_MAXIMA, NOTA_MAXIMA, RENGLONES_MAXIMOS } from "./reglas.js";

/** Largo máximo de lo que el líder lleva escrito en una cantidad. */
export const TEXTO_CANTIDAD_MAXIMO = 20;
const DIAS = ["1", "2", "3", "4"];
const ITEM = /^\d{1,12}$/;
const NO_VALIDO = "El borrador no es válido. Actualice la pantalla.";
const esObjeto = (v) => v != null && typeof v === "object" && !Array.isArray(v);

/**
 * Lee el cuerpo de `PUT /api/fruver/sugerido/borrador`. Devuelve `{ error }` o
 * `{ bodega, entrega, version, datos }` listos para fruver_borrador_guardar.
 */
export function leerBorrador(body) {
  const bodega = String(body?.bodega || "").trim();
  if (!/^[A-Z0-9]{3,10}$/i.test(bodega)) return { error: "La sede no es válida." };
  const entrega = String(body?.entrega || "");
  if (!fechaValida(entrega)) return { error: "La fecha de entrega no es válida." };
  const version = body?.version;
  if (!Number.isInteger(version) || version < 0) return { error: NO_VALIDO };
  const dias = body?.dias == null || body.dias === "" ? null : String(body.dias);
  if (dias != null && !DIAS.includes(dias)) return { error: "Los días a cubrir van de 1 a 4." };

  const entrantes = body?.cambios ?? {};
  if (!esObjeto(entrantes)) return { error: NO_VALIDO };
  const pares = Object.entries(entrantes);
  if (pares.length > RENGLONES_MAXIMOS) return { error: "El pedido tiene demasiados productos." };
  const cambios = {};
  for (const [item, valor] of pares) {
    if (!ITEM.test(item)) return { error: "Hay un producto con código no válido." };
    const numero = typeof valor === "number" && Number.isFinite(valor) && valor >= 0 && valor <= CANTIDAD_MAXIMA;
    const texto = typeof valor === "string" && valor.length <= TEXTO_CANTIDAD_MAXIMO;
    if (!numero && !texto) return { error: `La cantidad del producto ${item} no es válida.` };
    cambios[item] = valor;
  }

  const marcados = body?.revisar ?? [];
  if (!Array.isArray(marcados) || marcados.length > RENGLONES_MAXIMOS) return { error: NO_VALIDO };
  const revisar = [...new Set(marcados.map(String))];
  if (revisar.some((i) => !ITEM.test(i))) return { error: "Hay un producto con código no válido." };

  const nota = body?.nota ?? "";
  if (typeof nota !== "string") return { error: NO_VALIDO };
  if (nota.length > NOTA_MAXIMA) return { error: `La nota para el comprador puede tener hasta ${NOTA_MAXIMA} caracteres.` };

  return { bodega, entrega, version, datos: { dias, cambios, revisar, nota } };
}

/** Fila de la base → lo que recibe la pantalla (o null si la sede no lleva nada). */
export function respuestaBorrador(fila) {
  if (!fila) return null;
  const d = esObjeto(fila.datos) ? fila.datos : {};
  return {
    dias: d.dias ?? null,
    cambios: esObjeto(d.cambios) ? d.cambios : {},
    revisar: Array.isArray(d.revisar) ? d.revisar : [],
    nota: typeof d.nota === "string" ? d.nota : "",
    version: fila.version,
    actualizadoEn: fila.actualizado_en,
    actualizadoPor: fila.actualizado_por,
  };
}
