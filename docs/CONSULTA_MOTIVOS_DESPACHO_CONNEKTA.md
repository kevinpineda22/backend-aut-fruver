# Consulta de los renglones de los despachos del fruver en Connekta

**Para qué:** confirmar, antes de prender el envío (§6.5), que el conector 249486 deja los renglones igual que el Excel de hoy. El conector fija el **motivo 03**, la unidad de negocio **001** y el concepto **607**, sin centro de costo, ubicación ni lote. Si los despachos que sube Viviana usan otro motivo, el envío entraría distinto de lo que ve Contabilidad. Es de una sola vez: no la usa el backend.

La réplica no sirve para esto: no copia los movimientos de inventario (`t470`). Medido 2026-11-27: las únicas tablas con motivo son compras, facturas y ventas POS.

## Consulta a registrar

**Nombre:** `merkahorro_fruver_motivos_co009`. Asignarla al **mismo consumidor** que `merkahorro_fruver_entradas`.

```sql
SELECT CASE WHEN D.f350_notas LIKE '%DESPACHO%FRUVER%' THEN 'DESPACHO' ELSE 'OTRO' END AS Origen, M.f470_id_motivo AS Motivo, M.f470_id_concepto AS Concepto, M.f470_id_un_movto AS UN, M.f470_rowid_ccosto_movto AS CCosto, COUNT(*) AS Lineas, COUNT(DISTINCT D.f350_rowid) AS Doctos
FROM dbo.t470_cm_movto_invent AS M INNER JOIN dbo.t350_co_docto_contable AS D ON D.f350_rowid = M.f470_rowid_docto
WHERE D.f350_id_co = '009' AND D.f350_id_tipo_docto = 'CTI' AND D.f350_ind_estado = 1 AND D.f350_fecha >= DATEADD(day, -30, GETDATE())
GROUP BY CASE WHEN D.f350_notas LIKE '%DESPACHO%FRUVER%' THEN 'DESPACHO' ELSE 'OTRO' END, M.f470_id_motivo, M.f470_id_concepto, M.f470_id_un_movto, M.f470_rowid_ccosto_movto
```

Connekta exige tres cosas de forma: sin `;`, sin `ORDER BY` y sin comentarios. Primera versión (2026-11-27): 500 con «Invalid column name 'f470_id_ccosto_movto'». Era la ÚNICA columna inválida, así que `f470_id_motivo`, `f470_id_concepto` y `f470_id_un_movto` existen. El centro de costo se guarda por rowid: `f470_rowid_ccosto_movto` (vacío o NULL = sin centro de costo). Si tampoco existe, quitar `CCosto` y su GROUP BY: el motivo es lo que más importa.

## Qué se decide con el resultado

| Si en `Origen = DESPACHO` aparece… | Entonces |
|---|---|
| Solo motivo `03`, UN `001`, concepto `607`, sin centro de costo | El conector deja lo mismo que el Excel. Se puede prender. |
| Otro motivo (p. ej. `01` o `02`) | Pedir que se cambie el motivo fijo del 249486, o usar otro conector. El backend no lo puede elegir: no viaja en el JSON. |
| Un centro de costo | La cuenta lo exige: el 249486 no lo manda y SIESA rechazaría el envío. Hay que agregarlo al conector. |

## Resultado (leída el 2026-11-27)

| Origen | Motivo | UN | Concepto | CCosto | Líneas | Doctos |
|---|---|---|---|---|---|---|
| DESPACHO | **02** | **002** | 607 | — | 12.016 | 130 |
| DESPACHO | 03 | 001 | 607 | — | 1.057 | 22 |
| DESPACHO | 03 | 002 | 607 | — | 1.057 | 22 |
| OTRO | 02 | 002 | 607 | — | 1.828 | 61 |

- **El despacho de hoy va con motivo 02 y UN 002** (130 de 152 documentos). El 249486 fija **motivo 03 y UN 001**: tal cual, los despachos entrarían distintos. **No se prende así.**
- El concepto 607 coincide, y ningún documento lleva centro de costo.
- Los 22 documentos con motivo 03 tienen cada renglón dos veces: una con UN 001 y otra con UN 002. Motivo 03 con UN 001 es justo lo que fija el 249486, así que alguien podría seguir usándolo (o el 252318). La consulta no dice qué conector creó cada documento.
- **Decisión pendiente:** copiar el 249486 en un conector propio del fruver con motivo 02 y UN 002, sin editar el original porque otro proceso podría estar usándolo. Después, cambiar `CONECTOR_DESPACHO` en `src/siesa/despachoDirecto.js`.

