// Decisión de sincronización al abrir la aplicación. Función pura, sin acceso a archivos ni al DOM.
// Implementa la tabla de documentacion/01-arquitectura.md sección 4.3 y la regla I de documentacion/03.
//
// folder: null si no existe datos.json en la carpeta, o { datasetId, revision }.
// local:  { datasetId: string|null, baseRevision: number, dirty: boolean }
//         baseRevision = revisión de la carpeta con la que se sincronizó por última vez.
//         dirty = hay cambios locales aún no volcados a la carpeta.
// hasLocalData: true si la caché local contiene registros de usuario.

export const ACCIONES = Object.freeze({
  AL_DIA: 'al_dia',
  CARGAR_CARPETA: 'cargar_carpeta',
  PUBLICAR_LOCAL: 'publicar_local',
  PUBLICAR_PENDIENTES: 'publicar_pendientes',
  ELEGIR_ORIGEN: 'elegir_origen',
  DATASETS_DISTINTOS: 'datasets_distintos',
  DIVERGENCIA: 'divergencia',
  CARPETA_DESACTUALIZADA: 'carpeta_desactualizada'
});

export function decideSync({ folder, local, hasLocalData }) {
  if (!folder) {
    return { accion: ACCIONES.PUBLICAR_LOCAL, requiereDecision: false, mensaje: 'La carpeta no tiene datos todavía: se publicará la copia local.' };
  }
  if (!local.datasetId) {
    if (!hasLocalData) {
      return { accion: ACCIONES.CARGAR_CARPETA, requiereDecision: false, mensaje: 'Esta PC no tiene datos: se cargarán los de la carpeta.' };
    }
    return {
      accion: ACCIONES.ELEGIR_ORIGEN, requiereDecision: true,
      mensaje: 'Esta PC ya tiene datos propios y la carpeta también. Elegí cuáles conservar; los otros se guardan antes como respaldo.',
      opciones: ['usar_carpeta', 'publicar_local']
    };
  }
  if (local.datasetId !== folder.datasetId) {
    return {
      accion: ACCIONES.DATASETS_DISTINTOS, requiereDecision: true,
      mensaje: 'La carpeta contiene otro conjunto de datos distinto del de esta PC. Elegí cuál conservar; el otro se guarda antes como respaldo.',
      opciones: ['usar_carpeta', 'publicar_local']
    };
  }
  if (folder.revision === local.baseRevision) {
    return local.dirty
      ? { accion: ACCIONES.PUBLICAR_PENDIENTES, requiereDecision: false, mensaje: 'Hay cambios locales sin volcar a la carpeta: se publicarán.' }
      : { accion: ACCIONES.AL_DIA, requiereDecision: false, mensaje: 'Todo sincronizado.' };
  }
  if (folder.revision > local.baseRevision) {
    return local.dirty
      ? {
        accion: ACCIONES.DIVERGENCIA, requiereDecision: true,
        mensaje: 'Hubo cambios en la carpeta (otra PC) y también cambios locales sin volcar. No se sobrescribe nada automáticamente.',
        opciones: ['usar_carpeta', 'publicar_local']
      }
      : { accion: ACCIONES.CARGAR_CARPETA, requiereDecision: false, mensaje: 'La carpeta tiene una versión más nueva: se cargará en esta PC.' };
  }
  return {
    accion: ACCIONES.CARPETA_DESACTUALIZADA, requiereDecision: true,
    mensaje: 'La carpeta tiene una versión más vieja que la de esta PC. Puede que OneDrive no haya terminado de sincronizar. Esperá a que figure como sincronizado y reintentá.',
    opciones: ['reintentar', 'publicar_local']
  };
}
