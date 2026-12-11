// Definición de secciones del menú lateral (documentacion/01 y requisito 6 del documento original).

import tablero from './pages/tablero.js';
import mas from './pages/mas.js';
import configuracion from './pages/configuracion.js';
import importexport from './pages/importexport.js';
import productos from './pages/productos.js';
import inventario from './pages/inventario.js';
import recetas from './pages/recetas.js';
import maquinas from './pages/maquinas.js';
import presupuestos from './pages/presupuestos.js';
import pedidos from './pages/pedidos.js';
import clientes from './pages/clientes.js';
import catalogo from './pages/catalogo.js';
import estadisticas from './pages/estadisticas.js';
import trabajos from './pages/trabajos.js';
import calculadora from './pages/calculadora.js';
import simulador from './pages/simulador.js';
import consumo from './pages/consumo.js';


// grupo: dónde aparece en el menú lateral de la PC (null = no aparece; se llega desde otra pantalla).
// inferior: posición en la barra inferior del celular.
export const RUTAS = [
  { id: 'inicio', titulo: 'Pedidos', pagina: tablero, grupo: 'Taller', inferior: { icono: 'pedidos', texto: 'Pedidos' } },
  { id: 'presupuestos', titulo: 'Presupuestos', pagina: presupuestos, grupo: 'Taller', inferior: { icono: 'presupuesto', texto: 'Presupuestos' } },
  { id: 'consumo', titulo: 'Registrar consumo', pagina: consumo, grupo: 'Taller', inferior: { icono: 'mas', central: true, texto: 'Registrar consumo' } },
  { id: 'inventario', titulo: 'Inventario', pagina: inventario, grupo: 'Taller', inferior: { icono: 'inventario', texto: 'Inventario' } },
  { id: 'mas', titulo: 'Más', pagina: mas, grupo: null, inferior: { icono: 'menu', texto: 'Más' } },
  { id: 'productos', titulo: 'Productos', pagina: productos, grupo: 'Gestión', padre: 'mas' },
  { id: 'trabajos', titulo: 'Trabajos', pagina: trabajos, grupo: 'Gestión', padre: 'mas' },
  { id: 'calculadora', titulo: 'Calculadora', pagina: calculadora, grupo: 'Gestión', padre: 'mas' },
  { id: 'maquinas', titulo: 'Máquinas', pagina: maquinas, grupo: 'Gestión', padre: 'mas' },
  { id: 'estadisticas', titulo: 'Estadísticas', pagina: estadisticas, grupo: 'Gestión', padre: 'mas' },
  { id: 'catalogo', titulo: 'Catálogo PDF', pagina: catalogo, grupo: 'Gestión', padre: 'mas' },
  { id: 'clientes', titulo: 'Clientes', pagina: clientes, grupo: 'Gestión', padre: 'mas' },
  { id: 'pedidos', titulo: 'Pedido', pagina: pedidos, grupo: null, padre: 'inicio' },
  { id: 'recetas', titulo: 'Recetas', pagina: recetas, grupo: null, padre: 'productos' },
  { id: 'configuracion', titulo: 'Configuración', pagina: configuracion, grupo: 'Sistema', padre: 'mas' },
  { id: 'importexport', titulo: 'Respaldos e importar', pagina: importexport, grupo: 'Sistema', padre: 'mas' },
  { id: 'simulador', titulo: 'Simular una venta', pagina: simulador, grupo: 'Sistema', padre: 'mas' }
];
