# 03. Reglas de negocio y de cálculo

Versión: 1.0 (15/10/2026). Estas reglas viven en la capa de dominio y se verifican con pruebas automáticas.

## A. Reglas obligatorias (del requerimiento)

| Id | Regla |
|---|---|
| R-01 | Un presupuesto no es una venta ni genera movimientos de stock. |
| R-02 | Aceptar un presupuesto genera un único pedido relacionado, sin duplicar registros ni importes. |
| R-03 | Una reserva no es un consumo. |
| R-04 | El consumo de material se registra una sola vez por producción, con referencia al trabajo. **Ver regla de faltante (sección C).** |
| R-05 | Fabricar un producto terminado y venderlo son movimientos distintos. |
| R-06 | La entrega no descuenta de nuevo materiales ya consumidos en la fabricación. |
| R-07 | Cancelar libera reservas, pero no revierte consumos físicos ya realizados. |
| R-08 | Los pagos parciales actualizan el saldo, no el precio original del pedido. |
| R-09 | Cambios en precios, recetas, tarifas o parámetros no alteran el historial comercial. |
| R-10 | Devoluciones y correcciones son trazables (registro nuevo que referencia al original). |
| R-11 | Los movimientos de stock son auditables e inmutables. |
| R-12 | Se detectan operaciones duplicadas (clave de operación, hash de importación). |
| R-13 | Cálculo monetario sin errores de precisión (enteros en centavos, redondeo único). |
| R-14 | Toda operación valida cantidades, importes, estados y relaciones antes de modificar datos. |
| R-15 | Los indicadores distinguen estimaciones de datos reales. |

## B. Cálculo de costos

**Entradas por trabajo de presupuesto:** cantidad solicitada `Q`, piezas por placa `N`, gramos por placa `g`, gramos de soportes/purga por placa `gs`, % merma `pm`, minutos de impresión por placa `t`, minutos de preparación por trabajo `tp`, minutos de intervención/postprocesado por unidad `ti`, máquina, material, insumos, otros costos.

1. **Placas:** `placas = ⌈Q / N⌉`. La última placa parcial se costea completa por defecto (opción configurable: proporcional al contenido).
2. **Filamento:** `placas × g × costoPorGramo`. Costo por gramo = costo de la bobina ÷ peso neto inicial (valoración por bobina, P3).
3. **Soportes y purga:** `placas × gs × costoPorGramo` (gramos explícitos).
4. **Merma operativa:** `pm × (filamento + soportes/purga)`. Es un porcentaje configurable; no incluye fallas.
5. **Electricidad:** `(potenciaW / 1000) × horasImpresión × tarifaKWh`. Alternativa: tarifa por hora de máquina. `horasImpresión = placas × t / 60`.
6. **Desgaste:** `(costoAdquisición / vidaÚtilHoras + mantenimientoPorHora) × horasImpresión`, con parámetros editables. Si se usa "tarifa de uso por hora" definida a mano, reemplaza este cálculo (no se suman ambas).
7. **Mano de obra:** `tarifaHora × (tp + Q × ti) / 60`. La preparación se paga una vez por trabajo; la intervención, por unidad.
8. **Insumos y otros costos:** suma de líneas definidas por el usuario.
9. **Costos indirectos:** solo los definidos explícitamente por el usuario (monto fijo o % sobre una base declarada). No existen porcentajes ocultos.
10. **Provisión por fallas:** opcional, desactivada por defecto. Si se activa, `% × costo de filamento`. Las fallas reales no se vuelven a sumar a un presupuesto ya emitido.
11. **Costo total** = suma de 2 a 10. **Costo unitario** = total ÷ Q.

No se contabiliza el mismo desperdicio dos veces: soportes/purga (gramos explícitos), merma (% sobre lo anterior) y fallas (provisión opcional) son conceptos distintos con casillas separadas.

## C. Inventario

- **Valoración:** costo específico por bobina. El material consumido se valora al costo por gramo de la bobina usada. (Opción futura: promedio ponderado por material y color.)
- **Reserva (productos terminados):** automática al confirmar el pedido. Para materiales no hay reserva: solo aviso de faltante en "Pendiente de materiales".
- **Consumo real de filamento:** se registra **al cerrar el trabajo**, con peso real editable (se propone el previsto). Iniciar un trabajo no descuenta. Un trabajo fallido registra el consumo real de ese intento.
- **Regla de faltante (stock negativo):** el consumo **nunca se bloquea ni se descarta**. Si el consumo real supera el saldo registrado de la bobina:
  1. La app muestra el saldo, el consumo y la diferencia.
  2. Exige registrar un **ajuste de inventario** (`ajuste_inventario` o `ajuste_pesaje`) con motivo obligatorio y, si es posible, el peso medido.
  3. El ajuste y el consumo se confirman en **una sola transacción**, de modo que el saldo resultante nunca sea negativo y el historial muestre ambos movimientos.
- **Sobre peso bruto, tara y neto:** el saldo se maneja en peso neto de filamento. Si el usuario pesa la bobina, `neto = bruto medido - tara`. No se asume que el peso comercial incluya la bobina.
- **Corrección de movimientos:** solo mediante `reversion` o ajuste. Nunca se edita un movimiento.
- **Cancelación o devolución:** no reintegra material automáticamente. Si el material físico sigue utilizable, el usuario registra un `devolucion` o `ajuste` explícito.
- **Fabricación por lote:** un trabajo puede ingresar más unidades que las pedidas; el excedente queda disponible en `FinishedStock`.

## D. Precios

**Orden de aplicación (fijo):**

1. **Precio base:** por método elegido en el presupuesto.
   - Margen `m` sobre precio: `P = C / (1 - m)`, con `0 ≤ m < 1`.
   - Recargo `r` sobre costo: `P = C × (1 + r)`.
   - Manual: el usuario fija el precio.
   - Mixto: sugerencia automática más ajuste manual (se registra el ajuste).
   - Siempre se muestran margen y recargo equivalentes: `margen = 1 - C/P`, `recargo = P/C - 1`.
2. **Escala o descuento por cantidad:** según el modo configurado (unitario, subtotal o componente). Se aplica una sola vez.
3. **Piso de costo:** si el precio resultante es menor que el costo mínimo permitido, se muestra advertencia explícita y se exige confirmación.
4. **Impuestos:** solo si `ivaActivo`. El IVA se calcula **una sola vez** sobre el neto ya descontado y se muestra como línea aparte. Por defecto está desactivado.
5. **Redondeo:** única regla configurable, aplicada sobre el precio unitario final y sobre cada subtotal de línea. El total es la suma de subtotales ya redondeados.

Validaciones: `m` en [0, 100 %), costos ≥ 0, cantidades > 0 y enteras para productos terminados.

## E. Presupuestos

- Al **emitir** (pasar de borrador a enviado) se congela una instantánea: `SettingsSnapshot`, desglose de costos, precios, escalas y condiciones. Cambios posteriores no lo afectan.
- Vigencia por defecto: 15 días, configurable. "Vencido" se calcula por fecha.
- Se puede duplicar (nuevo borrador con valores actuales), imprimir y exportar a PDF.
- Al aceptar, se convierte a pedido conservando precios y condiciones originales. Una segunda conversión se rechaza.
- Un presupuesto editado después de emitirse se hace duplicándolo, no sobrescribiendo.

## F. Pedidos, pagos y ventas

- **Saldo pendiente** = total del pedido − cobros + reembolsos imputados al pedido.
- Importes validados: positivos, no mayores que el saldo en cobros normales (excepto anticipo o sobrepago con confirmación explícita).
- **Reembolso:** registro nuevo de tipo `reembolso` con importe positivo; no se edita el cobro original.
- **Venta registrada:** al confirmar el pedido. **Ganancia realizada:** al entregarlo. **Ganancia estimada:** pedidos no entregados. El dinero cobrado nunca se llama ganancia.
- Rentabilidad por pedido: total vendido, costo estimado, costo real registrado, ganancia estimada, ganancia con costos reales disponibles, margen, descuentos, saldo. Se marca "estimada" mientras falten costos relevantes.
- Estados y transiciones: ver `02-modelo-de-datos.md`, sección 8.

## G. Estadísticas

- Cada indicador se calcula desde registros fuente y permite ver el detalle que lo originó.
- No se suman unidades distintas (gramos con unidades, horas con pesos).
- Presupuestos emitidos, ventas confirmadas, importes cobrados y ganancias (estimada vs. realizada) se muestran por separado.

## H. Importación y duplicados

- Flujo: archivo → identificación de columnas → vista previa → validación → informe de errores → confirmación → registro en `ImportLog`.
- El hash del archivo detecta importaciones repetidas.
- Duplicados por módulo, a elegir: actualizar, omitir o crear nuevo.
- Un error de importación o restauración nunca elimina datos: se hace respaldo previo y todo ocurre en una transacción.
- Implementación (Productos, Clientes, Insumos): todas las filas se validan antes de escribir; los duplicados se detectan por código/nombre (productos), nombre/teléfono/correo (clientes) y nombre (insumos); «actualizar» solo cambia los campos con valor en el archivo; un insumo existente nunca cambia de stock por importación; ante un error inesperado la importación se detiene y el `ImportLog` queda como «parcial».

## I. Sincronización entre PC (OneDrive)

- Un solo editor a la vez (bloqueo con vencimiento).
- Nunca se sobrescribe una carpeta más nueva con una caché más vieja, ni al revés, sin confirmación explícita.
- Los archivos en conflicto generados por OneDrive se avisan y no se fusionan en silencio.

## J. Casos de prueba de cálculo

Cada caso está automatizado (`tests/pricing.test.js`, `tests/quotes.test.js`, `tests/inventory.test.js`, `tests/jobs.test.js`) con los números calculados a mano. Base común: material $ 25.000/kg, 100 g por placa, 1 pieza por placa, sin electricidad ni mano de obra → costo unitario $ 2.500,00.

| # | Caso | Entradas | Esperado | Estado |
|---|---|---|---|---|
| 1 | Margen 40 % | costo $ 2.500 | precio = 2.500 ÷ 0,6 = **$ 4.166,67** (416667 c) | verificado |
| 2 | Recargo 40 % | costo $ 2.500 | precio = 2.500 × 1,4 = **$ 3.500,00**; difiere del caso 1; equivalentes: recargo 40 % ↔ margen 28,57 %; margen 40 % ↔ recargo 66,67 % | verificado |
| 3 | Q = 7, N = 3 | 100 g/placa | 3 placas; última completa: costo de 3 placas; proporcional: 7/9 de placa en la última (750000 vs 583325 c según ejemplo del test) | verificado |
| 4 | Escala 10 % desde 10 u. | precio unitario 416667 | unitario: 37500; subtotal: se aplica al subtotal y se redondea una vez (375003); componente 50 %: solo sobre la ganancia (33333) | verificado |
| 5 | Precio bajo el costo | manual $ 1.000 vs costo $ 2.500 | advierte; emitir exige confirmación explícita (`BAJO_COSTO`); queda registrado en la instantánea | verificado |
| 6 | IVA 21 % | neto 900000 c | IVA 189000 c, una sola vez sobre el neto; apagado por defecto | verificado |
| 7 | Cambio posterior | tarifas, receta o escalas modificadas tras emitir | el presupuesto emitido no cambia; duplicarlo recalcula con valores actuales | verificado |
| 8 | Consumo mayor al saldo | consumo > saldo de bobina | `FALTANTE`; con ajuste con motivo en la misma transacción el saldo queda ≥ 0 | verificado |
| 9 | Pagos parciales y reembolso | pedido $ 10.000: cobros $ 3.000 + $ 2.000 → saldo $ 5.000; cobro $ 6.000 pide confirmación (sobrepago) → saldo −$ 1.000; reembolso $ 1.000 → saldo 0 | saldo = total − cobros + reembolsos; corrección de un pago = movimiento inverso con `reversaDeId`, una sola vez; el original no cambia | verificado (`tests/orders.test.js`) |
| 10 | Cancelación con reservas | 5 u. en mano, pedido de 3 confirmado (3 reservadas) y $ 5.000 cobrados; se cancela | reservas liberadas (reservado 0), en mano sigue 5, consumos no se revierten; no admite cobros pero sí reembolso | verificado |
| 11 | Orden de cálculo | — | precio base → escala → redondeo único (precio unitario y subtotal de línea) → descuento global → IVA → advertencia bajo costo | verificado |
| 13 | Presupuesto → pedido | presupuesto emitido de 3 u. | pedido «presupuestado» con totales e ítems idénticos; presupuesto «aceptado» con `orderId`; segunda conversión rechazada; vencido exige confirmación | verificado |
| 14 | Producción para un pedido | pedido de 3 con 1 en stock | reserva 1, falta fabricar 2; trabajo de 2 piezas; al cerrar las piezas ingresan a terminados y se reservan solas; entrega parcial 1 + 2 → «entregado», stock en 0 | verificado |
| 15 | Stock reservado para otro pedido | 2 en mano reservadas al pedido A; pedido B pide 1 | la entrega de B se rechaza (`FALTANTE`) y no toca lo reservado de A | verificado |
| 16 | Insumos: faltante | stock 6, consumo 8 | `FALTANTE`; con ajuste con motivo: ajuste + consumo juntos, saldo 0 | verificado |
| 12 | Comprobante PDF | presupuesto emitido de 40 ítems | encabezado con negocio, número, fechas, cliente; ítems con cantidad, unitario y subtotal; paginación; sin costos, ganancia ni notas internas; IVA solo si está activo | verificado (`tests/pdf.test.js`) |
| 17 | Cierre con insumos de receta | receta con imán (1 por pieza, stock 3) y caja (1 por trabajo, stock 5); trabajo de 5 piezas buenas | imán necesita 5: `FALTANTE` (detalle `faltantesInsumos`) y no se guarda nada; con ajuste con motivo: imán 0, caja 4, integridad sin errores | verificado |
| 18 | Electricidad real | 380 min reales, potencia de la impresora, tarifa kWh | electricidad = potencia × minutos × tarifa / 60.000; entra en el costo real (ej.: $ 142,50) | verificado |
| 19 | Materiales faltantes de un pedido | 15 u. × 100 g, bobinas con 1 kg | necesario 1,5 kg, disponible 1 kg, faltan 500 g (aviso, sin cambio de estado) | verificado |
| 20 | Recibos | dos cobros del mismo pedido | `R-0001` y `R-0002`; PDF con saldo y leyenda «no es una factura» | verificado |
| 21 | Devolución | 2 entregadas, devuelve 1 (reingresa, reembolso $ 5.000) y 1 más rota (sin reingreso) | stock en mano 1 y luego sigue 1; cobrado neto $ 5.000; devolver de más o sin motivo se rechaza; integridad sin errores | verificado |
| 22 | Importación | 6 filas: 2 nuevas, 1 duplicada, 3 con error | vista previa 2/1/3; «omitir» no toca lo existente; «actualizar» solo cambia campos con valor; mismo archivo avisa; `ImportLog` por operación | verificado |

### Decisiones de la Etapa 4 a validar
- Modo de escala **componente**: el descuento se aplica solo sobre la ganancia unitaria (precio − costo).
- Estados de presupuesto: borrador → enviado (emitido) → rechazado; `vencido` se calcula por fecha; `aceptado` y la conversión a pedido llegan con la Etapa 5.
- Etapa 5: la conversión crea el pedido en «presupuestado» (no confirmado): confirmar es un paso explícito que reserva stock y registra la venta.
- Etapa 5: un pedido creado desde un presupuesto tiene importes congelados; para cambiarlos se cancela y se cotiza de nuevo.
- Etapa 5: «entregado» solo se alcanza registrando la entrega (descuenta stock); entrega parcial permitida.
- Etapa 5: el costo real del pedido sale de los trabajos cerrados vinculados a sus ítems; sin ellos la ganancia se rotula «estimada».
- Un presupuesto emitido no se edita: se duplica (la copia toma costos y tarifas vigentes).
