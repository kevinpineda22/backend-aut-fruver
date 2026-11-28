# Consulta de documentos del C.O. 009 en Connekta (despacho del fruver)

**Para qué:** saber con qué documento entra hoy a SIESA el despacho del CEDI fruver a las sedes, antes de automatizarlo. Después, la misma consulta sirve como anti-duplicado del envío, igual que `merkahorro_fruver_entradas` para la CEA.

## Lo que se sabe (medido 2026-11-27)

- **No es en tránsito.** La consulta de Traslados (`CTS`/`CTE`, 60 días, toda la compañía) no tiene **ni una** salida del C.O. 009. Las salidas sin uuid de Traslados son ajustes y licores.
- **Algo sí mueve el fruver.** Inventario de la réplica al 17-nov: las sedes tienen fruver en positivo y sin negativos (00301: 16.692 en 169 ítems), y el PV009 está casi vacío (2.420 en 18 ítems).
- **No son compras directas de las sedes.** En 30 días, el PV009 recibe 977 entradas de fruver (2.586 líneas). Cada sede recibe entre 10 y 32 documentos, casi todos de PVARIOS-FRUVER y pulpas, con pocas líneas cada uno.
- Lo más probable es la **transferencia directa** del Excel de Tomás, que Viviana sube con C.O. 009, PV009 → sede. La réplica no tiene documentos de inventario, así que no se puede comprobar desde ahí.

## Consulta a registrar

**Nombre:** `merkahorro_fruver_docs_co009`. Asignarla al **mismo consumidor** que `merkahorro_fruver_entradas`: el de este backend.

```sql
SELECT LTRIM(RTRIM(D.f350_id_tipo_docto)) AS Tipo, D.f350_consec_docto AS Nro, D.f350_id_clase_docto AS Clase, D.f350_fecha AS Fecha, D.f350_ind_estado AS Estado, D.f350_notas AS Notas
FROM dbo.t350_co_docto_contable AS D
WHERE D.f350_id_co = '009' AND D.f350_fecha >= DATEADD(day, -30, GETDATE())
```

Connekta exige tres cosas de forma: sin `;`, sin `ORDER BY` y sin comentarios. Si no, responde 500. Si `f350_id_clase_docto` no existe con ese nombre, quitar la columna: el tipo y las notas alcanzan para la primera pregunta.

## Qué se decide con el resultado

| Si aparece… | Entonces |
|---|---|
| Un tipo con notas «DESPACHO DE CEDI FRUVER …» | Ese es el documento de hoy. El envío se arma con **ese** formato, no con el de tránsito, y el anti-duplicado busca por fecha + sede en las notas. |
| Nada del despacho | El despacho no entra por el C.O. 009. Hay que preguntarle a Viviana o a Kevin por dónde entra. |

## Resultado (registrada por Johan y leída el 2026-11-27)

La consulta respondió 200, con 226 documentos en 30 días (29-oct al 27-nov). **Todos son `CTI` clase 67, es decir, transferencia DIRECTA.** De esos, 213 están aprobados (estado 1) y 13 anulados (estado 2). No hay ni un CTS/CTE.

- **El despacho diario:** entre 5 y 12 documentos por día, **uno por sede**. La nota es «DESPACHO DE CEDI FRUVER 22 DE NOVIEMBRE 2026» (128 documentos) o «DESPACHO CEDI FRUVER …» (31). **La nota no dice la sede**: varios documentos del mismo día tienen la misma nota.
- **Lo demás son traslados a mano:** «TRASLADO DE HASS OFERTA Y PLATANO OFERTA», «TRASLADO PENDIENTE CEDI A TIENDAS», «BONIFICACION CEDI», etc.
- **Choca con Traslados.** Ahí SIESA dejó de aceptar la clase 67 el 2026-08-18 y pasó a tránsito (conector 252844). El fruver sigue entrando por la 67, aprobado, todos los días.

**Para el anti-duplicado** hace falta saber a qué bodega fue cada CTI, y `t350` no lo tiene. Eso, o que nuestras notas lleven la sede y una marca propia.
