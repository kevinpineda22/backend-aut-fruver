import { ErrorPublico } from "../http.js";
import { ACOPIO } from "../sedes.js";
import {
  consultarCompras, consultarDiasAbiertos, consultarMaestro, consultarPerfilHorario,
  consultarUltimoDato, consultarVentaConsolidada, consultarVentaDiariaFruver, consultarVentas,
} from "./consultas.js";
import {
  AJUSTE_ESTACIONAL, AJUSTE_QUINCENA, DIAS_ENTRENO_QUINCENA, DIAS_MERMA, SEMANAS_HISTORIA, SEMANAS_MARGEN, ahoraColombia,
  rangoEstacional, sumarDias, ventanas,
} from "./reglas.js";
import { armarSugerido } from "./sugerido.js";
import { sePide } from "./productosQueSePiden.js";

/** 1 = lunes … 7 = domingo (como ISODOW de Postgres). */
const diaIso = (fecha) => ((new Date(`${fecha}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

export async function consultarCatalogoFruver({ pool, momento = new Date() }) {
  const { fecha: hoy } = ahoraColombia(momento);
  const ventas = await consultarVentas(pool, {
    desde: sumarDias(hoy, -7 * (SEMANAS_HISTORIA + SEMANAS_MARGEN)), hasta: sumarDias(hoy, -1),
  });
  if (!ventas.length) throw new ErrorPublico("No hay productos de Fruver en la historia utilizada por Sugerido.", 404);
  const maestro = await consultarMaestro(pool);
  const unidades = new Map(maestro.map((p) => [String(p.item), p.um]));
  const productos = new Map();
  for (const p of ventas) if (!productos.has(p.item)) {
    productos.set(p.item, { item: p.item, descripcion: p.descripcion, um: unidades.get(p.item) || null, subgrupo: p.subgrupo });
  }
  return [...productos.values()].sort((a, b) => a.descripcion.localeCompare(b.descripcion, "es"));
}

/**
 * Sugerido de pedido de fruver por sede para la entrega dada.
 * Las consultas van en serie: el pool tiene una sola conexión.
 */
export async function calcularSugerido({ pool, inventario, entrega, dias, momento = new Date(), maxEdadInventarioMs }) {
  const { fecha: hoy, hora } = ahoraColombia(momento);
  const ayer = sumarDias(hoy, -1);
  const desde = sumarDias(hoy, -7 * (SEMANAS_HISTORIA + SEMANAS_MARGEN));
  const mermaDesde = sumarDias(hoy, -DIAS_MERMA);

  const ultimoDato = await consultarUltimoDato(pool);
  // Solo lo que se pide al CEDI (productosQueSePiden.js): pulpas, zumos o lo armado en tienda se venden pero no se piden.
  // Filtrar acá también ahorra la lectura de inventario en SIESA de lo que no se muestra.
  const ventas = (await consultarVentas(pool, { desde, hasta: ayer })).filter((v) => sePide(v.item));
  if (!ventas.length) throw new ErrorPublico("No hay ventas de fruver en las últimas semanas para calcular el pedido.", 404);
  const items = [...new Set(ventas.map((v) => v.item))];

  // SIESA (red, ~6 s) corre mientras se hacen las consultas chicas de la base.
  // `maxEdadInventarioMs`: qué tan vieja puede ser la lectura de SIESA (sin dato, la del cliente: 2 min).
  const pedidoInventario = inventario.consultar(items, maxEdadInventarioMs ? { maxEdadMs: maxEdadInventarioMs } : undefined)
    .catch((error) => error);
  // La quincena se aprende con 12 semanas hasta el último dato: los días abiertos
  // se piden desde ahí (cubre también las 8 semanas de la historia).
  const quincenaDesde = sumarDias(ultimoDato || ayer, -DIAS_ENTRENO_QUINCENA + 1);
  const abiertasDesde = AJUSTE_QUINCENA && quincenaDesde < desde ? quincenaDesde : desde;
  const abiertas = await consultarDiasAbiertos(pool, { desde: abiertasDesde, hasta: ayer });
  const ventaDiaria = AJUSTE_QUINCENA
    ? await consultarVentaDiariaFruver(pool, { desde: quincenaDesde, hasta: ultimoDato || ayer })
    : null;
  const perfiles = await consultarPerfilHorario(pool, { desde: sumarDias(hoy, -28), hasta: ayer, diaIso: diaIso(hoy) });
  const compras = await consultarCompras(pool, { desde: mermaDesde, hasta: ayer, items });
  const maestro = await consultarMaestro(pool);
  // Temporada: el año pasado alrededor de los días de hoy a la entrega y los que cubre.
  const { cobertura } = ventanas(hoy, entrega, dias);
  const ventaAnioAnterior = AJUSTE_ESTACIONAL
    ? await consultarVentaConsolidada(pool, { ...rangoEstacional(hoy, cobertura.at(-1)), excluir: ACOPIO.codigo })
    : null;

  const stock = await pedidoInventario;
  if (stock instanceof Error) {
    console.error("[pedidos] inventario:", stock.message);
    throw new ErrorPublico("No fue posible consultar el inventario en SIESA. Intente de nuevo en unos minutos.", 502);
  }

  return armarSugerido({
    hoy, hora, entrega, dias, ultimoDato, mermaDesde,
    ventas, abiertas, perfiles, compras, maestro, inventario: stock, ventaDiaria, ventaAnioAnterior,
  });
}
