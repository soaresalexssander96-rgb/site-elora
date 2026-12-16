// Links de pagamento da InfinitePay (usado pelo crediário: entrada, parcelas e restante).
import { SITE_URL, INFINITE_TAG } from './_firebaseAdmin.js';

// Confirma com a InfinitePay que um pagamento é real. Retorna a resposta do payment_check.
export async function verificarPagamento({ order_nsu, transaction_nsu, slug }) {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.INFINITE_API_KEY) headers['X-Api-Key'] = process.env.INFINITE_API_KEY;
  const r = await fetch('https://api.checkout.infinitepay.io/payment_check', {
    method: 'POST', headers, body: JSON.stringify({ handle: INFINITE_TAG, order_nsu, transaction_nsu, slug })
  });
  return r.json().catch(() => ({}));
}

const cents = (v) => Math.round((Number(v) || 0) * 100);

// itens: [{ descricao, valor }] em reais. Retorna a URL do link.
export async function criarLinkPagamento({ order_nsu, itens, cliente = {}, redirect = '/?crediario=1' }) {
  const payload = {
    handle: INFINITE_TAG,
    order_nsu,
    redirect_url: `${SITE_URL}${redirect}`,
    webhook_url: `${SITE_URL}/api/webhook`,
    items: itens.map(i => ({ description: String(i.descricao).slice(0, 120), quantity: 1, price: Math.max(100, cents(i.valor)) })),
    customer: {
      name: cliente.nome || '',
      email: cliente.email || '',
      phone_number: cliente.telefone ? '+55' + String(cliente.telefone).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') : '',
      document_number: String(cliente.cpf || '').replace(/\D/g, '')
    }
  };
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.INFINITE_API_KEY) headers['X-Api-Key'] = process.env.INFINITE_API_KEY;
  const r = await fetch('https://api.checkout.infinitepay.io/links', { method: 'POST', headers, body: JSON.stringify(payload) });
  const txt = await r.text();
  let d; try { d = JSON.parse(txt); } catch (e) { d = { raw: txt }; }
  if (!r.ok) {
    console.error('InfinitePay recusou o link', r.status, txt);
    const e = new Error('A plataforma de pagamento recusou a solicitação. Tente novamente.');
    e.status = 502; e.erro = e.message;
    throw e;
  }
  return d.url || d.checkout_url || d.link;
}
