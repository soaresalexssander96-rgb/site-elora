// EloraCred: um endpoint só, com o campo "acao" (economiza funções na Vercel).
// Cliente: solicitar, meus, contrato, aceitar-contrato, pagar-parcela, alternativa.
// Admin: admin-listar, admin-atualizar, admin-decidir, admin-parcela, admin-reembolso, admin-cancelar.
import { db, adminAuth, SITE_URL } from './_firebaseAdmin.js';
import { recalcularPedido } from './_pedido.js';
import { criarLinkPagamento, verificarPagamento } from './_infinite.js';
import { lerConfig } from './_cupons.js';
import { asaasAtivo, pagamentosPorReferencia, STATUS_PAGO_ASAAS, criarCobrancaAsaas, pixQrCodeAsaas } from './_asaas.js';
import { avisarCliente, chavesVapid, idInscricao, emailConfigurado } from './_avisoCliente.js';
import { agenteAtivo, emSegundoPlano, rodarAgente, aprovarCredito } from './_agente.js';
import { processarPagamentoAsaas } from './webhook-asaas.js';
import { notificarTexto, notificarVenda } from './_notificar.js';
import {
  arred, brl, ehAdmin, lerConfigCrediario, cpfValido, idade, calcularPlano, maxParcelasPara, gerarVencimentos,
  valorAtualizado, diasAtraso, textoContrato, hashTexto, nsuEntrada, nsuParcela, nsuRestante,
  paraCliente, efetivarVenda, lerNsu, registrarPagamentoCrediario, limitesPrimeiroVencimento, primeiroVencimentoValido,
  calcularLimite
} from './_crediario.js';

const RENDAS = ['Até R$ 1.500', 'De R$ 1.500 a R$ 3.000', 'De R$ 3.000 a R$ 6.000', 'Acima de R$ 6.000'];
const ABERTOS = ['Aguardando fotos', 'Aguardando entrada', 'Em análise', 'Aprovado', 'Ativo'];
const agora = () => new Date().toISOString();
const soDigitos = (v) => String(v || '').replace(/\D/g, '');
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

const novoCodigo = () => String(1000 + Math.floor(Math.random() * 9000));
const TIPOS_FOTO = ['frente', 'verso', 'selfie'];
const DOCUMENTOS = { rg: 'RG (identidade)', cnh: 'CNH (carteira de motorista)' };
// Fotos são enviadas antes da entrada; depois, só se a loja pedir novas fotos
const podeEnviarFotos = (c) => {
  const st = c.identidade && c.identidade.status;
  return (c.status === 'Aguardando fotos' && ['pendente', 'reenviar'].includes(st)) || (c.status === 'Em análise' && ['pendente', 'reenviar'].includes(st));
};
const NOVENTA_DIAS = 90 * 86400000;
// Fotos do documento ficam numa coleção separada, só acessível pelo servidor, e são apagadas 90 dias após a análise
async function marcarFotosParaApagar(id) {
  const apagarApos = new Date(Date.now() + NOVENTA_DIAS).toISOString();
  for (const t of TIPOS_FOTO) await db.collection('crediario_fotos').doc(`${id}_${t}`).update({ apagarApos }).catch(() => {});
}

// Cobrança PIX da entrada na Asaas, já com o QR Code
async function criarPixEntrada(c) {
  const r = await criarCobrancaAsaas({
    referencia: c.entrada.order_nsu, valor: c.valores.entrada, forma: 'PIX', cliente: c.cliente,
    descricao: `Elora: entrada do EloraCred ${c.codigo} (pedido ${c.pedidoNsu})`
  });
  return { asaasId: r.id, link: r.url || null, criadaEm: agora() };
}

function erro(status, msg, extra) { const e = new Error(msg); e.status = status; e.erro = msg; if (extra) e.extra = extra; return e; }

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', SITE_URL);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });

  let uid;
  try { uid = (await adminAuth.verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''))).uid; }
  catch (e) { return res.status(401).json({ erro: 'Faça login novamente.' }); }

  const body = req.body || {};
  const acao = String(body.acao || '');
  try {
    if (acao.startsWith('admin-') && !ehAdmin(uid)) throw erro(403, 'Acesso restrito.');
    const fn = ACOES[acao];
    if (!fn) throw erro(400, 'Ação desconhecida.');
    const r = await fn({ uid, body, req });
    return res.status(200).json(r || { ok: true });
  } catch (e) {
    if (!e.status) console.error('crediario', acao, e);
    return res.status(e.status || 500).json({ erro: e.erro || 'Erro no crediário. Tente novamente.', cupomInvalido: e.cupomInvalido, ...(e.extra || {}) });
  }
}

async function carregar(id) {
  const ref = db.collection('crediarios').doc(String(id || ''));
  const snap = await ref.get();
  if (!id || !snap.exists) throw erro(404, 'Crediário não encontrado.');
  return { ref, c: snap.data() };
}
async function carregarDoCliente(id, uid) {
  const r = await carregar(id);
  if (r.c.uid !== uid) throw erro(403, 'Este crediário não pertence à sua conta.');
  return r;
}

// Recalcula os vencimentos (a partir da data escolhida pelo cliente) enquanto o contrato não foi aceito
function contratoAtual(c, cfg, primeiro) {
  const venc = gerarVencimentos(c.parcelas.length, primeiro);
  const parcelas = c.parcelas.map((p, i) => ({ ...p, vencimento: venc[i] }));
  const cc = { ...c, parcelas };
  const texto = textoContrato(cc, cfg);
  return { parcelas, texto, hash: hashTexto(texto) };
}

const ACOES = {
  // ===== CLIENTE =====
  async solicitar({ uid, body }) {
    const cfg = await lerConfigCrediario();
    if (!cfg.ativo && body.teste !== true && !ehAdmin(uid)) throw erro(403, 'O EloraCred ainda não está disponível.');

    const pedidoRef = db.collection('pedidos').doc(String(body.pedidoId || ''));
    const ps = await pedidoRef.get();
    if (!body.pedidoId || !ps.exists) throw erro(404, 'Pedido não encontrado.');
    const pedido = ps.data();
    if (pedido.uid !== uid) throw erro(403, 'Este pedido não pertence à sua conta.');
    if (pedido.status !== 'Aguardando Pagamento') throw erro(409, 'Este pedido já foi processado.');

    const n = parseInt(body.nParcelas);
    if (!(n >= 1 && n <= cfg.maxParcelas)) throw erro(400, `Escolha de 1 a ${cfg.maxParcelas} parcelas.`);
    const nasc = String(body.nascimento || '');
    const anos = /^\d{4}-\d{2}-\d{2}$/.test(nasc) ? idade(nasc) : null;
    if (anos === null || anos > 110) throw erro(400, 'Informe uma data de nascimento válida.');
    if (anos < 18) throw erro(400, 'O EloraCred é só para maiores de 18 anos.');
    if (!RENDAS.includes(body.renda)) throw erro(400, 'Informe sua faixa de renda.');
    if (body.autorizaConsulta !== true || body.aceitaCondicoes !== true) throw erro(400, 'É preciso autorizar a consulta e aceitar as condições do EloraCred.');

    const perfil = await db.collection('usuarios').doc(uid).get();
    const p = perfil.exists ? perfil.data() : {};
    const cpf = soDigitos(p.cpf || (pedido.cliente && pedido.cliente.cpf));
    if (!cpfValido(cpf)) throw erro(400, 'O CPF do seu cadastro é inválido. Corrija em Minha Conta e tente de novo.');

    // Recusa recente bloqueia por 90 dias. Pedidos de crediário abandonados (sem fotos) do mesmo cliente são cancelados.
    const doCpf = await db.collection('crediarios').where('cpf', '==', cpf).get();
    let recorrente = 0, teveAtraso = false;
    const docs = [];
    for (const d of doCpf.docs) {
      const x = { id: d.id, ...d.data() };
      if (x.pedidoId === ps.id && ['Aguardando fotos', 'Aguardando entrada'].includes(x.status)) return { id: d.id, proximo: x.status === 'Aguardando fotos' ? 'fotos' : 'entrada' };
      if (x.recusa && x.recusa.em && Date.now() - new Date(x.recusa.em).getTime() < 90 * 86400000) {
        throw erro(409, 'O EloraCred não está disponível para este CPF no momento. Você pode pagar no cartão ou no PIX.');
      }
      if (x.status === 'Aguardando fotos' && x.uid === uid) {
        await d.ref.update({ status: 'Cancelado', canceladoEm: agora(), motivoCancelamento: 'Substituído por um novo pedido de crediário', historico: [...(x.historico || []), { em: agora(), o: 'Cancelado: cliente começou outro pedido' }] });
        await db.collection('pedidos').doc(x.pedidoId).update({ status: 'Cancelado', canceladoEm: agora(), motivoCancelamento: 'Crediário substituído' }).catch(() => {});
        for (const t of TIPOS_FOTO) await db.collection('crediario_fotos').doc(`${d.id}_${t}`).delete().catch(() => {});
        x.status = 'Cancelado';
      }
      if (x.status === 'Quitado') { recorrente++; if ((x.parcelas || []).some(pp => pp.pagaComAtraso)) teveAtraso = true; }
      docs.push(x);
    }

    const of = await recalcularPedido(pedidoRef, pedido, uid);
    if (of.valorTotal < cfg.valorMinimo) throw erro(400, `O EloraCred vale para compras a partir de ${brl(cfg.valorMinimo)}.`);

    const maxN = maxParcelasPara(of.valorTotal, cfg);
    if (n > maxN) throw erro(400, `Para compras abaixo de ${brl(cfg.faixaValor)}, o EloraCred é em até ${maxN}x.`);

    // Limite pré-aprovado (saldo a prazo) e número máximo de crediários ao mesmo tempo.
    // Se o saldo passar do disponível, a entrada sobe para cobrir a diferença (o cliente vê isso antes de confirmar).
    const lim = await calcularLimite(cpf, cfg, docs);
    if (lim.abertos >= lim.maxAbertos) throw erro(409, `Você já tem ${lim.abertos} compras no EloraCred em andamento, o máximo permitido. Quite uma delas para abrir outra.`);
    if (!(lim.disponivel > 0)) throw erro(409, `Seu limite do EloraCred está todo em uso (limite de ${brl(lim.limite)}). Quite uma parcela para liberar limite ou pague no cartão ou PIX.`, { limite: lim });
    const plano = calcularPlano(of.valorTotal, cfg.entradaPct, n, cfg.acrescimoPct, lim.disponivel);
    if (plano.restante > lim.disponivel + 0.009) throw erro(409, `Esta compra passa do seu limite disponível de ${brl(lim.disponivel)}.`, { limite: lim });
    if (plano.entradaAjustada && body.entradaEsperada != null && Math.abs(Number(body.entradaEsperada) - plano.entrada) > 0.009) {
      throw erro(409, `Seu limite disponível mudou: a entrada agora é de ${brl(plano.entrada)}. Confira e confirme de novo.`, { limite: lim });
    }
    const cliente = { ...of.cliente, nome: p.nome || of.cliente.nome, email: p.email || of.cliente.email, telefone: p.telefone || of.cliente.telefone, cpf };
    const ref = db.collection('crediarios').doc();
    const codigo = 'CR' + Date.now().toString(36).toUpperCase().slice(-6);
    // Ordem do crediário: 1) fotos do documento, 2) entrada, 3) conferência das fotos pela loja, 4) consulta de crédito.
    // O link da entrada só é criado depois que o cliente envia as fotos.
    const order_nsu = nsuEntrada(ref.id);

    const doc = {
      codigo, uid, cpf, pedidoId: ps.id, pedidoNsu: pedido.order_nsu, status: 'Aguardando fotos', criadoEm: agora(),
      cliente, itens: of.itens,
      cadastro: { nascimento: nasc, renda: body.renda },
      consentimentos: { consultaCredito: true, condicoes: true, em: agora() },
      valores: { total: plano.total, totalAVista: plano.totalAVista, acrescimoPct: cfg.acrescimoPct, acrescimo: plano.acrescimo, frete: arred(of.valorFrete - of.descontoFrete), descontos: arred(of.descontoCupom + of.descontoFrete), entrada: plano.entrada, restante: plano.restante, nParcelas: n, entradaPct: cfg.entradaPct, entradaAjustada: plano.entradaAjustada, entradaMinima: plano.entradaMinima },
      parcelas: plano.valores.map((v, i) => ({ n: i + 1, valor: v, vencimento: null, status: 'aberta' })),
      entrada: { order_nsu, link: null, pago: false },
      identidade: { status: 'pendente', codigo: novoCodigo(), tentativas: 0 },
      recorrente: { quitados: recorrente, teveAtraso },
      historico: [{ em: agora(), o: 'Solicitado pelo cliente' }]
    };
    await ref.set(doc);
    await pedidoRef.update({ formaPagamento: 'crediario', crediarioId: ref.id });
    return { id: ref.id, proximo: 'fotos' };
  },

  async meus({ uid }) {
    const s = await db.collection('crediarios').where('uid', '==', uid).get();
    const lista = s.docs.map(d => paraCliente(d.id, d.data())).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
    return { crediarios: lista };
  },

  async contrato({ uid, body }) {
    const { c } = await carregarDoCliente(body.id, uid);
    if (c.status === 'Aprovado') {
      const cfg = await lerConfigCrediario();
      const primeiro = primeiroVencimentoValido(body.primeiroVencimento) ? body.primeiroVencimento : limitesPrimeiroVencimento().padrao;
      const { texto, hash, parcelas } = contratoAtual(c, cfg, primeiro);
      return { texto, hash, parcelas, primeiroVencimento: primeiro, limites: limitesPrimeiroVencimento() };
    }
    if (c.contrato && c.contrato.texto) return { texto: c.contrato.texto, hash: c.contrato.hash, aceitoEm: c.contrato.aceitoEm, assinatura: c.contrato.assinatura || null, nome: c.contrato.nomeDigitado || '' };
    throw erro(409, 'O contrato fica disponível depois da aprovação.');
  },

  async 'aceitar-contrato'({ uid, body, req }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (c.status !== 'Aprovado') throw erro(409, 'Este contrato não está aguardando aceite.');
    if (normalizar(body.nome) !== normalizar(c.cliente.nome)) throw erro(400, 'Digite seu nome completo exatamente como está no contrato.');
    if (!primeiroVencimentoValido(body.primeiroVencimento)) throw erro(400, 'Escolha a data da 1ª parcela (até 30 dias a partir de hoje).');
    const assinatura = String(body.assinatura || '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(assinatura) || assinatura.length < 1500) throw erro(400, 'Faça sua assinatura com o dedo no quadro.');
    if (assinatura.length > 400000) throw erro(413, 'Assinatura muito grande. Limpe e assine de novo.');
    const cfg = await lerConfigCrediario();
    const { texto, hash, parcelas } = contratoAtual(c, cfg, body.primeiroVencimento);
    if (body.hash !== hash) throw erro(409, 'O contrato foi atualizado. Leia de novo antes de assinar.');
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || '';
    await ref.update({
      status: 'Ativo', parcelas,
      contrato: {
        texto, hash, aceitoEm: agora(), ip, navegador: String(req.headers['user-agent'] || '').slice(0, 300), nomeDigitado: String(body.nome).slice(0, 200),
        assinatura, hashAssinatura: hashTexto(texto + '|' + assinatura), primeiroVencimento: body.primeiroVencimento
      },
      historico: [...(c.historico || []), { em: agora(), o: `Contrato assinado pelo cliente (1ª parcela em ${body.primeiroVencimento.split('-').reverse().join('/')})` }]
    });
    const pedidoPago = await efetivarVenda(c.pedidoId, { metodo: 'crediario', crediarioId: ref.id, valorPago: c.valores.total, entrada: c.valores.entrada, parcelas: c.valores.nParcelas });
    if (pedidoPago) await notificarVenda(pedidoPago, { metodo: `Crediário (entrada ${brl(c.valores.entrada)} + ${c.valores.nParcelas}x)`, parcelas: c.valores.nParcelas, valorPago: c.valores.total }).catch(() => {});
    const lista = parcelas.map(p => `${p.n}ª parcela: ${brl(p.valor)} em ${p.vencimento.split('-').reverse().join('/')}`).join('\n');
    await avisarCliente(c, { titulo: 'Contrato assinado', texto: `Tudo certo com o EloraCred ${c.codigo}! Seu perfume já foi para separação.\n\nSuas parcelas:\n${lista}\n\nVocê recebe um lembrete antes de cada vencimento.`, tag: `crd-${ref.id}` });
    return { ok: true };
  },

  async 'pagar-parcela'({ uid, body }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (c.status !== 'Ativo') throw erro(409, 'Este crediário não tem parcelas em aberto.');
    const n = parseInt(body.n);
    const idx = (c.parcelas || []).findIndex(p => p.n === n);
    if (idx < 0 || c.parcelas[idx].status === 'paga') throw erro(409, 'Esta parcela já está paga.');
    const anterior = c.parcelas.find(p => p.n < n && p.status !== 'paga');
    if (anterior) throw erro(409, `Pague antes a ${anterior.n}ª parcela.`);
    const at = valorAtualizado(c.parcelas[idx]);
    const order_nsu = nsuParcela(ref.id, n);
    const desc = `Elora: ${n}ª parcela do EloraCred ${c.codigo}` + (at.atraso ? ` (com ${at.atraso} dia(s) de atraso)` : '');
    const url = await criarLinkPagamento({ order_nsu, cliente: c.cliente, itens: [{ descricao: desc, valor: at.valor }] });
    const parcelas = c.parcelas.map((p, i) => i === idx ? { ...p, cobranca: { order_nsu, link: url, valor: at.valor, multa: at.multa, juros: at.juros, em: agora() } } : p);
    await ref.update({ parcelas });
    return { url, valor: at.valor };
  },

  async alternativa({ uid, body }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (c.status !== 'Recusado') throw erro(409, 'Opção indisponível para este crediário.');
    if (body.opcao === 'restante') {
      const order_nsu = nsuRestante(ref.id);
      // Restante no preço À VISTA (sem o acréscimo do prazo), com a entrada abatida
      const valor = arred((c.valores.totalAVista ?? c.valores.total) - c.valores.entrada);
      const url = await criarLinkPagamento({ order_nsu, cliente: c.cliente, itens: [{ descricao: `Elora: restante do pedido ${c.pedidoNsu} (entrada já abatida)`, valor }] });
      await ref.update({ 'recusa.escolha': 'restante', 'recusa.linkRestante': url, 'recusa.nsuRestante': order_nsu, historico: [...(c.historico || []), { em: agora(), o: 'Cliente escolheu pagar o restante' }] });
      return { url };
    }
    if (body.opcao === 'reembolso') {
      await ref.update({ 'recusa.escolha': 'reembolso', 'recusa.reembolsoPedidoEm': agora(), historico: [...(c.historico || []), { em: agora(), o: 'Cliente pediu a devolução da entrada' }] });
      await notificarTexto(`💸 *Devolver entrada do EloraCred ${c.codigo}*\nCliente: ${c.cliente.nome} (${c.cliente.telefone})\nValor: ${brl(c.valores.entrada)}\nFaça o estorno no app da Asaas e marque "Reembolso feito" no painel.`, `Devolver entrada ${c.codigo}`);
      return { ok: true };
    }
    throw erro(400, 'Opção inválida.');
  },

  // Volta da InfinitePay: confere o pagamento com os dados que vêm no endereço (reforço caso o webhook atrase ou falhe)
  async 'confirmar-pagamento'({ uid, body }) {
    const order_nsu = String(body.order_nsu || ''), transaction_nsu = String(body.transaction_nsu || ''), slug = String(body.slug || '');
    const info = lerNsu(order_nsu);
    if (!info) throw erro(400, 'Dados de pagamento incompletos.');
    await carregarDoCliente(info.id, uid);
    if (asaasAtivo()) {
      const pagos = (await pagamentosPorReferencia(order_nsu)).filter(p => STATUS_PAGO_ASAAS.includes(p.status));
      if (!pagos.length) return { resultado: 'não confirmado' };
      return { resultado: await processarPagamentoAsaas(pagos[0]) };
    }
    if (!transaction_nsu || !slug) return { resultado: 'não confirmado' };
    const conf = await verificarPagamento({ order_nsu, transaction_nsu, slug });
    if (!conf.success || !conf.paid) return { resultado: 'não confirmado' };
    const { pixDesconto } = await lerConfig();
    const resultado = await registrarPagamentoCrediario(info, { order_nsu, transaction_nsu, conf, body: { receipt_url: body.receipt_url || '' }, pixDesconto });
    return { resultado };
  },

  async 'enviar-foto'({ uid, body }) {
    const { c } = await carregarDoCliente(body.id, uid);
    if (!podeEnviarFotos(c)) throw erro(409, 'As fotos não podem ser enviadas agora.');
    if (!TIPOS_FOTO.includes(body.tipo)) throw erro(400, 'Tipo de foto inválido.');
    const foto = String(body.foto || '');
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(foto)) throw erro(400, 'Foto inválida. Tire a foto de novo.');
    if (foto.length > 1000000) throw erro(413, 'Foto muito grande. Tire de novo, um pouco mais longe.');
    await db.collection('crediario_fotos').doc(`${body.id}_${body.tipo}`).set({ crediarioId: body.id, uid, tipo: body.tipo, foto, enviadoEm: agora() });
    return { ok: true };
  },

  async 'concluir-identidade'({ uid, body }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (!podeEnviarFotos(c)) throw erro(409, 'As fotos já foram enviadas.');
    for (const t of TIPOS_FOTO) {
      const f = await db.collection('crediario_fotos').doc(`${body.id}_${t}`).get();
      if (!f.exists) throw erro(400, 'Envie as três fotos: frente, verso e selfie.');
    }
    const tentativas = (parseInt(c.identidade.tentativas) || 0) + 1;
    const documento = DOCUMENTOS[body.documento] ? body.documento : (c.identidade.documento || null);
    const identidade = { ...c.identidade, status: 'enviada', enviadoEm: agora(), tentativas, motivo: null, documento };
    const historico = [...(c.historico || []), { em: agora(), o: `Fotos de identidade enviadas (${tentativas}ª vez)` }];
    // Primeiro envio: libera o pagamento da entrada. A conferência das fotos acontece depois que a entrada for paga.
    if (c.status === 'Aguardando fotos') {
      if (asaasAtivo()) {
        // Entrada só por PIX, com QR Code e copia e cola mostrados dentro do site
        const pix = await criarPixEntrada(c);
        await ref.update({ status: 'Aguardando entrada', entrada: { ...c.entrada, ...pix }, identidade, historico });
        emSegundoPlano(rodarAgente(body.id));
        return { ok: true, pix: true };
      }
      const url = await criarLinkPagamento({
        order_nsu: c.entrada.order_nsu, cliente: c.cliente,
        itens: [{ descricao: `Elora: entrada do EloraCred ${c.codigo} (pedido ${c.pedidoNsu})`, valor: c.valores.entrada }]
      });
      await ref.update({ status: 'Aguardando entrada', 'entrada.link': url || null, identidade, historico });
      return { ok: true, url };
    }
    await ref.update({ identidade, historico });
    if (agenteAtivo()) { emSegundoPlano(rodarAgente(body.id)); return { ok: true }; }
    await notificarTexto(`📸 *Fotos para conferir* — EloraCred ${c.codigo}\nCliente: ${c.cliente.nome}\n\nConfira no painel → Crediário (prometemos resposta em até 10 minutos).`, `Fotos para conferir ${c.codigo}`);
    return { ok: true };
  },

  // Limite pré-aprovado do cliente logado
  async limite({ uid }) {
    const cfg = await lerConfigCrediario();
    const perfil = await db.collection('usuarios').doc(uid).get();
    const cpf = soDigitos(perfil.exists ? perfil.data().cpf : '');
    if (!cpfValido(cpf)) return { limite: cfg.limitePadrao, usado: 0, disponivel: cfg.limitePadrao, abertos: 0, maxAbertos: cfg.maxAbertos, semCpf: true };
    const s = await db.collection('crediarios').where('cpf', '==', cpf).get();
    const docs = s.docs.map(d => ({ id: d.id, ...d.data() }));
    const bloqueado = docs.some(x => x.recusa && x.recusa.em && Date.now() - new Date(x.recusa.em).getTime() < 90 * 86400000);
    return { ...(await calcularLimite(cpf, cfg, docs)), bloqueado };
  },

  // QR Code e copia e cola do PIX da entrada
  async 'pix-entrada'({ uid, body }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (c.status !== 'Aguardando entrada') throw erro(409, 'Este crediário não está aguardando a entrada.');
    if (!asaasAtivo()) return { link: c.entrada && c.entrada.link };
    let e = c.entrada || {};
    if (!e.asaasId) { e = { ...e, ...(await criarPixEntrada(c)) }; await ref.update({ entrada: e }); }
    let qr = null;
    try { qr = await pixQrCodeAsaas(e.asaasId); }
    catch (err) {
      // Cobrança antiga removida ou vencida: cria outra
      e = { ...e, ...(await criarPixEntrada(c)) }; await ref.update({ entrada: e });
      qr = await pixQrCodeAsaas(e.asaasId);
    }
    return { valor: c.valores.entrada, imagem: qr.encodedImage ? `data:image/png;base64,${qr.encodedImage}` : null, copiaecola: qr.payload || '', expira: qr.expirationDate || null, link: e.link || null };
  },

  // Parcela no PIX: QR Code e copia e cola dentro do site
  async 'pix-parcela'({ uid, body }) {
    const { ref, c } = await carregarDoCliente(body.id, uid);
    if (c.status !== 'Ativo') throw erro(409, 'Este crediário não tem parcelas em aberto.');
    const n = parseInt(body.n);
    const idx = (c.parcelas || []).findIndex(p => p.n === n);
    if (idx < 0 || c.parcelas[idx].status === 'paga') throw erro(409, 'Esta parcela já está paga.');
    const anterior = c.parcelas.find(p => p.n < n && p.status !== 'paga');
    if (anterior) throw erro(409, `Pague antes a ${anterior.n}ª parcela.`);
    const at = valorAtualizado(c.parcelas[idx]);
    if (!asaasAtivo()) {
      const order_nsu = nsuParcela(ref.id, n);
      const url = await criarLinkPagamento({ order_nsu, cliente: c.cliente, itens: [{ descricao: `Elora: ${n}ª parcela do EloraCred ${c.codigo}`, valor: at.valor }] });
      return { link: url, valor: at.valor };
    }
    // Reaproveita a cobrança PIX de hoje se o valor não mudou (multa/juros mudam o valor a cada dia de atraso)
    const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    let cob = c.parcelas[idx].cobranca;
    let qr = null;
    if (cob && cob.asaasId && cob.pix && cob.valor === at.valor && cob.dia === hoje) {
      try { qr = await pixQrCodeAsaas(cob.asaasId); } catch (e) { qr = null; }
    }
    if (!qr) {
      const order_nsu = nsuParcela(ref.id, n);
      const desc = `Elora: ${n}ª parcela do EloraCred ${c.codigo}` + (at.atraso ? ` (com ${at.atraso} dia(s) de atraso)` : '');
      const r = await criarCobrancaAsaas({ referencia: order_nsu, valor: at.valor, forma: 'PIX', cliente: c.cliente, descricao: desc });
      cob = { order_nsu, asaasId: r.id, link: r.url || null, pix: true, valor: at.valor, multa: at.multa, juros: at.juros, dia: hoje, em: agora() };
      const parcelas = c.parcelas.map((p, i) => i === idx ? { ...p, cobranca: cob } : p);
      await ref.update({ parcelas });
      qr = await pixQrCodeAsaas(cob.asaasId);
    }
    return { valor: at.valor, multa: at.multa, juros: at.juros, atraso: at.atraso, order_nsu: cob.order_nsu, imagem: qr.encodedImage ? `data:image/png;base64,${qr.encodedImage}` : null, copiaecola: qr.payload || '' };
  },

  // Notificações no aparelho (Web Push)
  async 'push-chave'() {
    const k = chavesVapid();
    return { chave: k ? k.publica : null, email: emailConfigurado() };
  },
  async 'push-inscrever'({ uid, body }) {
    const s = body.inscricao || {};
    if (!s.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth) throw erro(400, 'Inscrição inválida.');
    const inscricao = { endpoint: String(s.endpoint).slice(0, 1000), keys: { p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 100) } };
    await db.collection('push_inscricoes').doc(idInscricao(inscricao.endpoint)).set({ uid, inscricao, em: agora(), navegador: String(body.navegador || '').slice(0, 200) });
    return { ok: true };
  },
  async 'push-cancelar'({ uid, body }) {
    if (body.endpoint) {
      const ref = db.collection('push_inscricoes').doc(idInscricao(body.endpoint));
      const s = await ref.get();
      if (s.exists && s.data().uid === uid) await ref.delete();
    }
    return { ok: true };
  },
  async 'push-teste'({ uid }) {
    const r = await avisarCliente({ uid, cliente: { email: null } }, { titulo: 'Avisos ativados', texto: 'Pronto! Você vai receber aqui as novidades do seu crediário.', tag: 'teste' });
    return { ok: true, push: r.push };
  },

  // ===== ADMIN =====
  // Entrada conferida no app (Asaas ou InfinitePay) e marcada à mão (quando a confirmação automática não chega)
  async 'admin-entrada-manual'({ body }) {
    const { c } = await carregar(body.id);
    if (c.entrada && c.entrada.pago) throw erro(409, 'A entrada já está registrada como paga.');
    if (!['Aguardando entrada', 'Cancelado'].includes(c.status)) throw erro(409, 'Este crediário não está aguardando entrada.');
    const valor = Number(body.valor) || c.valores.entrada;
    const { pixDesconto } = await lerConfig();
    const resultado = await registrarPagamentoCrediario({ id: body.id, tipo: 'E', n: null }, {
      order_nsu: c.entrada.order_nsu, transaction_nsu: 'manual-' + Date.now(),
      conf: { paid_amount: Math.round(valor * 100), capture_method: 'conferido no app (manual)' }, body: {}, pixDesconto
    });
    return { ok: true, resultado };
  },

  // Muda o limite de um cliente (vazio = volta para o limite padrão da loja)
  async 'admin-limite'({ body }) {
    const cpf = soDigitos(body.cpf);
    if (!cpfValido(cpf)) throw erro(400, 'CPF inválido.');
    const ref = db.collection('limites_credito').doc(cpf);
    if (body.limite === '' || body.limite == null) { await ref.delete().catch(() => {}); return { ok: true, limite: null }; }
    const v = Number(String(body.limite).replace(',', '.'));
    if (!(v >= 0 && v <= 100000)) throw erro(400, 'Limite inválido.');
    await ref.set({ limite: arred(v), em: agora() });
    return { ok: true, limite: arred(v) };
  },

  // Custo de compra dos perfumes: fica só no servidor (o catálogo é público, o custo não).
  async 'admin-custos'() {
    const s = await db.collection('custos_produtos').get();
    const custos = {};
    s.forEach(d => { custos[d.id] = d.data(); });
    return { custos };
  },

  async 'admin-custo'({ body }) {
    const id = String(body.id || '').trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw erro(400, 'Produto inválido.');
    const ref = db.collection('custos_produtos').doc(id);
    if (body.custo === '' || body.custo == null) { await ref.delete().catch(() => {}); return { ok: true, custo: null }; }
    const custo = Number(String(body.custo).replace(',', '.'));
    if (!(custo >= 0 && custo <= 100000)) throw erro(400, 'Custo inválido.');
    const margemAlvo = body.margemAlvo === '' || body.margemAlvo == null ? null : Number(String(body.margemAlvo).replace(',', '.'));
    if (margemAlvo != null && !(margemAlvo >= 0 && margemAlvo < 100)) throw erro(400, 'Margem inválida.');
    const dado = { custo: arred(custo), margemAlvo, em: agora() };
    await ref.set(dado);
    return { ok: true, ...dado };
  },

  async 'admin-fotos'({ body }) {
    const { c } = await carregar(body.id);
    const fotos = {};
    for (const t of TIPOS_FOTO) {
      const f = await db.collection('crediario_fotos').doc(`${body.id}_${t}`).get();
      fotos[t] = f.exists ? f.data().foto : null;
    }
    return { fotos, codigo: c.identidade && c.identidade.codigo, enviadoEm: c.identidade && c.identidade.enviadoEm };
  },

  async 'admin-listar'() {
    const s = await db.collection('crediarios').get();
    const lista = s.docs.map(d => {
      const c = d.data();
      const anos = c.cadastro && c.cadastro.nascimento ? idade(c.cadastro.nascimento) : null;
      const atrasadas = (c.parcelas || []).filter(p => p.status !== 'paga' && p.vencimento && diasAtraso(p.vencimento) > 0);
      return {
        id: d.id, ...c, contrato: c.contrato ? { aceitoEm: c.contrato.aceitoEm, ip: c.contrato.ip, hash: c.contrato.hash, assinatura: c.contrato.assinatura || null, nomeDigitado: c.contrato.nomeDigitado || '', primeiroVencimento: c.contrato.primeiroVencimento || null } : null,
        parcelas: (c.parcelas || []).map(p => ({ ...p, atraso: p.status === 'paga' || !p.vencimento ? 0 : diasAtraso(p.vencimento), atualizado: p.status === 'paga' || !p.vencimento ? null : valorAtualizado(p) })),
        maiorAtraso: atrasadas.reduce((m, p) => Math.max(m, diasAtraso(p.vencimento)), 0),
        checagens: {
          cpfValido: cpfValido(c.cpf),
          maiorDeIdade: anos !== null && anos >= 18,
          idade: anos,
          entradaPaga: !!(c.entrada && c.entrada.pago),
          valorEntradaOk: !!(c.entrada && c.entrada.pago && !c.entrada.valorAbaixo),
          recorrente: c.recorrente && c.recorrente.quitados > 0 && !c.recorrente.teveAtraso
        }
      };
    }).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
    const cfg = await lerConfigCrediario();
    const porCpf = {};
    for (const x of s.docs) { const d = { id: x.id, ...x.data() }; (porCpf[d.cpf] = porCpf[d.cpf] || []).push(d); }
    const limites = {};
    for (const cpf of Object.keys(porCpf)) limites[cpf] = await calcularLimite(cpf, cfg, porCpf[cpf]);
    return { agenteAtivo: agenteAtivo(), crediarios: lista.slice(0, 400).map(c => ({ ...c, limiteCliente: limites[c.cpf] || null })) };
  },

  async 'admin-atualizar'({ body }) {
    const { ref, c } = await carregar(body.id);
    const m = {}; const h = [];
    if (body.identidade) {
      const st = body.identidade.status;
      if (!['aprovada', 'reprovada', 'reenviar'].includes(st)) throw erro(400, 'Situação de identidade inválida.');
      const obs = String(body.identidade.obs || '').slice(0, 500);
      if (st === 'reenviar') {
        if (!obs) throw erro(400, 'Diga ao cliente o que corrigir nas fotos.');
        for (const t of TIPOS_FOTO) await db.collection('crediario_fotos').doc(`${body.id}_${t}`).delete().catch(() => {});
        m.identidade = { ...c.identidade, status: 'reenviar', motivo: obs, codigo: novoCodigo(), em: agora() };
        h.push(`Identidade: pedidas novas fotos (${obs})`);
      } else {
        m.identidade = { ...c.identidade, status: st, obs, em: agora(), metodo: 'fotos conferidas pela loja' };
        h.push(`Identidade: ${st}`);
        await marcarFotosParaApagar(body.id);
      }
    }
    if (body.credito) {
      const restricoes = body.credito.restricoes;
      if (!['nao', 'sim'].includes(restricoes)) throw erro(400, 'Informe se há restrições.');
      m.credito = { score: body.credito.score === '' || body.credito.score == null ? null : parseInt(body.credito.score), restricoes, fonte: String(body.credito.fonte || 'Serasa').slice(0, 60), obs: String(body.credito.obs || '').slice(0, 500), consultadoEm: agora() };
      h.push(`Crédito: score ${m.credito.score ?? '—'}, restrições ${restricoes}`);
    }
    if (typeof body.obs === 'string') m.obsInterna = body.obs.slice(0, 2000);
    if (h.length) m.historico = [...(c.historico || []), ...h.map(o => ({ em: agora(), o }))];
    await ref.update(m);
    if (agenteAtivo() && m.identidade && m.identidade.status === 'aprovada' && c.status === 'Em análise') emSegundoPlano(aprovarCredito(body.id));
    if (m.identidade && m.identidade.status === 'reenviar') {
      await avisarCliente(c, { titulo: 'Precisamos de novas fotos', texto: `Para continuar o EloraCred ${c.codigo}, envie as fotos de novo.\n\nO que corrigir: ${m.identidade.motivo}`, botao: 'Enviar novas fotos', tag: `crd-${body.id}` });
    } else if (m.identidade && m.identidade.status === 'aprovada') {
      await avisarCliente(c, { titulo: 'Fotos aprovadas', texto: `Suas fotos do EloraCred ${c.codigo} foram aprovadas. Agora estamos analisando o crédito e avisamos você assim que terminar.`, tag: `crd-${body.id}` });
    } else if (m.identidade && m.identidade.status === 'reprovada') {
      await avisarCliente(c, { titulo: 'Não confirmamos sua identidade', texto: `Não conseguimos confirmar sua identidade pelas fotos do EloraCred ${c.codigo}. Fale com a gente pelo WhatsApp para resolver.`, tag: `crd-${body.id}` });
    }
    return { ok: true };
  },

  async 'admin-decidir'({ body }) {
    const { ref, c } = await carregar(body.id);
    if (c.status !== 'Em análise') throw erro(409, 'Só dá para decidir crediários em análise.');
    if (body.decisao === 'aprovar') {
      if (!c.identidade || c.identidade.status !== 'aprovada') throw erro(400, 'Confirme a identidade antes de aprovar.');
      const rec = c.recorrente && c.recorrente.quitados > 0 && !c.recorrente.teveAtraso;
      if (!c.credito && !rec) throw erro(400, 'Registre o resultado da consulta de crédito antes de aprovar.');
      let n = c.valores.nParcelas;
      if (body.nParcelas) {
        const cfg = await lerConfigCrediario();
        n = parseInt(body.nParcelas);
        if (!(n >= 1 && n <= maxParcelasPara(c.valores.totalAVista ?? c.valores.total, cfg))) throw erro(400, 'Número de parcelas inválido.');
      }
      // A entrada já foi paga; só o saldo é redividido
      const restante = arred(c.valores.total - c.valores.entrada);
      const base = Math.floor((restante / n) * 100) / 100;
      const parcelas = Array.from({ length: n }, (_, i) => ({ n: i + 1, valor: i < n - 1 ? base : arred(restante - base * (n - 1)), vencimento: null, status: 'aberta' }));
      const venc = gerarVencimentos(n);
      parcelas.forEach((p, i) => { p.vencimento = venc[i]; });
      await ref.update({ status: 'Aprovado', aprovadoEm: agora(), parcelas, 'valores.nParcelas': n, historico: [...(c.historico || []), { em: agora(), o: `Aprovado (${n}x)` }] });
      const aviso = await avisarCliente(c, { titulo: 'EloraCred aprovado!', texto: `Boa notícia: o EloraCred ${c.codigo} foi aprovado em ${n}x de ${brl(parcelas[0].valor)}.\n\nPara o perfume ir para separação, escolha a data da 1ª parcela e assine o contrato em Minha Conta.`, botao: 'Assinar o contrato', tag: `crd-${body.id}` });
      return { ok: true, aviso };
    }
    if (body.decisao === 'recusar') {
      await ref.update({ status: 'Recusado', recusa: { em: agora(), motivoInterno: String(body.motivo || '').slice(0, 500) }, historico: [...(c.historico || []), { em: agora(), o: 'Recusado' }] });
      const aviso = await avisarCliente(c, { titulo: 'Resposta do seu EloraCred', texto: `Não conseguimos aprovar o EloraCred ${c.codigo} desta vez. Sua entrada de ${brl(c.valores.entrada)} está guardada: você pode terminar a compra no cartão ou PIX com a entrada abatida, ou receber a entrada de volta.`, botao: 'Escolher como seguir', tag: `crd-${body.id}` });
      return { ok: true, aviso };
    }
    throw erro(400, 'Decisão inválida.');
  },

  async 'admin-parcela'({ body }) {
    const { ref, c } = await carregar(body.id);
    const n = parseInt(body.n);
    const idx = (c.parcelas || []).findIndex(p => p.n === n);
    if (idx < 0) throw erro(404, 'Parcela não encontrada.');
    const p = { ...c.parcelas[idx] };
    let o;
    if (body.op === 'paga-manual') {
      if (p.status === 'paga') throw erro(409, 'Parcela já está paga.');
      const atraso = p.vencimento ? diasAtraso(p.vencimento) : 0;
      Object.assign(p, { status: 'paga', pagaEm: agora(), valorPago: Number(body.valor) || p.valor, manual: true, pagaComAtraso: atraso > 0 });
      o = `${n}ª parcela marcada como paga (manual)`;
    } else if (body.op === 'negativada') {
      Object.assign(p, { negativacao: { ...(p.negativacao || {}), enviadoEm: agora() } });
      o = `${n}ª parcela enviada para negativação`;
    } else if (body.op === 'baixa') {
      Object.assign(p, { negativacao: { ...(p.negativacao || {}), baixaEm: agora() } });
      o = `Baixa da negativação da ${n}ª parcela`;
    } else throw erro(400, 'Operação inválida.');
    const parcelas = c.parcelas.map((x, i) => i === idx ? p : x);
    const quitado = parcelas.every(x => x.status === 'paga');
    await ref.update({ parcelas, ...(quitado && c.status === 'Ativo' ? { status: 'Quitado', quitadoEm: agora() } : {}), historico: [...(c.historico || []), { em: agora(), o }] });
    return { ok: true, quitado };
  },

  async 'admin-reembolso'({ body }) {
    const { ref, c } = await carregar(body.id);
    if (!['Recusado', 'Em análise', 'Aprovado'].includes(c.status)) throw erro(409, 'Este crediário não está aguardando devolução.');
    await marcarFotosParaApagar(body.id);
    await ref.update({ status: 'Cancelado', 'recusa.reembolsoFeito': true, 'recusa.reembolsoEm': agora(), historico: [...(c.historico || []), { em: agora(), o: 'Entrada devolvida ao cliente' }] });
    await db.collection('pedidos').doc(c.pedidoId).update({ status: 'Cancelado', canceladoEm: agora(), motivoCancelamento: 'Crediário: entrada devolvida' }).catch(() => {});
    return { ok: true };
  },

  async 'admin-cancelar'({ body }) {
    const { ref, c } = await carregar(body.id);
    if (['Ativo', 'Quitado', 'Cancelado'].includes(c.status)) throw erro(409, 'Este crediário não pode ser cancelado por aqui.');
    await marcarFotosParaApagar(body.id);
    await ref.update({ status: 'Cancelado', canceladoEm: agora(), motivoCancelamento: String(body.motivo || '').slice(0, 300), historico: [...(c.historico || []), { em: agora(), o: `Cancelado pela loja${body.motivo ? ': ' + body.motivo : ''}` }] });
    await db.collection('pedidos').doc(c.pedidoId).update({ status: 'Cancelado', canceladoEm: agora(), motivoCancelamento: 'Crediário cancelado pela loja' }).catch(() => {});
    return { ok: true, avisoEntrada: !!(c.entrada && c.entrada.pago) };
  }
};
