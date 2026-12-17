// Recebimentos pela Asaas (API v3).
// Variáveis na Vercel: ASAAS_API_KEY (obrigatória para ligar), ASAAS_WEBHOOK_TOKEN (recomendada), ASAAS_AMBIENTE=sandbox (só para testes).
// Sem ASAAS_API_KEY, o site continua usando a InfinitePay.
import { SITE_URL } from './_firebaseAdmin.js';

export const asaasAtivo = () => !!process.env.ASAAS_API_KEY;
const BASE = () => process.env.ASAAS_AMBIENTE === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const arred = (v) => Math.round((Number(v) || 0) * 100) / 100;

function falha(msg, status = 502) { const e = new Error(msg); e.status = status; e.erro = msg; return e; }

async function req(method, caminho, corpo) {
  const r = await fetch(BASE() + caminho, {
    method,
    headers: { 'Content-Type': 'application/json', 'access_token': process.env.ASAAS_API_KEY, 'User-Agent': 'EloraParfums/1.0' },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const txt = await r.text();
  let d; try { d = JSON.parse(txt); } catch (e) { d = { raw: txt }; }
  if (!r.ok) {
    const desc = (d.errors && d.errors.map(x => x.description).join(' ')) || `erro ${r.status}`;
    console.error('Asaas recusou', method, caminho, r.status, txt);
    const e = falha(`A Asaas recusou a cobrança: ${desc}`);
    e.asaas = d; e.http = r.status;
    throw e;
  }
  return d;
}

// Acha o cliente pelo CPF ou cria um novo
export async function clienteAsaas({ nome, cpf, email, telefone }) {
  const doc = String(cpf || '').replace(/\D/g, '');
  if (doc.length !== 11 && doc.length !== 14) throw falha('CPF do cadastro inválido. Corrija em Minha Conta e tente de novo.', 400);
  const lista = await req('GET', `/customers?cpfCnpj=${doc}&limit=1`);
  if (lista.data && lista.data.length) return lista.data[0].id;
  const tel = String(telefone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  const novo = await req('POST', '/customers', {
    name: String(nome || 'Cliente Elora').slice(0, 100), cpfCnpj: doc, email: email || undefined,
    mobilePhone: tel || undefined, notificationDisabled: true
  });
  return novo.id;
}

const amanhaBR = () => new Date(Date.now() - 3 * 3600 * 1000 + 86400000).toISOString().slice(0, 10);

// Cria a cobrança e devolve { id, url }. forma: 'PIX' | 'CREDIT_CARD' | 'UNDEFINED' (cliente escolhe na fatura)
export async function criarCobrancaAsaas({ referencia, valor, descricao, forma = 'UNDEFINED', parcelas = 1, cliente, retorno }) {
  const customer = await clienteAsaas(cliente || {});
  const corpo = {
    customer, billingType: forma, dueDate: amanhaBR(),
    description: String(descricao || 'Elora Parfums').slice(0, 500),
    externalReference: referencia
  };
  if (forma === 'CREDIT_CARD' && parcelas > 1) { corpo.installmentCount = parcelas; corpo.totalValue = arred(valor); }
  else corpo.value = arred(valor);
  if (retorno) corpo.callback = { successUrl: `${SITE_URL}${retorno}`, autoRedirect: true };
  let d;
  try { d = await req('POST', '/payments', corpo); }
  catch (e) {
    // Se o domínio do site ainda não estiver cadastrado na Asaas, cria sem a volta automática (o pagamento funciona igual)
    if (corpo.callback && /callback|successUrl|dom[ií]nio|url/i.test(e.message)) { delete corpo.callback; d = await req('POST', '/payments', corpo); }
    else throw e;
  }
  return { id: d.id, url: d.invoiceUrl, parcelamento: d.installment || null };
}

// QR Code do PIX de uma cobrança: { encodedImage (PNG em base64), payload (copia e cola), expirationDate }
export const pixQrCodeAsaas = (id) => req('GET', `/payments/${encodeURIComponent(id)}/pixQrCode`);

export const buscarPagamentoAsaas = (id) => req('GET', `/payments/${encodeURIComponent(id)}`);
export async function pagamentosPorReferencia(ref) {
  const d = await req('GET', `/payments?externalReference=${encodeURIComponent(ref)}&limit=20`);
  return d.data || [];
}
export const STATUS_PAGO_ASAAS = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
