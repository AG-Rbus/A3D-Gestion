// Descarga del recibo PDF de un pago.

import { generarRecibo } from '../infra/pdf/recibo.js';
import { imagenParaPdf } from './imagenesPdf.js';

export async function descargarRecibo(app, pedidoId, pagoId) {
  const d = await app.pedidos.obtener(pedidoId);
  const pago = d.pagos.find((p) => p.id === pagoId);
  const negocio = (await app.settings.get()).negocio || {};
  let logo = null; try { logo = negocio.logoHash ? await imagenParaPdf(app, negocio.logoHash, { formato: 'PNG' }) : null; } catch { logo = null; }
  const bytes = generarRecibo({ pago, pedido: d.pedido, cliente: d.cliente, negocio, saldoCentavos: d.saldoCentavos, cobradoNetoCentavos: d.cobradoNetoCentavos }, { logo });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a'); a.href = url; a.download = `${pago.numero || 'recibo'}.pdf`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
