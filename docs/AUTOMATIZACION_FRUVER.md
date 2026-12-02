# Automatización Fruver — qué se pidió, qué se construyó y qué falta

Cada sede revisa **cuánto pedir de cada producto de fruver** (el sugerido, con su inventario y la cuenta que lleva a ese número), lo ajusta y **envía su pedido**. Compras recibe los pedidos en **Compra**, y **Seguimiento** muestra si las sedes siguieron el sugerido o lo cambiaron.

**Estado al 2026-11-06:** construido y probado en local. Falta correr el SQL en Supabase, subir backend y front, y asignar permisos (§6).

---

## 1. Lo pedido contra lo entregado

| # | Lo que se pidió | Estado | Cómo quedó |
|---|---|---|---|
| 1 | Un sugerido de compra para fruver | ✅ Hecho | Por sede y producto, con venta esperada, merma real e inventario en vivo de SIESA (§3). |
| 2 | Un sistema nuevo, "Automatización Fruver", fuera de Power BI, con ruta propia | ✅ Hecho | Ruta `/automatizacion-fruver`. Tres secciones: Sugerido, Compra y Seguimiento (§2). |
| 3 | Mismo frontend del panel de Power BI | ✅ Hecho | Mismo armazón (riel morado, hoja blanca) y mismas piezas visuales. |
| 4 | Backend aparte | ✅ Hecho | Repo `kevinpineda22/backend-aut-fruver`, desplegado en `https://backend-aut-fruver.vercel.app`. |
| 5 | Sencillo y fácil de leer: el inventario de cada sede y el sugerido | ✅ Hecho | Por producto: inventario hoy, venta esperada, sugerido y lo que se pide. El resto aparece al tocar el producto. |
| 6 | Mostrar cómo se calcula el sugerido, en pantalla y en el código | ✅ Hecho | Recuadro "¿Cómo se calcula?", la cuenta de cada producto, `src/pedidos/reglas.js` y el `README.md` (§3). |
| 7 | Quitar los QR por completo | ✅ Hecho | Sin adhesivos ni escáner. El líder elige su sede en una lista. |
| 8 | El sugerido se puede cambiar; se nota con color que no es el inicial, y hay botón para volver al sugerido | ✅ Hecho | El renglón cambiado se pinta en **ámbar** y muestra "Volver al sugerido (X)". |
| 9 | Botón de enviar al final de la lista; agrupa todo lo pedido | ✅ Hecho | Al final: resumen (productos, cambiados, quitados, agregados) y **Enviar pedido**, con confirmación. |
| 10 | Quitar un producto del pedido, de forma muy clara; agregar los que el sistema no sugirió | ✅ Hecho | "Quitar del pedido" (queda gris y tachado, con "Volver a pedir"). "Agregar" en los no sugeridos (azul), y "¿Falta un producto?" para los que la sede no vende. |
| 11 | Lo enviado se guarda en el módulo Compra | ✅ Hecho | Compra suma lo que pidió cada sede que envió y descuenta el acopio. Muestra qué sedes enviaron y cuáles no. |
| 12 | Seguimiento: si el líder pidió lo sugerido, si cambió, cuánto, si quitó o agregó | ✅ Hecho | Sección **Seguimiento**: por sede y por pedido, con el detalle de cada producto (§2.3). |
| 13 | Usar después los QR que ya tienen las tiendas | ⏳ Pendiente | Falta saber qué lleva ese QR (§6). |

---

## 2. Funcionalidades

Ruta: `https://merkahorro.com/automatizacion-fruver`. Cada sección tiene su permiso (§5).

**Horario:** Sugerido se publica cada día a las **4:00 p. m.** (hora de Colombia), porque durante el día la base sigue cambiando. Antes de esa hora muestra un aviso y no se puede enviar pedidos. Compra y Seguimiento están disponibles todo el día.

### 2.1 Sugerido — el líder de sede

1. **Elige su sede** (el navegador la recuerda), cuándo llega el pedido y cuántos días cubre.
2. **Revisa la lista.** Por producto: inventario hoy, venta esperada, sugerido y el campo **Pedir**, que arranca con el sugerido. Primero salen los que hay que pedir.
3. **Ajusta.** Cada renglón cambia de aspecto según lo que hizo el líder:

   | Lo que hizo | Cómo se ve | Para deshacer |
   |---|---|---|
   | Nada | Normal, va lo sugerido | — |
   | Cambió la cantidad | **Ámbar** | "Volver al sugerido (X)" |
   | Quitó el producto | **Gris y tachado**, "No se pide" | "Volver a pedir X" |
   | Agregó uno no sugerido | **Azul**, "Agregado por usted" | "Quitar del pedido" |
   | Agregó y no escribió cantidad | **Rojo**, "Escriba la cantidad" | Escribirla o quitarlo |

   Para pedir un producto que la sede no vende: "¿Falta un producto?" al final de la lista.
4. **Envía.** Al final: el resumen y **Enviar pedido**. Pide confirmar ("Después de enviarlo no se puede cambiar"). No deja enviar si falta una cantidad o si no hay nada para pedir.

Extras: buscar, ver "Todos / En el pedido / Mis cambios", y la cuenta de cada producto al tocar su nombre. Lo que el líder cambia se guarda solo en el servidor hasta que envía (`fruver_borradores_sugerido`, `sql/009`; Líderes, 2026-11-27: «podrían cambiar de equipo»): si cierra la página o entra desde otro equipo con la misma sede y fecha de entrega, lo encuentra igual. Se guarda un momento después de que deja de escribir, con una copia en el navegador por si el servidor no responde. Cada guardado lleva la versión que tenía la pantalla: una pestaña vieja no pisa lo escrito en otro equipo (409 → carga lo último y avisa). Al enviar, el backend borra el borrador.

Ya enviado, la sección muestra el pedido en solo lectura: quién lo envió, a qué hora, y cada producto con su cambio.

### 2.2 Compra — compras

- **Pedidos de las sedes:** cuáles enviaron (quién y a qué hora) y cuáles no.
- **Consolidado:** por producto, la venta esperada, el **pedido de tiendas** (suma de lo que pidieron las sedes que enviaron), el inventario del acopio (PV009), cuánto **comprar** y el valor estimado. Las sedes que no enviaron no suman.
- **Detalle por producto:** lo que pidió cada sede, si fue como se sugirió, cambiado o agregado, y el sugerido.
- **Vista de una sede:** todas las columnas del cálculo más "Pidió la sede". **Descargar Excel** con sugerido y pedido por sede.

### 2.3 Seguimiento

Filtros: rango de fechas de entrega y sede.

- **Resumen:** porcentaje **igual al sugerido**, pedidos enviados, cambios (cambiados, quitados, agregados) y **diferencia en plata**.
- **Por sede:** las mismas medidas, una fila por sede. Se ve qué líder sigue el sugerido y cuál lo cambia mucho.
- **Pedidos:** uno por fila. Al tocarlo, cada producto con sugerido, lo pedido, la diferencia (en unidades y %) y el tipo de cambio. Los cambios salen primero, el de más plata arriba.

Cómo se mide:
- **Igual al sugerido** = de los productos que sugirió el sistema, cuántos se pidieron con la misma cantidad. Lo agregado no entra (no había sugerido que seguir).
- **Diferencia en plata** = Σ (pedido − sugerido) × último precio de compra. Positiva: se pidió más que lo sugerido. Negativa: menos.

### 2.4 Asertividad

¿Qué tan fiable es el sugerido? Día por día, todas las sedes juntas: lo que el sistema esperaba vender contra lo que se vendió. Rediseñada el 20-nov-2026 (antes tenía gráficos y cuatro niveles que no se entendían).

Filtro: última semana, 2 semanas (por defecto) o 4 semanas.

- **Arriba, tres números:** el acierto del período («de cada $100 vendidos, el sistema previó bien $X»), si espera vender de más o de menos, y el producto que más falla (el de más plata errada entre los que aciertan menos de 80 %).
- **Día por día:** día · el sistema esperaba vender · se vendió · diferencia · acierto. Al tocar un día, producto por producto, del que más falló al que menos (10 primero; «Ver todos» para el resto).
- **Dónde se equivoca más plata:** los 10 productos del período con más plata errada.
- Acierto en verde desde 80 %, ámbar desde 70 %, rojo debajo.
- Si la venta de alguna sede todavía no llegó (suele pasar con el último día), el día dice «Faltan datos de N sedes» y se compara solo con las que llegaron.

Cada día se recalcula con la fórmula del sugerido y solo con lo que había antes de ese día: **da lo mismo que se mostró** (comprobado contra la foto guardada del 18-nov: 178 de 178 productos iguales). Límite: un día de agotado la venta es menor que la demanda.

Medido el 20-nov-2026 (réplica hasta el 19): acierto **77 %** en 2 semanas (esperó 5 % de más), **73 %** en 4 semanas (6 % de menos). Los jueves aciertan menos (65–77 %): venden 2–3× más y varían más.

### 2.5 Cumplimiento de proveedores (nivel de servicio de entrega)

De lo que se le compró a cada proveedor, ¿cuánto llegó? Compara las **compras** de Operaciones (qué se le pidió a quién) con los **recibos** (qué llegó). Filtro: rango de fechas de entrega (por defecto, los últimos 30 días hasta ayer).

- **Cumplimiento** = de cada $100 comprados, cuántos llegaron. Por renglón (entrega × producto × proveedor) cuenta lo menor entre recibido y comprado: **lo que llega de más no compensa lo que faltó** y se muestra aparte («Llegó de más»). Ponderado en plata. Meta en pantalla: 95 % (verde ≥ 95 %, ámbar ≥ 85 %, rojo debajo).
- **Renglón completo** = llegó al menos el 98 % de lo comprado (tolerancia de báscula).
- Por proveedor (al tocarlo, por producto), por entrega y renglón por renglón (filtro por proveedor y «solo los que no llegaron completos»).

Reglas:

- Solo entregas **ya pasadas** y con **al menos un recibo registrado**. Una entrega con compras y sin ningún recibo no se mide (se avisa): no se registró el recibo, no es que no llegó nada.
- En una entrega con recibos, un producto comprado sin recibo cuenta como **no entregado** («Sin recibo»).
- Recibo por compra → el proveedor de esa compra. Recibo a ciegas **con proveedor** → ese proveedor. Recibo a ciegas **sin proveedor** → si a ese producto se le compró a un solo proveedor ese día, a él; si a varios, **no se puede atribuir** y queda fuera (se avisa). Por eso el recibo a ciegas ahora acepta el proveedor (ver §4).
- Costo para ponderar: el de la compra → el promedio del producto en el período → el último costo de compra en SIESA (90 días). Hoy casi todas las compras quedan con costo pendiente, así que el respaldo es la regla; la pantalla avisa cuántos renglones usan costo estimado.

Primera medición (18 nov 2026): 2 entregas, 5 renglones, 58 % de cumplimiento — el 12 nov solo se registró el recibo de la papa. Con tan pocas operaciones el número todavía no dice nada de los proveedores.

### 2.6 Proveedores — SIESA manda (2026-11-23)

Antes era un directorio propio con alta y baja. Ahora **los proveedores los crea Contabilidad en SIESA**; Fruver no crea ni borra.

| Dato | Quién lo pone | Dónde vive |
|---|---|---|
| NIT, razón social, sucursales | Contabilidad, en SIESA | Consulta Connekta `merkahorro_terceros_dev_cotiz` (override: `FRUVER_PROVEEDORES_CONSULTA`) |
| Portafolio, contacto principal, contactos adicionales | Adolfo (admin Fruver) | `proveedores_fruver` (RPC de siempre: `fruver_guardar_proveedor_con_contactos`) |
| Dirección o local | Adolfo | `fruver_proveedores_ubicacion` (`sql/006`) |

- **Lectura de SIESA**: ~3.640 NIT en 4 páginas de 1.000. Se agrupa por NIT (prefiere `IdCia` 1) y se guarda copia en `fruver_proveedores_siesa_copia` (12 h). Si Connekta falla, se usa la copia y la pantalla lo dice; sin copia, 503.
- **«Actualizar desde SIESA»** (`POST /api/fruver/proveedores/siesa/actualizar`): para ver un proveedor que Contabilidad acaba de crear. Abrir la ficha de un NIT desconocido también fuerza una lectura.
- **Guardar** exige que el NIT esté en SIESA (si no, 409; si SIESA no responde, 503). La razón social y el nombre comercial se pisan con los de SIESA: el payload del front **no lleva identidad**.
- **Un proveedor sin portafolio** puede guardar solo su dirección o local.
- `POST /` y `DELETE /:nit` responden 405 con el motivo.
- Medido (2026-11-23): de los 33 proveedores con portafolio, 31 están en SIESA.

### 2.7 Motivos en el recibo y Auditoría (2026-11-23)

**Motivos en el recibo.** El recibo es a ciegas: el motivo NO se pide al capturar (revelaría lo comprado). Se pide en el resumen, para cada producto **recibido** con diferencia contra lo comprado a ese proveedor. Acción `recibo_novedades` (sección Recibo): `{ nit, lineas: [{ item, motivo, observacion }] }`.
- Motivos (`MOTIVOS_RECIBO`, gemelo en el front `operacionesVista.js`): Faltante del proveedor · Producto rechazado por calidad · Entrega parcial: el resto llega en otro recibo · Exceso enviado por el proveedor · Diferencia de peso o de empaque · Otro (exige observación).
- Se guardan en `estado.novedadesRecibo`; el último motivo de un (proveedor, producto) reemplaza al anterior y el evento guarda ambos.
- Diferencia sin motivo = alerta `RECIBO_SIN_MOTIVO` (no bloquea: el recibo ya quedó guardado). Se ve en Seguimiento y en Auditoría.

**Auditoría** (`/automatizacion-fruver/auditoria`, siempre `enforce`). Para Viviana: revisa facturas y el consolidado de despacho, y es quien sube la información a SIESA.
- `GET /api/fruver/operaciones/auditoria?entrega` → la operación + `facturas` (por proveedor y producto: comprado, recibido, diferencia, motivo, costo de cada compra, valor comprado y valor recibido) + `reporteDespacho`.
- **Corrige costos, nunca cantidades.** Puede registrar `costo`; un `ajuste` desde Auditoría responde 403 («Auditoría puede corregir costos, no cantidades»). La regla está en el backend (`seccionesDeAccion`, `operaciones/rutas.js`), no solo en la pantalla.
- El motivo del costo lo arma la pantalla con el N.º de factura y el valor anterior.
- La pantalla rechaza «2.150»: en una factura son $2.150, pero el parser lo leería como 2,15.
- Valor con costo pendiente = «Pendiente», nunca un número inventado. Los 2 que no (`1036640587` «MACHETICO DEL WEY» y `1111` «pruebas de platano») se ven con la marca «No está en SIESA» y no se pueden editar.

---

## 3. Cómo se calcula el sugerido

Fruver = grupo `40-LEGUMBRE` de SIESA, **pero solo los productos que se piden al CEDI**: la lista de `src/pedidos/productosQueSePiden.js` (178 códigos, del Excel «Producto que se compra», 2026-12-02). Para cambiarla, editar ese archivo y desplegar.

- **Lo vendido que no está en la lista no sale.** Al 2-dic eran 75 productos: pulpas, zumos, ajíes, paquetes de verdura armados en tienda… Tampoco se consulta su inventario en SIESA (el sugerido real bajó de ~30 s a 16 s).
- **Lo que está en la lista y no tiene venta en la historia tampoco sale: no hay de dónde sugerir.** Al 2-dic eran 31: las 26 OFERTA para paqueteo, acelga, 3 aromáticas y las bandejas de champiñón 188444/188445. Ojo: las que se venden son las 188414/188415.
- El Excel trae dos nombres con un mismo código: 179773 (plátano verde y maduro extra) y 5075 (zukini y zukini amarillo). En SIESA es un solo producto cada uno.

Para cada sede y cada producto:

| Paso | Qué es | Cálculo |
|---|---|---|
| 1 | Inventario hoy | Disponible en SIESA en este momento. |
| 2 | Se vende antes de recibir | Lo que falta vender hoy (según cómo vende la sede hora por hora) + la venta esperada de los días antes de la entrega. |
| 3 | Quedan al recibir | Inventario hoy − se vende antes de recibir. Nunca menos de 0. |
| 4 | Venta esperada | Promedio de lo vendido el **mismo día de la semana** en las últimas 6 semanas en que la sede abrió, sin el día más alto ni el más bajo, **ajustado por la quincena** (ver abajo). Se suma por cada día que cubre el pedido. |
| 5 | Merma | (comprado − vendido) ÷ comprado en los últimos 42 días, con tope de 25 %. |
| 6 | Hay que tener | Venta esperada ÷ (1 − merma). |
| 7 | **Sugerido** | Hay que tener − quedan al recibir, nunca negativo. Se redondea hacia arriba desde 0,2. |

Casos especiales:

- **Se arma en tienda** (paquetes, bandejas): si se vende más de 1,5 veces lo que se compra con ese código, tiene sugerido por sede pero **no suma a la compra**.
- **Inventario no leído:** el producto sale "Sin dato", nunca en 0. Si falla más del 20 % de los productos, el sistema avisa en vez de calcular.

**Ajuste por quincena (2026-11-18).** Los días siguientes al pago (15 y 30) fruver vende 20–28 % más, y a mitad de quincena ~25 % menos. El promedio de 6 semanas mezclaba las dos fases y se equivocaba para los dos lados. Ahora el sistema aprende ese patrón con las últimas 12 semanas de venta y lo aplica al día que se pronostica.

¿Qué tan fiable es? **La fuente es la sección Asertividad del panel** (se recalcula con cada venta nueva). Foto del 18 nov 2026, 16 semanas (29 jul → 17 nov), error ponderado en plata:

| Nivel | Antes | Con quincena | Repetir la semana pasada |
|---|---|---|---|
| Sede × producto × día | 41,0 % | 36,8 % | ~60 % |
| Consolidado × semana (la compra) | 20,6 % | 14,4 % | ~38 % |

Límites: no corrige festivos; empeora la víspera del pago; la venta real subestima la demanda los días de agotado; mide el pronóstico, no el pedido (el inventario histórico por bodega no está en la réplica).

Dónde vive: `src/pedidos/reglas.js` y `src/pedidos/sugerido.js` en el backend; `sugerido/sugeridoVista.js` en el front arma la cuenta que se muestra.

---

## 4. Lo que se guarda

Tablas en el Supabase de la intranet (`sql/002_pedidos_enviados.sql`):

| Tabla | Qué guarda |
|---|---|
| `fruver_envios` | Un pedido por sede y fecha de entrega: días que cubre, quién lo envió y cuándo, y con qué datos se calculó el sugerido. |
| `fruver_envio_lineas` | Un renglón por producto: sugerido que vio el líder, cantidad pedida, **origen** (`sugerido`, `modificado`, `quitado`, `agregado`) y los datos del cálculo (inventario, venta esperada, merma, precio). |

- Encabezado y renglones se guardan en **una transacción** (`fruver_registrar_envio`): nunca queda un pedido a medias.
- Una sede envía **una vez** por fecha de entrega.
- RLS sin políticas: solo el backend, con la clave secreta, lee y escribe.

**Foto diaria del sugerido de compra (2026-11-18, `sql/005_fotos_sugerido.sql`).** Todos los días, poco después de la publicación de las 4:00 p. m., el sistema guarda el sugerido de compra de la entrega de mañana (1 día): por producto, cuánto recomendó comprar y con qué datos (venta esperada, merma, inventario del acopio y de cada sede). Tablas `fruver_sugerido_fotos` y `fruver_sugerido_foto_items`. Es la base para medir **sugerido contra comprado contra vendido** y para pulir la fórmula. Una foto por día; la primera vale.

**Recibo a ciegas con proveedor (2026-11-18, compatible hacia atrás).** `POST /api/fruver/operaciones/recibo` con `tipo: "recibo_ciego"` acepta en cada línea un `nit` **opcional**:

```json
{ "tipo": "recibo_ciego", "solicitud": "<uuid>", "version": 5,
  "lineas": [ { "solicitud": "<uuid>", "item": "5167", "nit": "43168338", "cantidad": 9.5 },
              { "solicitud": "<uuid>", "item": "5167", "nit": "98567962", "cantidad": 10 } ] }
```

- Sin `nit` funciona igual que antes (un front que no lo manda no se rompe).
- Con `nit`: tiene que existir una compra vigente de ese producto a ese proveedor en la entrega (si no, 400). El recibo se guarda con su `nit`.
- Repetido = mismo producto **y** mismo proveedor (el mismo producto de dos proveedores en un recibo es válido).
- La vista del recibo (`vistaRecibo`) trae, por producto, `proveedores: [{ nit, nombre }]` — **sin cantidades**, para que siga siendo a ciegas — y cada recibo trae su `nit` cuando se conoce.
- Para el front de Recibo (equipo de Kevin): mostrar el selector de proveedor cuando el producto tiene más de uno en `proveedores`; con uno solo, mandarlo sin preguntar.

---

## 5. Permisos

| Permiso (asignado en Usuarios) | Qué abre |
|---|---|
| Automatización Fruver (todo) — `/automatizacion-fruver` | Todas las secciones. |
| Sugerido por sede (líder) — `/automatizacion-fruver/sugerido` | Ver el sugerido y enviar el pedido. Para los líderes de sede. |
| Compra consolidada — `/automatizacion-fruver/pedidos` | Compra. |
| Seguimiento del sugerido — `/automatizacion-fruver/seguimiento` | Seguimiento. |
| Asertividad del sugerido — `/automatizacion-fruver/asertividad` | Asertividad. |
| Auditoría de facturas Fruver — `/automatizacion-fruver/auditoria` | Auditoría (Viviana). Corrige costos, no cantidades. **Siempre exige sesión.** |
| Cumplimiento de proveedores Fruver — `/automatizacion-fruver/cumplimiento` | Cumplimiento. **Siempre exige sesión** (como Operaciones), aunque `FRUVER_AUTH` esté en `report`. |

- El **admin no tiene pase directo**: también hay que asignarle la ruta.
- Sin usuario identificado no se envía nada, en ningún modo.
- Hoy un líder puede elegir cualquier sede. Cuando se adapten los QR de las tiendas, el QR puede fijar la sede.

---

## 6. Lo que falta

| Pendiente | Por qué importa |
|---|---|
| Correr `sql/002_pedidos_enviados.sql` en el Supabase de la intranet | Sin las tablas, enviar falla y Compra sale sin pedidos (con aviso). |
| `SUPABASE_SERVICE_ROLE_KEY` en Vercel | La necesita el backend para guardar y leer los pedidos. |
| Subir backend y front, y asignar permisos | Las pantallas están en la rama `Johan`. |
| Pasar `FRUVER_AUTH` de `report` a `enforce` | Hoy el sugerido responde sin sesión (modo de transición). Enviar ya exige usuario. |
| Adaptar a los QR que ya tienen las tiendas | Saber qué lleva ese QR para que abra la sede correcta (y la fije). |
| Reabrir un pedido enviado | Hoy enviado = cerrado. Si un líder se equivoca, no hay forma de corregir. |
| Hora de corte | Acordar con compras hasta qué hora pueden enviar las sedes. |
| Villahermosa (`00201`) | Compra fruver por su cuenta: confirmar con compras si envía pedido. |
| Festivos | Un festivo no se distingue de un día normal en el cálculo. |
| Líder contra sistema, contra la venta real | Asertividad mide el pronóstico del sistema. Falta comparar lo que PIDIÓ el líder con lo que se vendió: ¿quién acertó más? |
| Correr `sql/005_fotos_sugerido.sql` y poner `CRON_SECRET` en Vercel | Sin las dos, la foto diaria del sugerido no se guarda. Cada día sin foto es un dato perdido para siempre. |
| Sección "Sugerido contra comprado" | Con unas semanas de fotos: lo que recomendó el sistema contra la compra real de SIESA y la venta real, por producto. |
| **Entrada de almacén: prender el envío** | El código está (§6.1), apagado. Falta: registrar la consulta `merkahorro_fruver_entradas` en Connekta (docs/CONSULTA_ENTRADAS_CONNEKTA.md), probar en sandbox, la orden a Contabilidad (2026-11-27: «están esperando nuestra orden» para dejar de digitar la CEA) y recién ahí `FRUVER_ENTRADA_SIESA=1`. |
| **Despacho a SIESA: prender el envío** | El código está (§6.5), apagado. Conector propio 264092 (CTI / 67 / estado 1 / motivo 02 / UN 002) ya está en `CONECTOR_DESPACHO`. Falta: acordar con Viviana el día en que deja el Excel del despacho y recién ahí `FRUVER_DESPACHO_SIESA=1`. |
| Correr `sql/006_proveedores_siesa.sql` antes del deploy | Sin ella, la ficha abre con aviso pero no guarda dirección ni local, y no hay copia de SIESA de respaldo. |
| Teléfono y dirección desde SIESA | La consulta de Connekta no los trae. Si Johan le agrega columnas (`telefono`, `direccion`, `contacto`, `correo`), la ficha ya los muestra. |
| Proveedor en el front del recibo a ciegas | El backend ya lo acepta (§4). Sin él, un producto comprado a dos proveedores y recibido a ciegas no se puede medir en Cumplimiento. |
| Costo en la compra | Casi todas las compras quedan con costo pendiente; Cumplimiento pondera con el último costo de SIESA. |
| **Correr `sql/007_novedades_sede.sql` antes del deploy** | Sin ella, Averías y transformaciones falla al consultar y al reportar (§6.7). |
| **Correr `sql/008_margen_venta.sql` antes del deploy** y asignar `/automatizacion-fruver/margen` | Sin ella, Margen de venta no consulta ni guarda (§6.8). |
| **Correr `sql/009_borrador_sugerido.sql` antes del deploy** | Sin ella, el sugerido de la sede avisa «No se pudo traer del servidor…» y el borrador queda solo en el navegador (como antes). Enviar el pedido sigue funcionando. |
| Dos NIT del directorio no están en SIESA | `1036640587` «EL WEY» (¿real? → Contabilidad lo crea) y `1111` «aa» (parece de prueba → quitarle el portafolio). Ninguna compra los usa. Compra ya no los muestra (§6.10). |
| Niveles de servicio | Tomás tiene un informe en Python (`analitica/`) de una ventana fija (10–18 nov). Parte ya está en Asertividad y Cumplimiento; falta decidir qué indicadores pasar a pantalla. |

### 6.1 Entrada de almacén a SIESA desde el recibo — envío hecho, APAGADO (2026-11-24)

Pedido (punto 2): «la entrada de almacén a SIESA se hace en recibo, no en compra».

**Qué hay hoy (2026-11-24):** Viviana, en Auditoría, aprueba la factura de cada proveedor (N.º de factura + "cantidades coinciden" + "costos coinciden"). El backend arma el JSON del conector y lo guarda en `estado.entradasSiesa` con `estado: "prueba"` (= aprobada, sin enviar; el nombre quedó del modo prueba y hay datos guardados con él). Después, **«Enviar a SIESA»** es un paso aparte, con confirmación. Hoy Viviana sube a mano el Excel de la app de Tomás (Apps Script); este flujo lo reemplaza cuando se prenda el envío.

**El envío está escrito y APAGADO.** Sin variables no sale nada: la pantalla dice «Envío a SIESA sin activar» y que se suba con el Excel.

| Variable | Qué hace |
|---|---|
| `FRUVER_ENTRADA_SIESA=1` | Autoriza el envío real. **No prender** sin el acuerdo con Contabilidad (abajo, «El riesgo»). |
| `FRUVER_SIESA_SANDBOX=1` | Corta justo antes del POST, con el JSON armado; deja la entrada «En SIESA (sandbox)» con docto `SANDBOX-CEA-…`. **Se ignora con `NODE_ENV=production`** (y lo grita en el log). |
| `FRUVER_CONSULTA_ENTRADAS` | Nombre de la consulta de Connekta del anti-duplicado (por defecto `merkahorro_fruver_entradas`). Sin ella registrada, el envío real **se niega** (503). En sandbox, si no hay Connekta, se salta la verificación. |

**El flujo** (`src/siesa/entradaFlujo.js`), acción `entrada_siesa_enviar` (solo `auditoria`):
1. Guarda «enviando» con la versión de la pantalla. Si otro guardó antes, o ya hay un envío en curso, choca acá y a SIESA no va nada.
2. Pregunta a SIESA (Connekta) si ya hay una CEA de ese NIT con esa factura. Si existe, **la adopta** (`externa: true`) y no crea otra. Si no se puede preguntar, **no manda** (queda «No se envió», o sigue «sin confirmar» si ya lo estaba).
3. Un solo POST al conector, sin reintento interno (`src/siesa/entradaEnvio.js`).
4. Relee la consulta: `codigo: 0` sin ver la CEA queda **«Envío sin confirmar»** (`incierto`), no «En SIESA».
5. Guarda el resultado sobre la versión más nueva, con reintentos (lo de SIESA ya pasó). Si aun así no se guarda, queda «enviando»; a los 10 minutos se trata como sin confirmar y se puede reintentar (el paso 2 encuentra la CEA).

| Estado | Pantalla | Qué se puede hacer |
|---|---|---|
| `prueba` | Entrada aprobada — todavía no se envió | Enviar · Anular |
| `enviando` | Enviando a SIESA desde las HH:MM | Esperar (10 min) |
| `enviado` | En SIESA como CEA-… (azul, **nunca verde**). Dice si quedó aprobada o en elaboración, según lo que lee de SIESA (`estadoSiesa`); en elaboración, aviso ámbar | Nada: se anula en SIESA |
| `fallido` | No se envió (con el motivo de SIESA) | Reintentar · Anular |
| `incierto` | Envío sin confirmar — «no la suba con el Excel» | Verificar en SIESA y reintentar (no se anula) |

**No probado contra SIESA de verdad:** ni el POST ni la consulta corrieron contra Connekta. Los nombres de tablas del SQL de la consulta son a validar (ver la guía).

| Pieza | Dónde |
|---|---|
| Armado del JSON (puro) | `src/siesa/entradaAlmacen.js` (`armarEntradaAlmacen`) |
| Acciones `entrada_siesa` / `entrada_siesa_anular` / `entrada_siesa_enviar` (solo `auditoria`) | `src/operaciones/reglas.js`, `rutas.js` |
| Envío (POST, sandbox, consulta) y flujo (dos guardados) | `src/siesa/entradaEnvio.js`, `src/siesa/entradaFlujo.js` |
| Pantalla | front `auditoria/AuditoriaFruver.jsx` (`EntradaSiesa`) |
| Tests | `test/entrada-almacen.test.js`, `entrada-envio.test.js`, `entrada-flujo.test.js`, front `AuditoriaEntrada.test.jsx` |

**Conector 263231 `Entrada_Compras_Merkahorro`** (copia; el 202597 es el original):
- Fijo en el conector: C.O. docto 001, clase 408, concepto 401, motivo 01, comprador 901150440, COP, liquida impuestos (SIESA los calcula), consecutivo automático y **estado**. Era 0 = en elaboración; el 2026-11-27 Johan pidió que entre **aprobada**: se cambia a 1 en la definición del 263231 (zona Documentos, como el 252844 de Traslados). No viaja en el JSON, así que el backend no lo puede asegurar: lo **lee** en la relectura (`Estado` de la consulta: 1 = aprobada, 0 = en elaboración) y lo guarda en `estadoSiesa`. Si una entrada nueva sale en elaboración, el conector no quedó cambiado.
- Variables que mandamos: Documentos (`Id_tipo_docto` CEA, `Fecha_AAAAMMDD`, `TerceroNIT`, `Notas_doc` = proveedor, `sucursal` 001, `Documento_referencia` = factura, máx. 12) y Movimientos (`Bodega` PV009, `CO_movimiento` 009, `Unidad_negocio` 002, `Unidad_medida`, **`Camtidad`** — así, mal escrito, es el nombre del conector —, `Valor_bruto` = recibido × costo sin impuestos, `ITEM`, `Nro_registro` 1, 2, 3…).
- `CO_movimiento` lo volvió variable Johan (venía fijo en 001; fruver usa 009). Valores medidos en la réplica: 313 CEA de 42 proveedores en PV009, todas UN 002 / C.O. 009 / sucursal 001.

**Reglas:** una entrada **por factura** (Auditoría, 2026-11-27: un proveedor puede traer varias el mismo día): Viviana marca las compras de cada una (`compras: [id]` en la acción; sin lista = todo lo pendiente) y lo que no marca queda en `pendientes`. **Cada compra entra con su costo** (Contabilidad, 2026-11-27: «son cuentas diferentes»): lo recibido se reparte en el orden en que se compró (`repartirRecibido`; lo de más queda en la última) y cada (ítem, costo) es un renglón, así que el mismo ítem a dos costos va en dos renglones. Un costo $0 (bonificación) va en $0. No aprueba con costos pendientes o diferencias sin motivo **de las compras elegidas**, ni sin nada recibido; una factura no se usa dos veces; enviar y anular llevan `entrada` (id), y sin él solo funcionan si el proveedor tiene una sola entrada. Anular pide motivo y libera sus compras. Las aprobadas antes del 2026-11-27 no guardan `compras`: cubren todo el proveedor y se comparan al costo promedio, como se armaron. ⚠️ Sin medir todavía: si SIESA acepta el mismo ítem en dos renglones de una CEA. Si no, el envío queda «fallido» con el mensaje de SIESA y no se crea nada. Si después de aprobar cambia un costo o lo recibido, sale la alerta `ENTRADA_DESACTUALIZADA` (hay que anular y volver a aprobar).

**Limitaciones:** un proveedor con dos facturas en la misma entrega no se puede separar todavía. La DSE (proveedores sin factura electrónica) no está cubierta. La entrada solo sirve si el recibo se hace en esta app (hoy se hace en la de Tomás).

**Para prender el envío real, en orden:** (1) registrar y autorizar la consulta (guía `docs/CONSULTA_ENTRADAS_CONNEKTA.md`) y ver que devuelve las CEA de fruver; (2) probar en local con `FRUVER_SIESA_SANDBOX=1`; (3) acuerdo con Contabilidad de que la CEA manual se deja de digitar, y desde qué fecha; (4) `FRUVER_ENTRADA_SIESA=1` en Vercel y la primera con Viviana mirando en SIESA. Preguntar si existe copia del conector en QA. **Por qué no la réplica para el anti-duplicado:** va horas atrás (medido: compras sincronizada 13:00 Z, consulta 19:18 Z); una CEA digitada a mano esa mañana no estaría.

**Contexto histórico (antes del modo prueba):**

**Cómo entra hoy (medido el 2026-11-23 en `merkahorro_siesa.compras`, 30 días, ítems fruver):**

| Qué | Dato |
|---|---|
| Documento | **CEA** «ENTRADAS DE ALMACEN» (120 doctos, 10 proveedores) y **DSE** «DOCTO ENTRADAS DE ALMACEN OTRAS COMPRAS» (62 doctos, 1 proveedor) |
| Bodega / C.O. | **PV009** (centro de acopio), C.O. 001 o 009. Villahermosa (00201, C.O. 002) compra por su cuenta |
| Orden de compra | Ninguna (0 de 182 con `docto_orden`) |
| Referencia | N.º de factura electrónica en `docto_referencia` («FE 36661») |
| Quién | Digita casi todo **ximena.cataño** (124 doctos); aprueba **leidy.berrio** |

**El riesgo:** la entrada YA se hace a mano. Si el sistema la crea y la CEA manual sigue, el inventario entra **dos veces** (es lo que pasó en Traslados con la CTE; ver backend-traslado `sql/034`).

**Lo que hay que resolver antes de escribir código:**
1. Con Contabilidad: ¿el sistema reemplaza la CEA manual? Si sí, Ximena deja de digitarla (y desde qué fecha).
2. Quién la dispara. Propuesta: **Viviana desde Auditoría**, porque ya tiene lo que la CEA necesita: cantidades del **recibo**, costo y N.º de **factura** (§2.7).
3. El conector de Connekta para la CEA (no existe en este backend). Preguntar a quien configuró los de Traslados (252844 / 250295) o crearlo.
4. Qué pasa con la DSE (proveedores sin factura electrónica).

**Cuando se haga, el patrón de Traslados:** payload guardado con clave idempotente; modo sandbox que arma sin enviar; guard anti-duplicado que busque en SIESA la CEA por `docto_referencia` (N.º de factura) antes de mandar; relectura después de enviar (una «Importación exitosa» no prueba que quedó) y estado `incierto` si no se puede comprobar.

### 6.2 Cierre del día en el CEDI (conteo físico) — hecho 2026-11-24

Viene de la app de Tomás (`fruver-merkahorro/apps-script`, `saveCierreDia` / `cierreAnterior_` / `revisarStock_`). Es la diferencia de negocio más grande con la versión anterior: antes la compra descontaba el inventario de SIESA del PV009, que a veces es fantasma.

| Regla | Dónde |
|---|---|
| Auditoría cuenta lo que quedó en el acopio al terminar el despacho y cierra el día (`conteo_cedi`, `cerrar: true`). Lo no contado queda en 0. | `src/operaciones/cierreDia.js`, front `auditoria/CierreCedi.jsx` |
| Al abrir (o recargar pedidos de) la entrega siguiente, se usa el último cierre **cerrado** de hasta 7 días atrás: `comprar = pedido − conteo`. El dato de SIESA queda en `acopioSiesa`; `base.inventarioOrigen` dice de dónde salió. Sin cierre, sigue SIESA. | `rutas.js` (abrir/pedidos), `usarConteo` |
| Con inventario contado, el despacho no puede pasar de conteo + recibido entre todas las sedes (el `SIN_STOCK` de Tomás): se rechaza aunque traiga motivo. Con SIESA no se bloquea; queda la alerta con motivo. | `revisarExistencias` en `reglas.js` |
| Día cerrado: compra, recibo, despacho, ajustes y recargar pedidos de esa entrega devuelven 409. Costos y entrada a SIESA siguen abiertos. | `revisarDiaAbierto` |
| Reabrir (`conteo_cedi_reabrir`) pide motivo y queda en `cierreDia.reaperturas`. Si la entrega siguiente ya se abrió, toma el conteo nuevo al «Recargar pedidos». | `reabrirConteo` |
| Catálogo para el conteo: `GET /api/fruver/operaciones/auditoria/catalogo` (todo el fruver con venta, no solo lo pedido hoy). | `rutas.js` |

**Diferencias con Tomás, a propósito:** se guarda con botón (no autoguardado: cada guardado es un evento con versión); reabrir lo hace Auditoría con motivo (en Tomás solo el admin, sin motivo). **Confirmado por Johan (2026-11-24):** cuenta Viviana (por eso vive en Auditoría) y en el CEDI cuentan en la misma unidad de SIESA, que es la que muestra la pantalla al lado de cada cantidad.

### 6.3 Despacho por producto — hecho 2026-11-24

Como en la app de Tomás (`Comprador.html`, `renderDespacho`): se elige UN producto y se reparte entre las sedes que lo pidieron. Es la vista por defecto de Despacho; «Por sede» queda como alternativa.

- Acción `despacho_producto` `{ item, motivo, lineas: [{ solicitud, bodega, cantidad }] }` (solo sección `despacho`), en `aplicarDespachoProducto` (`reglas.js`). Un solo evento para todas las sedes; responde `reporteDespacho` de ese producto en todas las sedes.
- Mismas reglas que el despacho por sede: motivo si hay diferencias, y con inventario contado (§6.2) no pasa de conteo + recibido. Con el día cerrado devuelve 409.
- Front `operaciones/DespachoPorProducto.jsx` (prefijo `fdq-`): lista con estado (Sin despachar / Parcial / Completo / Exceso), «Solo productos sin terminar», tarjeta por sede con botón «Igual» (llena lo que falta, recortado a lo disponible), «Siguiente sin despachar».

**Diferencias con Tomás:** él guarda un valor ABSOLUTO por sede y producto, que se reescribe; acá cada despacho es un evento que se SUMA (lo ya enviado se corrige con un ajuste en Seguimiento). Tampoco se puede despachar a una sede que no pidió el producto (Tomás lo permite en «Enviar a otra sede»).

### 6.4 Cierre de camiones — hecho 2026-11-24

Como «Cierre y camiones» de la app de Tomás (`saveCierre`): un cierre por sede y entrega con camión, placa, conductor, hora, responsable y precinto.

- Acción `cierre_camion` (solo sección `despacho`) en `src/operaciones/camiones.js`. Obligatorios: camión, placa (se guarda en mayúscula) y conductor. Sin hora se registra la de Colombia al finalizar; sin responsable queda el usuario.
- La **copia de la mercancía la arma el backend** con los despachos guardados (`detalleSede`), no la pantalla. Se guarda en `estado.camiones[bodega]` con `historial` (hasta 30 versiones, cada una con lo que cambió).
- Si el despacho cambia después del cierre: alerta `CAMION_DESACTUALIZADO` y `resumenCamiones` marca la sede «desactualizado» hasta que se vuelva a guardar. El GET de Despacho y Auditoría trae `camiones`.
- Sin nada despachado a la sede no se cierra. Con el día cerrado (§6.2) devuelve 409.
- Front: tercera vista «Camiones» en Despacho (`operaciones/CamionesDespacho.jsx`, prefijo `fdc-`). Recuerda el último camión/placa/conductor de cada sede en el navegador (como Tomás).

El plano a SIESA sale de esta copia (§6.5).

### 6.5 Plano de despacho a SIESA — envío hecho, APAGADO (2026-11-27)

Reemplaza el Excel «plano» de la app de Tomás (`Recibos.html`, `planoDespacho`). Lo genera y lo envía **Auditoría**. Generarlo **no envía nada**: arma el JSON y lo guarda en `estado.planosDespacho[bodega]` con `estado: "prueba"`. Enviarlo es otro paso, por sede y con confirmación.

**Formato: TRANSFERENCIA DIRECTA, CTI clase 67, un documento por sede (PV009 → bodega de la sede).** Así entra HOY: medido el 2026-11-27 con la consulta `merkahorro_fruver_docs_co009` (docs/CONSULTA_DESPACHO_CONNEKTA.md), 226 CTI 67 del C.O. 009 en 30 días, aprobados, uno por sede y por día, y cero CTS/CTE. Johan eligió mandarlo igual (2026-11-27), no en tránsito como Traslados, para que Contabilidad vea lo mismo de siempre. Hasta el 2026-11-27 el plano se armaba en tránsito (conector 252844, CTS 65 + CTE 66): esos planos guardados salen «Genere el plano de nuevo» y no se pueden enviar.

**Conector 264092 `DEV_FRUVER_TRANSFERENCIAS`** (lo creó María José, 2026-12): copia propia del fruver del 249486 `DEV_REQUISICIONES` (el de transferencia directa que usaba Traslados hasta el 2026-08-18), con el motivo y la UN del despacho de hoy. El 249486 fija motivo 03 / UN 001: no usarlo, y no editarlo (otro proceso podría usarlo). Campos exactos como los mandaba Traslados: `Documentos` lleva `"NRO DOCTO"` (con espacio) y `Movimientos` lleva `NRO_DOCTO` (con guión bajo). No «corregirlos».

| Documento | Movimientos |
|---|---|
| `C.O_DESPACHO` 009, `NRO DOCTO` 0, fecha = la entrega, `NOTA_DOCUMENTO`, `BODEGA_SALIDA` PV009, `BODEGA_ENTRADA` = la sede | `C.O_OPERACION` 009, `NRO_REGISTRO_MOVIMIENTO`, `BODEGA_SALIDA` PV009, `C.O_MOVIMIENTO` 009, `UNIDAD_MEDIDA`, `CANTIDAD`, `CODIGO_ITEM` |

**Definición del 264092, revisada con Johan el 2026-12-02.** Lo fijo no viaja en el JSON: el backend no lo puede elegir y solo **lee** el estado al releer (`estadoSiesa`: 1 = aprobada, 0 = en elaboración).

| Zona | Fijo en el conector | Variables (= nuestras llaves, exactas) |
|---|---|---|
| Documentos (450) | compañía 001, consecutivo automático, **CTI**, clase **67**, estado **1**, sin impresión, concepto 607 | `C.O_DESPACHO`, `NRO DOCTO`, `FECHA_DOCUMENTO=8 (AAAAMMDD)`, `NOTA_DOCUMENTO`, `BODEGA_SALIDA`, `BODEGA_ENTRADA` |
| Movimientos (470 v05) | compañía 001, CTI, concepto 607, **motivo 02**, unidad de negocio **002**, cantidad adicional 0 | `C.O_OPERACION`, `NRO_DOCTO`, `NRO_REGISTRO_MOVIMIENTO`, `BODEGA_SALIDA`, `C.O_MOVIMIENTO`, `UNIDAD_MEDIDA`, `CANTIDAD`, `CODIGO_ITEM` |

No van, y SIESA los exige **solo si**: la bodega maneja ubicaciones o lotes, la cuenta pide centro de costo, el ítem tiene unidad adicional o extensiones. El motivo 02 y la UN 002 son los del despacho del Excel (consulta `merkahorro_fruver_motivos_co009`, 2026-11-27, docs/CONSULTA_MOTIVOS_DESPACHO_CONNEKTA.md: 130 de 152 documentos). El concepto 607 coincide y ningún documento lleva centro de costo. Si alguno de estos falta, el primer envío lo rechaza con el campo y queda `fallido`, sin crear nada.

**La nota lleva una marca propia:** «DESPACHO DE CEDI FRUVER 24 DE NOVIEMBRE 2026 - Copacabana [FV 20261124 PV001]». Hace falta porque la nota de hoy no dice la sede y la consulta no trae la bodega: con la marca, el envío encuentra lo que ya mandó el sistema. Va al final y nunca se recorta (la nota tiene tope de 255).

| Regla | Dónde |
|---|---|
| Sale de la copia del cierre de camión (`estado.camiones[bodega].detalle`), no del despacho vivo. | `src/operaciones/planoDespacho.js` |
| Solo sedes con camión cerrado. Si algún camión cerrado quedó desactualizado, no sale NINGUNA hasta actualizarlo (regla de Tomás). | `aplicarPlanoDespacho` |
| Un movimiento por (ítem, unidad); UND con decimales, ítem sin código SIESA o sede que no recibe fruver (`CO_POR_BODEGA`) → error. Cantidad con hasta 4 decimales. | `src/siesa/despachoDirecto.js` |
| Si el camión se vuelve a cerrar, el plano queda «desactualizado» y se genera de nuevo; el historial guarda qué cambió. | `resumenPlanos` |
| **Ya enviado, no se regenera.** Si el despacho cambia después, queda `siesa_desactualizado` y la diferencia se corrige en SIESA: otro documento duplicaría la sede. | `resumenPlanos`, `prepararEnvioDespacho` |
| No es una acción física: se puede generar y enviar con el día cerrado. | `cierreDia.js` (`ACCIONES_FISICAS`) |
| `plano.detalle` es la lista de productos del camión (la usan el Excel y la comparación). El mensaje del envío va en `plano.mensajeSiesa`, nunca encima. | `cerrarEnvioDespacho` |

**El envío** (`despacho_siesa_enviar { bodega, forzar? }`, solo `auditoria`; `src/siesa/despachoEnvio.js`) sigue el mismo patrón que la entrada (§6.1):

1. Guarda «enviando» con la versión de la pantalla. Si otra persona guardó antes o ya hay un envío en curso, choca ahí y no se manda nada. Un «enviando» de más de 10 minutos se puede reintentar.
2. Pregunta a SIESA (consulta `merkahorro_fruver_docs_co009`):
   - ¿Ya está **nuestro** documento (por la marca)? Se **adopta** (`externa`) y no se manda otro.
   - ¿Hay despachos del fruver de ese día subidos **por fuera** (el Excel de Viviana: nota con DESPACHO y FRUVER, sin marca)? SIESA no dice a qué sede fueron, así que **frena** y los muestra (`porFuera`). Auditoría decide: «Enviar de todas formas» (`forzar: true`).
   - Si no se puede preguntar, no se manda.
3. Un solo POST, sin reintento interno.
4. Relee: si SIESA aceptó pero no aparece, queda `incierto`, no `enviado`.
5. Guarda el resultado sobre la versión más nueva, con reintentos.

Estados del envío en el plano: `prueba` (sin enviar), `enviando`, `enviado`, `fallido`, `incierto`. La pantalla no usa verde (verde = cobrado): azul para enviado, ámbar para incierto o en elaboración, rojo para fallido.

| Variable | Qué hace |
|---|---|
| `FRUVER_DESPACHO_SIESA=1` | Autoriza el envío real. **El día que se prenda, Viviana deja de subir el Excel del despacho.** |
| `FRUVER_SIESA_SANDBOX=1` | Corta justo antes del POST (docto `SANDBOX-CTI-<bodega>`). Se ignora con `NODE_ENV=production`. |
| `FRUVER_CONSULTA_DESPACHOS` | Nombre de la consulta (por defecto `merkahorro_fruver_docs_co009`). |

El GET de Auditoría trae `envioDespacho`: `"apagado"`, `"sandbox"` o `"activo"`. Front: panel «Plano de despacho a SIESA» en Auditoría (`auditoria/PlanoDespacho.jsx`, prefijo `fpd-`), con la tabla de movimientos, «Descargar JSON» y, por sede, «Enviar a SIESA» con confirmación.

**Confirmado por Contabilidad (2026-11-27):** la salida del PV009 va con C.O. 009 (así lo hace Tomás), y Machado (01201) sí recibe fruver del CEDI (ya está en `src/sedes.js`, sin lista de precios).

**Prueba real (2026-12-02, local con base en memoria, POST de verdad al 264092; Tomás deshace):**

| Intento | Resultado |
|---|---|
| 1: 5098 1 KL + 5068 2 UND a Copacabana | **Rechazado**: «Item:0005068 Bodega:PV009 — Item sin cantidad disponible, faltante −2». No se creó nada (verificado). El formato del conector pasó: el rechazo es de inventario. |
| 2: 5098 1 KL + 11166 1 KL | **CTI-00001874, aprobada (estado 1)**, nota con la marca `[FV 20261202 PV001]`. SIESA contestó «Importacion exitosa» **sin número**: el docto sale de la relectura. Tardó **~55 s**. |
| 3: mismo plano, base nueva, candado cerrado | **Adoptó** la 1874 sin intentar POST. |

Lo que esto obliga en la operación:
- **SIESA no deja despachar sin existencia en PV009.** La entrada del día (§6.1) tiene que estar en SIESA ANTES del despacho, o cada sede se rechaza por faltante.
- **Un documento de prueba con la marca del día se adopta como el real.** Si se prueba en un día de operación, hay que anular el de prueba antes de enviar esa sede en producción (los anulados no cuentan).
- SIESA tarda casi lo mismo que el corte del POST (60 s, `connekta.js`). Si lo pasa, queda `incierto` y «Reintentar» lo adopta por la marca: no duplica, pero asusta.
- El rechazo por renglón ahora se muestra en claro (`detalleError`), no como JSON.

**Para prender el envío real, en orden:**
1. ~~Conector propio con CTI / 67 / estado 1 / motivo 02 / UN 002~~: hecho, 264092 (2026-12-02).
2. ~~Probar en local con `FRUVER_SIESA_SANDBOX=1`~~: hecho (2026-11-28).
3. Acordar con Viviana desde qué día deja de subir el Excel del despacho.
4. Poner `FRUVER_DESPACHO_SIESA=1` en Vercel y hacer el primer envío con Viviana mirando en SIESA: que quede CTI 67, aprobado y con la marca en la nota.

### 6.6 Recibo en tienda (a ciegas) — hecho 2026-11-24

Como «Recibir mercancía del CEDI» de la app de Tomás (`Sede.html`; `getRecepcion` / `verificarRecepcion` / `saveRecepcion` / `confirmarRecepcion` en `Code.gs`).

| Paso | Qué pasa |
|---|---|
| Contar | La sede ve QUÉ productos vienen (y el camión), nunca cuánto. Escribe lo que llegó; puede agregar un producto de la entrega que no estaba en la lista. El borrador vive en el navegador. |
| `verificar` | Manda el conteo a ciegas (lo no contado = 0) y recién ahí se le muestra lo despachado. Se guarda `conteoInicial`. |
| `finalizar` | Corrige o confirma cada diferencia («Sí, llegó así»); el backend rechaza si queda una sin confirmar. Se guarda la COPIA de lo despachado. Enviado, no se cambia. |
| `todo` | «Todo llegó»: confirma sin contar (no se permite después de verificar). |

- Acción `recibo_tienda` `{ bodega, paso, lineas?, confirmadas?, obs }`, sección **`tienda`**, en `src/operaciones/reciboTienda.js`. El GET de tienda devuelve solo `vistaTienda` (nunca el estado completo: tiene costos). Lo despachado sale de la copia del camión si está cerrado, si no del despacho guardado (igual que Tomás).
- **Permiso:** `RUTAS.tienda = /automatizacion-fruver/sugerido/recibo`, que cuelga del permiso del líder (`/sugerido`): no hay que asignar nada nuevo. Se puede asignar suelto a quien recibe sin ser líder (está en `masterRoutes`).
- **Por qué el borrador va en el navegador y no autoguardado como Tomás:** cada guardado es un evento con versión de TODA la operación; siete sedes guardando cada 2 s chocarían con Despacho y entre sí (409). Si choca, la pantalla se recarga y el conteo sigue en el navegador.
- No es acción física del CEDI: sigue con el día cerrado (§6.2).
- Auditoría: panel «Recibo en las sedes» (`auditoriaRecibosTienda`): estado por sede, diferencias (Llegó menos / No llegó / Llegó más / Llegó sin despachar), «A ciegas contó X; corrigió a Y», posibles cruces entre sedes y trocados dentro de una sede, valor de los faltantes con el costo promedio de la compra.
- Front: sección «Recibo en tienda» (`tienda/ReciboTienda.jsx`, prefijo `frt-`); Auditoría `auditoria/RecibosSedes.jsx` (`frs-`).

**Igual que en Sugerido, la sede la elige el usuario** (no está atada a la cuenta): un líder podría recibir por otra sede. Queda con el pendiente de los QR de las tiendas (§6). **No hay reabrir:** si una sede se equivoca, se avisa a Compra (como Tomás); falta decidir quién y cómo corrige.

### 6.7 Averías y transformaciones — hecho 2026-11-24 (plano en Excel)

Como `Novedades.html` de la app de Tomás (sede + panel del administrador). La sede reporta por día; Auditoría genera el plano que hoy sube Inventarios.

| Tipo | Qué reporta la sede | Plano que descarga Auditoría |
|---|---|---|
| Avería | Producto, cantidad, motivo (6 fijos) y observación. Entre los transformados, solo el paquete $2500 (`181101`) y la pulpa (`17481`). | `PLANO_SALIDA_TIENDAS_AVERIAS_FRUVER_AAAAMMDD.xlsx`: hoja Documentos (C.O., `FECHA_DOCUMENTO`, nota «AVERIAS FRUVER …») y Movimientos (C.O., bodega, U.M., cantidad, ítem). |
| Transformación | Lo que salió y en qué se convirtió. Solo las conversiones de `CONV` de Tomás (`src/novedades/conversiones.js`, 119 orígenes; coinciden con «Productos que se transforman.xlsx», 2026-11-27). Los orígenes que no se venden (las OFERTA para paqueteo y ACELGA, 26) no están en el catálogo de ventas: se traen del maestro de SIESA (`consultarItemsMaestro`). Antes del 2026-11-27 no se podían transformar. | `PLANO_TRANSFORMACION_FRUVER_MK_AAAAMMDD.xlsx`: `CSA` 602 motivo 10 (salida, costo 0) y `CEI` 601 motivo `06` (entrada con costo), U.N. `002`. |

- **Guardado:** una fila por reporte en `fruver_novedades` (no en el jsonb de la operación), con id que pone el cliente: reintentar no duplica (`SOLICITUD_REUTILIZADA` si el id ya se usó con otros datos). Quitar = anular (`anulada_en`), no se borra.
- **Cierre por tipo y día** (`fruver_novedades_cierre`): generar el plano cierra ese tipo para las sedes (`NOVEDADES_CERRADAS`, 409). Auditoría puede reabrir. Registrar y cerrar toman el mismo `pg_advisory_xact_lock`: un reporte no se cuela entre el cierre y la lectura del plano. «Descargar de nuevo» no vuelve a cerrar.
- **Costo de cada entrada:** costo de lo que salió (promedio ponderado de la última compra de la operación) ÷ unidades producidas. Si algo que salió no tiene costo de compra, se usa el **costo fijo de respaldo** (`fruver_transformacion_costos`, editable por Auditoría; arranca con los de Tomás). Si tampoco hay, la entrada queda «falta» y **el front bloquea** el plano de transformaciones (`sinCosto`). El backend no lo impide: el plano sale con costo vacío si alguien llama la API a mano.
- **Rutas:** `/api/fruver/novedades/sede` (`GET /productos`, `GET ?fecha&bodega`, `POST`) con `RUTAS.novedades = /automatizacion-fruver/sugerido/novedades`, que cuelga del permiso del líder (como el recibo en tienda). `/api/fruver/novedades/auditoria` (`GET ?fecha`, `POST {tipo: costos|cerrar|reabrir}`) con el permiso de Auditoría.
- **Fecha:** la sede reporta de hoy hasta 7 días atrás. Auditoría usa la fecha de entrega de su pantalla.
- Villahermosa (`00201`) aparece porque está en `NOMBRES_SEDES`: reporta, pero confirmar con Inventarios si sus averías van en el mismo plano.
- Front: sección «Averías y transformaciones» (`novedades/NovedadesSede.jsx`, prefijo `fns-`); Auditoría `auditoria/NovedadesAuditoria.jsx` (`fna-`), panel fuera de la operación de compra (un día sin compra igual puede tener averías).

**Sin el envío prendido, no va a SIESA:** es el mismo Excel que hoy se sube a mano. Igual que en §6.6, la sede la elige el usuario.

**Envío por conector (programado 2026-12-02, APAGADO).** Conector **264150 `TRANFORMACIONES_FRUVER_DEV`** (María José).

Definición del conector:

| Zona | Variables | Fijo |
|---|---|---|
| Documentos (450) | `TIPO_DTO`, `FECHA_DOCUMENTO=8 (AAAAMMDD)`, `CLASE_DTO`, `NOTA`, `CONCEPTO` | C.O. 001, consecutivo automático, estado 1 |
| Movimientos (470 v05) | `TIPO_DTO`, `CONSECUTIVO`, `NRO_REGISTRO`, `BODEGA`, `CONCEPTO`, `MOTIVO`, `CENTRO_OPERA_MOVIMIENTO`, `UNIDAD_MEDIDA`, `CANTIDAD`, `ITEM`, `COSTO_UNITARIO` | C.O. 001, U.N. 002, cantidad 2 = 0 |

Cómo se llena:

| Documento | Tipo / clase / concepto / motivo |
|---|---|
| Salida de transformación | CSA / 62 / 602 / 10 |
| Entrada de transformación | CEI / 61 / 601 / 06 |
| Avería | CSA / 62 / 602 / 03 (María José lo dio como provisional) |

El C.O. del movimiento es el de la tienda.

Medido con la consulta `merkahorro_fruver_novedades` (CSA/CEI aprobados con «FRUVER» en la nota, últimos 30 días):

| Origen | C.O. | Tipo | Concepto | Motivo | U.N. | Costo | Líneas | Doctos |
|---|---|---|---|---|---|---|---|---|
| AVERIA | 001 | CSA | 602 | 03 | 002 | con costo | 1.934 | 21 |
| TRANSFORMACION | 001 | CEI | 601 | 06 | 002 | con costo | 738 | 17 |
| TRANSFORMACION | 001 | CSA | 602 | 10 | 002 | con costo | 891 | 22 |
| OTRO | 001 | CSA | 602 | 03 | 002 | con costo | 10 | 1 |

- C.O. 001, motivos 10/06 y U.N. 002 coinciden con lo fijo y con lo que dijo María José. **El motivo 03 de la avería es el que se usa hoy**, no uno nuevo.
- **Las entradas (CEI) llevan costo.** El 264150 lo traía fijo en 0; Johan dejó `f470_costo_prom_uni` variable (`COSTO_UNITARIO`, 2026-12-02). Las salidas van en 0: SIESA pone el promedio.
- Hay 22 salidas de transformación y 17 entradas: los días 4, 15, 18, 21 y 22 de noviembre tienen la CSA sin su CEI. Pregunta abierta a Kevin.
- Anti-duplicado: consulta propia **`merkahorro_docs_novedades`** (Tipo, Nro, Clase, Fecha, Estado, Notas; CSA/CEI del C.O. 001 con «FRUVER» en la nota, 30 días).

Cómo funciona (`src/novedades/envioSiesa.js`, `sql/010_novedades_envio.sql`):

1. Solo se envía lo **cerrado** para las sedes. En Auditoría, «Enviar a SIESA» cierra el panel (igual que «Generar plano») y envía; no hace falta el Excel.
2. Un envío por día y por tipo. Transformaciones = **un solo POST con la CSA y la CEI**: si SIESA rechaza, no queda ninguna de las dos. Averías = una CSA.
3. La nota es la de Inventarios + una marca: «TRANSFORMACIONES FRUVER 2 DE DICIEMBRE 2026 [FV TRANSF 20261202]», «… [FV AVERIA 20261202]».
4. Antes de enviar se lee la consulta:
   - con la marca → ya está, se **adopta** y no se manda;
   - del mismo día, sin marca, con «TRANSFORMACI» / «AVERIA» en la nota → subido con el Excel: **frena**. Auditoría puede «Enviar de todas formas» (queda `forzado`);
   - sin poder leerla → no se manda nada.
5. SIESA contesta sin número: el documento sale de **releer**. Aceptado y no visto → «Sin confirmar en SIESA»; el reintento busca primero y adopta.
6. Una transformación con alguna entrada sin costo **no se envía** (entraría a costo 0 y hundiría el promedio).
7. El estado vive en `fruver_novedades_cierre.envio` con compare-and-swap (`fruver_novedades_envio_guardar`). Enviado o sin confirmar, **no se puede reabrir** para las sedes (`NOVEDADES_ENVIADAS`), y la pantalla esconde el Excel y «Reabrir».

Verificado (2026-12-02): 18 pruebas en `test/novedades-envio.test.js` + 4 de pantalla; `buscar` en solo lectura contra la consulta real reconoce los Excel del 11-nov, 15-nov y 1-dic por tipo y día.

**Prueba real (2026-12-02, Tomás las anula).** JSON armado con `armarTransformaciones` / `armarAverias`, con nota de prueba «[FV PRUEBA …]» (producción no la adopta ni la cuenta como Excel):

| Envío | Respuesta | Documentos | Contenido |
|---|---|---|---|
| Transformación PV001 | «Importacion exitosa», 11,6 s, sin número | CSA-00016298 + CEI-00014362, aprobados | Salen 2 KL de 4736; entra 1 UND de 187330 a $7.593,47 |
| Avería PV001 | «Importacion exitosa», 8,9 s, sin número | CSA-00016299, aprobado | 1 KL de 4736, motivo 03 |

- CSA y CEI en un solo POST con `CONSECUTIVO: 0` cada uno: SIESA los crea por separado y pone cada renglón en el suyo.
- Con `merkahorro_fruver_novedades`, cada grupo sumó exactamente 1 renglón y 1 documento: avería 03, CEI 06 con costo, CSA 10. Todos con C.O. 001 y U.N. 002.
- El flujo completo desde la pantalla (cierre, `envio` guardado, relectura con la marca real) no pasó por esta prueba: lo cubren las pruebas automáticas.

Para prenderlo, en orden:

1. Deploy del backend y del front. Apagado no cambia nada: la pantalla no muestra el envío.
2. Correr `sql/010_novedades_envio.sql` en Supabase (sin él, «Enviar a SIESA» falla antes de mandar nada).
3. Prueba real de un día con Tomás (como la del despacho, §6.5), para confirmar que el 264150 acepta el JSON.
4. `FRUVER_NOVEDADES_SIESA=1` en Vercel y redeploy. Avisar a Inventarios que deja de subir los dos Excel.

### 6.8 Margen de venta — hecho 2026-11-24

Como `Margen.html` de Tomás. Sección «Margen de venta» (`/automatizacion-fruver/margen`, permiso propio: ve costos).

- Una fila por producto comprado en la entrega: cantidad comprada, **costo promedio ponderado** de las compras con costo (las pendientes se cuentan aparte), margen, precio y utilidad. Resumen: compra con precio, venta proyectada, utilidad y % sobre la venta.
- **Precio = costo ÷ (1 − margen)** (margen sobre el precio de venta). Margen general + margen propio por ítem (manda el propio). Redondeo hacia arriba a $10, $50 o $100.
- **Arreglo frente a Tomás:** su fórmula hacía el techo sobre el valor en coma flotante; $700 al 30 % da 1000,0000000000001 y redondeado a $10 salía **$1010** (a $100, $1100). Acá se redondea a centavos antes del techo.
- Se guarda con botón «Guardar margen» (Tomás autoguardaba cada 900 ms) en `fruver_margen` (`sql/008`), una fila por entrega; el último que guarda gana. Con cambios sin guardar no se puede cambiar de fecha.
- Excel con las columnas del de Tomás (ítem y U.M. como texto).
- **No se replica** el «cierre de costos» de las 6:00 a. m. (`setCostLock`): Tomás lo tiene apagado (`return false`).
- Rutas `GET/POST /api/fruver/margen` (`src/margen/`). Front `margen/MargenVenta.jsx` (prefijo `fmv-`); la fórmula está duplicada en `margen/margenVista.js` para recalcular al escribir.

### 6.9 Importar pedidos desde Excel — hecho 2026-11-24

Como `Importar.html` / `importarPedidos` de Tomás. Sección «Importar pedidos» (`/automatizacion-fruver/pedidos/importar`): cuelga del permiso de Compra, no hay que asignar nada.

- El front lee el Excel (primera hoja), reconoce columnas por alias (FECHA ENTREGA, SEDE, DESCRIPCION, CANTIDAD, ITEM opcional), empareja sede (código, nombre o una palabra que sea de UNA sola sede: «Girardota» no, «Parque» sí) y producto (ITEM manda; si no, descripción exacta o prefijo con un solo candidato), suma el mismo producto repetido y agrupa por (entrega, sede). Muestra la vista previa y las filas con problema, que no se importan. Plantilla con hojas PEDIDO, PRODUCTOS y SEDES.
- `POST /api/fruver/pedidos/importar` (`src/envios/importar.js`) valida todo de nuevo contra el catálogo y `NOMBRES_SEDES`, y cada pedido entra por el **mismo RPC** del envío de la sede (`fruver_registrar_envio`): **sin SQL nuevo**. Va con `parametros.importado = true` y el archivo, `dias = 1`, `enviado_por` = quien importó, renglones sin sugerido (origen `agregado`). Compra, Seguimiento y el sugerido de la sede lo muestran como «Importado».
- **Diferencias con Tomás, a propósito:**
  - No reemplaza ni suma: un pedido enviado no se reabre (§6). Si la sede ya envió → «Ya había enviado: no se cambió».
  - La fecha es de **entrega** (hoy a 7 días). Un archivo con FECHA PEDIDO y sin FECHA ENTREGA se rechaza: Tomás sumaba un día al pedido (con excepciones de domingo) y acá no se adivina.
  - No entra a un día cerrado en el CEDI (§6.2).
  - No pasa por la hora de publicación del sugerido: lo importa Compra, no el líder.
- Cada pedido es su propia transacción: uno que falla no tumba a los demás; la respuesta trae el estado de cada uno.
- Si Compra ya abrió la operación de esa entrega, lo importado entra con «Recargar pedidos» en Compra (igual que un envío tardío). La pantalla de resultado lo recuerda.

### 6.10 Compra solo a proveedores creados en SIESA — hecho 2026-11-24

En Tomás se «unifican» proveedores porque el nombre se escribe a mano. Acá Compra agrupa por NIT, así que no hay que unificar. Lo que faltaba era que Compra solo registre NIT que existen en SIESA (si no, su entrada de almacén nunca sube).

- `src/operaciones/nitSiesa.js`: `compra` y `compras` (lote) validan cada NIT con `proveedoresSiesa.buscarNit` (la copia de 12 h; un NIT desconocido fuerza una relectura). Fuera de SIESA → 400 «X (NIT n) no está creado como proveedor en SIESA…» y no se guarda nada.
- **Si SIESA no responde y no hay copia, se deja pasar** (log): no se frena la compra de la madrugada por una caída de Connekta. Sin Connekta configurado (local), no se valida.
- `GET /compra/proveedores` marca `enSiesa` (true/false, o null si SIESA no respondió). El front saca de la elección los `false` y avisa cuáles son; los `null` siguen (decide el backend al guardar).
- Medido 2026-11-24 (solo lectura): 33 proveedores en el directorio, 3.644 NIT en SIESA, 2 fuera (ver §6), ninguno con compras.

**Día cerrado en solo lectura** (otro punto chico de Tomás) ya estaba desde §6.2: `ACCIONES_FISICAS` responde 409 y Operaciones deshabilita los formularios. Diferencia a propósito: el costo y la entrada a SIESA siguen abiertos con el día cerrado (el costo llega después).

**Limpieza opcional:** las tablas del pedido con QR de la primera versión (`fruver_sedes`, `fruver_pedidos`, …) ya no se usan. `sql/quitar_pedidos_sede.sql` las borra (revisar antes: borra datos). No toca las tablas nuevas.

**Hallazgo aparte:** el módulo de Compras de la Analítica cuenta solo documentos `CEA`, y el ~29 % de la compra de fruver entra por `DSE`. Ese módulo sub-cuenta el fruver.

---

## 7. Dónde está cada cosa

| Pieza | Ubicación |
|---|---|
| Backend | `BACKEND/automatizacion-fruver` → GitHub `kevinpineda22/backend-aut-fruver` → Vercel `backend-aut-fruver` |
| Front | `Pagina-web_React/src/pages/AutomatizacionFruver/` (rama `Johan`): `sugerido/`, `pedidos/`, `seguimiento/`, `asertividad/`, `cumplimiento/` |
| Pedidos enviados | Supabase de la intranet, `fruver_envios` y `fruver_envio_lineas` |
| Ventas y compras | Réplica de SIESA en Postgres (`merkahorro_siesa`), solo lectura |
| Inventario | SIESA en vivo, consulta estándar `API_v2_Inventarios_InvFecha` |
| Detalle técnico | `README.md` de este repo |

### 6.11 Proveedor sugerido en Compra — hecho 2026-11-24

Como «Sugerido: lo compras a X el N % de las veces» y «Confirmar todas las sugerencias» de la app de Tomás.

**Diferencia de fuente, a propósito:** Tomás lo tiene en un mapa fijo (`Proveedores.html`, `PROV_SUG`) por **nombre**, armado una vez desde su histórico: no se actualiza y un mismo proveedor aparece con dos nombres («NORVEY» / «NORBEY ALEXANDER DUQUE»). Acá sale de SIESA, por **NIT**, y se mueve solo.

| Pieza | Dónde |
|---|---|
| Consulta + caché 30 min | `src/operaciones/historialProveedores.js` |
| `GET /api/fruver/operaciones/compra/historial-proveedores` (solo `compra`) | `src/operaciones/rutas.js` |
| Pantalla | front `operaciones/CompraProductos.jsx` (+ `sugerenciaProveedor`, `ordenarPorHistorial` en `operacionesVista.js`) |
| Tests | `test/historial-proveedores.test.js`, front `OperacionesFruver.test.jsx` |

**Fuente:** réplica `merkahorro_siesa.compras`, bodega **PV009**, `clase_docto ILIKE 'Entrada%'` (CEA **y** DSE: sin la DSE quedan afuera los campesinos), no anuladas, últimos **120 días**. Una «vez» = un documento distinto. Medido 2026-11-24: 435 pares ítem–NIT, 178 ítems, 63 NIT, 0,8 s. Que la réplica vaya horas atrás no importa acá: es costumbre de meses, no un saldo.

**Reglas:**
- Se sugiere al que más documentos tiene **entre los que tienen el producto en su portafolio** (al resto no se le puede registrar la compra). El porcentaje se calcula sobre todo el historial del ítem, como Tomás.
- Solo en productos **sin nada asignado** y con compra pendiente.
- Las tarjetas de proveedores se ordenan por veces y muestran «Le ha vendido N veces».
- **Confirmar no guarda** (diferencia con Tomás, que guardaba al instante con cantidad vacía): llena la cantidad que falta en el proveedor sugerido, como «Asignar faltante». La compra se revisa y se guarda con el botón de siempre: acá la compra exige cantidad.
- Si la réplica falla, Compra sigue igual, sin sugerencias, con un aviso.

### 6.12 Planos en Excel para SIESA (ingreso y despacho) — hecho 2026-11-24

Mientras el envío por conector esté apagado (§6.1 y §6.5), Auditoría descarga los dos Excel que hoy genera la app de Tomás y que Inventarios sube a mano. **Solo front** (`auditoria/planosVista.js` + `PlanosExcel.jsx`), sobre lo que ya guarda el backend.

**Mismo formato que Tomás** (`apps-script/Recibos.html`, `exportPlanoIngreso` / `exportPlanoDespacho`), encabezados raros incluidos: la plantilla de carga de SIESA espera esas columnas. No «arreglarlos».

| Plano | Archivo | Sale de | Qué entra |
|---|---|---|---|
| Ingreso de facturas | `entradas_directas_cd_AAAA-MM-DD.xlsx` (hojas Documentos y Movimientos) | `entrada.payload` de cada factura aprobada (§6.1) | Solo entradas `prueba` o `fallido` y al día. **Nunca** `enviado`, `enviando` ni `incierto`: subirlas a mano duplicaría el inventario. Una entrada = un documento 1, 2, 3… Bodega `pv009` (minúscula, como Tomás), cantidad truncada en `Cantidad_item_movimiento`, 4 decimales en cantidad y valor bruto. |
| Despacho a sedes | `PLANO_CEDI_FRUVER_AAAAMMDD_HHMMSS.xlsx` | `plano.detalle` del plano generado (§6.5): la copia del cierre del camión | Solo sedes con el plano **al día** (`en_plano`); las que faltan generar o actualizar se nombran. C.O. 009, PV009 → sede, nota «DESPACHO DE CEDI FRUVER d DE MES aaaa», el mismo ítem sumado en una línea. |

**NRO DCTO fijo por sede** (de la macro de Excel que usa Tomás): PV001 = 1, 00301 = 2, 00401 = 3, 00601 = 4, 00701 = 5, 00801 = 6, 01201 = 7. Una sede sin número (Villahermosa 00201) no va y se avisa.

**Lo que el Excel no sabe:** si ya se subió. Descargar no cambia nada en el sistema (la pantalla lo dice). La DSE no está: igual que la entrada por conector, todo va como CEA.

### 6.13 Recibo por partes: «Ya recibido hoy» — hecho 2026-11-24

Cada recibo guarda la hora (`en`, ISO). `vistaRecibo` devuelve por proveedor `recibidoHoy: [{item, descripcion, um, cantidad, en}]`, ordenado por hora; los recibos viejos salen con `en: null` ("sin hora registrada"). Al elegir el proveedor en Recibo aparece «Ya recibido hoy de este proveedor: Papa 50 kg (6:02 a. m.)». Se evita digitar dos veces lo que llegó antes. Desde el 2026-11-27 (jefe del CEDI: «que ya esté la lista a la mano») Recibo no es a ciegas: al elegir el proveedor sale la lista de lo que se le compró con lo pedido (`proveedor.pedido`), lo ya recibido y lo que falta, y se digita en cada renglón. Sin SQL (vive en el jsonb de la operación).

**Prueba en sandbox 2026-11-24 — OK.** Connekta real (solo GET; cualquier POST se bloqueaba a propósito), base en memoria (no tocó Supabase), sin `FRUVER_ENTRADA_SIESA`.

- A. Factura que ya estaba en SIESA (830081407 / CMEA637902): la encontró y la ADOPTÓ como `CEA-00007540`, sin mandar nada. 2 lecturas, 2,1 s.
- B. Factura nueva (SBX999001): `enviado` con `sandbox: true`, docto `SANDBOX-CEA-…`, 0 POST. El plano que se habría mandado: CEA, PV009, C.O. 009, UN 002, sucursal 001, KL, `Camtidad` 50, `Valor_bruto` 210000 (50 × 4.200).
- De paso confirmó dos frenos: no deja aprobar con diferencias de recibo sin motivo, y rechaza facturas de más de 12 caracteres.
- Lo que el sandbox NO prueba: que SIESA ACEPTE el plano (solo lo prueba un envío real) ni la relectura después de un envío real.

### 6.14 Seguimiento SIESA de las entradas — hecho 2026-11-24

Panel en Auditoría (front `auditoria/SeguimientoSiesa.jsx`, prefijo `fss-`), solo lectura. `GET /api/fruver/operaciones/auditoria/seguimiento-siesa?desde&hasta` (máx. 31 días; solo sección auditoría). Back `src/operaciones/seguimientoSiesa.js`.

- Estado actual: solo la llave `estado->entradasSiesa` de `fruver_operaciones` (nunca el estado completo).
- Historial: `fruver_operacion_eventos` con `evento->>tipo` en entrada_siesa / _enviar / _resultado / _anular (tope 2.000 eventos; si se llega, la pantalla avisa).
- Lo que contestó SIESA va en el EVENTO del resultado (`evento.siesa = {paso, resultado, status, detalle, respuesta, relectura}`), recortado a 4.000 caracteres; NO en el estado. Los intentos anteriores al 24-nov no lo tienen.
- Por fila: entrega, proveedor/NIT, factura, estado, CEA, intentos, valor, error. Al abrir: cada intento con hora, usuario, resultado de SIESA, respuesta cruda y el plano enviado. Filtro «Con problema» = fallido + incierto (incluye enviando colgado).
- Reintentar NO está aquí: sigue en la tarjeta de la factura, que verifica antes de mandar. Sin SQL.
