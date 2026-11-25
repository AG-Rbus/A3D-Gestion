# PROGRESO DEL PROYECTO: Sistema de gestión para emprendimiento de impresión 3D

> **Cómo usar este archivo:** al retomar el proyecto, leer primero las secciones 1 (estado), 2 (decisiones cerradas) y 4 (pendientes). Los detalles técnicos están en `docs/`. Actualizar este archivo al cierre de cada etapa o sesión.

Última actualización: jueves 15/10/2026 (Etapas 1 a 7 y pendientes cerrados; guía de uso incluida; v0.6)

---

## 1. Estado actual

| Etapa | Estado |
|---|---|
| 1. Diseño y modelo de datos | **Cerrada y aprobada por el usuario (15/10/2026).** |
| 2. Núcleo de la aplicación | **Implementada y verificada. Prueba de viabilidad en 2 PC reales: aprobada (ver sección 3).** Falta solo validar los valores por defecto (sección 4.B). |
| 3. Productos, recetas e inventario | **En curso. Tramos 3A (productos/imágenes), 3B (bobinas y libro), 3C (pantalla de Inventario), 3D (recetas versionadas) y 3E (máquinas, mantenimiento y trabajos de impresión) hechos. ETAPA 3 COMPLETA salvo insumos y productos terminados del inventario (ver pendientes).** |
| 4. Costos y presupuestos | **Implementada y verificada** (costeo, cotizador, escalas, instantánea, comprobante PDF). Pendiente validar decisiones (ver 4.F). |
| 5. Pedidos, clientes y pagos | **Implementada y verificada** (clientes, pedidos con estados, reservas, entregas, pagos, rentabilidad, conversión desde presupuesto). Incluye el inventario de insumos y productos terminados. |
| 6. Catálogo PDF y estadísticas | **Implementada y verificada** (catálogo PDF, estadísticas con detalle trazable, exportación Excel/CSV). |
| 7. Pruebas y estabilización | **Hecha** (integridad, accesibilidad, volumen, e2e completo). |
| Pendientes acumulados | **Resueltos** salvo los de la sección 4 (laminadores y validaciones del usuario). |

### Qué está implementado (Etapa 2)
- **Dominio:** dinero en centavos con parseo/formato ARS y redondeo configurable (`money.js`), hash SHA-256 e ids, esquema y migraciones (`schema.js`), validación de configuración, herramienta de integridad, decisión de sincronización (función pura).
- **Persistencia:** contrato de repositorio, adaptador IndexedDB y adaptador en memoria (pruebas), transacciones atómicas, colecciones inmutables, claves de operación anti doble clic, auditoría, numeración.
- **Respaldo:** `.3dgestion` (ZIP con manifest, data.json, images/) con validación completa (formato, versión, checksum, conteos, fotos, integridad) y restauración con copia previa obligatoria.
- **Sincronización con carpeta de OneDrive:** `datos.json` con revisión y checksum, bloqueo de edición con vencimiento y latido, solo lectura para la otra PC, detección de divergencias/datos distintos/carpeta desactualizada/archivos en conflicto de OneDrive, respaldos automáticos con rotación, relectura de verificación tras escribir.
- **Interfaz:** menú lateral (12 secciones), router, Inicio, **Configuración completa** (negocio, tarifas, precios/márgenes, IVA opcional, presupuestos, numeración, medios de pago, alertas, respaldos), **Importar y exportar** (carpeta, respaldo, restauración con vista previa, integridad, nombre de la PC). Módulos de etapas futuras: estado vacío explicativo, sin botones decorativos. Responsive, tema claro/oscuro, teclado y foco.
- **Empaquetado:** `npm run build` genera `dist/` (abrir `index.html` con doble clic).

### Etapa 3, tramo A (hecho): imágenes, productos y variantes
- `domain/imageRules.js`, `domain/productRules.js` (reglas puras), `services/imageService.js`, `services/productService.js`, `infra/images.js` (canvas), pantalla **Productos** (lista con búsqueda, filtros por estado y categoría, orden y paginación; ficha con secciones plegables, fotos, variantes, duplicar y eliminar), logotipo en Configuración, componente reutilizable `componentes/tabla.js`.
- Verificado: 49 pruebas automáticas (15 nuevas) y prueba en Chromium real (40 comprobaciones por `file://` y 45 por `localhost`): fotos grandes reducidas a 1600 px, fotos y logotipo viajan a `images/`, **las fotos sobreviven al respaldo y la restauración y se siguen viendo**, duplicar, filtros, orden, eliminar.
- Decisiones adoptadas (validar): duplicar deja la copia **inactiva**; se rechazan archivos de más de 25 MB y formatos no compatibles (SVG no admitido); un producto con historial no se elimina (se marca discontinuado); fotos quitadas se borran lógicamente y el archivo queda en la base (limpieza pendiente); precio sugerido queda vacío hasta la Etapa 4; el stock disponible/reservado se mostrará con Inventario.

### Etapa 3, tramo B (hecho): bobinas y libro de movimientos (sin pantalla todavía)

- `src/domain/inventoryRules.js` y `src/services/inventoryService.js`: materiales; bobinas con marca/material/color obligatorios, código automático `B-0001`, compra inicial como primer movimiento; consumo, ajuste por pesaje (neto = bruto − tara), ajuste de inventario, merma, devolución, descarte, cambio de ubicación y reversión.
- **Regla del faltante:** un consumo mayor al saldo no se bloquea pero lanza `FALTANTE` (con saldo, consumo y diferencia); con `ajuste:{motivo}` registra ajuste + consumo en UNA transacción, el saldo nunca queda negativo.
- Libro inmutable: saldo = suma de movimientos, `saldoCache` y `ultimaSecuencia` en la misma transacción; reversión una sola vez, no sobre reversiones y sin dejar saldo negativo; bobinas agotadas/descartadas no admiten consumo. Valoración al costo de cada bobina.
- Verificado: 63 pruebas automáticas (14 nuevas), integridad sin errores tras secuencia mixta y respaldo/restauración.

### Etapa 3, tramo C (hecho): pantalla de Inventario

- `#/inventario`: resumen (bobinas con material, gramos, valor, casi vacías), tabla con búsqueda, filtros (estado, material, alerta), orden y paginación; alta y edición de bobinas; ficha con saldo, acciones (consumo, pesaje, ajuste, merma, devolución, ubicación, descarte) y libro de movimientos con botón Revertir.
- Consumo mayor al saldo: la pantalla explica el faltante y pide el motivo del ajuste; se registra todo junto.
- Verificado: 63 pruebas + Chromium (51/51 por file://, 56/56 por localhost).
- **Pendiente de este módulo:** insumos (tornillos, imanes…), productos terminados con disponible/reservado, alta de materiales desde pantalla (el servicio existe) y avisos de bobinas casi vacías en Inicio.

### Etapa 3, tramo D (hecho): recetas versionadas

- `src/domain/recipeRules.js`, `src/services/recipeService.js`, `src/ui/pages/recetas.js`. Receta = producto (y variante opcional) + versiones numeradas; cada versión guarda material/color, gramos por placa, soportes/purga, merma, minutos de impresión/preparación/manual, piezas por placa, potencia, tarifa de uso de máquina, parámetros y notas; más líneas de insumo, postprocesado u otros costos (por pieza o por trabajo).
- **Una versión usada (en un trabajo, presupuesto o pedido) es inmutable**, con sus líneas; para cambiar se crea una versión nueva (copia, queda vigente). Se puede volver a marcar otra como vigente. Una receta con alguna versión usada no se elimina.
- Duplicar receta y duplicar producto copian la versión vigente (con líneas) como versión 1.
- **Costo estimado** (marcado como estimación, R-15): placas = ⌈Q/N⌉ (última placa completa o proporcional según Configuración), filamento al costo ponderado de las bobinas del material, soportes, merma, electricidad, uso de máquina, mano de obra, insumos. Avisa lo que falta (sin bobina de referencia, sin potencia, tarifas en 0). No incluye indirectos ni provisión por fallas (Etapa 4) ni desgaste por máquina (3E).
- Verificado: 75 pruebas + Chromium (60/60 por file://, 65/65 por localhost), incluida la inmutabilidad de la versión usada.

### Etapa 4 (hecha): costos, presupuestos y comprobante PDF
- **Costeo** (`domain/pricing.js`): placas, filamento, soportes, merma, electricidad, uso de máquina, mano de obra, insumos, provisión por fallas (opcional, apagada), indirectos explícitos (monto o % sobre costo directo/filamento). Sin porcentajes ocultos.
- **Precio**: margen sobre el precio (P=C/(1−m)), recargo sobre el costo, o manual + ajuste registrado; se muestran siempre ambos equivalentes. Escalas por cantidad (globales o por producto; modos unitario, subtotal, componente). Redondeo único, descuento global, IVA opcional una sola vez, advertencia y confirmación por precio bajo el costo.
- **Presupuestos** (`#/presupuestos`): borrador con vista previa de costo en vivo, ítems desde receta o manuales, emitir (congela ítems y guarda instantánea inmutable de tarifas/precios/escalas/negocio), rechazar, duplicar con valores actuales, vencimiento por fecha. Cliente como texto libre hasta la Etapa 5.
- **Comprobante PDF** (jsPDF empaquetado localmente, funciona offline y por file://): datos del negocio y logotipo, cliente, ítems, totales, anticipo, plazo, condiciones, pie y paginación; nunca incluye costos internos.
- Verificado: 116 pruebas + Chromium (87/87 file://, 92/92 localhost). Casos documentados en documentacion/03 sección J.
- Pendiente: cantidad de ítems sin tope probado; el comprobante no incluye fotos de productos; aceptar presupuesto y convertir a pedido (Etapa 5).

### Inventario de insumos y productos terminados (hecho)
- **Insumos** (`#/inventario/insumos`): unidad, costo vigente, mínimo con alerta; compra, consumo, recuento y edición. Cantidades en milésimas. Mismo libro inmutable que las bobinas y misma regla del faltante (ajuste con motivo en la misma transacción). No se elimina un insumo con movimientos o recetas.
- **Productos terminados** (`#/inventario/terminados`): en mano / reservado / disponible por producto y variante. Las **piezas buenas de un trabajo cerrado ingresan solas** (en la misma transacción del cierre); ingreso manual (stock inicial) y recuento con motivo; no se puede contar por debajo de lo reservado. La integridad verifica caché, reservas y saldos.
- Pendiente: los insumos de recetas todavía no descuentan stock al cerrar un trabajo (el costo sí los incluye); alerta por stock mínimo solo visual.

### Etapa 5 (hecha): clientes, pedidos, entregas, pagos
- **Clientes** (`#/clientes`): código C-0001, aviso (no bloqueo) de posibles duplicados por nombre/teléfono/correo, ficha con historial y saldo; con historial se archiva, no se elimina.
- **Pedidos** (`#/pedidos`): estados y transiciones de documentacion/02 §8 con historial inmutable y motivo; creación manual o **desde un presupuesto** (importes y costos congelados, presupuesto pasa a «aceptado», un solo pedido por presupuesto, vencido pide confirmación). Confirmar reserva automáticamente el stock de terminados; cancelar libera reservas y no revierte consumos; «Planificar producción» crea el trabajo por lo que falta (receta vigente) y al cerrarlo las piezas se reservan solas; la entrega (parcial o total) descuenta stock y sin ella no se llega a «entregado».
- **Pagos**: cobros y reembolsos inmutables, medio de pago, saldo = total − cobros + reembolsos, sobrepago solo con confirmación (queda como saldo a favor), reembolso limitado a lo cobrado, corrección por movimiento inverso trazable.
- **Rentabilidad por pedido**: vendido (sin IVA), costo estimado, costo real (de trabajos cerrados vinculados), ganancia estimada/realizada rotulada, margen y saldo.
- Verificado: 130 pruebas + Chromium (104/104 file://, 109/109 localhost).
- Pendiente: aviso de materiales faltantes («pendiente de materiales») se pasa a mano, sin cálculo automático; devoluciones de mercadería posteriores a la entrega se tratan solo con reembolsos; el comprobante de pago/recibo en PDF no existe; edición de ítems en pedidos con presupuesto no permitida (por diseño); estadísticas llegan con la Etapa 6.

### Etapa 6 (hecha): catálogo PDF y estadísticas
- **Catálogo** (`#/catalogo`, `domain/catalogRules.js`, `services/catalogService.js`, `infra/pdf/catalogo.js`): selección de productos (todos / categorías / manual), opciones de qué mostrar, catálogos guardados, vista previa y PDF (portada, tarjetas 2×2 con foto, pie con contacto y paginación). Disponibilidad: Disponible / Stock limitado / A pedido / Consultar según stock real. **Nunca expone costos.**
- **Estadísticas** (`#/estadisticas`, `services/statsService.js`, `domain/periodos.js`): períodos preestablecidos o personalizados; presupuestos, ventas confirmadas, cobrado (cobros − reembolsos), saldo pendiente, ganancia estimada vs. realizada, producción (consumo, horas por máquina, desperdicio), rankings, inventario hoy y serie mensual. Cada cifra abre su **detalle trazable** (registro, fecha, importe) y se exporta a CSV; el conjunto, a Excel (`infra/xlsx.js` con fflate, sin dependencias nuevas).

### Etapa 7 (hecha): estabilización
- Integridad con todos los módulos en uso, escaneo de accesibilidad básica sobre 27 rutas (etiquetas, nombres accesibles) y verificación de desborde en móvil.
- Volumen: 4.000 pedidos en pruebas unitarias (estadísticas ~150 ms, integridad ~110 ms, respaldo ~420 ms) y 2.500 pedidos inyectados en el navegador (todas las pantallas < 0,3 s por `file://`). Consultas O(n²) reemplazadas por mapas.

### Pendientes cerrados después de la Etapa 7
- **Insumos de recetas descuentan stock al cerrar el trabajo** (por pieza × piezas buenas o una vez por trabajo), con la misma regla del faltante (ajuste con motivo en la misma transacción; `FALTANTE` informa bobinas e insumos juntos).
- **Cierre con hasta 6 bobinas** y **electricidad real** en el costo real (potencia × minutos reales × tarifa kWh).
- **Materiales faltantes por pedido** (`OrderService.faltantesMateriales`): filamento necesario vs. saldo de bobinas del mismo material/color e insumos vs. stock. Es un aviso; el estado se cambia a mano.
- **Recibo de pago en PDF**, numerado `R-0001` (numeración `recibo`, con respaldo si la configuración es anterior). Constancia, no factura.
- **Devoluciones posteriores a la entrega** (`registrarDevolucion`): registro inmutable en `deliveries` (tipo `devolucion`), reingreso opcional al stock (`devolucion_cliente`), reembolso opcional por el circuito de pagos.
- **Imágenes sin uso**: detección (busca la huella en todos los registros, incluidas instantáneas de presupuestos) y limpieza local; la carpeta de OneDrive no se toca.
- **Importación/exportación Excel y CSV** (Productos, Clientes, Insumos): lectura de .xlsx propia y CSV, vista previa con errores, duplicados (omitir / actualizar sin pisar campos vacíos / crear), aviso de archivo repetido por hash, `ImportLog`; plantillas y exportaciones con los mismos títulos. Todas las filas se validan antes de escribir; luego se aplican con los servicios habituales (cada alta es una transacción con auditoría); ante un error inesperado se detiene y el registro queda como «parcial».
- **Recetas multicolor** (pedido del usuario, 16/10/2026): la versión tiene `tipoImpresion` (`unico` | `multicolor`) y `colores:[{color, gramosCg}]` (2 a 8); el total por placa (`gramosPlacaCg`) se calcula como suma, así costos, presupuestos y previsto siguen funcionando. En un solo color el color es opcional (vale cualquier bobina del material). El cierre del trabajo muestra una fila por color con bobina sugerida y gramos previstos; los faltantes del pedido se calculan por color. Las recetas anteriores se leen como un solo color. Limitación: un único material por receta.
- **Corrección de recetas** (16/10/2026): `eliminarVersion` (solo versiones sin uso, nunca la única; la vigente pasa a la última que queda) y receta **descontinuada** (`estado`, reversible, con motivo): no se ofrece para trabajos ni presupuestos ni planificación desde pedidos, y el servicio rechaza planificar con ella; trabajos, presupuestos y estadísticas históricas no cambian. Eliminar receta sigue permitido solo sin uso, con mensaje que sugiere descontinuar.
- **Foto del filamento** (16/10/2026): campo `fotoHash` en la bobina (una foto), adjunto al crear o desde la ficha (cambiar/quitar), miniatura en la lista; usa el mismo almacén de imágenes (respaldo, sincronización y limpieza de imágenes sin uso). Hallazgo del escaneo de accesibilidad: todo `input` oculto necesita `aria-label`.
- **Guía de uso:** `documentacion/GUIA-DE-USO.md`.
- Defecto hallado por el e2e en navegador: leer la configuración dentro de una transacción de IndexedDB la cierra antes de tiempo. Regla: **leer `settings` antes de abrir la transacción** (las pruebas con almacén en memoria no lo detectan; el e2e sí).
- Verificado: 155 pruebas unitarias + Chromium (139/139 por `file://`).

### Etapa 3, tramo E (hecho): máquinas, mantenimiento y trabajos de impresión

- **Máquinas** (`machineRules/machineService`, `#/maquinas`): código automático `M-01`, potencia, costo de adquisición, vida útil, mantenimiento por hora, tarifa de uso manual (reemplaza el desgaste, no se suman), estado (operativa / mantenimiento / fuera de servicio). Las **horas acumuladas se derivan** de los trabajos cerrados (+ horas previas declaradas); no se guardan. Mantenimientos inmutables con las horas de la máquina al momento. No se eliminan con historial.
- **Trabajos** (`jobRules/jobService`, `#/trabajos`): planificar (n.º `T-0001`, previsto = placas ⌈Q/N⌉, gramos, minutos; **congela la versión de la receta**) → iniciar (exige máquina operativa y libre; **no descuenta**) → cerrar (resultado ok/parcial/fallido, piezas buenas, minutos reales, trabajo manual, consumo real por bobina). Cancelar con motivo; reimprimir un trabajo fallido/parcial.
- **El cierre es una sola transacción:** consumo real una vez, con referencia al trabajo; si falta material en alguna bobina lanza `FALTANTE` con todas las faltantes y no se guarda nada; con el motivo del ajuste se registran ajuste + consumo y el saldo no queda negativo. Un fallido registra el consumo real del intento. Doble clic/repetición no vuelve a descontar.
- **Costo real** del trabajo cerrado (material de los movimientos + uso de máquina + mano de obra manual), rotulado como dato real.
- Recetas: la versión puede tener impresora asignada; aporta potencia y costo por hora a la estimación (lo cargado en la versión manda).
- Se agregó el estado `cancelado` a los trabajos (no estaba en la especificación original: permite descartar un trabajo planificado sin consumo).
- Verificado: 92 pruebas + Chromium (74/74 por file://, 79/79 por localhost).
- **Pendiente de este módulo:** al cerrar un trabajo, las piezas buenas todavía NO ingresan a "productos terminados" (ese inventario se construye aparte) ni se vinculan a pedidos (Etapa 5); cierre con más de 3 bobinas; electricidad real no entra en el costo real.

### Verificación realizada (Etapa 2)
- 34 pruebas automáticas (`npm test`): dinero, almacén, configuración, respaldo ida y vuelta, sincronización multi-PC con carpeta en memoria. Todas pasan.
- Prueba en Chromium real (`tests/e2e/e2e.mjs`): 19 comprobaciones por `file://` y 23 por `localhost` (incluye carpeta simulada), sin errores en consola. Cubre navegación, configuración (valores válidos e inválidos, persistencia), exportar, archivo inválido, respaldo alterado, restauración, integridad, volcado a carpeta con revisión creciente, carpeta recordada tras recargar, menú móvil.
- Defectos encontrados y corregidos en esta etapa: (1) una pantalla lenta podía pisar a otra al navegar rápido; (2) aparecía el texto "null" en pantallas por agregar elementos vacíos; (3) las pruebas de sincronización no terminaban (temporizador sin `unref` en Node).

### Archivos
- `README.md` (uso, respaldo/restauración, desarrollo), `PROGRESO.md` (este registro).
- `documentacion/01-arquitectura.md`, `documentacion/02-modelo-de-datos.md`, `documentacion/03-reglas-de-negocio.md`.
- `src/` (domain, services, repositories, ui), `tests/` (unitarias + `e2e/`), `build/build.mjs`, `dist/` (`index.html`, `app.js`, `styles.css`, `prueba-carpeta.html`).

---

## 2. Decisiones cerradas

### Cálculo de precios
- **P1.** Se soportan **recargo y margen**, ambos personalizables. Método elegible por presupuesto; siempre se muestran ambos equivalentes.
  - Margen: `Precio = C / (1 - m)`, con 0 ≤ m < 100 %.
  - Recargo: `Precio = C × (1 + r)`.

### Impuestos y comprobantes
- **P2.** Sin IVA por defecto: **check desactivado**, porcentaje configurable, línea separada. Sin facturación fiscal (ARCA). **Prioritario: comprobante de presupuesto en PDF.**

### Inventario
- **P3.** Valoración por costo específico de cada bobina. La bobina contiene obligatoriamente **Marca, Material y Color**.
- **P4 / Q2 (confirmada).** El consumo **no se bloquea** cuando supera el saldo de la bobina (el trabajo se puede haber hecho con lo que quedaba). Se **exige un ajuste de inventario trazable** (con motivo) en la misma transacción que el consumo, de modo que el saldo nunca quede negativo.
- **P6.** Consumo real al **cerrar el trabajo**, peso real editable. Iniciar no descuenta; confirmar pedido reserva.
- **P7.** Placas = ⌈Q / N⌉; última placa parcial se costea completa (configurable); excedente de lote queda disponible.
- **P9.** Reservas automáticas de producto terminado al confirmar; para materiales, solo aviso de faltante.

### Ventas
- **P5.** Venta registrada al confirmar el pedido; ganancia realizada al entregarlo; cobros siempre aparte.

### Catálogo, escalas y presupuestos
- **P10.** Disponibilidad: Disponible / Stock limitado / A pedido / Consultar.
- **P11.** Escalas por cantidad: tabla global editable con override por producto; arranca vacía.
- **P13.** Vigencia 15 días (configurable); condiciones de pago en texto libre; anticipo opcional desactivado.

### Plataforma, datos e importación
- **P8 / Q1 (confirmada).** Chrome en **varias PC con carpeta sincronizada de OneDrive**. Diseño adoptado: caché en IndexedDB por PC + carpeta de datos en OneDrive (`datos.json`, `images/`, `respaldos/`, `lock.json`) accedida con File System Access API; bloqueo de edición con vencimiento (**un editor a la vez**); detección de conflictos por número de revisión; nunca se sobrescribe sin confirmación. Detalle en `documentacion/01-arquitectura.md`, sección 4.
- **P12 / Q3 (resuelta).** Laminadores: **ElegooSlicer** y **Bambu Studio**. **Importador pospuesto** hasta tener archivos reales (el usuario no dispone de un `.3mf` por ahora). Queda solo el punto de extensión en la arquitectura.
- **P14.** Plantillas .xlsx con encabezados fijos y hoja de instrucciones; lectura de .xlsx y CSV (UTF-8, `;` o `,`).
- **P15.** Restaurar = reemplazo total con validación previa y respaldo automático del estado actual; sin fusión en la v1.
- **P16.** Datos demo con etiqueta `demo`, eliminables sin tocar datos reales.

### Arquitectura
- Capas: UI → servicios → dominio puro → repositorios (local hoy, API mañana). JavaScript modular empaquetado en `dist/` (doble clic, sin servidor). Dinero en centavos. UUID + numeración legible. Movimientos, pagos e historial inmutables. Respaldo `.3dgestion` (ZIP con manifest, data.json, images/). Bibliotecas locales (SheetJS, fflate, PDF a decidir en Etapa 4, Chart.js).

---

## 3. Riesgos abiertos a vigilar

1. **Carpeta de OneDrive en Chrome real: VERIFICADO en 2 PC (15/10/2026, Chrome 155, Windows).** Ambas: `file://` abre, contexto seguro, `showDirectoryPicker` disponible, la carpeta se puede reabrir y leer, IndexedDB escribe y lee. Hallazgos que condicionan el diseño:
   - Tras reabrir la página el permiso de la carpeta vuelve a estado `prompt` (se concede de nuevo con un clic). Es el comportamiento previsto: la app muestra el aviso y el botón **Reconectar carpeta** en cada sesión.
   - Chrome **no concedió almacenamiento persistente** en ninguna de las dos PC. Consecuencia: la caché local puede ser borrada por el navegador. La carpeta de OneDrive pasa a ser imprescindible como copia (si la caché se pierde, la app recarga todo desde la carpeta). Se agregó en Inicio un aviso cuando no hay carpeta conectada.
   - **Lo que la prueba NO demostró:** (a) se probó con carpetas locales distintas en cada PC ("SINIESTROS", "Preventivo STE"), no con una misma carpeta compartida y sincronizada; (b) la PC 2 abrió la página desde una ruta temporal de Outlook, otra ruta distinta de la PC 1, y no se probó que IndexedDB conserve datos entre rutas. Mitigación por diseño: los datos viven en la carpeta; si una ruta nueva abre con la caché vacía, carga desde la carpeta. **Recomendación:** usar siempre la copia de `dist/` guardada en OneDrive, no desde adjuntos de correo.
   - Pendiente de comprobar con uso real: pasar de una PC a otra con la misma carpeta de OneDrive (guardar en la PC 1, esperar sincronización, abrir en la PC 2).
2. Latencia de OneDrive: avisar al usuario que espere el ícono de "sincronizado" antes de cambiar de PC. Recomendar "Mantener siempre en este dispositivo" para la carpeta de datos.
3. Uso simultáneo desde dos PC no soportado (la segunda abre en solo lectura).
4. Sin cifrado ni contraseña en la versión local.
5. PDF: se eligió jsPDF (local). Probada la paginación (40 ítems) y el logotipo; fotos de productos en el PDF quedan para el catálogo (Etapa 6).

---

## 4. Pendientes

### A. Para vos (cierre de la Etapa 2)
1. ~~Prueba de viabilidad en cada PC~~ **Hecha: aprobada en 2 PC** (sección 3).
2. ~~Probar la app: respaldo, restauración, carpeta~~ **Informado como realizado, sin problemas reportados.**
3. **Pendiente:** confirmar o corregir los valores por defecto de la sección 4.B. Mientras no se corrijan, se mantienen.
4. Recomendado: probar un traspaso real entre las dos PC con la misma carpeta de OneDrive.

### B. Valores por defecto adoptados (validar)
- Un solo editor por vez, con modo solo lectura para la otra PC (bloqueo vence a los 2 minutos sin latido).
- Respaldos automáticos en `respaldos/`: últimos 20, como mínimo cada 30 minutos; recordatorio de respaldo manual cada 7 días.
- Última placa parcial costeada completa.
- Tarifa de uso por hora definida a mano reemplaza (no se suma al) cálculo de desgaste.
- Pedido que sale totalmente de stock puede pasar de `confirmado` directo a `pendiente_entrega`.
- Restaurar un respaldo descarga la copia previa en tus descargas (además de la carpeta `respaldos/` cuando hay carpeta conectada).

### C. Etapa 3: tramos restantes
- ~~**3B. Bobinas y libro de movimientos (dominio + servicios + pruebas):**~~ HECHO. materiales y bobinas (marca, material y color obligatorios; tara/bruto/neto), movimientos inmutables con saldo resultante, reversiones, ajustes de pesaje e inventario, y la **regla del faltante** (consumo que supera el saldo exige un ajuste con motivo en la misma transacción; saldo nunca negativo). Valoración al costo de la bobina.
- **3C. Pantalla Inventario:** bobinas, insumos y productos terminados (stock disponible y reservado, que también se mostrará en Productos), movimientos, alertas de stock bajo y bobinas por agotarse.
- **3D. Recetas versionadas:** versión inmutable una vez usada, líneas de insumos/postprocesado, costo unitario estimado, duplicar (también al duplicar un producto).
- **3E. Máquinas y mantenimiento.**
Criterios: saldo de bobina = suma de sus movimientos; ajuste obligatorio ante faltante; receta modificada no altera costos históricos; fotos ya verificadas.

### F. Etapa 4: decisiones a validar
- Escala modo «componente» = descuento solo sobre la ganancia unitaria.
- Estados: borrador/enviado/rechazado/vencido (calculado); «aceptado» llega con pedidos.
- Emitido no se edita: se duplica.
- (Cerrado) Insumos y productos terminados construidos y validados por el usuario.
- Etapa 5: conversión deja el pedido «presupuestado» (confirmar es explícito); importes congelados; entrega obligatoria para «entregado»; reservas automáticas al confirmar.

### D. Posponer
- Importadores de ElegooSlicer y Bambu Studio (esperar archivos reales, G-code y/o `.3mf`).
- ~~Importación/exportación Excel/CSV~~ HECHO para Productos, Clientes e Insumos. Posible ampliación futura: recetas y pedidos.

### G. Estado al cierre (v0.6)
- **Todo lo previsto está construido.** Quedan solo: (1) importadores de laminador (a la espera de archivos reales), (2) validar los valores por defecto de 4.B y las decisiones de 4.F, (3) probar un traspaso real entre las dos PC con la misma carpeta de OneDrive, (4) la migración a web (arquitectura preparada: capa de repositorios).
- Ideas para después (no pedidas): importar recetas/pedidos desde Excel, alertas de stock mínimo en Inicio, fotos de producto en el comprobante de presupuesto.

### E. Requisitos transversales a no olvidar
- Comprobante de presupuesto en PDF con instantánea (prioritario).
- IVA desactivado por defecto.
- Bobina con Marca, Material y Color obligatorios.
- Ajuste de inventario obligatorio ante faltante, en la misma transacción.
- Sin botones decorativos ni errores en consola; pruebas de cálculo con resultados esperados documentados.

---

## 5. Registro de cambios

| Fecha | Cambio |
|---|---|
| 15/10/2026 | Etapa 1: análisis, arquitectura, modelo, plan y preguntas P1 a P16 entregados. |
| 15/10/2026 | Usuario responde P1 a P16. Se crea este archivo. |
| 15/10/2026 | Usuario responde Q1 (OneDrive), Q2 (ajuste obligatorio ante faltante), Q3 (ElegooSlicer; importador pospuesto). Se generan `documentacion/01`, `02` y `03`. Se actualiza este archivo. |
| 15/10/2026 | Etapa 1 aprobada. Se encontró código previo de la Etapa 2 sin registrar (dominio, respaldo, sincronización, almacenes, 34 pruebas); se auditó, se corrigió el cuelgue de las pruebas y se completó: empaquetado, interfaz, Configuración, Importar y exportar, prueba en Chromium real. Etapa 2 implementada y verificada en entorno de desarrollo. |
| 15/10/2026 | Informes de la prueba de viabilidad (2 PC): aprobada. Se registran hallazgos (permiso `prompt` por sesión, almacenamiento persistente no concedido) y se agrega aviso en Inicio cuando no hay carpeta conectada. Etapa 2 cerrada; Etapa 3 lista para iniciar. |
| 15/10/2026 | Etapa 3, tramo A: imágenes, productos, variantes y logotipo implementados y verificados (49 pruebas; 40/45 comprobaciones en Chromium). |
| 15/10/2026 | Etapa 3, tramo B: bobinas, libro de movimientos inmutable, regla del faltante con ajuste obligatorio, reversiones (63 pruebas). Sin pantalla aún (tramo 3C). |
| 15/10/2026 | Etapa 3, tramo C: pantalla de Inventario de bobinas (lista, ficha, acciones, movimientos, faltante con ajuste). 51/51 y 56/56 en Chromium. |
| 15/10/2026 | Etapa 3, tramo D: recetas versionadas (inmutables una vez usadas), líneas de costo, estimación de costo unitario, duplicación con el producto. 75 pruebas; 60/65 en Chromium. |
| 15/10/2026 | Etapa 3, tramo E: máquinas, mantenimiento, trabajos de impresión con cierre transaccional y regla del faltante, costo real. 92 pruebas; 74/79 en Chromium. |
| 15/10/2026 | Etapa 4: costeo, precios, escalas, presupuestos con instantánea y comprobante PDF. 116 pruebas; 87/87 y 92/92 en Chromium. |
| 15/10/2026 | Inventario de insumos y productos terminados + Etapa 5 (clientes, pedidos, entregas, pagos, rentabilidad). 130 pruebas; 104/104 y 109/109 en Chromium. |
| 17/10/2026 | v0.7.0: sin menciones a etapas; Inicio con indicadores reales; tiempos en horas o minutos (Recetas y Presupuestos); costo estimado en Recetas; Presupuestos con selector de bobina e impresora (copiar al elegir); Productos con desplegable de precio sugerido y panel de costo; Trabajos con tablero, vista por máquina y cola de producción. 156 pruebas; 146/146 en Chromium. |
| 19/10/2026 | v0.8.0: modo nube opcional con Supabase (PostgreSQL): almacenamiento remoto con transacciones atómicas y detección de conflictos, login, roles dueño/colaborador/lectura, fotos en Storage, migración por respaldo, PWA instalable y guía de despliegue. 165 pruebas (y 162 contra el almacenamiento remoto); e2e 146/146 y nube 18/18. No probado contra un Supabase real: validado con PostgreSQL real en memoria y un servidor simulado. |
| 19/10/2026 | v0.8.1: corrección del modo nube — con la base vacía la pantalla se recargaba sola cada 5 s (borraba el archivo elegido al restaurar y hacía parpadear "Imágenes sin uso"); restauración en bloque más rápida; manifest con credenciales. Hay que volver a ejecutar supabase/01-esquema.sql (es seguro repetirlo). |
| 19/10/2026 | v0.8.2: restaurar fallaba en Supabase real (HTTP 400 en reemplazar_todo) porque Supabase bloquea DELETE sin WHERE; corregido y con prueba que lo vigila. Hay que volver a ejecutar supabase/01-esquema.sql. |
| 19/10/2026 | v0.9.0: indicador de disponibilidad en Presupuestos (por ítem y resumen: alcanza / justo / falta, considerando stock terminado, filamento, insumos y lo comprometido por otros pedidos y trabajos) e importación/exportación de bobinas (Excel/CSV, saldo inicial en altas). 170 pruebas; e2e 149/149 y nube 21/21. |
| 19/10/2026 | v0.9.1: "Simular una venta": guía de 10 pasos que ejecuta el circuito real (material, receta, presupuesto con disponibilidad, pedido, seña, producción, entrega, cobro y rentabilidad) en una base temporal en memoria, mostrando cómo cambia el inventario; no modifica datos reales (verificado en Chromium). 172 pruebas; e2e 153/153 y nube 21/21. |
| 19/10/2026 | v0.9.2: el simulador admite un precio pactado por unidad (precio manual en el presupuesto, total del pedido, estadísticas y rentabilidad sobre ese precio; avisa si queda bajo el costo). |
| 20/10/2026 | v0.9.3: corrección del indicador de disponibilidad en recetas multicolor: usaba los gramos de la receta y no los cargados en el ítem (mostraba 43,5 g en vez de ~222 g para 50 unidades); ahora manda el ítem y reparte los gramos entre colores en la proporción de la receta. El texto de producto terminado dice "unidades". |
| 20/10/2026 | v0.9.4: las líneas de costo de las recetas ahora permiten elegir un insumo del inventario (completa datos y descuenta stock al cerrar el trabajo; marcado "descuenta stock"); en el ítem del presupuesto el selector copia los datos del insumo. Faltaba en la interfaz aunque el servicio ya lo soportaba. |
| 20/10/2026 | v0.9.5: corrección de "filamento previsto" al planificar producción desde un pedido: usaba la receta vigente del producto (podía ser otra receta o tener otros valores) y no lo cotizado; ahora usa la versión de receta del presupuesto con sus parámetros (piezas/placa, gramos, soportes, minutos) y se guardan en el trabajo (también para reimpresiones y cambios de piezas). Igual para el material comprometido y los faltantes del pedido. |
| 02/11/2026 | v0.9.6: recetas multicolor con soportes y purga propios por color (pieza + soporte por filamento); material previsto, comprometido, faltantes y disponibilidad usan ese total por color; recetas anteriores conservan su soporte en el primer color. Primer paso del plan de simplificación (siguen: registrar consumo rápido, costo/precio automáticos y pérdidas, Configuración + modo básico/avanzado, botón "+" móvil). |
| 02/11/2026 | v0.10.0: "Registrar consumo" (producto existente / nuevo / sin producto; resultado bueno, falla, regalo, muestra o prueba; pieza y soportes por bobina; impresora obligatoria; sugerencias desde la receta; ajuste de saldo confirmado) que crea y cierra un trabajo en un paso; regalo y muestra salen del stock con movimientos propios; producto interno oculto para consumos sin producto; botón flotante "+" en el celular. 181 pruebas; e2e 170/170. |
| 02/11/2026 | v0.11.0: costo y precio automáticos en Productos (receta vigente; precio fijable a mano con "Volver al automático") y en el ítem de pedido (precio y costo se completan al elegir el producto); tarjeta "Pérdidas del período" en Estadísticas (fallas, regalos, muestras y pruebas, con gramos y costo real); Configuración › Producción (impresora predeterminada y purga estándar por color); selector Modo básico/avanzado por persona (el colaborador de la nube arranca en básico) que oculta opciones avanzadas en Productos y Recetas. 181+1 pruebas y 178 verificaciones e2e. |
| 05/11/2026 | v0.12.0: colores del lote en el presupuesto — receta multicolor pide un color por filamento (fondo + letras) y "Surtido" reparte las unidades en combinaciones de colores (se ajusta en proporción al cambiar la cantidad); el reparto se ve en el PDF; el pedido planifica un trabajo por combinación y el material comprometido, faltantes y disponibilidad se calculan por color; el cierre sugiere la bobina del color indicado (ya no cae en la blanca). 183 pruebas unitarias y 183 e2e. |
| 16/11/2026 | v0.12.1: el presupuesto permite elegir la cantidad de colores de la pieza (1 a 6, ya no fija en los de la receta) con los gramos de pieza y de soportes de cada color; el total por placa se suma solo, y el pedido, la disponibilidad y los trabajos usan esos colores y gramos. 184 pruebas unitarias y 186 e2e. |
| 16/11/2026 | v0.13.0: control de calidad al cerrar un trabajo — "Piezas con falla" (se completa sola con lo que falta para las previstas) y "Tipo de defecto" (obligatorio si hay piezas con falla); esas piezas cuentan como pérdida aunque el trabajo sea parcial (parte proporcional del costo y del material); Estadísticas suma la tarjeta "Piezas con falla por defecto". 185 pruebas unitarias y 186 e2e. |
