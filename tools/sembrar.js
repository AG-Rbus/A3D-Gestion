// Datos de ejemplo para las capturas (se evalúa dentro de la página; usa window.__app). No corre en producción.
(async () => {
  const app = window.__app;
  if ((await app.productos.listar()).length) return;
  let n = 0; const k = () => `demo-${++n}`;
  const cfg = await app.settings.get();
  await app.settings.save({ ...cfg, negocio: { ...cfg.negocio, nombre: 'A3D' }, tarifas: { ...cfg.tarifas, kwhCentavos: 15000, manoObraHoraCentavos: 500000 }, precios: { ...cfg.precios, margenObjetivoPct: 45 }, produccion: { ...(cfg.produccion || {}) } }).catch((e) => console.warn('config', e.message));
  const maq = await app.maquinas.crear({ nombre: 'Centauri Carbon 2', marca: 'Elegoo', modelo: 'Centauri Carbon 2', potenciaW: 1100 }, k());
  const bob = {};
  for (const [marca, color, g, costo, hex] of [['ELEGOO', 'Black', 812, 3120000], ['ELEGOO', 'White', 1000, 3120000], ['FilAr', 'Rojo de Carreras', 640, 2698000], ['FilAr', 'Verde Oliva', 120, 2698000], ['FilAr', 'Rosa Amaranto', 140, 2698000], ['ELEGOO', 'Marble', 1000, 4290000, '#BDB8AE']]) {
    const { spool } = await app.inventario.crearBobina({ marca, material: 'PLA', color, colorHex: hex || null, pesoInicialCg: 100000, costoCentavos: costo }, k());
    if (g < 1000) await app.inventario.registrarConsumo(spool.id, (1000 - g) * 100, { motivo: 'Uso previo' }, k());
    bob[color] = spool;
  }
  const cli = await app.clientes.crear({ nombre: 'ICE Barber', telefono: '' }, k());
  const cli2 = await app.clientes.crear({ nombre: 'Martín Gómez' }, k());
  const prods = [];
  for (const [nombre, cat, modo, precio, datosV] of [
    ['Llavero Personalizado', 'Accesorios', 'pedido', 90000, { materialTipo: 'PLA', tipoImpresion: 'multicolor', colores: [{ color: 'Black', gramosCg: 3120, soporteCg: 740 }, { color: 'White', gramosCg: 980, soporteCg: 440 }], piezasPorPlaca: 12, minImpresionPlaca: 130, minPreparacion: 5, minManualUnidad: 1 }],
    ['Soporte Celular Regulable', 'Accesorios', 'ambos', null, { materialTipo: 'PLA', gramosPlacaCg: 2360, gramosSoporteCg: 300, piezasPorPlaca: 1, minImpresionPlaca: 50, minPreparacion: 5, minManualUnidad: 5 }],
    ['TA-TE-TI de Bolsillo', 'Juegos', 'ambos', null, { materialTipo: 'PLA', gramosPlacaCg: 5994, gramosSoporteCg: 400, piezasPorPlaca: 1, minImpresionPlaca: 146, minPreparacion: 5, minManualUnidad: 3 }]]) {
    const p = await app.productos.crear({ nombre, categoria: cat, modoVenta: modo, precioComercialCentavos: precio }, k());
    const { version } = await app.recetas.crear(p.id, { nombre: datosV.tipoImpresion === 'multicolor' ? 'Multicolor' : 'Un color' }, { ...datosV, machineId: maq.id }, k());
    prods.push({ p, version });
  }
  const q = await app.presupuestos.crear({ customerId: cli.id }, k());
  const ent = await app.presupuestos.entradaDesdeReceta(prods[0].version.id, 50);
  await app.presupuestos.agregarItem(q.id, { descripcion: 'Llavero Personalizado', productId: prods[0].p.id, recipeVersionId: prods[0].version.id, entrada: ent, precio: { metodo: 'manual', manualCentavos: 90000 } });
  await app.presupuestos.emitir(q.id, { confirmaBajoCosto: true }, k());
  const ped = await app.presupuestos.convertirEnPedido(q.id, { cliente: { id: cli.id }, fechaEntregaPrevista: '2026-12-02' }, k());
  const ped2 = await app.pedidos.crear({ customerId: cli2.id, fechaEntregaPrevista: '2026-11-28' }, k());
  await app.pedidos.agregarItem(ped2.id, { descripcion: 'Soporte Celular Regulable', productId: prods[1].p.id, cantidad: 4, precioUnitarioCentavos: 800000, costoUnitarioEstimadoCentavos: 245000 }, k());
  await app.pedidos.cambiarEstado(ped2.id, 'confirmado', {}, k());
  await app.pedidos.registrarPago(ped2.id, { importeCentavos: 1600000, medio: 'Transferencia' }, k());
  await app.consumo.registrar({ origen: 'producto', productId: prods[2].p.id, resultado: 'bueno', piezas: 1, machineId: maq.id, minutosReales: 146, bobinas: [{ spoolId: bob['Verde Oliva'].id, piezaCg: 5994, soporteCg: 400 }], ajustar: true }, k()).catch((e) => console.warn(e.message));
  await app.consumo.registrar({ origen: 'producto', productId: prods[0].p.id, resultado: 'falla', motivo: 'Se despegó de la cama', piezas: 12, machineId: maq.id, minutosReales: 60, bobinas: [{ spoolId: bob.Black.id, piezaCg: 1500, soporteCg: 300 }] }, k()).catch((e) => console.warn(e.message));
  const q2 = await app.presupuestos.crear({ clienteNombre: 'Lucía Fernández', clienteContacto: '11 5555-1234' }, k());
  const ent2 = await app.presupuestos.entradaDesdeReceta(prods[2].version.id, 2);
  await app.presupuestos.agregarItem(q2.id, { descripcion: 'TA-TE-TI de Bolsillo', productId: prods[2].p.id, recipeVersionId: prods[2].version.id, entrada: { ...ent2, color: 'Verde Oliva' } });
  const ent3 = await app.presupuestos.entradaDesdeReceta(prods[1].version.id, 2);
  await app.presupuestos.agregarItem(q2.id, { descripcion: 'Soporte Celular Regulable', productId: prods[1].p.id, recipeVersionId: prods[1].version.id, entrada: { ...ent3, color: 'Rojo de Carreras' } });
  void ped;
})();
