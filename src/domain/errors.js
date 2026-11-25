// Errores de dominio con códigos estables para que la interfaz los muestre en español.

export class AppError extends Error {
  constructor(mensaje, codigo = 'ERROR', detalle = undefined) {
    super(mensaje);
    this.name = this.constructor.name;
    this.codigo = codigo;
    this.detalle = detalle;
  }
}

export class ValidationError extends AppError {
  constructor(mensaje, detalle) { super(mensaje, 'VALIDACION', detalle); }
}

export class DuplicateOperationError extends AppError {
  constructor(clave) { super('Esta operación ya fue registrada (posible doble clic o repetición).', 'DUPLICADA', { clave }); }
}

export class NotFoundError extends AppError {
  constructor(coleccion, id) { super(`No existe el registro ${id} en ${coleccion}.`, 'NO_EXISTE', { coleccion, id }); }
}

export class ReadOnlyError extends AppError {
  constructor(mensaje = 'La aplicación está en modo solo lectura: otra PC tiene el control de edición.') { super(mensaje, 'SOLO_LECTURA'); }
}

export class BackupError extends AppError {
  constructor(mensaje, detalle) { super(mensaje, 'RESPALDO_INVALIDO', detalle); }
}

export class SyncConflictError extends AppError {
  constructor(mensaje, detalle) { super(mensaje, 'CONFLICTO_SYNC', detalle); }
}
