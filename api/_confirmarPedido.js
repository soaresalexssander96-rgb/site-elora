// Marca um pedido normal (não crediário) como pago: baixa estoque, conta venda, uso do cupom e avisa a loja.
// Usado pelos webhooks da InfinitePay e da Asaas. Processa uma vez só, mesmo com avisos repetidos.
import { db } from './_firebaseAdmin.js';
import { notificarVenda } from './_notificar.js';
import { lerConfig } from './_cupons.js';

export async function confirmarPedidoPago({ order_nsu, transaction_nsu, slug = '', conf = {}, body = {} }) {
  // 2. Acha o pedido
  const busca = await db.collection('pedidos').where('order_nsu', '==', order_nsu).limit(1).get();
  if (busca.empty) {
    console.warn('Webhook para pedido inexistente', order_nsu);
    return 'pedido não encontrado';
  }
  const pedidoRef = busca.docs[0].ref;
  let pagamentoInfo = null, pedidoPago = null;
  const { pixDesconto } = await lerConfig();
  const fatorMinimo = 1 - Math.max(0, Math.min(Number(pixDesconto) || 0, 50)) / 100;

  // 3. Marca como pago e baixa o estoque (uma vez só, mesmo se o aviso chegar repetido)
  const resultado = await db.runTransaction(async (t) => {
    const snap = await t.get(pedidoRef);
    const pedido = snap.data();
    if (pedido.pagamento && pedido.pagamento.transaction_nsu) return 'já processado';
    if (pedido.status !== 'Aguardando Pagamento' && pedido.status !== 'Cancelado') return 'status já alterado';

    const itens = pedido.itens || [];
    const refs = itens.map(i => db.collection('perfumes').doc(String(i.id)));
    const perfumes = refs.length ? await t.getAll(...refs) : [];
    const cupomRef = pedido.cupom ? db.collection('cupons').doc(String(pedido.cupom)) : null;
    const cupomSnap = cupomRef ? await t.get(cupomRef) : null;

    const esperado = Math.round((Number(pedido.valorTotal) || 0) * 100);
    const pago = Number(conf.paid_amount || conf.amount || body.paid_amount || 0);

    perfumes.forEach((p, idx) => {
    if (!p.exists) return;
    const d = p.data();
    const qtd = parseInt(itens[idx].qtd) || 1;
    const mudancas = { vendidos: (parseInt(d.vendidos) || 0) + qtd }; // contador real de vendas
    if (d.estoque !== undefined && d.estoque !== null && d.estoque !== '') {
      mudancas.estoque = Math.max(0, (parseInt(d.estoque) || 0) - qtd);
    }
    t.update(p.ref, mudancas);
    });

    pagamentoInfo = {
      transaction_nsu, slug,
      metodo: conf.capture_method || body.capture_method || '',
      parcelas: conf.installments || body.installments || 1,
      valorPago: pago / 100,
      comprovante: body.receipt_url || '',
      pagoEm: new Date().toISOString(),
      // aviso para o admin se o valor pago ficou abaixo do esperado (tolerância para desconto PIX de 5%)
      valorAbaixoDoEsperado: esperado > 0 && pago < Math.floor(esperado * fatorMinimo) - 1
    };
    pedidoPago = pedido;
    if (cupomSnap && cupomSnap.exists) t.update(cupomRef, { usos: (parseInt(cupomSnap.data().usos) || 0) + 1 });
    t.update(pedidoRef, { status: 'Pago', pagamento: pagamentoInfo });
    return 'pago';
  });

  // Aviso no WhatsApp/e-mail só na primeira confirmação (com tempo limite para não travar a resposta)
  if (resultado === 'pago') await notificarVenda(pedidoPago, pagamentoInfo).catch(e => console.error(e));

  return resultado;
}
