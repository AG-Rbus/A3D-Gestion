// Valores iniciales de configuración.
// IMPORTANTE: no se inventan tarifas ni porcentajes. Las tarifas arrancan en 0 y la pantalla de
// Configuración muestra una advertencia mientras falten por completar (ver documentacion/03, sección B).

export const SETTINGS_ID = 'main';

export const DEFAULT_SETTINGS = Object.freeze({
  id: SETTINGS_ID,
  negocio: {
    nombre: '',
    telefono: '',
    email: '',
    direccion: '',
    web: '',
    logoHash: null,
    textoPie: ''
  },
  moneda: 'ARS',
  redondeo: { modo: 'cercano', pasoCentavos: 1 }, // 1 = sin redondeo adicional; 100 = al peso
  tarifas: {
    kwhCentavos: 0,           // costo por kWh
    manoObraHoraCentavos: 0,  // tarifa por hora de trabajo
    mermaPct: 0               // merma operativa por defecto (%)
  },
  precios: {
    metodoPredeterminado: 'margen', // 'margen' | 'recargo' | 'manual'
    margenObjetivoPct: 0,
    recargoPct: 0,
    ultimaPlacaCompleta: true,      // la última placa parcial se costea completa
    provisionFallasActiva: false,
    provisionFallasPct: 0
  },
  impuestos: { ivaActivo: false, ivaPct: 0 },
  presupuestos: {
    vigenciaDias: 15,
    anticipoActivo: false,
    anticipoPct: 0,
    condicionesPago: ''
  },
  numeracion: {
    presupuesto: { prefijo: 'P-', digitos: 4 },
    pedido: { prefijo: 'PED-', digitos: 4 },
    trabajo: { prefijo: 'T-', digitos: 4 },
    producto: { prefijo: 'PROD-', digitos: 4 },
    bobina: { prefijo: 'B-', digitos: 4 },
    maquina: { prefijo: 'M-', digitos: 2 },
    cliente: { prefijo: 'C-', digitos: 4 },
    recibo: { prefijo: 'R-', digitos: 4 }
  },
  mediosPago: ['Efectivo', 'Transferencia', 'Mercado Pago', 'Tarjeta', 'Otro'],
  inventario: {
    valoracion: 'costoPorBobina',
    alertaBobinaGramos: 0   // 0 = sin alerta hasta que se configure
  },
  produccion: {
    maquinaPredeterminadaId: '',   // impresora que se propone al registrar consumos
    purgaPorColorG: 0              // soportes/purga estándar que se propone por cada color de una receta multicolor
  },
  respaldos: {
    retencion: 20,                  // cantidad de respaldos automáticos que se conservan
    intervaloMinutos: 30,           // intervalo mínimo entre respaldos automáticos
    recordatorioDias: 7             // avisar si pasaron tantos días sin exportar un respaldo manual
  },
  schemaVersion: 1
});

export function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}

export const MEDIOS_REDONDEO = [
  { valor: 'cercano', etiqueta: 'Al más cercano' },
  { valor: 'arriba', etiqueta: 'Hacia arriba' },
  { valor: 'abajo', etiqueta: 'Hacia abajo' }
];
