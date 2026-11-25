# A3D · Gestión (v0.14 · rediseño mobile)

Sistema de gestión del taller de impresión 3D A3D: presupuestos, inventario de filamentos e insumos, productos con su
receta, pedidos, trabajos de impresión, máquinas, estadísticas y catálogo PDF. Pensado primero para el celular
(tema oscuro con los colores del logo) y también cómodo en la PC.

## Dónde se usa

- **Publicado en GitHub Pages:** `https://ag-rbus.github.io/A3D-Gestion/`. La carpeta `docs/` es la app ya armada
  (con `npm run publicar`) y usa la base de datos de **Supabase** de siempre (`config.nube.js`), con usuario y contraseña.
- En el celular: abrí la dirección en Chrome › menú › **Instalar app** (o *Agregar a la pantalla de inicio*).

### Publicar por primera vez en GitHub

1. Subí **todo el contenido** de esta carpeta al repositorio `AG-Rbus/A3D-Gestion` (rama `main`):
   - Desde la web: en el repo, **Add file › Upload files**, arrastrá todo el contenido de la carpeta y **Commit changes**.
   - O con GitHub Desktop: *File › Add local repository* → elegí esta carpeta → si pregunta, *create a repository* →
     *Publish* / *Push origin* (si el repo de GitHub ya tenía archivos, primero *Fetch* y *Pull*).
2. En GitHub: **Settings › Pages › Build and deployment** → *Source:* **Deploy from a branch** → *Branch:* **main** y carpeta **/docs** → *Save*.
3. En 1–2 minutos queda en `https://ag-rbus.github.io/A3D-Gestion/`. Supabase no necesita cambios.

**Cuando haya una versión nueva:** `npm run publicar` regenera `docs/`; subís los cambios y GitHub Pages se actualiza solo.

## Pantallas

| Celular (barra inferior) | Qué hacés ahí |
|---|---|
| **Pedidos** (inicio) | Tablero de 5 columnas: Presupuestado → Confirmado → En producción → Listo → Entregado. Cada tarjeta avanza un paso. Avisos de trabajos con falla y bobinas casi vacías. |
| **Presupuestos** | Cliente, ítems en tarjetas (pieza, colores, cantidad, precio), costos plegados en «Ver detalle», total, PDF y emitir. Al agregar un ítem: producto, receta opcional, cuántas bobinas y cuáles, Total/Pieza por placa y precio sugerido o pactado. |
| **+** Registrar consumo | Lo que ya imprimiste: producto, resultado, y por cada bobina **Total** y **Pieza** del slicer (torre + descargado se calcula solo). |
| **Inventario** | Bobinas con muestra de color y barra de saldo (foto opcional), insumos y productos terminados. |
| **Más** | Productos (con la receta adentro), Trabajos, Máquinas, Estadísticas, Catálogo PDF, Clientes, Configuración y Respaldos. |

## Para desarrollo

```
npm ci                 # dependencias (esbuild, fflate, jspdf; pglite para pruebas)
npm test               # 199 pruebas de dominio y servicios
npm run build          # genera dist/ (en modo local: dist/config.js vacío)
npm run e2e            # prueba del rediseño en Chromium a 390 px (32 verificaciones; requiere playwright)
npm run capturas -- inicio consumo   # capturas en capturas/ con datos de ejemplo (tools/sembrar.js)
```

Estructura: `src/domain` (reglas puras) → `src/services` (casos de uso) → `src/repositories` (IndexedDB / Supabase) → `src/ui`.
Novedades del rediseño: `domain/colorRules.js`, `domain/slicerRules.js`, `domain/kanban.js`, `recipeRules.versionDesdeFicha`,
`RecipeService.guardarDesdeFicha`, `ui/pages/tablero.js`, `ui/pages/mas.js`, `ui/pages/recetaFicha.js`, `ui/iconos.js`.
`npm run publicar` arma `docs/` para GitHub Pages. `npm run e2e:anterior` es la prueba de la interfaz anterior (v0.13): sus pasos de pantalla ya no coinciden con el rediseño.

---

# Detalle de funciones (versiones anteriores)


Sistema de gestión para un emprendimiento de impresión 3D. Funciona en Chrome, sin servidor ni instalación.

## Cómo usarlo

1. Copiá la carpeta `dist/` donde quieras (por ejemplo, dentro de tu OneDrive para tener la misma versión en todas las PC).
2. Abrí `dist/index.html` con doble clic en **Google Chrome**.
3. Entrá a **Configuración** y completá los datos y tarifas. Ninguna tarifa viene precargada.

### Usar varias PC (carpeta de OneDrive)

1. En **Importar y exportar → Carpeta de OneDrive**, elegí una carpeta dentro de OneDrive (por ejemplo, `OneDrive\3D-Gestion-Datos`). Hacelo una vez por PC.
2. Se usa **de a una PC por vez**. Antes de cambiar de PC, esperá a que OneDrive muestre la carpeta como sincronizada. Conviene marcarla como "Mantener siempre en este dispositivo".
3. Si la otra PC todavía tiene el control, esta abre en solo lectura y ofrece "Tomar el control".
4. Chrome puede pedir reautorizar la carpeta al abrir la app: usá el botón **Reconectar carpeta**.
5. Si aparece un aviso de conflicto o de datos distintos, la app nunca sobrescribe sola: te pide elegir y guarda antes una copia de lo que se descarta.

### Prueba de viabilidad (hacer primero)

Abrí `dist/prueba-carpeta.html` en cada PC y seguí sus pasos. Verifica que Chrome pueda guardar en tu carpeta de OneDrive y recordarla. Si algo falla, mandá el informe que genera.

### Respaldo y restauración

- **Exportar:** Importar y exportar → *Exportar respaldo*. Genera un `.3dgestion` (ZIP con datos, relaciones, configuración y fotos). Guardalo fuera de la carpeta de trabajo (por ejemplo, un pendrive o la nube).
- **Restaurar:** Importar y exportar → elegir archivo. Primero se valida sin tocar nada (estructura, versión, sumas de verificación, conteos, fotos). Si es válido se muestra una vista previa; al confirmar se descarga automáticamente una copia de los datos actuales y luego se reemplaza todo. No hay fusión.
- Con carpeta de OneDrive conectada, la app además guarda respaldos automáticos en `respaldos/` (por defecto los últimos 20).

## Para desarrollo

```
npm install        # solo la primera vez (esbuild y fflate)
npm test           # pruebas del dominio y servicios (92), con resultados esperados
npm run build      # regenera dist/ (index.html + app.js + styles.css)
node tests/e2e/e2e.mjs                                  # prueba en Chromium real por file://
BASE=http://127.0.0.1:8765/index.html node tests/e2e/e2e.mjs   # incluye carpeta simulada (ver cabecera del archivo)
```

Estructura: `src/domain` (reglas puras) → `src/services` (casos de uso) → `src/repositories` (IndexedDB / carpeta) → `src/ui`. Documentación en `documentacion/` y estado del proyecto en `PROGRESO.md`.

## Productos y fotos (Etapa 3, tramo A)

- **Productos → Nuevo producto:** código (automático si lo dejás vacío), nombre, categoría, estado, cómo se vende, precio comercial, medidas, peso, tiempos, stock mínimo y notas.
- **Fotos:** varias por producto; se reducen a 1600 px y se guardan como archivos (nunca dentro de los datos). La primera es la principal. Entran en el respaldo y viajan a la carpeta `images/` de OneDrive.
- **Variantes:** color, tamaño, material y terminación, con código y precio propio opcionales. No se permiten dos variantes iguales en un producto.
- **Duplicar:** copia datos, variantes y fotos; la copia queda **inactiva** con código nuevo.
- **Eliminar:** solo si no tiene historial (recetas, presupuestos, pedidos, stock). Si lo tiene, marcalo como *discontinuado*.
- **Logotipo:** en Configuración (se reduce a 800 px y conserva la transparencia).

## Inventario de bobinas (Etapa 3, tramo C)

- **Inventario → Nueva bobina:** marca, material y color obligatorios, peso neto inicial, tara y costo de compra. El saldo nunca se edita: sale de los movimientos.
- **Consumo:** si supera el saldo no se bloquea; la app pide un ajuste con motivo y registra ajuste + consumo juntos (la bobina queda en cero).
- **Ajuste por pesaje:** pesás la bobina con filamento; la app resta la tara y registra la diferencia.
- **Errores:** se corrigen con *Revertir*, que agrega un movimiento inverso; nada se borra.
- El aviso de "casi vacía" usa el umbral de Configuración → Inventario y alertas.

## Recetas (Etapa 3, tramo D)

- **Recetas → Nueva receta:** elegí el producto, cargá filamento por placa, tiempos, piezas por placa e insumos. El botón *Calcular* estima el costo por unidad con el costo de tus bobinas y las tarifas de Configuración (es una estimación).
- **Versiones:** si una versión ya se usó, no se modifica; usá *Nueva versión a partir de…*. Así los costos pasados no cambian.

## Máquinas y trabajos (Etapa 3, tramo E)

- **Máquinas:** cargá potencia, costo, vida útil y, si querés, una tarifa de uso por hora (reemplaza el desgaste calculado). Las horas de uso salen de los trabajos cerrados. Registrá mantenimientos desde la ficha.
- **Trabajos:** Planificar → Iniciar → Cerrar. Iniciar no descuenta filamento; al **cerrar** cargás lo real (piezas, minutos, gramos por bobina) y recién ahí se descuenta, una sola vez. Si falta material en la bobina te pide el motivo del ajuste y lo registra junto con el consumo.
- Si algo salió mal, *Planificar reimpresión* crea el trabajo que repone las piezas faltantes.

## Limitaciones conocidas

- Un solo editor a la vez; no hay edición simultánea desde dos PC.
- Sin contraseña ni cifrado: la seguridad es la de tu cuenta de Windows y de OneDrive.
- Las fotos quitadas de un producto no se limpian solas: usá **Importar y exportar › Imágenes sin uso**.
- Importación de laminadores (ElegooSlicer, Bambu Studio): pospuesta hasta tener archivos reales.

## Presupuestos (Etapa 4)
Menú **Presupuestos**: creá un borrador, agregá ítems (desde una receta o manuales) y mirá el costo y el precio en vivo, con margen y recargo equivalentes. Podés definir **escalas por cantidad** en la misma pantalla. Al **emitir** se congelan precios y configuración; después solo se duplica. El botón **Descargar comprobante PDF** genera el documento para el cliente (sin costos internos). El IVA está apagado salvo que lo actives en el presupuesto.

## Inventario completo, Clientes y Pedidos (Etapa 5)
- **Inventario** tiene tres pestañas: Bobinas, Insumos y Productos terminados. Al cerrar un trabajo, las piezas buenas entran solas al stock de terminados.
- **Presupuestos › Convertir en pedido** (disponible cuando está emitido) crea el pedido con los importes congelados y deja el presupuesto «Aceptado».
- **Pedidos y ventas**: confirmás (reserva stock), planificás la producción de lo que falta, avanzás estados, registrás cobros/reembolsos y la entrega. La rentabilidad se muestra como «estimada» hasta que haya costos reales y entrega.
- **Clientes**: ficha con historial; si ya hay presupuestos o pedidos se archiva en vez de eliminar.

## Catálogo, estadísticas, recibos, devoluciones e importación (Etapas 6–7 y cierre)
- **Catálogo** genera el PDF para clientes (sin costos). **Estadísticas** por período con detalle de cada cifra y exportación a Excel/CSV.
- Al **cerrar un trabajo** se descuentan también los insumos de la receta (con ajuste con motivo si faltan), se pueden usar hasta 6 bobinas y el costo real incluye electricidad.
- Cada pago tiene su **recibo PDF** numerado (constancia, no factura). Las **devoluciones** posteriores a la entrega se registran sin borrar la entrega.
- El pedido avisa los **materiales que faltan** para fabricar lo pendiente.
- **Importar y exportar › Excel y CSV** para Productos, Clientes e Insumos, con vista previa, duplicados y registro.
- **Guía de uso completa:** `documentacion/GUIA-DE-USO.md`.
- **Recetas multicolor:** elegí «Multicolor», la cantidad de colores y los gramos de cada uno; la bobina de cada color se elige al cerrar el trabajo.


## Modo nube (v0.8)
Sin configurar nada el sistema funciona local (IndexedDB + OneDrive). Completando `dist/config.js` con los datos de Supabase pasa a modo nube: login, roles, varios dispositivos y celular. Pasos en `documentacion/GUIA-NUBE.md`. El esquema SQL se genera con `npm run sql` (`supabase/01-esquema.sql`). Pruebas: `npm test` (incluye PostgreSQL real vía PGlite), `STORE=remoto npm test` (todos los servicios contra el almacenamiento remoto) y `npm run e2e:nube` (navegador real con un Supabase simulado).
