# Consulta de entradas en Connekta (anti-duplicado de la CEA)

Antes de mandar una entrada de almacén al conector 263231, el backend **pregunta a
SIESA** si ya hay una CEA de ese proveedor con ese número de factura. Hoy la CEA de
fruver se digita a mano: si existe y el sistema crea otra, el inventario del acopio
entra **dos veces** (lo que pasó en Traslados con la CTE).

Sirve para dos cosas:

1. **Antes de enviar:** si la CEA ya está, se adopta y no se crea otra.
2. **Después de enviar:** comprobar que quedó. `codigo: 0` del conector no prueba
   nada (ya pasó en el portal de proveedores); si no aparece, la entrada queda
   «sin confirmar».

Sin esta consulta el envío real **se niega**. La réplica no reemplaza esto: va horas atrás.

---

## 1. Registrar la consulta

**Nombre:** `merkahorro_fruver_entradas` (o el que se use, en `FRUVER_CONSULTA_ENTRADAS`).

> ⚠️ **A VALIDAR en Connekta.** Este SQL no se corrió. `t350` y su `f350_ind_estado`
> son los mismos de Traslados, pero el JOIN a la factura (`t451` /
> `f451_num_docto_referencia`) y al tercero (`t200`) son supuestos: ajustar los
> nombres a lo que muestre SIESA. Lo que importa es que **salgan esas columnas**.

```sql
SELECT LTRIM(RTRIM(D.f350_id_tipo_docto)) AS Tipo, D.f350_consec_docto AS Nro, D.f350_fecha AS Fecha, CASE WHEN D.f350_ind_estado = 2 THEN 'Anulado' ELSE CAST(D.f350_ind_estado AS varchar(2)) END AS Estado, LTRIM(RTRIM(T.f200_nit)) AS Nit, LTRIM(RTRIM(C.f451_num_docto_referencia)) AS Referencia
FROM dbo.t350_co_docto_contable AS D
INNER JOIN dbo.t451_cm_docto_compras AS C ON C.f451_rowid_docto = D.f350_rowid
INNER JOIN dbo.t200_mm_terceros AS T ON T.f200_rowid = D.f350_rowid_tercero
WHERE D.f350_fecha >= DATEADD(day, -7, GETDATE()) AND LTRIM(RTRIM(D.f350_id_tipo_docto)) IN ('CEA', 'DSE')
ORDER BY D.f350_consec_docto OFFSET 0 ROWS
```

| Columna | Para qué |
|---|---|
| `Tipo`, `Nro` | El documento (`CEA-00360200`). El backend solo mira `CEA`. |
| `Nit` | Se compara solo con los dígitos. |
| `Referencia` | La factura del proveedor. Se compara sin espacios de más y en mayúsculas. |
| `Estado` | Las anuladas **no** cuentan como existentes: el backend busca el texto «Anulad». El `2 = anulado` del CASE es **a confirmar** en SIESA; si el código es otro, cambiarlo ahí, no en el backend. |

Reglas de forma de Connekta: **sin `;` final, sin comentarios**, y `ORDER BY` solo
con `OFFSET 0 ROWS` (si no, 500 de sintaxis). Sin parámetros: trae la ventana
entera y el backend filtra.

**Volumen:** todas las CEA de la compañía son ~50.000 en 30 días (≈12.000 en 7, unas 12 páginas leídas una tras otra: el envío puede tardar); el backend lee
hasta 20 páginas de 1.000 y **lanza** si hay más (y entonces no envía). Si no
entra, achicar la ventana (la factura de fruver se sube en el día: 7 días
alcanza) o filtrar por la bodega PV009 si se puede llegar al movimiento.

## 2. Autorizar el consumidor

El par `CONNI_KEY` / `CONNI_TOKEN` del backend tiene que tener asignada esta
consulta. Connekta da **el mismo 401** para «sin permiso» y «no existe».
**Editar la consulta resetea los permisos**: hay que volver a asignarla.

## 3. Probar

Con `FRUVER_SIESA_SANDBOX=1` en local y la consulta registrada: aprobar una
entrada de una factura que **ya** esté en SIESA y darle «Enviar a SIESA». Tiene que
quedar «Ya estaba en SIESA como CEA-…» sin haber mandado nada. Si dice «No se
envió… no se pudo verificar», la consulta no responde: no prender el envío.

## Verificada 2026-11-24

Registrada en Connekta como `merkahorro_fruver_entradas` y leída con las credenciales del backend: 200 / codigo 0, columnas `LineaRegistro, Tipo, Nro, Fecha, Estado, Nit, Referencia`, 1.354 CEA del 18 al 24-nov (2 páginas de 1.000). Estado: `1` (1.297), `0` (17), `Anulado` (40). `buscar()` encontró una CEA real por NIT + factura (830081407 / CMEA637902 → 7540) y 0 con una factura inexistente.

- Trae TODAS las CEA de la compañía, no solo PV009. Sirve igual (mismo NIT + misma factura = misma factura), pero crece ~190 filas por día: con la ventana de 7 días queda lejos del tope de 20 páginas.
- Estado `0` cuenta como existente (no se reenvía). Es lo seguro.

## 2026-12-04: tiene que traer también las DSE

Las compras a **PVARIOS-FRUVER** (plaza, fincas, vendedores sin factura) van por **DSE**, no por CEA
(`src/siesa/entradaAlmacen.js`). El backend busca la DSE por tercero + referencia igual que la CEA.

Medido hoy: la consulta registrada trae **solo CEA** (1.387 filas, 0 DSE). Hay que cambiar el filtro a
`IN ('CEA', 'DSE')` (el SQL de arriba ya está así) y **volver a asignarla** al consumidor (editar resetea los permisos).

Mientras no traiga DSE, enviar una entrada de PVARIOS **se niega** («la consulta … no trae documentos DSE»):
sin esa lectura un reintento crearía dos DSE. Las CEA siguen funcionando igual.
