/* Entrada de almacén del fruver en SIESA: conector 263231 «Entrada_Compras_Merkahorro».

   Reemplaza el Excel `entradas_directas_cd` que Viviana sube hoy a mano desde la
   app de Tomás (mismos campos). Puro: arma el JSON, no lo manda.

   Lo que el conector trae FIJO (definición en Connekta, 2026-11-24) y por eso no
   viaja acá: C.O. del documento 001, clase 408 (entrada directa), concepto 401,
   motivo 01, comprador 901150440, COP, impuestos los liquida SIESA (por ítem y
   proveedor), consecutivo automático y el ESTADO. Hasta el 2026-11-27 era 0 = EN
   ELABORACIÓN (alguien la aprobaba en SIESA); Johan pidió que entre APROBADA
   (1), y eso se cambia en la definición del conector, no acá. Como no viaja, el
   backend no puede asegurarlo: lo LEE en la relectura (`estadoSiesa`) y avisa
   si SIESA la dejó en elaboración.

   Lo que sí viaja y por qué (medido en la réplica, CEA de fruver en PV009):
   - CO_movimiento 009 y Unidad_negocio 002: así entra el fruver. Carnes usa
     001/003; el conector traía 001 fijo y se volvió variable para esto.
   - sucursal 001: el 100 % de las CEA de fruver (313 doctos, 42 proveedores).
   - Notas_doc: el nombre del proveedor, como hoy.
   - Valor_bruto: el TOTAL del renglón sin impuestos (cantidad × costo), no el
     unitario: 139 KL × 4.200 = 583.800 en la CEA-00360164.
   - "Camtidad": así, mal escrito. Es el nombre que define el conector; con la
     ortografía correcta SIESA lo ignora.
   - Valor_bruto en PESOS ENTEROS. SIESA rechaza un valor con más decimales que
     la moneda (2026-11-25, primer envío real: 80 kg × costo promedio =
     379.274,611 → «La cantidad de decimales del valor bruto deben ser iguales a
     la cantidad de decimales de la moneda»). La cantidad sí lleva decimales. */

export const CONECTOR_ENTRADA = Object.freeze({ id: "263231", nombre: "Entrada_Compras_Merkahorro" });
export const ENTRADA_FRUVER = Object.freeze({
  tipoDocto: "CEA", bodega: "PV009", coMovimiento: "009", unidadNegocio: "002", sucursal: "001",
});
export const LARGO_FACTURA = 12; // f451_num_docto_referencia

const decimal = (n) => String(Number((Math.round((n + Number.EPSILON) * 10000) / 10000).toFixed(4)));
const pesos = (n) => String(Math.round(Number(n)));

/** Las entradas aprobadas antes del arreglo guardaron el valor con decimales: se corrige al enviar. */
export function valorEnPesos(payload) {
  return { ...payload, Movimientos: (payload?.Movimientos || []).map((m) => ({ ...m, Valor_bruto: pesos(m.Valor_bruto) })) };
}

export class ErrorEntrada extends Error {}

/** N.º de factura del proveedor: obligatorio y de hasta 12 caracteres (lo que admite SIESA). */
export function leerFactura(valor) {
  const factura = typeof valor === "string" ? valor.trim().replace(/\s+/g, " ") : "";
  if (!factura) throw new ErrorEntrada("Escriba el número de la factura del proveedor.");
  if (factura.length > LARGO_FACTURA) throw new ErrorEntrada(`El número de factura admite hasta ${LARGO_FACTURA} caracteres en SIESA.`);
  return factura;
}

/** "2026-11-24" → "20261124" */
export const fechaCompacta = (iso) => String(iso).replaceAll("-", "");

/**
 * @param {object} p
 * @param {string} p.nit        NIT del proveedor, solo dígitos (viene de SIESA)
 * @param {string} p.proveedor  nombre, va en las notas
 * @param {string} p.factura    N.º de factura (≤ 12)
 * @param {string} p.fecha      AAAA-MM-DD, fecha del recibo
 * @param {Array<{item, um, cantidad, valor}>} p.lineas  cantidad RECIBIDA y valor total del renglón. Un ítem
 *   puede venir en dos renglones si se compró a dos costos: cada compra entra con su costo (Contabilidad, 2026-11-27).
 * @returns {{ Documentos: object[], Movimientos: object[] }}
 */
export function armarEntradaAlmacen({ nit, proveedor, factura, fecha, lineas }) {
  const t = ENTRADA_FRUVER;
  if (!/^\d{1,15}$/.test(String(nit || ""))) throw new ErrorEntrada("El NIT del proveedor no es válido para SIESA.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ""))) throw new ErrorEntrada("La fecha de la entrada no es válida.");
  const referencia = leerFactura(factura);
  const renglones = (lineas || []).filter((l) => l.cantidad > 0);
  if (!renglones.length) throw new ErrorEntrada("No hay productos recibidos para la entrada.");
  for (const l of renglones) {
    if (!/^\d{1,7}$/.test(String(l.item || ""))) throw new ErrorEntrada(`El ítem ${l.item} no tiene un código SIESA válido.`);
    if (!l.um) throw new ErrorEntrada(`El ítem ${l.item} no tiene unidad de medida.`);
    if (!(Number.isFinite(l.valor) && l.valor >= 0)) throw new ErrorEntrada(`El ítem ${l.item} no tiene costo.`);
  }
  return {
    Documentos: [{
      Id_tipo_docto: t.tipoDocto,
      Consecutivo_documento: "1", // SIESA lo recalcula (F_CONSEC_AUTO_REG = 1)
      Fecha_AAAAMMDD: fechaCompacta(fecha),
      TerceroNIT: String(nit),
      Notas_doc: String(proveedor || "").trim().slice(0, 255),
      sucursal: t.sucursal,
      Documento_referencia: referencia,
    }],
    Movimientos: renglones.map((l, i) => ({
      Id_tipo_docto: t.tipoDocto,
      Nro_documento: "1", // amarra el renglón al documento 1 de este envío
      Nro_registro: String(i + 1),
      Bodega: t.bodega,
      CO_movimiento: t.coMovimiento,
      Unidad_medida: String(l.um).trim().toUpperCase(),
      Camtidad: decimal(l.cantidad),
      Valor_bruto: pesos(l.valor),
      ITEM: String(l.item),
      Unidad_negocio: t.unidadNegocio,
    })),
  };
}
