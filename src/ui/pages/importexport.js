import { h, vaciar, poner, agregar, toast, confirmar, descargar, fechaHora, mensajeDeError } from '../dom.js';
import { createBackup, validateBackup, restoreBackup } from '../../services/backupService.js';
import { checkIntegrity } from '../../domain/integrity.js';
import { COLLECTIONS } from '../../domain/schema.js';
import { crearXlsx, crearCsv } from '../../infra/xlsx.js';
import { ENTIDADES } from '../../domain/importRules.js';
import { OPCIONES_DUPLICADOS } from '../../services/importService.js';
import { newId } from '../../domain/hash.js';
import { MODOS } from '../../services/syncService.js';

const ETIQUETAS_COLECCION = {
  settings: 'Configuración', products: 'Productos', recipes: 'Recetas', materials: 'Materiales', spools: 'Bobinas',
  stockMovements: 'Movimientos de stock', machines: 'Máquinas', customers: 'Clientes', quotes: 'Presupuestos',
  orders: 'Pedidos', payments: 'Pagos', auditLog: 'Auditoría'
};

const OPCIONES = {
  usar_carpeta: ['Usar los datos de la carpeta', 'Reemplaza lo de esta PC por lo de la carpeta. Antes se guarda una copia de lo local en "respaldos".'],
  publicar_local: ['Usar los datos de esta PC', 'Reemplaza la carpeta por lo de esta PC. Antes se guarda una copia de la versión de la carpeta.'],
  reintentar: ['Reintentar', 'Vuelve a leer la carpeta (por ejemplo, después de que OneDrive termine de sincronizar).']
};

export default async function importexport(app, cont) {
  const tarjetaCarpeta = h('section', { class: 'tarjeta' });
  const tarjetaRespaldo = h('section', { class: 'tarjeta' });
  const tarjetaRestaurar = h('section', { class: 'tarjeta' });
  const tarjetaIntegridad = h('section', { class: 'tarjeta' });
  const tarjetaPC = h('section', { class: 'tarjeta' });

  // ---------- Esta PC ----------
  function pintarPC() {
    if (app.nube) return poner(tarjetaPC);
    const campo = h('input', { type: 'text', id: 'nombre-pc', value: app.ctx.deviceName, maxlength: '40' });
    poner(tarjetaPC, 
      h('h2', null, 'Esta PC'),
      h('div', { class: 'campo' },
        h('label', { for: 'nombre-pc' }, 'Nombre de esta PC'),
        campo,
        h('span', { class: 'ayuda' }, 'Aparece en el bloqueo de edición y en la auditoría para saber desde qué PC se hizo cada cambio.')),
      h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => {
        try { app.setDeviceName(campo.value); toast('Nombre guardado.', 'ok'); } catch (e) { toast(e.message, 'error'); }
      } }, 'Guardar nombre')));
  }

  // ---------- Carpeta de OneDrive ----------
  async function accion(fn, okMsg) {
    try { await fn(); if (okMsg) toast(okMsg, 'ok'); } catch (e) {
      if (e && e.name === 'AbortError') return; // el usuario canceló el selector
      toast(mensajeDeError(e), 'error');
    }
    pintarCarpeta();
  }

  function pintarCarpeta() {
    const st = app.sync.status();
    if (app.nube) {
      const [clase, etiqueta] = { nube: ['ok', 'Conectado'], nube_lectura: ['aviso', 'Conectado · solo lectura'], nube_error: ['error', 'Sin conexión'] }[st.modo] || ['', st.modo];
      return poner(tarjetaCarpeta, h('h2', null, 'Datos en la nube'),
        h('p', null, h('span', { class: `estado ${clase}` }, etiqueta), ` Usuario: ${st.usuario}`),
        h('p', { class: 'meta' }, 'Los datos viven en el servidor y todos los dispositivos ven lo mismo, en tiempo casi real. No hace falta carpeta ni sincronizar. Igual conviene bajar un respaldo cada tanto (abajo): es tu copia propia, fuera del servidor.'),
        st.error ? h('p', { class: 'lista-errores' }, st.error) : null);
    }
    const hijos = [h('h2', null, 'Carpeta de OneDrive (varias PC)')];

    if (!app.soportaCarpeta) {
      hijos.push(h('p', { class: 'lista-avisos' }, 'Este navegador no permite elegir una carpeta. Usá Chrome o Edge actualizados. Mientras tanto podés mover los datos entre PC con los respaldos de abajo.'));
      return poner(tarjetaCarpeta, ...hijos);
    }

    if (app.permisoPendiente && st.modo === MODOS.SIN_CARPETA) {
      hijos.push(
        h('p', null, 'Hay una carpeta recordada, pero Chrome pide que vuelvas a autorizar el acceso en cada sesión.'),
        h('div', { class: 'acciones' },
          h('button', { type: 'button', class: 'primario', onclick: () => accion(() => app.reconfirmarCarpeta(), 'Carpeta reconectada.') }, 'Reconectar carpeta'),
          h('button', { type: 'button', onclick: () => accion(() => app.desconectarCarpeta(), 'Carpeta desvinculada.') }, 'Olvidar carpeta')));
      return poner(tarjetaCarpeta, ...hijos);
    }

    if (st.modo === MODOS.SIN_CARPETA) {
      hijos.push(
        h('p', null, 'Elegí una carpeta dentro de tu OneDrive para compartir los datos entre tus PC. La app guarda ahí ', h('code', null, 'datos.json'), ', las imágenes y los respaldos automáticos.'),
        h('p', { class: 'meta' }, 'Se usa de a una PC por vez. Antes de cambiar de PC, esperá a que OneDrive muestre la carpeta como sincronizada. Conviene marcarla como "Mantener siempre en este dispositivo".'),
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', onclick: () => accion(() => app.elegirCarpeta(), null) }, 'Elegir carpeta')));
      return poner(tarjetaCarpeta, ...hijos);
    }

    const [clase, etiqueta] = {
      [MODOS.EDICION]: ['ok', 'Edición habilitada'],
      [MODOS.SOLO_LECTURA]: ['aviso', 'Solo lectura'],
      [MODOS.DECISION]: ['error', 'Requiere tu decisión'],
      [MODOS.ERROR]: ['error', 'Error']
    }[st.modo] || ['', st.modo];
    hijos.push(h('p', null, h('span', { class: `estado ${clase}` }, etiqueta), ` Carpeta: ${st.carpeta}`));
    if (st.folderInfo) hijos.push(h('p', { class: 'meta' }, `Revisión ${st.folderInfo.revision} · guardada ${fechaHora(st.folderInfo.savedAt)} desde ${st.folderInfo.savedByDevice}.`));
    if (st.ultimoVolcado) hijos.push(h('p', { class: 'meta' }, `Último volcado de esta sesión: ${fechaHora(st.ultimoVolcado)}.`));
    if (st.error) hijos.push(h('p', { class: 'lista-errores' }, st.error));
    if (st.advertencias.length) hijos.push(h('ul', { class: 'lista-avisos' }, st.advertencias.map((a) => h('li', null, a))));

    const acciones = [];
    if (st.modo === MODOS.SOLO_LECTURA) {
      hijos.push(h('p', null, `${st.holder ? `"${st.holder.deviceName}" tiene el control de edición.` : 'Otra PC tiene el control de edición.'} Esta PC puede mirar pero no modificar.`));
      acciones.push(h('button', { type: 'button', class: 'primario', onclick: () => accion(async () => {
        let s = await app.sync.takeControl();
        if (s.modo === MODOS.SOLO_LECTURA) {
          const ok = await confirmar({
            titulo: 'Tomar el control igualmente',
            mensaje: ['La otra PC todavía parece estar editando. Si la tomás, esa PC pasará a solo lectura y podría perder cambios no guardados.', '¿Querés tomar el control de todos modos?'],
            textoOk: 'Tomar el control', peligro: true
          });
          if (!ok) return;
          s = await app.sync.takeControl({ forzar: true });
        }
      }, 'Control tomado.') }, 'Tomar el control'));
    }
    if (st.modo === MODOS.EDICION) {
      acciones.push(h('button', { type: 'button', onclick: () => accion(() => app.sync.flush(), 'Datos volcados a la carpeta.') }, 'Volcar ahora'));
    }
    if (st.modo === MODOS.ERROR) {
      acciones.push(h('button', { type: 'button', onclick: () => accion(() => app.sync.open(), null) }, 'Reintentar'));
    }
    acciones.push(h('button', { type: 'button', onclick: async () => {
      const ok = await confirmar({ titulo: 'Desvincular la carpeta', mensaje: 'Los datos de esta PC se conservan. Solo se deja de sincronizar con la carpeta.', textoOk: 'Desvincular' });
      if (ok) await accion(() => app.desconectarCarpeta(), 'Carpeta desvinculada.');
    } }, 'Desvincular carpeta'));

    if (st.pendiente) {
      hijos.push(h('div', { class: 'lista-avisos' },
        h('p', null, h('strong', null, st.pendiente.mensaje)),
        h('div', { class: 'acciones' }, st.pendiente.opciones.map((o) => h('button', { type: 'button', title: OPCIONES[o][1], class: o === 'reintentar' ? '' : 'primario', onclick: async () => {
          const ok = o === 'reintentar' || await confirmar({ titulo: OPCIONES[o][0], mensaje: OPCIONES[o][1], textoOk: 'Continuar', peligro: true });
          if (ok) await accion(() => app.sync.resolve(o), 'Listo.');
        } }, OPCIONES[o][0])))));
    }
    hijos.push(h('div', { class: 'acciones' }, acciones));
    poner(tarjetaCarpeta, ...hijos);
  }

  // ---------- Exportar respaldo ----------
  async function exportar() {
    try {
      const st = app.sync.status();
      const r = await createBackup(app.store, { dispositivo: app.ctx.deviceName, datasetId: st.folderInfo ? st.folderInfo.datasetId : null });
      descargar(r.bytes, r.nombreArchivo);
      await app.registrarRespaldoManual();
      toast(`Respaldo generado: ${r.nombreArchivo}`, 'ok');
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  poner(tarjetaRespaldo, 
    h('h2', null, 'Respaldo completo'),
    h('p', null, 'Un archivo ', h('code', null, '.3dgestion'), ' con todos los datos, las relaciones, la configuración y las fotos. Es la copia que sirve para restaurar o para llevar los datos a otra PC.'),
    h('p', { class: 'meta' }, 'No es lo mismo que una exportación a Excel: las tablas sirven para intercambiar datos, no para recuperar el sistema completo.'),
    h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', onclick: exportar }, 'Exportar respaldo')));

  // ---------- Restaurar ----------
  const salidaRestaurar = h('div');
  const archivo = h('input', { type: 'file', id: 'archivo-respaldo', accept: '.3dgestion,.zip' });
  async function elegirArchivo() {
    vaciar(salidaRestaurar);
    const f = archivo.files[0];
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const meta = await app.store.getMeta('sync');
      const validado = await validateBackup(bytes, { ultimoCambioLocal: meta && meta.dirty ? meta.ultimoCambio : null });
      if (!validado.ok) {
        agregar(salidaRestaurar, h('p', { class: 'estado error' }, 'Archivo rechazado: no se modificó nada.'), h('ul', { class: 'lista-errores' }, validado.errores.map((e) => h('li', null, e))));
        return;
      }
      const filas = COLLECTIONS.filter((c) => validado.data[c].length).map((c) => h('tr', null, h('td', null, ETIQUETAS_COLECCION[c] || c), h('td', { class: 'num' }, String(validado.data[c].length))));
      agregar(salidaRestaurar, 
        h('p', { class: 'estado ok' }, 'El respaldo es válido'),
        h('p', { class: 'meta' }, `Creado ${fechaHora(validado.manifest.creadoEn)} en "${validado.manifest.dispositivo}". Fotos incluidas: ${validado.imagenes.size}.`),
        validado.advertencias.length ? h('ul', { class: 'lista-avisos' }, validado.advertencias.map((a) => h('li', null, a))) : null,
        filas.length ? h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla' }, h('thead', null, h('tr', null, h('th', null, 'Contenido'), h('th', { class: 'num' }, 'Registros'))), h('tbody', null, filas))) : h('p', { class: 'meta' }, 'El respaldo no contiene registros.'),
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'peligro', onclick: () => restaurar(validado) }, 'Restaurar (reemplaza todo)')));
    } catch (e) { agregar(salidaRestaurar, h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  }
  async function restaurar(validado) {
    if (!app.sync.canEdit()) { toast('Esta PC está en solo lectura: no se puede restaurar.', 'error'); return; }
    const ok = await confirmar({
      titulo: 'Restaurar respaldo',
      mensaje: ['Se reemplazarán TODOS los datos actuales por los del respaldo. No se fusionan.', 'Antes se descargará automáticamente una copia de seguridad de los datos actuales.'],
      textoOk: 'Restaurar', peligro: true
    });
    if (!ok) return;
    try {
      await restoreBackup(app.store, validado, {
        dispositivo: app.ctx.deviceName,
        datasetId: app.sync.status().folderInfo ? app.sync.status().folderInfo.datasetId : null,
        guardarCopiaSeguridad: async (bytes, nombre) => { descargar(bytes, nombre); }
      });
      toast('Respaldo restaurado. Se guardó una copia de los datos anteriores en tus descargas.', 'ok');
      vaciar(salidaRestaurar);
      archivo.value = '';
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  archivo.addEventListener('change', elegirArchivo);
  poner(tarjetaRestaurar, 
    h('h2', null, 'Restaurar un respaldo'),
    h('p', null, 'Primero se valida el archivo sin tocar nada; recién después podés confirmar la restauración.'),
    h('div', { class: 'campo' }, h('label', { for: 'archivo-respaldo' }, 'Archivo de respaldo'), archivo),
    salidaRestaurar);

  // ---------- Integridad ----------
  const salidaIntegridad = h('div');
  async function revisar() {
    const data = await app.store.exportAll();
    const { hallazgos, resumen } = checkIntegrity(data);
    vaciar(salidaIntegridad);
    if (!hallazgos.length) { agregar(salidaIntegridad, h('p', { class: 'lista-ok' }, 'No se encontraron inconsistencias.')); return; }
    agregar(salidaIntegridad, 
      h('p', { class: 'meta' }, `Errores: ${resumen.errores} · Avisos: ${resumen.avisos}`),
      h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla' },
        h('thead', null, h('tr', null, h('th', null, 'Gravedad'), h('th', null, 'Colección'), h('th', null, 'Detalle'))),
        h('tbody', null, hallazgos.slice(0, 200).map((x) => h('tr', null, h('td', null, x.severidad), h('td', null, x.coleccion), h('td', null, x.mensaje)))))));
  }
  poner(tarjetaIntegridad, 
    h('h2', null, 'Revisar integridad de los datos'),
    h('p', null, 'Busca registros huérfanos, referencias a registros que no existen y diferencias de saldo en el inventario. Solo lee: no modifica nada.'),
    h('div', { class: 'acciones' }, h('button', { type: 'button', onclick: () => revisar().catch((e) => toast(mensajeDeError(e), 'error')) }, 'Revisar ahora')),
    salidaIntegridad);

  // ---- Importar desde Excel / CSV
  const tarjetaImportar = h('section', { class: 'tarjeta', id: 'tarjeta-importar' });
  const tarjetaTablas = h('section', { class: 'tarjeta', id: 'tarjeta-tablas' });
  const tarjetaImagenes = h('section', { class: 'tarjeta', id: 'tarjeta-imagenes' });
  const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const ETQ_DUP = { omitir: 'Omitir (dejar lo que ya existe)', actualizar: 'Actualizar los existentes con lo del archivo', crear: 'Crear uno nuevo igualmente' };
  const selTipo = h('select', { id: 'imp-modulo' }, Object.entries(ENTIDADES).map(([k, d]) => h('option', { value: k }, d.etiqueta)));
  const archivoImp = h('input', { id: 'imp-archivo', type: 'file', accept: '.csv,.xlsx,.txt' });
  const salidaImp = h('div', { 'aria-live': 'polite' });
  async function revisarArchivo() {
    const f = archivoImp.files[0];
    if (!f) { toast('Elegí un archivo .xlsx o .csv.', 'error'); return; }
    try {
      const vista = await app.importacion.previsualizar(selTipo.value, f.name, new Uint8Array(await f.arrayBuffer()));
      mostrarVista(vista);
    } catch (e) { poner(salidaImp, h('p', { class: 'lista-errores' }, mensajeDeError(e))); }
  }
  function mostrarVista(v) {
    const r = v.resumen; const def = ENTIDADES[v.tipo];
    if (v.faltantes.length) { poner(salidaImp, h('p', { class: 'lista-errores' }, `Falta la columna obligatoria: ${v.faltantes.map((k) => def.columnas.find((c) => c.clave === k).titulo).join(', ')}. Descargá la plantilla para ver los títulos esperados.`)); return; }
    const selDup = h('select', { id: 'imp-duplicados' }, OPCIONES_DUPLICADOS[v.tipo].map((o) => h('option', { value: o }, ETQ_DUP[o])));
    const hayAlgo = r.nuevos + r.duplicados > 0;
    poner(salidaImp,
      v.yaImportado ? h('p', { class: 'aviso', role: 'alert' }, 'Atención: este mismo archivo ya se importó antes. Si lo importás de nuevo, los registros aparecerán como duplicados.') : null,
      h('p', null, h('strong', null, `${r.total} filas: `), `${r.nuevos} nuevas, ${r.duplicados} ya existentes, ${r.errores} con errores (esas no se importan).`),
      h('p', { class: 'meta' }, `Columnas reconocidas: ${Object.keys(v.indice).map((k) => def.columnas.find((c) => c.clave === k).titulo).join(', ')}.${v.ignoradas.length ? ` Ignoradas: ${v.ignoradas.join(', ')}.` : ''}`),
      h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'vista previa de importación' },
        h('thead', null, h('tr', null, ['Fila', 'Registro', 'Resultado', 'Detalle'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', null, v.filas.slice(0, 100).map((f) => h('tr', null, h('td', null, f.n), h('td', null, f.datos ? def.nombreFila(f.datos) : ''),
          h('td', null, f.estado === 'nuevo' ? 'Nuevo' : f.estado === 'duplicado' ? 'Ya existe' : 'Error'), h('td', null, f.problemas.join(' ')))))),),
      v.filas.length > 100 ? h('p', { class: 'meta' }, `Se muestran las primeras 100 filas; se importan todas las válidas.`) : null,
      r.duplicados ? h('div', { class: 'campo' }, h('label', { for: 'imp-duplicados' }, `Para los ${r.duplicados} que ya existen`), selDup) : null,
      h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'primario', id: 'imp-confirmar', disabled: !hayAlgo, onclick: () => confirmarImport(v, selDup) }, 'Importar')));
  }
  async function confirmarImport(v, selDup) {
    const dup = selDup.value || 'omitir';
    if (!(await confirmar({ titulo: 'Importar', mensaje: `Se van a importar ${v.resumen.nuevos} registros nuevos${v.resumen.duplicados ? ` y se aplicará "${ETQ_DUP[dup]}" a ${v.resumen.duplicados}` : ''}. ¿Confirmás?`, textoOk: 'Importar' }))) return;
    try {
      const r = await app.escribir(() => app.importacion.importar(v, { duplicados: dup }, newId()));
      poner(salidaImp, h('p', { class: r.resultado === 'ok' ? 'lista-ok' : 'lista-errores', role: 'status' }, `Importación ${r.resultado === 'ok' ? 'terminada' : 'detenida'}: ${app.importacion.textoResumen(r)}.${r.detalleError ? ` ${r.detalleError}` : ''}`));
      toast('Importación registrada.', r.resultado === 'ok' ? 'ok' : 'error');
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  async function bajarTabla(tipo, formato, plantilla = false) {
    try {
      const filas = await app.importacion.tabla(tipo, { plantilla });
      const nombre = `${plantilla ? 'plantilla_' : ''}${tipo}`;
      if (formato === 'xlsx') descargar(crearXlsx([{ nombre: ENTIDADES[tipo].etiqueta, filas, anchos: filas[0].map(() => 22) }]), `${nombre}.xlsx`, MIME_XLSX);
      else descargar(new TextEncoder().encode(crearCsv(filas)), `${nombre}.csv`, 'text/csv');
    } catch (e) { toast(mensajeDeError(e), 'error'); }
  }
  poner(tarjetaImportar, h('h2', null, 'Importar desde Excel o CSV'),
    h('p', { class: 'meta' }, 'Elegí el módulo y el archivo. Antes de guardar nada ves una vista previa con los errores y los registros que ya existen. La primera fila debe ser el encabezado (usá las plantillas de abajo). Si algo sale mal, no se borra nada.'),
    h('div', { class: 'rejilla' }, h('div', { class: 'campo' }, h('label', { for: 'imp-modulo' }, 'Módulo'), selTipo), h('div', { class: 'campo' }, h('label', { for: 'imp-archivo' }, 'Archivo (.xlsx o .csv)'), archivoImp)),
    h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'imp-revisar', onclick: revisarArchivo }, 'Revisar archivo')), salidaImp);
  poner(tarjetaTablas, h('h2', null, 'Exportar tablas y plantillas'),
    h('p', { class: 'meta' }, 'Las exportaciones usan los mismos títulos que la importación: podés exportar, corregir en Excel y volver a importar eligiendo "Actualizar". Los CSV usan ; y coma decimal (se abren bien en Excel en español).'),
    h('div', { class: 'tabla-scroll' }, h('table', { class: 'tabla', 'aria-label': 'exportaciones' }, h('tbody', null, Object.entries(ENTIDADES).map(([k, d]) => h('tr', null, h('th', { scope: 'row' }, d.etiqueta),
      h('td', null, h('button', { type: 'button', 'aria-label': `${d.etiqueta} a Excel`, onclick: () => bajarTabla(k, 'xlsx') }, 'Excel'), ' ', h('button', { type: 'button', 'aria-label': `${d.etiqueta} a CSV`, onclick: () => bajarTabla(k, 'csv') }, 'CSV'), ' ',
        h('button', { type: 'button', 'aria-label': `Plantilla de ${d.etiqueta}`, onclick: () => bajarTabla(k, 'xlsx', true) }, 'Plantilla')))))))); 
  async function pintarImagenes() {
    const l = await app.imagenes.huerfanas();
    const mb = (l.reduce((a, x) => a + x.bytes, 0) / 1048576).toFixed(1).replace('.', ',');
    poner(tarjetaImagenes, h('h2', null, 'Imágenes sin uso'),
      h('p', { class: 'meta' }, 'Fotos que ya no pertenecen a ningún producto, logo ni presupuesto emitido. Limpiarlas libera espacio en esta PC; la copia de la carpeta de OneDrive no se toca.'),
      h('p', { id: 'imagenes-huerfanas' }, l.length ? `Hay ${l.length} archivo${l.length === 1 ? '' : 's'} sin uso (${mb} MB).` : 'No hay imágenes sin uso.'),
      l.length ? h('div', { class: 'acciones' }, h('button', { type: 'button', id: 'limpiar-imagenes', onclick: async () => {
        if (!(await confirmar({ titulo: 'Limpiar imágenes', mensaje: `Se van a quitar ${l.length} archivos de esta PC. ¿Confirmás?`, textoOk: 'Limpiar' }))) return;
        try { const r = await app.escribir(() => app.imagenes.limpiarHuerfanas()); toast(`Se quitaron ${r.eliminadas} imágenes.`, 'ok'); await pintarImagenes(); } catch (e) { toast(mensajeDeError(e), 'error'); }
      } }, 'Limpiar ahora')) : null);
  }
  pintarImagenes().catch(() => {});
  pintarPC();
  pintarCarpeta();
  poner(cont, 
    tarjetaCarpeta, tarjetaRespaldo, tarjetaRestaurar, tarjetaIntegridad, ...(app.nube ? [] : [tarjetaPC]),
    tarjetaImportar, tarjetaTablas, tarjetaImagenes);

  const off = app.sync.onChange(() => pintarCarpeta());
  return off;
}
