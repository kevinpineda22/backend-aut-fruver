/* =============================================================================
   Reglas del sugerido de pedido de fruver (funciones puras: sin base ni red)

   Para cada sede y cada producto:

     venta esperada de un día = media recortada de lo vendido el MISMO día de la
                                semana en las últimas 6 semanas abiertas
                                (el jueves de fruver vende el doble: comparar un
                                jueves con un martes daría pedidos absurdos)

     inventario al recibir    = disponible hoy en SIESA
                                − lo que falta vender hoy (según la hora)
                                − lo que se vende los días antes de la entrega

     necesidad                = venta esperada de los días a cubrir ÷ (1 − merma)
     sugerido                 = necesidad − inventario al recibir (nunca negativo)

   La merma es la parte de lo comprado que no se vendió (se dañó, se botó) y sale
   de comparar compras contra ventas del mismo producto. Para vender 100 kg con
   10 % de merma hay que comprar 111 kg, no 110.

   AJUSTE POR QUINCENA (2026-11-18). Fruver vende +20–33 % los días siguientes
   al pago (15 y 30) y ~25 % menos a mitad de quincena. La media de 6 semanas
   mezcla las dos fases y se equivoca para los dos lados (±30 % de sesgo
   diario). Por eso cada día de la historia se lleva a "normal" dividiéndolo por
   el índice de su fase, se promedia igual, y se multiplica por el índice de la
   fase del día que se pronostica. Medido en 16 semanas sin fuga: error del
   consolidado semanal 20,6 % → 14,8 %; sesgo −5,2 % → −2,0 %.
   ============================================================================= */

export const SEMANAS_HISTORIA = 6;
/** Semanas de más que se miran para saltar días cerrados o sin datos todavía. */
export const SEMANAS_MARGEN = 2;
export const DIAS_MERMA = 42;
export const MERMA_MAXIMA = 0.25;
/** Si vende 1,5 veces lo que compra, el producto se arma o transforma en la tienda. */
export const FACTOR_ARMADO = 1.5;
export const DIAS_COBERTURA_MAX = 4;
export const DIAS_ENTREGA_MAX = 7;
/** Las sedes ven el sugerido y envían el pedido a cualquier hora (Compras, 2026-11-27): el líder va
    anotando durante el día (al mediodía, cuando se le acaba la papa criolla). El portón de las 4:00 p. m.
    queda apagado; si se vuelve a pedir, se prende acá. */
export const RESTRINGIR_HORARIO_SUGERIDO = false;
export const HORA_PUBLICACION = 16;
export const HORA_PUBLICACION_TEXTO = "4:00 p. m.";
export const sugeridoPublicado = (hora, restringir = RESTRINGIR_HORARIO_SUGERIDO) => !restringir || hora >= HORA_PUBLICACION;

export function sumarDias(fecha, dias) {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Fecha (YYYY-MM-DD) y hora decimal (14.5 = 2:30 p. m.) en Colombia. */
export function ahoraColombia(momento = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(momento);
  const v = Object.fromEntries(partes.map((p) => [p.type, p.value]));
  return { fecha: `${v.year}-${v.month}-${v.day}`, hora: Number(v.hour) + Number(v.minute) / 60 };
}

/**
 * Fechas con el mismo día de la semana que `fecha`, hacia atrás, en las que la
 * sede abrió y que ya están en los datos. Un día cerrado (festivo, inventario)
 * no cuenta como "vendió 0": se salta y se busca una semana más atrás.
 */
export function fechasComparables(fecha, abiertas, ultimoDato, semanas = SEMANAS_HISTORIA) {
  const fechas = [];
  for (let k = 1; fechas.length < semanas && k <= semanas + SEMANAS_MARGEN; k++) {
    const candidata = sumarDias(fecha, -7 * k);
    if (candidata <= ultimoDato && abiertas.has(candidata)) fechas.push(candidata);
  }
  return fechas;
}

/** Promedio sin el día más alto ni el más bajo (con 5 o más días): una promoción o un día malo no mueven el pedido. */
export function mediaRecortada(valores) {
  if (!valores.length) return 0;
  const orden = [...valores].sort((a, b) => a - b);
  const usados = orden.length >= 5 ? orden.slice(1, -1) : orden;
  return usados.reduce((suma, v) => suma + v, 0) / usados.length;
}

/**
 * Venta esperada en `fecha`. Un día abierto sin ventas del producto cuenta como 0.
 * Con `indice` (fase de quincena → factor), cada día de la historia se divide por
 * el factor de su fase y el promedio se multiplica por el de `fecha`.
 */
export function ventaEsperada(ventasPorFecha, fechas, indice = null, fecha = null) {
  const factor = (f) => (indice && f ? indice.get(faseQuincena(f)) ?? 1 : 1);
  return mediaRecortada(fechas.map((f) => Number(ventasPorFecha.get(f) || 0) / factor(f))) * factor(fecha);
}

/* ---------------------------------------------------------------------------
   Quincena
   --------------------------------------------------------------------------- */

/** Apagado = la fórmula de antes, sin índice. */
export const AJUSTE_QUINCENA = true;
/** Días de venta con que se aprende el índice (12 semanas: ~6 quincenas). */
export const DIAS_ENTRENO_QUINCENA = 84;
/** Una fase con menos observaciones (sede×día) que esto no se ajusta: factor 1. */
export const MINIMO_FASE_QUINCENA = 7;

/**
 * Días desde el último pago: el 15 y el 30 (o el último día de un mes más
 * corto). 0 = día de pago … 15 = víspera del siguiente.
 */
export function faseQuincena(fecha) {
  const [y, m, d] = fecha.split("-").map(Number);
  const pagoFinMes = Math.min(30, new Date(Date.UTC(y, m, 0)).getUTCDate());
  if (d >= pagoFinMes) return d - pagoFinMes;
  if (d >= 15) return d - 15;
  const ultimoAnterior = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return Math.min(15, d + ultimoAnterior - Math.min(30, ultimoAnterior));
}

const diaSemana = (fecha) => new Date(`${fecha}T00:00:00Z`).getUTCDay();

/**
 * Índice de quincena (fase → factor), aprendido de la venta diaria de fruver
 * en plata de todas las sedes. Para cada sede y día: venta del día ÷ venta
 * promedio de ese día de la semana en la ventana (así se quita el efecto del
 * jueves). El factor de una fase es el promedio de esos cocientes.
 *
 * @param {Array} totales  { fecha, bodega, ventas } — sin el acopio
 * @param {Map}   abiertasPorSede  bodega → Set de fechas abiertas
 */
export function indiceQuincena(totales, abiertasPorSede) {
  const porSede = new Map();
  for (const t of totales) {
    const ventas = Number(t.ventas) || 0;
    if (ventas <= 0 || !abiertasPorSede.get(t.bodega)?.has(t.fecha)) continue;
    if (!porSede.has(t.bodega)) porSede.set(t.bodega, []);
    porSede.get(t.bodega).push({ fecha: t.fecha, ventas });
  }
  const fases = new Map();
  for (const dias of porSede.values()) {
    const porDia = new Map();
    for (const { fecha, ventas } of dias) {
      const d = diaSemana(fecha);
      const [suma, n] = porDia.get(d) || [0, 0];
      porDia.set(d, [suma + ventas, n + 1]);
    }
    for (const { fecha, ventas } of dias) {
      const [suma, n] = porDia.get(diaSemana(fecha));
      const fase = faseQuincena(fecha);
      const [s, k] = fases.get(fase) || [0, 0];
      fases.set(fase, [s + ventas / (suma / n), k + 1]);
    }
  }
  return new Map([...fases]
    .filter(([, [, k]]) => k >= MINIMO_FASE_QUINCENA)
    .map(([fase, [s, k]]) => [fase, s / k])
    .sort((a, b) => a[0] - b[0]));
}

/* ---------------------------------------------------------------------------
   Temporada (lo que pasó el año pasado en estas mismas fechas)

   El coco vende en diciembre 2 a 3 veces lo de las 6 semanas anteriores (×2,13
   en 2024, ×3,36 en 2025); el mango tommy ×1,3–1,65; el brócoli ×0,79 los dos
   años. La media de 6 semanas no puede saberlo: mira hacia atrás, no al año
   pasado (reunión 2026-11-25). Por producto, con la venta de TODAS las sedes:

     factor = venta diaria de hace 364 días (±3 días: el mismo día de la semana)
              ÷ venta diaria de las 6 semanas anteriores a esa ventana

   y se aplica LA MITAD del efecto, acotado entre ×0,6 y ×2,5. Medido
   2026-11-27 (producto×día, todas las sedes, error ponderado en plata):
   Navidad 2025 29,8 → 27,7 %; fin de año 50,5 → 47,7 %; enero 36,3 → 33,4 %;
   feb–nov 2026 32,0 → 29,7 %; Semana Santa 34,8 → 34,1 % (con el factor entero
   empeoraba: la fecha se mueve de un año a otro). Las dos ventanas no se
   pisan: con 3 días compartidos el factor salía diluido y medía peor. Un
   producto que el año pasado se vendió menos de la mitad de los días de la
   base (recién lanzado: el domo de tomate cherry daba ×19) no lleva factor.
   Con esa guarda: Navidad 27,6 %, enero 33,3 %, Semana Santa 33,8 %, feb–nov
   29,6 %. Sin historia del año pasado, factor 1.
   --------------------------------------------------------------------------- */

/** Apagado = sin factor de temporada. */
export const AJUSTE_ESTACIONAL = true;
export const DIAS_ANIO = 364; // 52 semanas: cae el mismo día de la semana
export const VENTANA_ESTACIONAL = 3;
export const PESO_ESTACIONAL = 0.5;
export const FACTOR_ESTACIONAL_MIN = 0.6;
export const FACTOR_ESTACIONAL_MAX = 2.5;
/** Días con venta que tiene que tener la base del año pasado (de 42). */
export const DIAS_MINIMOS_ESTACIONAL = 21;

/** Fechas del año pasado que necesita el factor de las fechas `[desde, hasta]`. */
export function rangoEstacional(desde, hasta) {
  return {
    desde: sumarDias(desde, -DIAS_ANIO - SEMANAS_HISTORIA * 7 - VENTANA_ESTACIONAL),
    hasta: sumarDias(hasta, -DIAS_ANIO + VENTANA_ESTACIONAL),
  };
}

/**
 * Factor de temporada de un producto para `fecha`.
 * @param {Map} ventas   fecha → unidades del producto (todas las sedes)
 * @param {Set} abiertos fechas en que se vendió fruver (un día cerrado no cuenta como 0)
 * @returns {{ crudo: number|null, factor: number }}
 */
export function factorEstacional(ventas, abiertos, fecha) {
  const pasado = sumarDias(fecha, -DIAS_ANIO);
  const medir = (desde, hasta) => {
    let suma = 0;
    let dias = 0;
    let conVenta = 0;
    for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
      if (!abiertos.has(f)) continue;
      const u = Number(ventas?.get(f)) || 0;
      suma += u;
      dias += 1;
      if (u > 0) conVenta += 1;
    }
    return { promedio: dias ? suma / dias : null, conVenta };
  };
  const pico = medir(sumarDias(pasado, -VENTANA_ESTACIONAL), sumarDias(pasado, VENTANA_ESTACIONAL)).promedio;
  const base = medir(sumarDias(pasado, -SEMANAS_HISTORIA * 7 - VENTANA_ESTACIONAL), sumarDias(pasado, -VENTANA_ESTACIONAL - 1));
  const antes = base.promedio;
  if (pico == null || !(antes > 0) || base.conVenta < DIAS_MINIMOS_ESTACIONAL) return { crudo: null, factor: 1 };
  const crudo = pico / antes;
  const factor = Math.min(FACTOR_ESTACIONAL_MAX, Math.max(FACTOR_ESTACIONAL_MIN, 1 + PESO_ESTACIONAL * (crudo - 1)));
  return { crudo, factor };
}

/**
 * Parte de la venta del día que todavía no ocurrió a esta hora, según cómo
 * vende la sede hora por hora. `perfil`: Map hora → ventas.
 */
export function fraccionRestante(perfil, hora) {
  let total = 0;
  let resta = 0;
  for (const [h, ventas] of perfil || []) {
    const v = Number(ventas) || 0;
    total += v;
    resta += v * Math.min(1, Math.max(0, Number(h) + 1 - hora));
  }
  return total > 0 ? resta / total : 0;
}

/** Parte de lo comprado que no se vendió, entre 0 y MERMA_MAXIMA. */
export function calcularMerma(comprado, vendido) {
  const c = Number(comprado) || 0;
  const v = Number(vendido) || 0;
  if (c <= 0 || v >= c) return 0;
  return Math.min((c - v) / c, MERMA_MAXIMA);
}

/** Vende bastante más de lo que se compra con ese código: se arma en la tienda (paquetes, bandejas). */
export const seArmaEnTienda = (comprado, vendido) =>
  Number(vendido) > 0 && Number(vendido) > Math.max(Number(comprado) || 0, 0) * FACTOR_ARMADO;

/**
 * Redondeo de negocio (el mismo de Traslados): sube al entero siguiente si el
 * decimal es 0,2 o más; si no, baja. 22,45 → 23 · 3,15 → 3 · 3,2 → 4.
 */
export function redondear(x) {
  const n = Number(x) || 0;
  if (n <= 0) return 0;
  const entero = Math.floor(n);
  return n - entero >= 0.2 - 1e-9 ? entero + 1 : entero;
}

/** Días antes de la entrega (después de hoy) y días que cubre el pedido. */
export function ventanas(hoy, entrega, dias) {
  const antes = [];
  for (let f = sumarDias(hoy, 1); f < entrega; f = sumarDias(f, 1)) antes.push(f);
  const cobertura = Array.from({ length: dias }, (_, i) => sumarDias(entrega, i));
  return { antes, cobertura };
}

/** Sugerido de una sede para un producto. Sin inventario no hay sugerido: null, nunca un 0 inventado. */
export function calcularLinea({ pendienteHoy, antesDeEntrega, cobertura, disponible, merma }) {
  const necesidad = cobertura / (1 - merma);
  if (disponible == null) return { inventarioAlRecibir: null, necesidad, sugerido: null };
  const inventarioAlRecibir = Math.max(0, disponible - pendienteHoy - antesDeEntrega);
  return { inventarioAlRecibir, necesidad, sugerido: redondear(necesidad - inventarioAlRecibir) };
}

/** Disponible = existencia − ventas de caja todavía sin descargar del inventario. Nunca negativo. */
export const disponibleDe = (existencia, pos) =>
  Math.max(0, (Number(existencia) || 0) - (Number(pos) || 0));
