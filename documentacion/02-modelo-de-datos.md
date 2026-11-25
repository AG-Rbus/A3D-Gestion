# 02. Modelo de datos y relaciones

Versión: 1.0 (15/10/2026). `schemaVersion` inicial: 1.

Todos los registros incluyen: `id` (UUID), `createdAt`, `updatedAt`, `createdBy`, y `deletedAt` en maestros. Los registros inmutables (marcados **INM**) nunca se editan ni se borran: se corrigen con un registro nuevo que referencia al original.

## 1. Configuración

| Entidad | Campos principales |
|---|---|
| `Settings` | Datos del emprendimiento, logo (imagen), contacto, moneda, regla de redondeo, tarifa kWh, tarifa/hora de mano de obra, % merma por defecto, método de precio por defecto, margen y recargo objetivo, `ivaActivo` (false), `ivaPorcentaje`, vigencia (días), anticipo (%), condiciones de pago (texto), unidades, umbrales de alerta, política de valoración (`costoPorBobina`), retención de respaldos. |
| `SettingsSnapshot` **INM** | Copia de los parámetros usados, adjunta a cada presupuesto. |
| `PriceTierSet` | Escalas por cantidad: `desdeCantidad`, `modo` (unitario/subtotal/componente), `tipo` (% o monto), alcance (global o `productId`). Arranca vacía. |
| `Counter` | Contador por tipo de documento (presupuesto, pedido, trabajo, producto). |
| `PaymentMethod` | Medios de pago configurables (efectivo, transferencia, otros). |

## 2. Catálogo

| Entidad | Campos principales |
|---|---|
| `Product` | `code` único, nombre, descripción, categoría, estado (activo/inactivo/discontinuado), dimensiones, peso, precio sugerido, precio comercial, tiempo de impresión y manual estimados, stock mínimo, `modoVenta` (stock / a pedido / ambos), observaciones, instrucciones, `esDemo`. |
| `ProductVariant` | `productId`, atributos (color, tamaño, material, terminación), código opcional, precio propio opcional. |
| `ProductImage` | `productId`/`variantId`, `hash`, `orden`, metadatos (ancho, alto, tamaño). El archivo vive en `images/`. |
| `Recipe` | `productId`, `variantId` opcional, nombre, `versionVigenteId`. |
| `RecipeVersion` **INM una vez usada** | `numero`, impresora recomendada, material/color, gramos filamento, gramos soportes/purga, % merma, minutos impresión, minutos preparación, minutos trabajo manual, piezas por placa, parámetros de impresión (texto/clave-valor), notas. |
| `RecipeLine` | `recipeVersionId`, tipo (insumo / postprocesado / otro costo), `supplyId` opcional, cantidad, unidad, costo unitario manual opcional. |

## 3. Inventario

| Entidad | Campos principales |
|---|---|
| `Material` | **Marca**, **tipo** (PLA, PETG, ABS, TPU, resina, otro), **color**, diámetro, peso neto nominal, tara conocida, proveedor, stock mínimo, ubicación. |
| `Spool` | `materialId`, **marca, material y color** (obligatorios, copiados y editables para trazabilidad), identificador propio (código legible), peso neto inicial, tara (peso bobina vacía), peso bruto inicial opcional, costo de compra, proveedor, fecha de compra, lote, ubicación, fecha de apertura, estado (`disponible` / `en_uso` / `agotada` / `descartada`), `saldoCache` (derivado), `ultimoPesoMedido` y fecha. |
| `Supply` | Insumos no filamento (tornillos, imanes, cajas, etc.): nombre, unidad, costo unitario vigente, stock, mínimo. |
| `FinishedStock` | Por producto/variante: `disponible`, `reservado`. Derivado del libro; se guarda como caché. |
| `StockMovement` **INM** | `fecha`, `tipo` (ver abajo), `itemTipo` (bobina / insumo / terminado), `itemId`, `cantidad` (con signo), `unidad`, `saldoResultante`, `costoUnitario`, `motivo`, `refTipo`/`refId` (pedido, trabajo, compra, ajuste), `reversaDeId`, `claveOperacion`. |
| `Reservation` | `orderItemId`, `itemTipo`/`itemId`, cantidad, estado (`activa` / `consumida` / `liberada`), fecha. |

**Tipos de movimiento:** `compra`, `consumo_produccion`, `ajuste_pesaje`, `ajuste_inventario`, `merma`, `devolucion`, `transferencia`, `baja_descarte`, `ingreso_terminado`, `entrega_venta`, `reversion`.

Reglas del libro:
- El saldo de una bobina es la suma de sus movimientos. `saldoCache` se actualiza en la misma transacción; la herramienta de integridad lo recalcula y compara.
- Ningún movimiento deja un saldo negativo: ante un faltante se exige primero un `ajuste_inventario` con motivo (ver regla R-04).

## 4. Producción

| Entidad | Campos principales |
|---|---|
| `Machine` | Código, nombre, marca, modelo, fecha y costo de adquisición, vida útil (h), costo de mantenimiento por hora, potencia (W), tarifa de uso por hora, estado (`operativa` / `mantenimiento` / `fuera_de_servicio`), horas acumuladas (derivado de trabajos). |
| `MaintenanceLog` **INM** | `machineId`, fecha, tipo, descripción, costo, horas de la máquina al momento. |
| `ProductionJob` | Número, `orderItemId` o `stock` (fabricación para stock), `recipeVersionId`, `machineId`, cantidad de placas, piezas previstas, piezas buenas, inicio, fin, minutos previstos y reales, intervención manual (min), resultado (`ok` / `fallido` / `parcial`), motivo de falla, `reimpresionDeId`, estado (`planificado` / `en_curso` / `cerrado`), `cierreOperacionKey`. |
| `JobConsumption` | `jobId`, `spoolId`, gramos previstos, gramos reales, `movimientoId`. Se genera **al cerrar el trabajo**. |

## 5. Comercial

| Entidad | Campos principales |
|---|---|
| `Customer` | Nombre/razón social, teléfono, correo, datos comerciales opcionales, dirección, observaciones. |
| `Quote` | Número, fecha emisión, `customerId` (opcional), estado (`borrador` / `enviado` / `aceptado` / `rechazado`; "vencido" se calcula por vigencia), vigencia, plazo de fabricación, condiciones, observaciones, `settingsSnapshotId`, totales (subtotal, descuentos, IVA si aplica, total), `orderId` (si fue convertido, único). |
| `QuoteItem` **INM tras emitir** | Descripción, producto/variante opcional, cantidad, desglose de costo (filamento, soportes/purga, merma, electricidad, desgaste, mano de obra, preparación, postprocesado, insumos, indirectos, fallas), costo unitario, método de precio, margen o recargo aplicado, escala, descuento, precio unitario y subtotal. |
| `Order` | Número, `customerId`, `quoteId` (opcional), estado, fechas previstas y reales, totales congelados desde el presupuesto, notas. |
| `OrderItem` | Producto/variante, cantidad, precio acordado, costo estimado, costo real (derivado de trabajos), modo (desde stock / a fabricar). |
| `OrderStatusHistory` **INM** | `orderId`, estado anterior, estado nuevo, fecha, motivo, dispositivo. |
| `Payment` **INM** | `orderId`, `tipo` (`cobro` / `reembolso`), importe positivo, medio, fecha, referencia, observaciones, `reversaDeId`, `claveOperacion`. |
| `Delivery` **INM** | `orderId`, fecha, ítems y cantidades entregadas, observaciones. |
| `SavedCatalog` | Nombre, selección (productos/categorías/variantes), plantilla, opciones (mostrar precios, códigos, stock). |

## 6. Sistema

| Entidad | Campos principales |
|---|---|
| `ImportLog` **INM** | Fecha, módulo, archivo, hash, resultado, conteos (creados/actualizados/omitidos/errores). |
| `AuditLog` **INM** | Fecha, dispositivo, acción, entidad, id, resumen. |
| `OperationKey` | Claves de idempotencia ya procesadas. |
| `SyncMeta` | `revision`, `savedAt`, `savedByDevice`, `checksum` (se guarda en `datos.json`). |

## 7. Relaciones clave

```
Customer 1─N Quote 1─1 Order 1─N OrderItem
Quote 1─N QuoteItem ─ snapshot de costos y SettingsSnapshot
Order 1─N Payment, Delivery, OrderStatusHistory
OrderItem 1─N ProductionJob N─1 RecipeVersion N─1 Recipe N─1 Product
ProductionJob N─1 Machine
ProductionJob 1─N JobConsumption N─1 Spool N─1 Material
StockMovement ─ref─> (ProductionJob | Order | compra | ajuste), reversaDeId ─> StockMovement
Product 1─N ProductVariant, ProductImage
```

Integridad: ninguna referencia puede apuntar a un registro inexistente. Un `Quote` solo puede convertirse una vez. Un `Product` con historial no se borra, se marca discontinuado.

## 8. Máquina de estados de pedidos

| Desde | Hacia (transiciones válidas) |
|---|---|
| `borrador` | `presupuestado`, `confirmado`, `cancelado` |
| `presupuestado` | `borrador`, `confirmado`, `cancelado` |
| `confirmado` | `pendiente_materiales`, `en_produccion`, `pendiente_entrega` (si todo sale de stock reservado), `cancelado` |
| `pendiente_materiales` | `en_produccion`, `cancelado` |
| `en_produccion` | `pendiente_materiales`, `control_calidad`, `cancelado` |
| `control_calidad` | `en_produccion` (rehacer), `terminado`, `cancelado` |
| `terminado` | `pendiente_entrega`, `entregado`, `cancelado` |
| `pendiente_entrega` | `entregado`, `cancelado` |
| `entregado` | (final) |
| `cancelado` | (final) |

Toda transición queda en `OrderStatusHistory` con motivo. Cancelar libera reservas y **no** revierte consumos físicos. Las correcciones posteriores a la entrega se hacen con devoluciones o reembolsos trazables.
