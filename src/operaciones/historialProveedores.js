/* Proveedor sugerido por producto en Compra (2026-11-24).

   Como «Le han vendido» / «Sugerido: lo compras a X el N % de las veces» de la
   app de Tomás. Él lo tiene en un mapa fijo (Proveedores.html, PROV_SUG) por
   NOMBRE del proveedor, armado una vez desde su histórico: no se actualiza y un
   mismo proveedor aparece con dos nombres («NORVEY» / «NORBEY ALEXANDER DUQUE»).
   Acá sale de SIESA, por NIT, y se mueve solo.

   Fuente: réplica `merkahorro_siesa.compras`. Que vaya horas atrás no importa
   para esto (es una costumbre de meses, no un saldo).
   - Bodega PV009 (acopio): lo que compra el CEDI. Villahermosa compra aparte.
   - `clase_docto ILIKE 'Entrada%'` cubre CEA y DSE: el ~29 % del fruver entra por
     DSE (campesinos sin factura electrónica). Solo CEA dejaría afuera a esos.
   - Una «vez» = un DOCUMENTO distinto, no un renglón.
   - `proveedor` trae el NIT con espacios a la derecha.
   Medido 2026-11-24 (120 días): 435 pares ítem–NIT, 178 ítems, 63 NIT, 0,8 s. */

const S = "merkahorro_siesa";
export const DIAS_HISTORIAL = 120;
const TTL_MS = 30 * 60_000;

export async function consultarHistorial(pool, { dias = DIAS_HISTORIAL } = {}) {
  const { rows } = await pool.query(
    `SELECT item::text AS item, btrim(proveedor) AS nit, COUNT(DISTINCT documento)::int AS veces, MAX(fecha)::date::text AS ultima
       FROM ${S}.compras
      WHERE bodega = 'PV009' AND clase_docto ILIKE 'Entrada%' AND estado <> 'Anulado' AND cantidad > 0
        AND fecha >= now() - make_interval(days => $1::int)
      GROUP BY 1, 2`,
    [dias],
  );
  return rows;
}

/** Filas → { item: [{ nit, veces, porcentaje, ultima }] } del más frecuente al menos. */
export function historialPorItem(filas) {
  const por = {};
  for (const f of filas) {
    const nit = String(f.nit || "").trim();
    if (!nit || !(f.veces > 0)) continue;
    (por[String(f.item)] ||= []).push({ nit, veces: Number(f.veces), ultima: f.ultima || null });
  }
  for (const lista of Object.values(por)) {
    const total = lista.reduce((s, x) => s + x.veces, 0);
    lista.sort((a, b) => b.veces - a.veces || String(b.ultima).localeCompare(String(a.ultima)) || a.nit.localeCompare(b.nit));
    for (const x of lista) x.porcentaje = Math.round((x.veces * 100) / total);
  }
  return por;
}

/** Una lectura cada 30 min por instancia: abrir Compra no espera a la réplica cada vez. */
export function crearHistorialProveedores({ pool, ahora = Date.now, consultar = consultarHistorial, ttlMs = TTL_MS }) {
  let copia = null;
  let enCurso = null;
  return async function historial() {
    if (copia && ahora() - copia.en < ttlMs) return copia.datos;
    enCurso ||= consultar(pool).then((filas) => {
      copia = { en: ahora(), datos: { dias: DIAS_HISTORIAL, porItem: historialPorItem(filas) } };
      return copia.datos;
    }).finally(() => { enCurso = null; });
    return enCurso;
  };
}
