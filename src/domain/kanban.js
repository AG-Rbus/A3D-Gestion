// Tablero de pedidos: los 10 estados del pedido se agrupan en 5 columnas.
// Cada estado tiene un "siguiente paso" que el botón de la tarjeta ejecuta.

export const COLUMNAS_KANBAN = [
  { id: 'presupuestado', titulo: 'Presupuestado', estados: ['borrador', 'presupuestado'] },
  { id: 'confirmado', titulo: 'Confirmado', estados: ['confirmado', 'pendiente_materiales'] },
  { id: 'produccion', titulo: 'En producción', estados: ['en_produccion', 'control_calidad'] },
  { id: 'listo', titulo: 'Listo', estados: ['terminado', 'pendiente_entrega'] },
  { id: 'entregado', titulo: 'Entregado', estados: ['entregado'] }
];

const COLUMNA = Object.fromEntries(COLUMNAS_KANBAN.flatMap((c) => c.estados.map((e) => [e, c.id])));

/** Columna de un estado, o null si no se muestra (cancelado). */
export function columnaDe(estado) { return COLUMNA[estado] ?? null; }

// Llegar a "entregado" exige registrar la entrega (descuenta stock), por eso es una acción y no un cambio de estado.
const PASOS = {
  borrador: { estado: 'confirmado', etiqueta: 'Confirmar' },
  presupuestado: { estado: 'confirmado', etiqueta: 'Confirmar' },
  // Confirmado: el paso es planificar los trabajos (OrderService.planificarPedido), que además lo pasa a «En producción».
  confirmado: { accion: 'planificar', etiqueta: 'Planificar producción' },
  pendiente_materiales: { accion: 'planificar', etiqueta: 'Planificar producción' },
  en_produccion: { estado: 'control_calidad', etiqueta: 'Revisar calidad' },
  control_calidad: { estado: 'terminado', etiqueta: 'Marcar listo' },
  terminado: { accion: 'entregar', etiqueta: 'Entregar' },
  pendiente_entrega: { accion: 'entregar', etiqueta: 'Entregar' }
};

export function siguientePaso(estado) { return PASOS[estado] ? { ...PASOS[estado] } : null; }
