// Recebe o aviso de pagamento da InfinitePay.
// O aviso não tem assinatura, então cada notificação é confirmada no payment_check antes de mexer no pedido.
import { db, INFINITE_TAG } from './_firebaseAdmin.js';
import { confirmarPedidoPago } from './_confirmarPedido.js';
import { lerConfig } from './_cupons.js';
import { lerNsu, registrarPagamentoCrediario } from './_crediario.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  const body = req.body || {};
  const order_nsu = body.order_nsu;
  const transaction_nsu = body.transaction_nsu;
  const slug = body.invoice_slug || body.slug;
  if (!order_nsu || !transaction_nsu || !slug) return res.status(200).json({ ignorado: 'dados incompletos' });

  try {
    // 1. Confirma com a InfinitePay que o pagamento é real
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.INFINITE_API_KEY) headers['X-Api-Key'] = process.env.INFINITE_API_KEY;
    const check = await fetch('https://api.checkout.infinitepay.io/payment_check', {
      method: 'POST', headers,
      body: JSON.stringify({ handle: INFINITE_TAG, order_nsu, transaction_nsu, slug })
    });
    const conf = await check.json().catch(() => ({}));
    if (!conf.success || !conf.paid) {
      console.warn('Webhook não confirmado', order_nsu, conf);
      return res.status(200).json({ ignorado: 'pagamento não confirmado' });
    }

    // 1b. Pagamentos do crediário (entrada, parcela ou restante) têm código próprio
    const crd = lerNsu(order_nsu);
    if (crd) {
      const { pixDesconto: pd } = await lerConfig();
      const resultado = await registrarPagamentoCrediario(crd, { order_nsu, transaction_nsu, conf, body, pixDesconto: pd });
      return res.status(200).json({ ok: true, resultado });
    }

    // 2. Pedido normal
    const resultado = await confirmarPedidoPago({ order_nsu, transaction_nsu, slug, conf, body });
    return res.status(200).json({ ok: true, resultado });
  } catch (error) {
    console.error('Erro no webhook', error);
    return res.status(400).json({ erro: 'falha temporária' }); // 400 faz a InfinitePay tentar de novo
  }
}
