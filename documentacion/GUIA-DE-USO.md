# Guía de uso · Mi Taller 3D · Gestión

Guía para usar el sistema día a día, en el orden en que lo vas a necesitar. No hace falta leerla entera: andá a la sección que necesites.

---

## 1. Antes de empezar

**Qué necesitás:** Google Chrome en tu PC (otros navegadores no están soportados) y la carpeta `dist` del sistema.

**Cómo abrirlo:** doble clic en `dist/index.html`. No hay que instalar nada ni tener internet.

**Recomendación importante:** guardá la carpeta `dist` dentro de tu OneDrive y abrí siempre esa copia (no desde un adjunto de correo ni desde Descargas). Así todas tus PC usan el mismo programa.

**Dónde viven tus datos:** en el navegador de cada PC (caché) y en una **carpeta de OneDrive** que vos elegís. La carpeta es tu copia de seguridad principal: si Chrome borra su caché, el sistema recarga todo desde ahí.

### Primer arranque (10 minutos)

1. Entrá a **Configuración** y completá los datos del negocio (nombre, teléfono, correo, dirección, logotipo). Aparecen en presupuestos, recibos y catálogo.
2. Cargá las **tarifas**: precio del kWh y valor de la hora de mano de obra. Sin la tarifa de electricidad el costo queda subestimado.
3. Elegí cómo calcular precios: **margen** (sobre el precio) o **recargo** (sobre el costo) y el porcentaje habitual.
4. Si vas a usar IVA, activalo (viene apagado). Sin IVA no se muestra ninguna línea de impuestos.
5. En **Importar y exportar** conectá la **carpeta de OneDrive** (botón de la tarjeta de carpeta). Chrome te va a pedir permiso: es normal y hay que repetirlo cada vez que abrís el sistema (botón **Reconectar carpeta**).
6. Mirá **Inicio**: te avisa qué falta configurar y si tus datos no están protegidos.

> **Regla de oro:** un solo editor a la vez. Si abrís el sistema en una segunda PC mientras la primera está en uso, la segunda queda en **solo lectura**. Antes de cambiar de PC esperá a que OneDrive muestre el ícono de "sincronizado".

---

## 2. Mapa del sistema

| Sección | Para qué sirve |
|---|---|
| **Inicio** | Primeros pasos, indicadores, estado de los datos, avisos de configuración incompleta y de falta de respaldo/carpeta. |
| **Productos** | Lo que vendés: fotos, variantes (color, tamaño…), precios, estado. |
| **Recetas** | Cómo se fabrica cada producto: material, gramos, tiempos, insumos. Versionadas. |
| **Presupuestos** | Cotizar con costo y precio en vivo; comprobante PDF para el cliente. |
| **Pedidos y ventas** | Seguimiento de lo vendido: estados, reservas, entregas, cobros, devoluciones. |
| **Clientes** | Fichas con historial y saldo. |
| **Inventario** | Pestañas: **Bobinas**, **Insumos**, **Productos terminados**. |
| **Máquinas** | Tus impresoras, mantenimientos y horas de uso. |
| **Trabajos** | Cada impresión: planificar → iniciar → cerrar con el consumo real. |
| **Catálogo** | PDF con los productos que podés fabricar, para enviar. |
| **Estadísticas** | Ventas, cobros, ganancia, producción e inventario por período. |
| **Importar y exportar** | Carpeta de OneDrive, respaldos, Excel/CSV, integridad, imágenes sin uso. |
| **Configuración** | Datos del negocio, tarifas, precios, numeración, medios de pago, alertas. |

---

## 3. Cargar tu base (una sola vez)

Podés cargar todo a mano o **importar desde Excel/CSV** (sección 12).

### 3.1 Bobinas (Inventario › Bobinas)
- Cada bobina lleva **Marca, Material y Color** (obligatorios), peso inicial y costo de compra. El código (`B-0001`) se asigna solo.
- El **costo se valora por bobina**: cada una conserva lo que pagaste.
- **Foto del filamento:** al cargar la bobina podés adjuntar una foto (opcional); después, en la ficha, **Adjuntar/Cambiar foto** o **Quitar foto**. La foto se reduce automáticamente, aparece como miniatura en la lista de bobinas y viaja con los respaldos. Si cambiás o quitás una foto, el archivo anterior queda en *Imágenes sin uso* hasta que lo limpies.
- Acciones sobre una bobina: consumo, **pesaje** (ingresás el bruto y se descuenta la tara), ajuste, merma, devolución, cambio de ubicación, descarte. Todo queda en un **libro de movimientos que no se puede editar**; si te equivocás, usá **Revertir** (una sola vez por movimiento).

### 3.2 Insumos (Inventario › Insumos)
Tornillos, imanes, cajas, cinta… Cada uno tiene unidad, costo vigente y **stock mínimo** (avisa cuando llegás). Se compran, se consumen y se recuentan igual que las bobinas.

### Cómo se descuentan los insumos (importante)
Los insumos (argollas, imanes, cajas) **se descuentan por la receta**, no por el pedido ni por el presupuesto:
1. Cargá el insumo en **Inventario › Insumos** y registrá su compra (así tiene stock).
2. En **Recetas**, dentro de la versión, **Agregar línea de costo** y elegí el **Insumo del inventario**. Se completan descripción, unidad y costo (podés cambiarlos); indicá la cantidad y si es **por cada pieza** o **una vez por trabajo**. La línea queda marcada "descuenta stock".
3. Al **cerrar el trabajo** de producción se descuenta del stock del insumo (cantidad × piezas buenas) y queda en su libro de movimientos; si no alcanza, el sistema pide un ajuste con motivo.
4. En el **presupuesto**, los insumos de la receta ya vienen copiados y el indicador de disponibilidad verifica que alcance. Si agregás una línea extra en el ítem, el selector solo copia los datos del insumo para el costo; para que además descuente stock, agregala en la receta.
Una línea sin insumo elegido es solo un costo (postprocesado, pintura que no controlás en stock, etc.). Para un consumo suelto que no pasa por una receta, usá **Consumir** en el propio insumo (Inventario › Insumos).

### 3.3 Máquinas
Cargá cada impresora con su potencia (W), costo y vida útil, o directamente una **tarifa de uso por hora** si preferís simplificar (la tarifa manual reemplaza al desgaste, no se suman). Las horas acumuladas se calculan solas con los trabajos cerrados.

### 3.4 Productos y recetas
1. **Productos › Nuevo**: nombre, categoría, estado, modo de venta (stock, a pedido o ambos), precio comercial y fotos. Las variantes (por ejemplo color) se agregan en la ficha para manejar stock y opciones comerciales.
   - **Una receta por tipo de impresión:** si el producto se hace en *Un color* y en *Multicolor*, creá una receta para cada uno (el costo y los tiempos son distintos). Las variantes no cambian el costo.
   - **Precios:** en la ficha, el panel *Costo y precio sugerido según la receta* tiene un desplegable *Ver precio según* (Un color / Multicolor) y tildes con los **adicionales de la pieza** (insumos de la receta, como imanes o llaveros). Muestra el costo por unidad, el precio sugerido (según el margen o recargo de Configuración) y tu precio comercial. El precio comercial lo seguís cargando vos.
   - En la lista, la columna *Precio sugerido según opción* es un desplegable con el precio de cada receta.
2. **Recetas › Nueva** sobre ese producto: material y color, gramos por placa, gramos de soporte/purga, merma, tiempo de impresión por placa, piezas por placa, preparación y trabajo manual. Podés sumar **líneas de insumo** (por pieza o por trabajo) y otros costos.
   - **Tipo de impresión:** elegí **Un solo color** o **Multicolor**.
     - *Un solo color:* cargás los gramos por placa. El **color es opcional**: si lo dejás vacío la receta sirve para cualquier color y elegís la bobina al producir. El **material** (PLA, PETG…) sí conviene cargarlo, porque de ahí sale el costo.
     - *Multicolor:* indicás la **cantidad de colores** (de 2 a 8) y los **gramos de cada color por placa**. Ejemplo: *Soporte Celular · Multicolor · 2 colores · Color 1: 12 g · Color 2: 23 g* → el total por placa es 35 g. Opcionalmente le ponés un nombre sugerido a cada color (ej. Negro).
       - **Soportes y purga por color:** cada color tiene su propio campo de *soportes y purga por placa (g)*, tal como los muestra el slicer por filamento. El sistema suma pieza + soportes de cada color para el material previsto, el que queda comprometido y lo que se sugiere descontar al cerrar el trabajo. El soporte total de la receta es la suma de los colores. Las recetas multicolor anteriores conservan su soporte total asignado al primer color; podés repartirlo editando la receta.
     - No hace falta duplicar la receta por cada color o bobina: la **bobina real de cada color se elige al cerrar el trabajo**.
   - **Tiempos en horas o minutos:** cada tiempo tiene un selector *min / horas*. Podés escribir `1,5` en horas, `90` en minutos o `1:30`; se guarda siempre en minutos.
   - **Costo estimado:** la lista de recetas muestra el costo por unidad de la versión vigente; la ficha tiene el desglose para la cantidad que elijas.
   - **Impresora:** al elegirla se copian la potencia y el desgaste/uso cargados en Máquinas (quedan editables; el aviso dice de dónde salió cada dato).
3. **Versiones:** una receta usada en un trabajo, presupuesto o pedido **no se modifica**; para cambiarla se crea una versión nueva, que pasa a ser la vigente. Así los números del pasado nunca se mueven.

4. **Corregir errores en recetas:**
   - **Eliminar versión:** si creaste una versión por error y **nunca se usó**, aparece el botón *Eliminar versión N* (no hay historial que perder). Si era la vigente, pasa a serlo la última que queda. Una versión ya usada no se elimina.
   - **Eliminar receta:** solo si ninguna de sus versiones se usó (ideal para recetas de prueba).
   - **Descontinuar receta:** para una receta con historial. Deja de ofrecerse al planificar trabajos y al cotizar, pero **no se pierde nada**: los trabajos, presupuestos, pedidos y estadísticas existentes quedan igual. Desaparece de la lista (activá *Mostrar descontinuadas* para verla) y se puede **reactivar** cuando quieras.

---

### Practicar sin riesgo: Simular una venta
En el menú, **Simular una venta** (también hay un acceso en Inicio) recorre en 10 pasos una venta completa de llaveros personalizados: cargar material, crear producto y receta, presupuestar, aceptar el pedido, cobrar una seña, planificar y cerrar la producción, entregar y cobrar el saldo. En cada paso ves qué hace el sistema, **cómo cambia el inventario** (bobina, insumos, producto terminado, comprometido, cobrado) y en qué pantalla real se hace. Usa datos de ejemplo en una base temporal: **no guarda nada y no toca tus datos reales**; se descarta al reiniciar o recargar. Podés elegir la cantidad de llaveros y, si ya pactaste un precio con el cliente (por ejemplo $900 c/u), cargarlo en **Precio pactado por unidad**: el presupuesto lo usa como precio manual, el pedido y las estadísticas se calculan sobre ese importe y en el último paso ves la ganancia real que te deja. Si lo dejás vacío, el precio se calcula con un margen del 50 %.

## 4. Cotizar: Presupuestos

1. **Presupuestos › Nuevo.** Elegí cliente (o escribí un nombre) y agregá ítems desde una receta o manuales.
2. En **Fabricación** elegís la **bobina a presupuestar** (costo exacto de esa bobina; te avisa si no le alcanza el saldo) o dejás *promedio del material*. También elegís la **impresora**: se copian su potencia y su desgaste/uso (editables). Mientras cargás ves el **costo y el precio en vivo**, con el margen y el recargo equivalentes. Si el precio queda por debajo del costo, el sistema te lo advierte y te pide confirmación.
3. **Escalas por cantidad** (descuentos por volumen): se definen en la misma pantalla, globales o por producto.
4. **Emitir:** congela ítems, precios y la configuración de ese momento. Un presupuesto emitido ya no se edita; se **duplica** para hacer una versión nueva con valores actuales.
5. **Descargar comprobante PDF:** documento para el cliente con tus datos, logotipo, ítems, totales, vigencia y condiciones. **Nunca muestra costos internos ni ganancia.**
6. **Precio pactado:** si el precio ya está acordado, elegí **Precio manual** y cargá el importe por unidad; el pedido, los cobros, las estadísticas y la rentabilidad usan ese precio. Para un total cerrado usá el **ajuste** del ítem.
7. **Indicador de disponibilidad:** en cada ítem (¿Tengo con qué fabricarlo?) y en el resumen del presupuesto ves si **alcanza**, **alcanza justo** o **falta** material: producto terminado en stock, filamento (de la bobina elegida o, si no, del material y color) e insumos de la receta. Descuenta lo que ya necesitan otros pedidos y trabajos en curso, por eso "justo" significa que hay stock físico pero está comprometido. No reserva nada (se reserva al confirmar el pedido). Límites: con una bobina elegida solo se mira su saldo; las líneas manuales sin insumo del inventario no se verifican; y un presupuesto ya convertido en pedido no se evalúa (el pedido tiene su propio panel de faltantes).
8. Estados: borrador → **enviado** (al emitirlo) → aceptado o rechazado. Si pasa la fecha *válido hasta* figura como **vencido** (se calcula por fecha).

---

## 5. Del presupuesto a la venta: Pedidos y ventas

### Crear el pedido
- Desde un presupuesto emitido: **Convertir en pedido**. El pedido nace **Presupuestado** con importes y costos congelados, y el presupuesto queda **Aceptado** (un solo pedido por presupuesto). Si el presupuesto está vencido, te pide confirmar.
- O manual: **Pedidos › Nuevo pedido**, con cliente y fecha de entrega prevista.

### Estados
Presupuestado → **Confirmado** → (Pendiente de materiales) → **En producción** → Control de calidad → Terminado → Pendiente de entrega → **Entregado**. Cada cambio queda en un historial inmutable. **Cancelar** pide motivo, libera las reservas y no revierte consumos ya hechos.

### Qué pasa al confirmar
- **Reserva automáticamente** el stock de productos terminados disponible para ese pedido.
- Si falta fabricar, aparece **Planificar producción** en cada ítem: crea el trabajo por la cantidad que falta, con la receta vigente.
- Se muestra un cuadro **"Materiales que faltan"** (en recetas multicolor, calculado por color) cuando el filamento o los insumos necesarios superan lo que hay en bobinas e inventario. Es un **aviso**: no cambia el estado solo (si querés, pasalo a mano a *Pendiente de materiales*).

### Entregas
**Registrar entrega** (parcial o total) descuenta el stock de terminados. Es la **única** forma de llegar a *Entregado*, y un pedido entregado ya no se cancela.

### Cobros
- **Registrar cobro** con medio de pago (efectivo, transferencia, Mercado Pago, tarjeta…). Saldo = total − cobros + reembolsos.
- Si cobrás más que el saldo, te pide confirmar (anticipo o saldo a favor).
- **Reembolso:** hasta lo cobrado neto.
- Los pagos **no se editan ni se borran**: **Corregir** genera un movimiento inverso trazable con motivo.
- **Recibo PDF:** cada pago tiene su número (`R-0001`) y un botón **Recibo PDF**. Es una constancia de pago, **no una factura**.

### Devoluciones (después de entregar)
**Registrar devolución** (disponible cuando hay unidades entregadas): indicás cantidades, motivo, si **vuelven al stock** (buen estado) o no (rotas/descartadas) y, opcionalmente, un reembolso. La entrega original no se borra: la devolución queda como un registro aparte.

### Rentabilidad por pedido
Vendido (sin IVA), costo, ganancia y margen. Se rotula **estimada** mientras falten costos reales o la entrega, y **realizada** cuando el pedido está entregado y los trabajos vinculados están cerrados.

---

> **Producción desde un pedido:** el trabajo se planifica con la receta y los valores que figuran en el presupuesto (piezas por placa, gramos por placa, soportes y minutos), no con la receta vigente del producto. Así el "filamento previsto" y el material comprometido coinciden con lo que cotizaste. Si un trabajo se planificó con una versión anterior del sistema y los números no coinciden, cancelalo y volvé a planificarlo desde la cola de producción.

## 6. Producir: Trabajos

0. **Pantalla Trabajos:** abre en un **Tablero** (planificados, en curso y últimos cerrados, con hora estimada de fin). *Por máquina* muestra qué hace cada una, trabajos planificados, porcentaje con fallas y minutos previstos contra reales. *Lista* es la tabla con búsqueda. Arriba aparece la **Cola de producción**: lo que tus pedidos confirmados todavía necesitan fabricar, con botón *Planificar trabajo*.
1. **Planificar** (desde Trabajos o desde un ítem de pedido): receta, piezas y máquina. El sistema calcula **placas = ⌈piezas ÷ piezas por placa⌉**, gramos y minutos previstos, y **congela la versión de la receta**.
2. **Iniciar:** exige máquina operativa y libre. **No descuenta material.**
3. **Cerrar** (acá se carga lo real): resultado (ok / parcial / fallido), piezas buenas, minutos reales de impresión, minutos de trabajo manual y **gramos consumidos por bobina** (hasta 6 bobinas).
   - En una receta **multicolor** el diálogo muestra una fila por color (con los gramos previstos de cada uno) y te sugiere una bobina que coincida con el material y el nombre del color; elegís la que realmente usaste. Los soportes y la purga se suman por defecto al primer color: corregí los gramos si hace falta.
   - Todo ocurre en **una sola transacción**: se descuenta el filamento, **se descuentan los insumos de la receta** (por pieza × piezas buenas, o una vez por trabajo) y **las piezas buenas ingresan a Productos terminados**; si el trabajo era para un pedido, se reservan solas.
   - **Si falta material** en una bobina o un insumo, no se bloquea: el sistema te pide el **motivo del ajuste** y registra ajuste + consumo juntos, para que el saldo nunca quede negativo.
   - Un trabajo **fallido** registra igual el consumo del intento (el filamento se gastó).
4. **Reimprimir:** en un trabajo fallido o parcial, crea el trabajo que repone las piezas que faltaron.
5. **Cancelar:** con motivo, solo si todavía no consumió nada.
6. **Costo real** del trabajo cerrado: material (de los movimientos), uso de máquina, **electricidad** (potencia × minutos reales × tarifa kWh) y mano de obra, rotulado como dato real.

---

## 6b. Registrar consumo (atajo rápido)
**Registrar consumo** (menú, o el botón **+** flotante en el celular) sirve para anotar en un solo paso lo que ya imprimiste, sin planificar ni cerrar un trabajo a mano. Internamente crea un trabajo cerrado, así que el consumo queda en el historial, en el costo real, en las horas de la impresora y en las estadísticas.

1. **¿Es por un producto?** Elegí *un producto que ya tengo* (lista desplegable), *un producto nuevo* (crea el producto y una receta con lo que cargues) o *sin producto* (pruebas, calibración, una falla suelta).
2. **Resultado:** *piezas buenas* (entran a stock), *falla*, *regalo* o *muestra* (se producen, salen del stock y quedan como **pérdida** con su motivo) o *prueba o calibración* (gasta material y horas, sin producto).
3. **Material usado:** elegí cuántas bobinas y, para cada una, los gramos de **pieza** y de **soportes y purga** que muestra el slicer (Elegoo Slicer) por filamento. Con un producto existente se sugieren solas según la receta; podés corregirlas.
4. **Impresora (obligatoria) y tiempo:** el tiempo se suma a las horas de uso de esa impresora. Se sugiere desde la receta y no importa si la impresora está ocupada con otro trabajo.
5. Si el saldo registrado de una bobina no alcanza, te pide confirmar un **ajuste de inventario** con motivo automático. Si cancelás, no se guarda nada.

Un regalo o una falla muestran el costo real del trabajo (material, electricidad y máquina) aunque el precio sea 0, así la pérdida queda reflejada.

**Botón + del celular:** abre accesos a *Registrar consumo*, *Agregar producto*, *Trabajos* e *Inventario*. No se muestra en pantallas grandes ni para usuarios de solo lectura.

## 7. Inventario de producto terminado

**Inventario › Productos terminados:** por producto y variante ves **en mano**, **reservado** y **disponible**.
- Las piezas buenas de cada trabajo entran solas.
- **Ingreso manual** (para stock inicial) y **recuento** con motivo.
- No se puede contar por debajo de lo reservado.

---

## 8. Catálogo en PDF

**Catálogo:** armás un PDF para mandar a clientes.
1. **Qué productos incluir:** todos, por categoría o una selección manual (los inactivos se excluyen salvo que lo marques).
2. **Qué mostrar:** precios, códigos, stock, variantes, descripción y disponibilidad.
3. **Vista previa** y **Descargar PDF**. Podés **guardar** la configuración para repetir el catálogo después.
- La disponibilidad se muestra como **Disponible / Stock limitado / A pedido / Consultar**, según el stock real.
- **Nunca expone costos** ni ganancias.
- Incluye portada con tu logo y pie con tus datos de contacto y número de página.

---

## 9. Estadísticas

Elegí un **período** (este mes, mes anterior, últimos 30 o 90 días, este año, todo el historial o fechas personalizadas). Se muestran **por separado**, porque cada cosa responde una pregunta distinta:
- **Presupuestos** emitidos, aceptados, rechazados y tasa de aceptación.
- **Ventas confirmadas** (neto y total, descuentos).
- **Cobrado** (cobros, reembolsos y neto): *cobrar no es ganar.*
- **Saldo pendiente** de cobro.
- **Ganancia estimada** (pedidos confirmados no entregados) y **realizada** (entregados).
- **Producción:** trabajos cerrados, consumo de filamento por material, horas por máquina, desperdicio (gramos fallidos y merma).
- **Rankings:** productos más vendidos y mejores clientes.
- **Inventario hoy:** valor de bobinas e insumos, unidades terminadas.
- **Serie mensual** de ventas y cobros.

**Trazabilidad:** hacé clic en cualquier número y se abre el **detalle** (qué pedidos, pagos o trabajos lo componen). **Exportar a Excel** genera un archivo con una hoja por indicador y un detalle por cada cifra; cada detalle también se exporta a CSV.

---

## 10. Respaldos, otra PC y seguridad de los datos

> **Modo nube (desde v0.8):** si seguiste `documentacion/GUIA-NUBE.md`, los datos viven en Supabase y se usan desde PC y celular con usuario y contraseña. Ahí no hay carpeta de OneDrive ni bloqueo de edición: todos ven lo mismo en tiempo casi real, y los permisos son *Dueño*, *Colaborador* y *Solo lectura* (Configuración › Usuarios y permisos). Todo lo demás de esta guía se usa igual.

### Respaldo (Importar y exportar)
- **Exportar respaldo** crea un archivo `.3dgestion` con *todo*: datos, relaciones, configuración y fotos. Es lo que sirve para restaurar o llevar el sistema a otra PC.
- Además el sistema guarda **respaldos automáticos** en la carpeta de OneDrive, con rotación.
- Hacé un respaldo manual antes de cualquier cambio grande y una vez por semana como hábito.

### Restaurar
Elegís el archivo, el sistema lo **valida sin tocar nada** y te muestra qué contiene. Recién ahí confirmás. Antes de reemplazar, **guarda automáticamente una copia del estado actual**. Restaurar reemplaza todo (no fusiona).

### Trabajar desde dos PC
- Una sola edita; la otra queda en solo lectura.
- Si el sistema detecta que la carpeta y la PC tienen datos distintos, te muestra las opciones (usar carpeta / usar esta PC / reintentar) y **nunca sobrescribe sin que confirmes**. Siempre guarda una copia antes.
- Si OneDrive genera "archivos en conflicto", el sistema te avisa y no los fusiona en silencio.

### Revisar integridad
**Revisar ahora** (solo lee, no modifica) busca registros huérfanos, referencias rotas y diferencias de saldo entre el libro de movimientos y el inventario.

### Seguridad
No hay contraseña ni cifrado: la protección es la de tu cuenta de Windows y de OneDrive. No dejes la sesión abierta en equipos compartidos.

---

## 11. Imágenes sin uso
**Importar y exportar › Imágenes sin uso** lista las fotos que ya no pertenecen a ningún producto, logotipo ni presupuesto emitido. **Limpiar ahora** las quita de esta PC y libera espacio. La copia de OneDrive no se toca.

---

## 12. Importar y exportar tablas (Excel / CSV)

**Módulos disponibles:** Productos, Clientes, Insumos y **Bobinas**.

### Importar
1. Descargá la **plantilla** del módulo (botón *Plantilla*) y completala, o usá una exportación tuya.
2. **Importar y exportar › Importar desde Excel o CSV:** elegí el módulo y el archivo (`.xlsx` o `.csv` con `;` o `,`) y tocá **Revisar archivo**.
3. Ves la **vista previa**: filas nuevas, filas que **ya existen** y filas **con error** (con el motivo). Las filas con error no se importan.
4. Para los que ya existen elegís: **omitir**, **actualizar** (solo cambia los campos que el archivo trae con valor; el resto queda igual) o **crear uno nuevo** (productos y clientes).
5. **Importar** y confirmar. Queda un **registro de importación** con el resultado.

Notas:
- El sistema reconoce los títulos con o sin tildes y algunos sinónimos (por ejemplo "Precio" o "Precio de venta").
- Si importás **el mismo archivo dos veces**, te avisa.
- Los insumos nuevos pueden traer **Stock inicial**: se registra como una compra. En insumos existentes el stock no se cambia por importación (usá compras o ajustes).
- Los importes aceptan `1.250,50` o `1250.50`.
- **Bobinas:** obligatorios Marca, Material, Color y Peso neto inicial (g). Opcionales: Código, Diámetro, Tara, Costo de compra, Proveedor, Fecha de compra (`AAAA-MM-DD` o `DD/MM/AAAA`), Lote y Ubicación. La columna **Saldo actual (g) (solo altas)** sirve para cargar una bobina ya usada: se crea con el peso inicial y se registra un ajuste hasta ese saldo. Una bobina que ya existe (mismo Código) se omite o se **actualiza** con los datos descriptivos, pero **nunca cambia su peso ni su saldo** por importación (para eso están el pesaje y los ajustes). Al exportar, la columna Saldo muestra el saldo vigente.

### Exportar
En **Exportar tablas y plantillas** descargás cada módulo en **Excel** o **CSV** con los mismos títulos que la importación: podés exportar, corregir en Excel y volver a importar eligiendo *Actualizar*. El CSV usa `;` y coma decimal, y se abre bien en Excel en español.

---

## 13. Reglas que conviene recordar

- **Nada se borra a escondidas:** movimientos de stock, pagos, entregas e historial de estados son inmutables. Los errores se corrigen con **reversiones o ajustes con motivo**, que quedan registrados.
- **Lo emitido no se toca:** presupuestos emitidos y versiones de receta usadas son inmutables; se duplican o se versionan.
- **Falta de material no bloquea la producción:** pide un ajuste con motivo y sigue.
- **Estimado ≠ real:** los costos de recetas y presupuestos son estimaciones; el costo real sale de los trabajos cerrados. Las pantallas lo rotulan.
- **Cobrar no es ganar:** estadísticas separa ventas, cobros y ganancia.
- **Un solo editor a la vez** y respaldo semanal.

---

## 14. Problemas frecuentes

| Qué pasa | Qué hacer |
|---|---|
| "Esta PC está en solo lectura" | Otra PC tiene el control de edición. Cerrá el sistema allá o esperá a que venza el bloqueo y reintentá. |
| Chrome pide permiso de la carpeta al abrir | Normal. Tocá **Reconectar carpeta** y aceptá. |
| El sistema avisa que los datos de la carpeta y de la PC son distintos | Leé las opciones: normalmente conviene **usar los datos de la carpeta** si trabajaste en la otra PC. Se guarda copia antes de cambiar. |
| "El consumo supera el saldo" | Cargá el motivo del ajuste (ej.: la bobina traía más material). Se registra ajuste + consumo juntos. |
| No puedo cancelar un pedido | Ya está entregado. Usá **Registrar devolución** y, si corresponde, un reembolso. |
| No puedo eliminar una receta | Ya se usó. Usá **Descontinuar receta**: se conserva el historial y deja de ofrecerse. |
| No puedo borrar un producto o insumo | Tiene historial o recetas asociadas. Marcá el producto como *discontinuado* o dejá el insumo sin uso: se conserva el historial a propósito. |
| No puedo editar un presupuesto | Ya está emitido. Usá **Duplicar**. |
| Un número de estadísticas no me cierra | Hacé clic en el número: el detalle muestra cada registro que lo compone. |
| Se llenó el espacio | **Imágenes sin uso › Limpiar ahora** y revisá que tengas respaldo. |
| El archivo de importación da errores | Mirá el motivo de cada fila en la vista previa; descargá la plantilla y compará los títulos. |

---

## 15. Rutina sugerida

**Todos los días:** registrar cobros y entregas; cerrar los trabajos terminados con el consumo real.
**Cada semana:** exportar un respaldo, revisar los avisos de stock mínimo en Inventario (bobinas casi vacías e insumos bajo el mínimo), mirar *Saldos pendientes* en Estadísticas.
**Cada mes:** revisar Estadísticas del mes anterior, actualizar costos de bobinas e insumos si cambiaron, limpiar imágenes sin uso.

---

*Limitaciones conocidas:* en una receta multicolor todos los colores usan el mismo material (no se mezcla PLA con PETG en una pieza); sin contraseña ni cifrado; un solo editor a la vez; la lectura de archivos de laminador (ElegooSlicer, Bambu Studio) quedó pospuesta hasta contar con archivos reales para verificarla; la importación en Excel/CSV cubre Productos, Clientes e Insumos.

## 16. Costos automáticos, pérdidas y modo básico (v0.11)

- **Productos › Precios**: el *costo* sale siempre de la receta vigente y el *precio* se muestra solo (el sugerido según Configuración). Si escribís un precio, queda fijado a mano; el botón **Volver al automático** lo borra.
- **Pedidos › Agregar ítem**: al elegir un producto se completan descripción, precio y costo. Para un regalo poné precio 0: el costo queda registrado y la pérdida aparece en Estadísticas.
- **Estadísticas › Producción › Pérdidas del período**: suma fallas, regalos, muestras y pruebas (gramos y costo real). "Ver detalle" lista cada trabajo.
- **Configuración › Producción**: impresora predeterminada (se propone en Registrar consumo) y soportes/purga estándar por color (se propone en recetas multicolor).
- **Modo básico / avanzado** (menú lateral, se recuerda por persona): el básico oculta medidas, stock, observaciones y datos de máquina/tiempos extra en Productos y Recetas. El colaborador de la nube arranca en básico.

## 17. Colores del lote y surtidos (v0.12)

En **Presupuestos › Ítem › Colores**:
- **Receta de un color:** elegí el color en el campo "Color" de Fabricación.
- **Receta multicolor** (ej. fondo + letras): aparece un campo por filamento; completá el color de cada uno.
- **Surtido:** tildá "Surtido" para repartir las unidades en combinaciones. Ej.: 600 llaveros = 300 Rojo + Blanco, 200 Azul + Blanco, 100 Negro + Amarillo. Si cambiás la cantidad del ítem, el reparto se ajusta en proporción. El PDF muestra el reparto.
- Al confirmar el pedido, **Planificar producción** crea un trabajo por combinación (cada uno con sus gramos por color). El material comprometido, los faltantes y "¿Tengo con qué fabricarlo?" se calculan por color.
- Al **cerrar** cada trabajo, la bobina sugerida es la del color indicado; si no hay una de ese color, queda vacía para que la elijas.
- Si no indicás color, el sistema no elige uno por vos: se sugiere cualquier bobina del material como antes.

### Cantidad de colores en el presupuesto (v0.12.1)
En **Ítem › Colores** elegí "Cantidad de colores de la pieza" (1 a 6). Parte de los colores de la receta; si pedís más, cargá los gramos de pieza (y de soportes/purga) de cada color. El filamento total por placa se calcula solo. Con "Surtido", cada combinación tiene un campo de color por cada filamento.

## 18. Control de calidad al cerrar un trabajo (v0.13)

Al **cerrar** un trabajo, además de las piezas buenas hay dos campos:
- **Piezas con falla:** se completa sola con lo que falta para llegar a las previstas (si bajás las buenas de 300 a 285, propone 15). Corregila si hace falta.
- **Tipo de defecto:** obligatorio si hubo piezas con falla (se despegó de la cama, color incorrecto, deformada, capas separadas, rebabas, soportes, medidas, otro).

En un surtido cada combinación de colores es un trabajo propio, así que sabés qué combinación falló. Las piezas con falla cuentan como pérdida aunque el trabajo sea parcial: se toma la parte proporcional del costo y del material. En **Estadísticas › Producción** ves la tarjeta *Piezas con falla por defecto* (con detalle por trabajo) y las *Pérdidas del período*. Para reponer las que faltan, usá **Reimprimir**.
