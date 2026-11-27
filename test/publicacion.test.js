import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sugeridoAbierto } from "../src/envios/rutas.js";
import { sugeridoPublicado } from "../src/pedidos/reglas.js";
import { manejadorCompra, manejadorSugerido } from "../src/pedidos/rutas.js";

const respuestaFalsa = () => {
  const r = { codigo: 200, cuerpo: null };
  r.status = (c) => { r.codigo = c; return r; };
  r.json = (b) => { r.cuerpo = b; return r; };
  return r;
};
/** Si el manejador consulta la base antes de tiempo, la prueba revienta. */
const poolProhibido = { query: () => { throw new Error("no debía consultar la base"); } };
const reloj = (hora) => () => ({ fecha: "2026-11-09", hora });

/* Compras, 2026-11-27: las sedes envían el pedido «a cualquier hora». El portón de las 4:00 p. m. sigue en el
   código, apagado (RESTRINGIR_HORARIO_SUGERIDO), por si se vuelve a pedir. */
describe("horario del sugerido: a cualquier hora", () => {
  it("abierto a cualquier hora del día", () => {
    for (const hora of [0, 9, 12.5, 15 + 59 / 60, 16, 23.5]) assert.equal(sugeridoPublicado(hora), true, `hora ${hora}`);
  });

  it("si se vuelve a restringir, la frontera es exactamente las 16:00", () => {
    assert.equal(sugeridoPublicado(15 + 59 / 60, true), false);
    assert.equal(sugeridoPublicado(16, true), true);
    assert.equal(sugeridoPublicado(23.5, true), true);
    assert.equal(sugeridoPublicado(0, true), false);
  });

  it("Sugerido no espera a las 4:00 p. m.: a las 9:00 ya llega a validar los parámetros", async () => {
    const r = respuestaFalsa();
    await manejadorSugerido({ pool: poolProhibido, inventario: {}, reloj: reloj(9) })({ query: { entrega: "2026-11-09" } }, r);
    assert.equal(r.codigo, 400);
  });

  it("Sugerido pasa a calcular desde la hora", async () => {
    const r = respuestaFalsa();
    // Una entrega inválida corta en los parámetros: prueba que ya pasó el portón sin ir a la base.
    await manejadorSugerido({ pool: poolProhibido, inventario: {}, reloj: reloj(16) })({ query: { entrega: "2026-11-09" } }, r);
    assert.equal(r.codigo, 400);
  });

  it("Compra no espera: a cualquier hora llega a validar los parámetros", async () => {
    const r = respuestaFalsa();
    await manejadorCompra({ pool: poolProhibido, inventario: {}, supabase: {} })({ query: { entrega: "2000-01-01" } }, r);
    assert.equal(r.codigo, 400);
  });

  it("deja enviar en la mañana", () => {
    let siguio = false;
    sugeridoAbierto(reloj(9))({}, respuestaFalsa(), () => { siguio = true; });
    assert.equal(siguio, true);
  });

  it("deja enviar desde la hora", () => {
    let siguio = false;
    sugeridoAbierto(reloj(16))({}, respuestaFalsa(), () => { siguio = true; });
    assert.equal(siguio, true);
  });
});
