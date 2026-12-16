// Recebe os avisos de pagamento da Asaas.
// Cada aviso é conferido de novo na API da Asaas antes de mexer em pedido ou crediário.
// Na Asaas: Integrações → Webhooks → URL https://SEU-SITE/api/webhook-asaas, eventos de cobrança,
// e o mesmo "token de autenticação" da variável ASAAS_WEBHOOK_TOKEN.
import { db } from './_firebaseAdmin.js';
import { lerConfig } from './_cupons.js';
import { lerNsu, registrarPagamentoCrediario } from './_crediario.js';
import { confirmarPedidoPago } from './_confirmarPedido.js';
import { asaasAtivo, buscarPagamentoAsaas, STATUS_PAGO_ASAAS } from './_asaas.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });
  const token = process.env.ASAAS_WEBHOOK_TOKEN;
  if (token && req.headers['asaas-access-token'] !== token) return res.status(401).json({ erro: 'não autorizado' });
  if (!asaasAtivo()) return res.status(200).json({ ignorado: 'Asaas não configurada' });

  const body = req.body || {};
  if (!['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'].includes(body.event) || !body.payment || !body.payment.id) {
    return res.status(200).json({ ignorado: body.event || 'sem evento' });
  }
  try {
    const p = await buscarPagamentoAsaas(body.payment.id);
    if (!STATUS_PAGO_ASAAS.includes(p.status)) return res.status(200).json({ ignorado: `status ${p.status}` });
    const resultado = await processarPagamentoAsaas(p);
    return res.status(200).json({ ok: true, resultado });
  } catch (e) {
    console.error('Erro no webhook Asaas', e);
    return res.status(500).json({ erro: 'falha temporária' }); // a Asaas tenta de novo
  }
}

// Também usado pela confirmação na volta do cliente (api/crediario.js)
export async function processarPagamentoAsaas(p) {
  const ref = p.externalReference;
  if (!ref) return 'sem referência';
  const transaction_nsu = p.installment || p.id; // parcelamento no cartão: um registro só para todas as parcelas
  const body = { receipt_url: p.transactionReceiptUrl || p.invoiceUrl || '' };
  const crd = lerNsu(ref);
  if (crd) {
    const { pixDesconto } = await lerConfig();
    const conf = { paid_amount: Math.round(Number(p.value) * 100), capture_method: String(p.billingType || '').toLowerCase(), installments: 1 };
    return registrarPagamentoCrediario(crd, { order_nsu: ref, transaction_nsu, conf, body, pixDesconto });
  }
  // Pedido normal: no cartão parcelado cada parcela é uma cobrança; o valor pago é o total
  const busca = await db.collection('pedidos').where('order_nsu', '==', ref).limit(1).get();
  const nParc = busca.empty ? 1 : Math.max(1, parseInt(busca.docs[0].data().parcelasCartao) || 1);
  const conf = { paid_amount: Math.round(Number(p.value) * 100 * (p.installment ? nParc : 1)), capture_method: String(p.billingType || '').toLowerCase() === 'pix' ? 'pix' : String(p.billingType || '').toLowerCase() === 'credit_card' ? 'credit_card' : String(p.billingType || '').toLowerCase(), installments: p.installment ? nParc : 1 };
  return confirmarPedidoPago({ order_nsu: ref, transaction_nsu, slug: p.id, conf, body });
}
