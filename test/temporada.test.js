import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { factorEstacional, rangoEstacional, sumarDias } from "../src/pedidos/reglas.js";
import { armarSugerido } from "../src/pedidos/sugerido.js";

const dias = (desde, n) => Array.from({ length: n }, (_, i) => sumarDias(desde, i));

// El coco del año pasado: 10 diarias en las 6 semanas de antes y 30 alrededor del 6-dic-2025.
// 2026-12-05 − 364 días = 2025-12-06 (mismo día de la semana). Pico: 3 al 9 de diciembre;
// base: las 6 semanas anteriores al pico (22-oct al 2-dic), sin pisarse.
const ventasCoco = (pico = 30) => {
  const v = new Map();
  for (const f of dias("2025-10-22", 42)) v.set(f, 10);
  for (const f of dias("2025-12-03", 7)) v.set(f, pico);
  return v;
};
const abiertos = new Set(dias("2025-10-01", 90));

describe("factor de temporada (reunión 2026-11-25)", () => {
  it("el año pasado vendió el triple: se aplica la mitad del efecto", () => {
    const t = factorEstacional(ventasCoco(), abiertos, "2026-12-05");
    assert.equal(t.crudo, 3);
    assert.equal(t.factor, 2); // 1 + 0,5 × (3 − 1)
  });

  it("acota los extremos y baja cuando el año pasado vendió menos", () => {
    assert.equal(factorEstacional(ventasCoco(200), abiertos, "2026-12-05").factor, 2.5);
    assert.equal(factorEstacional(ventasCoco(5), abiertos, "2026-12-05").factor, 0.75);
    assert.equal(factorEstacional(ventasCoco(0), abiertos, "2026-12-05").factor, 0.6);
  });

  it("un producto recién lanzado el año pasado (poca venta en la base) no lleva factor", () => {
    const nuevo = new Map([["2025-11-28", 1], ["2025-12-01", 1], ...dias("2025-12-03", 7).map((f) => [f, 40])]);
    assert.deepEqual(factorEstacional(nuevo, abiertos, "2026-12-05"), { crudo: null, factor: 1 });
  });

  it("sin historia del año pasado no inventa: factor 1", () => {
    assert.deepEqual(factorEstacional(undefined, abiertos, "2026-12-05"), { crudo: null, factor: 1 });
    assert.deepEqual(factorEstacional(new Map(), abiertos, "2026-12-05"), { crudo: null, factor: 1 });
    // un día cerrado del año pasado no cuenta como 0
    const cerrados = new Set([...abiertos].filter((f) => f < "2025-12-03" || f > "2025-12-09"));
    assert.equal(factorEstacional(ventasCoco(), cerrados, "2026-12-05").crudo, null);
  });

  it("pide al año pasado desde 6 semanas antes hasta 3 días después", () => {
    assert.deepEqual(rangoEstacional("2026-12-04", "2026-12-05"), { desde: "2025-10-21", hasta: "2025-12-09" });
  });
});

describe("armarSugerido con temporada", () => {
  const viernes = ["2026-11-27", "2026-11-20", "2026-11-13", "2026-11-06", "2026-10-30", "2026-10-23"];
  const base = {
    // Viernes 4-dic a las 14:00; entrega sábado 5-dic, un día. Historia: los 6 sábados anteriores (20 cocos).
    hoy: "2026-12-04", hora: 14, entrega: "2026-12-05", dias: 1, ultimoDato: "2026-12-03", mermaDesde: "2026-10-23",
    ventas: viernes.map((f) => ({ fecha: sumarDias(f, 1), bodega: "00301", item: "5028", descripcion: "COCO", subgrupo: "4002-FRUTA", unidades: 20 })),
    abiertas: dias("2026-10-01", 64).map((fecha) => ({ fecha, bodega: "00301" })),
    perfiles: [],
    compras: [{ item: "5028", comprado: 1000, ultimo_precio: 2000 }],
    maestro: [{ item: "5028", um: "UND" }],
    inventario: { porItem: new Map([["5028", new Map([["00301", { disponible: 0 }]])]]), fallidos: new Set(), consultadoEn: "x" },
  };
  // El año pasado, alrededor del 6 de diciembre de 2025: el triple.
  const ventaAnioAnterior = [...ventasCoco()].map(([fecha, unidades]) => ({ fecha, item: "5028", unidades }));

  it("sin la venta del año pasado, el sugerido es el de antes", () => {
    const r = armarSugerido(base);
    assert.equal(r.items[0].sedes["00301"].ventaEsperada, 20);
    assert.equal(r.items[0].temporada, null);
    assert.equal(r.parametros.temporada, false);
  });

  it("con el triple el año pasado, la venta esperada se duplica y se explica", () => {
    const r = armarSugerido({ ...base, ventaAnioAnterior });
    assert.equal(r.items[0].sedes["00301"].ventaEsperada, 40);
    assert.deepEqual(r.items[0].temporada, { factor: 2, anioAnterior: 3 });
    assert.equal(r.parametros.temporada, true);
  });
});
