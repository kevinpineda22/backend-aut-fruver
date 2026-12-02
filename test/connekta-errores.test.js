import { test } from "node:test";
import assert from "node:assert/strict";
import { detalleError } from "../src/siesa/connekta.js";

/* Rechazo real del conector 264092 (prueba del despacho, 2026-12-02): sin existencia en PV009. */
test("el rechazo de SIESA por renglón se dice en claro, no como JSON", () => {
  const data = { codigo: 1, mensaje: "Error al importar el plano", detalle: [
    { f_nro_linea: "0", f_tipo_reg: "470", f_subtipo_reg: "1", f_version: "1", f_nivel: "0", f_valor: "Item:0005068Bodega:PV009",
      f_detalle: "Movto Inventario: Item sin cantidad disponible Faltante Inv.: -2.000000 Faltante Adic.: 0.0000" },
    { f_valor: "Item:0005098Bodega:PV009", f_detalle: "Movto Inventario: Item sin cantidad disponible Faltante Inv.: -1.250000 Faltante Adic.: 0.0000" },
  ] };
  assert.equal(detalleError(data),
    "Ítem 5068, bodega PV009: Movto Inventario: Item sin cantidad disponible Faltante Inv.: -2 Faltante Adic.: 0"
    + " · Ítem 5098, bodega PV009: Movto Inventario: Item sin cantidad disponible Faltante Inv.: -1.25 Faltante Adic.: 0");
});

test("lo que no son renglones de SIESA sigue igual", () => {
  assert.equal(detalleError({ detalle: "Conector no encontrado" }), "Conector no encontrado");
  assert.equal(detalleError({ Errores: [{ mensaje: "x" }] }), '[{"mensaje":"x"}]');
  assert.equal(detalleError(null), "sin respuesta");
});
