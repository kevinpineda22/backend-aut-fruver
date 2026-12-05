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

/* Vendedores sin tercero propio (plaza, campesinos, fincas). En SIESA se les compra con
   el tercero genérico PVARIOS-FRUVER (o sus hermanos PVARIOS, PVARIOS-CARNES), y esas
   compras NO van por CEA sino por DSE, «docto entradas de almacén otras compras»:
   1.805 DSE contra 7 CEA de PVARIOS-FRUVER en 180 días (réplica, 2026-12-04). Misma
   clase (entrada por compra), misma compañía y misma bodega PV009: el conector 263231
   sirve igual porque Id_tipo_docto ya es variable; solo cambia ese valor (María José,
   2026-12-04: «todo igual»).
   - Notas: el NOMBRE del vendedor real («WILSON MEJIA», «FINCA»), no el del genérico.
   - Referencia: no traen factura. Hoy la escriben a mano («CEDI 32699», «PV95») y SIESA
     no la valida. El sistema pone una propia (FV + fecha + n.º) que conoce ANTES de
     mandar, porque el anti-duplicado busca por tercero + referencia: «CEDI + n.º del
     DSE» no se puede, ese número no existe hasta que SIESA crea el documento. */
export const esTerceroGenerico = (nit) => /^PVARIOS/i.test(String(nit ?? "").trim());
export const tipoDoctoDe = (nit) => (esTerceroGenerico(nit) ? "DSE" : ENTRADA_FRUVER.tipoDocto);
export const LARGO_VENDEDOR = 120;

/** Nombre del vendedor real de una compra a un tercero genérico: va en las notas de la DSE. */
export function leerVendedor(valor) {
  const vendedor = typeof valor === "string" ? valor.trim().replace(/\s+/g, " ") : "";
  if (!vendedor) throw new ErrorEntrada("Escriba el nombre del vendedor: va en las notas del documento soporte.");
  if (vendedor.length > LARGO_VENDEDOR) throw new ErrorEntrada(`El nombre del vendedor admite hasta ${LARGO_VENDEDOR} caracteres.`);
  return vendedor;
}

/** Referencia de la DSE: FV + AAMMDD de la entrega + consecutivo del día ("FV261204-01": 11 de los 12 que admite SIESA). */
export function referenciaGenerica(entrega, usadas = []) {
  const prefijo = `FV${String(entrega).replaceAll("-", "").slice(2)}-`;
  const n = usadas.map((r) => String(r || "").toUpperCase()).filter((r) => r.startsWith(prefijo))
    .reduce((max, r) => Math.max(max, Number(r.slice(prefijo.length)) || 0), 0) + 1;
  return `${prefijo}${String(n).padStart(2, "0")}`;
}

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

/* Tercero de SIESA (f200_id, alfanumérico de 15). Casi todos son el NIT en dígitos,
   pero hay terceros genéricos con letras: PVARIOS-FRUVER (el vendedor sin tercero
   propio, como la plaza; de fruver va por DSE, ver arriba). Un NIT con
   puntos o dígito de verificación («900.123-4») no es un id de SIESA. */
export const terceroValido = (v) => /^\d{1,15}$/.test(v) || /^(?=.*[A-Za-z])[A-Za-z0-9-]{1,15}$/.test(v);

/** "2026-11-24" → "20261124" */
export const fechaCompacta = (iso) => String(iso).replaceAll("-", "");

/**
 * @param {object} p
 * @param {string} p.nit        tercero de SIESA: NIT en dígitos o un genérico como PVARIOS-FRUVER
 * @param {string} p.proveedor  nombre, va en las notas
 * @param {string} [p.vendedor] vendedor real si el tercero es genérico (PVARIOS): va en las notas en vez del proveedor
 * @param {string} p.factura    N.º de factura (≤ 12)
 * @param {string} p.fecha      AAAA-MM-DD, fecha del recibo
 * @param {Array<{item, um, cantidad, valor}>} p.lineas  cantidad RECIBIDA y valor total del renglón. Un ítem
 *   puede venir en dos renglones si se compró a dos costos: cada compra entra con su costo (Contabilidad, 2026-11-27).
 * @returns {{ Documentos: object[], Movimientos: object[] }}
 */
export function armarEntradaAlmacen({ nit, proveedor, vendedor, factura, fecha, lineas }) {
  const t = ENTRADA_FRUVER;
  if (!terceroValido(String(nit || ""))) throw new ErrorEntrada("El NIT del proveedor no es válido para SIESA.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ""))) throw new ErrorEntrada("La fecha de la entrada no es válida.");
  const referencia = leerFactura(factura);
  const renglones = (lineas || []).filter((l) => l.cantidad > 0);
  if (!renglones.length) throw new ErrorEntrada("No hay productos recibidos para la entrada.");
  for (const l of renglones) {
    if (!/^\d{1,7}$/.test(String(l.item || ""))) throw new ErrorEntrada(`El ítem ${l.item} no tiene un código SIESA válido.`);
    if (!l.um) throw new ErrorEntrada(`El ítem ${l.item} no tiene unidad de medida.`);
    if (!(Number.isFinite(l.valor) && l.valor >= 0)) throw new ErrorEntrada(`El ítem ${l.item} no tiene costo.`);
  }
  const tipo = tipoDoctoDe(nit);
  const notas = esTerceroGenerico(nit) ? leerVendedor(vendedor) : String(proveedor || "").trim();
  return {
    Documentos: [{
      Id_tipo_docto: tipo,
      Consecutivo_documento: "1", // SIESA lo recalcula (F_CONSEC_AUTO_REG = 1)
      Fecha_AAAAMMDD: fechaCompacta(fecha),
      TerceroNIT: String(nit),
      Notas_doc: notas.slice(0, 255),
      sucursal: t.sucursal,
      Documento_referencia: referencia,
    }],
    Movimientos: renglones.map((l, i) => ({
      Id_tipo_docto: tipo,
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
