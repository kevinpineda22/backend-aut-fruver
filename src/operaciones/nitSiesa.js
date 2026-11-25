import { ErrorPublico } from "../http.js";

/* Compra solo registra a proveedores que existen en SIESA (2026-11-24).
   Proveedores ya no deja crearlos acá (SIESA manda, src/proveedores/), pero el
   directorio viejo tenía NIT sueltos (medido: 2 de 33, sin compras) y Compra no
   los validaba: la entrada de almacén de ese NIT nunca podría subir a SIESA.

   Si SIESA no responde y no hay copia (src/proveedores/siesa.js guarda la
   última lectura 12 h en memoria y en Supabase), NO se frena la compra de la
   madrugada: se deja pasar y queda en el log. La entrada a SIESA igual
   fallaría después, con el NIT a la vista. */

export const mensajeNoEnSiesa = (nit, nombre) =>
  `${nombre ? `${nombre} (NIT ${nit})` : `El NIT ${nit}`} no está creado como proveedor en SIESA. Pídale a Contabilidad que lo cree antes de registrarle compras.`;

export function crearVerificadorNit(proveedoresSiesa) {
  return async function verificarNits(nits, nombres = new Map()) {
    if (!proveedoresSiesa?.configurado) return;
    for (const nit of nits) {
      let r;
      try { r = await proveedoresSiesa.buscarNit(nit); } catch (error) {
        console.error("[compra] SIESA no respondió al validar el NIT; se deja pasar:", error.message);
        return;
      }
      if (!r?.proveedor) throw new ErrorPublico(mensajeNoEnSiesa(nit, nombres.get(nit)), 400);
    }
  };
}

/** NIT de SIESA para marcar la lista de Compra; null si SIESA no responde (entonces no se marca nada). */
export async function nitsDeSiesa(proveedoresSiesa) {
  if (!proveedoresSiesa?.configurado) return null;
  try { return (await proveedoresSiesa.consultar()).porNit; } catch (error) {
    console.error("[compra] SIESA no respondió para la lista de proveedores:", error.message);
    return null;
  }
}
