# 01. Arquitectura y decisiones técnicas

Versión del documento: 1.0 (15/10/2026). Estado: propuesta aprobada en lo general; los puntos marcados **[A VERIFICAR]** se comprueban en la Etapa 2.

## 1. Objetivos que condicionan el diseño

1. Funcionar en Chrome sobre Windows, sin instalar nada ni usar servidor.
2. Usarse desde **varias PC** compartiendo los datos mediante una **carpeta de OneDrive**.
3. No perder datos nunca (respaldos, validación, trazabilidad).
4. Poder migrar a una versión web reutilizando la lógica de negocio.

## 2. Capas

```
UI (pantallas, componentes, router)
   ↓
Servicios de aplicación (casos de uso: confirmar pedido, cerrar trabajo, registrar pago)
   ↓
Dominio (cálculos y reglas puras; sin DOM, sin almacenamiento)
   ↓
Repositorios (interfaz)  →  Adaptador local (IndexedDB + carpeta OneDrive)  /  Adaptador API (futuro)
```

Regla de dependencia: cada capa conoce solo a la inmediatamente inferior. El dominio no importa nada del navegador. Infraestructura (PDF, Excel/CSV, ZIP, imágenes, importadores) se invoca desde servicios, nunca desde el dominio.

## 3. Distribución y ejecución

- Código fuente modular (módulos ES) en `src/`.
- Chrome bloquea módulos ES desde `file://`. Un script de empaquetado (lo ejecuto yo) genera `dist/` con `index.html`, `app.js` y `vendor/`. El usuario solo abre `dist/index.html`.
- Bibliotecas incluidas localmente, sin CDN: SheetJS (xlsx/csv), fflate (zip), generador de PDF (pdfmake o jsPDF, se decide en Etapa 4 con prueba de fotos y paginación), Chart.js (gráficos).
- Cada PC necesita su copia de `dist/`. **Recomendación:** colocar `dist/` también en OneDrive para que todas las PC tengan la misma versión de la app. **[A VERIFICAR]** que IndexedDB y los permisos de carpeta se comporten bien si la ruta de `file://` difiere entre PC (por ejemplo, distinto nombre de usuario de Windows). Si no es confiable, se evalúa un lanzador local mínimo; está fuera del alcance salvo que sea necesario.

## 4. Persistencia y sincronización con OneDrive

### 4.1 Modelo

- **Fuente de verdad compartida:** una carpeta de datos dentro de OneDrive, elegida por el usuario una vez por PC.
- **Caché operativa local:** IndexedDB en cada PC, para rapidez y trabajo diario.
- **Acceso a la carpeta:** File System Access API de Chrome (`showDirectoryPicker`). El manejador de carpeta se guarda en IndexedDB. Chrome puede pedir reconfirmar el permiso al abrir la app; la app lo gestiona con un botón claro. **[A VERIFICAR]** bajo `file://`.

### 4.2 Contenido de la carpeta de datos

```
3D-Gestion-Datos/
├─ datos.json            snapshot completo (sin imágenes), con revisión y metadatos
├─ images/               imágenes como archivos, nombre = hash del contenido
├─ respaldos/            copias fechadas automáticas (rotación configurable)
└─ lock.json             bloqueo de edición (dispositivo, usuario, última señal de vida)
```

`datos.json` incluye: `schemaVersion`, `revision` (entero creciente), `savedAt`, `savedByDevice`, `checksum` y todas las entidades.

### 4.3 Flujo de trabajo

1. **Al abrir:** lee `datos.json`. Compara su `revision` con la de la caché local.
   - Carpeta más nueva: carga la carpeta en la caché (previa validación).
   - Caché más nueva que la carpeta (la otra PC aún no sincronizó o hubo corte): **no sobrescribe**. Muestra una advertencia y ofrece exportar la caché como respaldo.
   - Igual: continúa.
2. **Bloqueo de edición:** escribe `lock.json` con el identificador de la PC y renueva una señal de vida periódica. Si otra PC tiene un bloqueo vigente, la app abre en **modo solo lectura** y ofrece "tomar el control" si el bloqueo está vencido.
3. **Al guardar:** cada caso de uso confirma primero en IndexedDB (transacción) y luego encola el volcado a la carpeta (con retraso corto para agrupar operaciones). Se escribe primero un respaldo rotativo si pasó el intervalo configurado, y luego el nuevo `datos.json` con `revision + 1`. Antes de escribir, se relee la `revision` de la carpeta: si cambió por otra PC, **no se escribe**, se informa el conflicto y se ofrece exportar.
4. **Al cerrar:** volcado final y liberación del bloqueo (si la pestaña se cierra de forma abrupta, el bloqueo vence por falta de señal de vida).
5. **Conflictos de OneDrive:** la app detecta archivos como `datos-NOMBREPC.json` o `datos (1).json` en la carpeta y avisa. Nunca los fusiona en silencio.

### 4.4 Supuestos y límites de este esquema

- Está pensado para **uso alternado** (una PC por vez). La edición simultánea no se soporta: la segunda PC queda en solo lectura.
- OneDrive tarda en sincronizar: antes de cambiar de PC hay que esperar el ícono de "sincronizado". La app muestra la fecha y la PC del último guardado para verificarlo.
- Si OneDrive usa "Archivos a petición", los archivos pueden tardar en descargarse. Recomendar "Mantener siempre en este dispositivo" para la carpeta de datos.
- Si el volumen de datos crece y el snapshot completo se vuelve lento, se migra a un diario de operaciones por dispositivo (cada PC escribe su propio archivo; sin conflictos de escritura). No se implementa en la v1.
- Sin contraseña ni cifrado: la seguridad es la de la cuenta de Windows y de OneDrive.

### 4.5 Respaldos

- **Respaldo completo:** `.3dgestion` (ZIP) con `manifest.json`, `data.json` e `images/`. Se puede exportar manualmente o se genera de forma automática en `respaldos/`.
- **Restauración:** valida estructura, `schemaVersion`, checksums y relaciones; genera automáticamente un respaldo del estado actual; reemplaza todo (sin fusión en la v1); incrementa `revision`.
- **Exportación tabular (xlsx/csv):** es intercambio de datos, no respaldo.
- **Fallback sin carpeta:** si Chrome no concede acceso, queda disponible el flujo manual de exportar/importar.

## 5. Convenciones técnicas

| Tema | Decisión |
|---|---|
| Dinero | Enteros en centavos. Una única regla de redondeo, configurable, aplicada línea por línea. |
| Material | Gramos con 2 decimales, almacenados como enteros en centigramos. |
| Tiempo | Minutos enteros. |
| IDs | UUID v4 + numeración legible por contador (P-0001, PED-0001). |
| Auditoría | `createdAt`, `updatedAt`, `createdBy` (dispositivo/usuario), `schemaVersion` por registro. |
| Borrado | Lógico (`deletedAt`) en maestros. Movimientos, pagos y estados: inmutables. |
| Transacciones | Un caso de uso = una transacción. Si falla, no queda nada a medias. |
| Idempotencia | Clave de operación única por acción sensible (anti doble clic). Hash de archivo en importaciones. |
| Imágenes | Blob en caché local + archivo en `images/`. Redimensionado a 1600 px máx. Nombre por hash. |
| Migraciones | Funciones `vN → vN+1` ordenadas; se prueba cada una con archivos de ejemplo. |
| Moneda | ARS, formato consistente `$ 1.234,56`. |

## 6. Estructura de carpetas

```
3d-gestion/
├─ src/
│  ├─ domain/        money, costing, pricing, inventory, orders, payments, validators
│  ├─ services/      casos de uso
│  ├─ repositories/  interfaces + local/ (IndexedDB + carpeta) y luego api/
│  ├─ infra/         pdf, excel, zip, images, importers/
│  ├─ ui/            layout, router, components, pages/
│  └─ config/        defaults, migraciones
├─ tests/            pruebas del dominio con resultados esperados
├─ docs/
├─ templates/        plantillas xlsx/csv de importación
├─ build/            empaquetado
└─ dist/             lo que se ejecuta
```

## 7. Pruebas

- Pruebas automáticas del dominio (cálculos, inventario, pagos, estados) con casos y resultados esperados documentados, ejecutables en el entorno de desarrollo.
- Pruebas manuales guiadas en Chrome para UI, imágenes, PDF, carpeta OneDrive y respaldos.
- Cada etapa cierra con un informe: qué se implementó, qué falta y cómo probarlo.

## 8. Migración a versión web

- Se reemplaza el adaptador local por un adaptador API; dominio y servicios no cambian.
- Se agregan usuarios, autenticación y autorización en el servidor.
- IDs UUID y campos de auditoría ya contemplan multiusuario.
- Se provee un importador del archivo `.3dgestion` para cargar los datos existentes.

## 9. Importadores de laminador (pospuestos)

Decisión del usuario: **pospuesto** hasta contar con archivos reales. La interfaz queda diseñada como punto de extensión (`infra/importers/`) pero sin implementar. Laminadores previstos: ElegooSlicer y Bambu Studio. No se promete interpretar archivos propietarios sin verificarlos.

## 10. Limitaciones conocidas (provisorias)

1. Edición simultánea desde dos PC no soportada.
2. Depende de Chrome y del permiso de carpeta, que puede reconfirmarse por sesión.
3. Sin cifrado ni contraseña en la versión local.
4. Compatibilidad del esquema de rutas `file://` entre PC **[A VERIFICAR]**.
5. Sin emisión de facturas fiscales (ARCA); solo presupuestos y comprobantes internos.
