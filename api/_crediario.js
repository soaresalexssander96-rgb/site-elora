// Regras do EloraCred (venda a prazo da própria loja).
// Os dados ficam na coleção "crediarios", acessada só pelo servidor (Admin SDK).
import crypto from 'node:crypto';
import { db } from './_firebaseAdmin.js';

export const arred = (v) => Math.round((Number(v) || 0) * 100) / 100;
export const brl = (v) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Mesma lista do site. Pode ser trocada pela variável ADMIN_UIDS (separada por vírgula).
const ADMINS = (process.env.ADMIN_UIDS || 'VDHlilV28AZEcyhCHvw76IR4PmQ2').split(',').map(s => s.trim()).filter(Boolean);
export const ehAdmin = (uid) => ADMINS.includes(uid);

export const PADRAO = { ativo: false, entradaPct: 30, maxParcelas: 6, valorMinimo: 100, vendedor: 'Elora Parfums', limitePadrao: 300, maxAbertos: 3, acrescimoPct: 0, faixaValor: 300, parcelasAbaixo: 3 };

export async function lerConfigCrediario() {
  try {
    const s = await db.collection('config').doc('loja').get();
    const c = (s.exists && s.data().crediario) || {};
    return {
      ativo: c.ativo === true,
      entradaPct: Math.min(90, Math.max(10, Number(c.entradaPct ?? PADRAO.entradaPct) || PADRAO.entradaPct)),
      maxParcelas: Math.min(12, Math.max(1, parseInt(c.maxParcelas ?? PADRAO.maxParcelas) || PADRAO.maxParcelas)),
      acrescimoPct: Math.min(50, Math.max(0, Number(c.acrescimoPct ?? PADRAO.acrescimoPct) || 0)),
      valorMinimo: Math.max(0, Number(c.valorMinimo ?? PADRAO.valorMinimo) || 0),
      vendedor: String(c.vendedor || PADRAO.vendedor).slice(0, 200),
      limitePadrao: Math.max(0, Number(c.limitePadrao ?? PADRAO.limitePadrao) || 0),
      maxAbertos: Math.min(10, Math.max(1, parseInt(c.maxAbertos ?? PADRAO.maxAbertos) || PADRAO.maxAbertos)),
      faixaValor: Math.max(0, Number(c.faixaValor ?? PADRAO.faixaValor) || 0),
      parcelasAbaixo: Math.min(12, Math.max(1, parseInt(c.parcelasAbaixo ?? PADRAO.parcelasAbaixo) || PADRAO.parcelasAbaixo))
    };
  } catch (e) { return { ...PADRAO }; }
}

export function cpfValido(cpfBruto) {
  const c = String(cpfBruto || '').replace(/\D/g, '');
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dig = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dig(9) === Number(c[9]) && dig(10) === Number(c[10]);
}

export function idade(nascimentoISO) {
  const n = new Date(`${nascimentoISO}T12:00:00-03:00`);
  if (isNaN(n)) return null;
  const h = new Date();
  let a = h.getFullYear() - n.getFullYear();
  if (h.getMonth() < n.getMonth() || (h.getMonth() === n.getMonth() && h.getDate() < n.getDate())) a--;
  return a;
}

// Máximo de parcelas pelo valor da compra: abaixo da faixa (ex.: R$ 300) até parcelasAbaixo (ex.: 3x); a partir dela, até maxParcelas (ex.: 6x).
export function maxParcelasPara(valorAVista, cfg) {
  const max = cfg.maxParcelas;
  return valorAVista < (cfg.faixaValor || 0) ? Math.min(max, cfg.parcelasAbaixo || max) : max;
}

// Entrada e parcelas. Centavos que sobram vão para a última parcela.
// Preço a prazo do EloraCred: preço à vista + acréscimo (%), e a entrada é calculada sobre o TOTAL A PRAZO.
// Se o saldo passar do limite disponível, a entrada sobe para cobrir a diferença (entradaAjustada).
export function calcularPlano(totalAVista, entradaPct, n, acrescimoPct = 0, disponivel = Infinity) {
  const dividir = (restante) => { const base = Math.floor((restante / n) * 100) / 100; return Array.from({ length: n }, (_, i) => i < n - 1 ? base : arred(restante - base * (n - 1))); };
  const total0 = arred(totalAVista * (1 + (Number(acrescimoPct) || 0) / 100));
  const entradaMinima = arred(total0 * entradaPct / 100);
  const restante0 = arred(total0 - entradaMinima);
  const valores0 = dividir(restante0);
  const base = { totalAVista: arred(totalAVista), entradaMinima };
  if (!Number.isFinite(disponivel) || restante0 <= disponivel + 0.009) {
    return { ...base, total: total0, acrescimo: arred(total0 - totalAVista), entrada: entradaMinima, entradaAjustada: false, restante: restante0, valores: valores0 };
  }
  // Saldo passa do limite: o saldo vira o limite disponível e a entrada cobre o resto,
  // mantendo a MESMA taxa ao mês do plano normal (o acréscimo só incide sobre o que é parcelado).
  const r = taxaMensal(totalAVista, entradaMinima, valores0);
  const restante = arred(Math.max(0, Math.floor(disponivel * 100) / 100));
  const valores = dividir(restante);
  const principal = valores.reduce((s, v, k) => s + v / Math.pow(1 + r, k + 1), 0);
  const entrada = arred(Math.ceil((totalAVista - principal) * 100) / 100);
  const total = arred(entrada + restante);
  return { ...base, total, acrescimo: arred(total - totalAVista), entrada, entradaAjustada: true, restante, valores };
}
function taxaMensal(totalAVista, entrada, parcelas) {
  const financiado = totalAVista - entrada;
  const soma = parcelas.reduce((s, v) => s + v, 0);
  if (!(financiado > 0) || soma <= financiado + 0.005) return 0;
  const vp = (i) => parcelas.reduce((s, v, k) => s + v / Math.pow(1 + i, k + 1), 0);
  let lo = 0, hi = 1;
  for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (vp(m) > financiado) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
// Taxa mensal equivalente ao acréscimo (para informar o custo ao cliente, como pede o CDC, art. 52)
export function taxaEquivalente(totalAVista, entrada, parcelas) {
  const mes = taxaMensal(totalAVista, entrada, parcelas);
  return { mes: Math.round(mes * 10000) / 100, ano: Math.round((Math.pow(1 + mes, 12) - 1) * 10000) / 100 };
}

// Vencimentos mensais. O cliente escolhe a data da 1ª parcela (até 30 dias); sem escolha, fica em 30 dias.
// As seguintes caem no mesmo dia dos meses seguintes (ou no último dia, em meses mais curtos).
export const PRAZO_MAX_PRIMEIRA = 30;
const isoBR = (dias = 0) => { const b = new Date(Date.now() - 3 * 3600 * 1000); return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + dias)).toISOString().slice(0, 10); };
export const limitesPrimeiroVencimento = () => ({ min: isoBR(1), max: isoBR(PRAZO_MAX_PRIMEIRA), padrao: isoBR(PRAZO_MAX_PRIMEIRA) });
export function primeiroVencimentoValido(iso) {
  const { min, max } = limitesPrimeiroVencimento();
  return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && !isNaN(new Date(`${iso}T12:00:00Z`)) && iso >= min && iso <= max;
}
export function gerarVencimentos(n, primeiroISO) {
  const p = primeiroVencimentoValido(primeiroISO) ? primeiroISO : limitesPrimeiroVencimento().padrao;
  const [a, m, d] = p.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const ultimoDia = new Date(Date.UTC(a, m - 1 + i + 1, 0)).getUTCDate();
    return new Date(Date.UTC(a, m - 1 + i, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
  });
}

const hojeISO = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
export const diasAtraso = (vencimento) => Math.max(0, Math.floor((new Date(`${hojeISO()}T00:00:00Z`) - new Date(`${vencimento}T00:00:00Z`)) / 86400000));

// Valor a pagar hoje: parcela + multa de 2% + juros de mora de 1% ao mês (pro rata), se atrasada.
export function valorAtualizado(parcela) {
  const atraso = diasAtraso(parcela.vencimento);
  if (!atraso) return { valor: arred(parcela.valor), multa: 0, juros: 0, atraso: 0 };
  const multa = arred(parcela.valor * 0.02);
  const juros = arred(parcela.valor * 0.01 * atraso / 30);
  return { valor: arred(parcela.valor + multa + juros), multa, juros, atraso };
}

// ===== LIMITE PRÉ-APROVADO =====
// O limite é do SALDO A PRAZO em aberto (o que falta pagar), não do valor da compra.
// Conta: crediários em andamento (o saldo inteiro) e ativos (só as parcelas ainda não pagas).
export const STATUS_QUE_USAM_LIMITE = ['Aguardando fotos', 'Aguardando entrada', 'Em análise', 'Aprovado', 'Ativo'];
export function saldoEmAberto(c) {
  if (c.status === 'Ativo') return arred((c.parcelas || []).filter(p => p.status !== 'paga').reduce((s, p) => s + (Number(p.valor) || 0), 0));
  if (STATUS_QUE_USAM_LIMITE.includes(c.status)) return arred(Number(c.valores && c.valores.restante) || 0);
  return 0;
}
// docsDoCpf: crediários do CPF (dados). Limite próprio do cliente fica em limites_credito/{cpf} (só o servidor lê).
export async function calcularLimite(cpf, cfg, docsDoCpf, ignorarId = null) {
  let limite = cfg.limitePadrao;
  try { const s = await db.collection('limites_credito').doc(String(cpf)).get(); if (s.exists && s.data().limite != null) limite = Math.max(0, Number(s.data().limite) || 0); } catch (e) {}
  const abertos = docsDoCpf.filter(x => x.id !== ignorarId && STATUS_QUE_USAM_LIMITE.includes(x.status));
  const usado = arred(abertos.reduce((s, x) => s + saldoEmAberto(x), 0));
  return { limite: arred(limite), usado, disponivel: arred(Math.max(0, limite - usado)), abertos: abertos.length, maxAbertos: cfg.maxAbertos };
}

const fmtData = (iso) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '';

// Texto do contrato. O hash SHA-256 dele fica guardado junto com o aceite.
export function textoContrato(c, cfg) {
  const cli = c.cliente || {};
  const end = [cli.rua, cli.numero, cli.complemento, cli.bairro, cli.cidade && `${cli.cidade}/${cli.uf}`, cli.cep && `CEP ${cli.cep}`].filter(Boolean).join(', ');
  const itens = (c.itens || []).map(i => `- ${i.qtd}x ${i.marca ? i.marca + ' ' : ''}${i.nome}: ${brl(i.preco * i.qtd)}`).join('\n');
  const parcelas = (c.parcelas || []).map(p => `- ${p.n}ª parcela: ${brl(p.valor)}, vencimento ${fmtData(p.vencimento)}`).join('\n');
  return [
    `CONTRATO DE COMPRA E VENDA A PRAZO — ELORACRED Nº ${c.codigo}`,
    ``,
    `VENDEDOR: ${cfg.vendedor}.`,
    `COMPRADOR: ${cli.nome}, CPF ${String(cli.cpf || "").replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")}, nascido(a) em ${fmtData(c.cadastro && c.cadastro.nascimento)}, e-mail ${cli.email}, WhatsApp ${cli.telefone}, residente em ${end}.`,
    ``,
    `1. OBJETO. O VENDEDOR vende ao COMPRADOR os produtos abaixo, entregues no endereço acima:`,
    itens,
    `Frete: ${brl(c.valores.frete)}. Descontos: ${brl(c.valores.descontos)}.`,
    ``,
    ...(() => {
      const aVista = c.valores.totalAVista ?? c.valores.total;
      const acr = arred(c.valores.total - aVista);
      const tx = taxaEquivalente(aVista, c.valores.entrada, (c.parcelas || []).map(p => Number(p.valor) || 0));
      const fmtPct = (v) => String(v).replace('.', ',');
      return acr > 0 ? [
        `2. PREÇO. Preço à vista (PIX ou cartão): ${brl(aVista)}. Preço a prazo no EloraCred: ${brl(c.valores.total)} (Lei 13.455/2017). Entrada já paga: ${brl(c.valores.entrada)}. Saldo de ${brl(c.valores.restante)} em ${c.valores.nParcelas} parcela(s) mensal(is):`,
        parcelas,
        `Total a prazo: ${brl(c.valores.total)}. Diferença entre o preço a prazo e o preço à vista: ${brl(acr)}. Custo efetivo total (CET) equivalente: ${fmtPct(tx.mes)}% ao mês e ${fmtPct(tx.ano)}% ao ano.`
      ] : [
        `2. PREÇO. Preço total à vista: ${brl(c.valores.total)}. Entrada já paga: ${brl(c.valores.entrada)}. Saldo de ${brl(c.valores.restante)} em ${c.valores.nParcelas} parcela(s) mensal(is), sem juros:`,
        parcelas,
        `Total a prazo: ${brl(c.valores.total)}. Taxa de juros: 0% ao mês e 0% ao ano. Custo efetivo total (CET): 0%.`
      ];
    })(),
    ``,
    `3. PAGAMENTO. A data de vencimento da 1ª parcela foi escolhida pelo COMPRADOR; as demais vencem no mesmo dia dos meses seguintes. Cada parcela é paga pelo botão disponível em "Minha Conta" no site, até a data de vencimento. O COMPRADOR recebe lembretes por e-mail, notificação e WhatsApp.`,
    ``,
    `4. ATRASO. Parcela paga depois do vencimento terá multa de 2% (dois por cento) sobre o valor da parcela e juros de mora de 1% (um por cento) ao mês, proporcionais aos dias de atraso.`,
    ``,
    (c.valores.totalAVista != null && c.valores.total > c.valores.totalAVista)
      ? `5. QUITAÇÃO ANTECIPADA. O COMPRADOR pode antecipar uma ou todas as parcelas a qualquer momento, sem custo adicional, com redução proporcional do acréscimo do preço a prazo (CDC, art. 52, § 2º), calculada pelo VENDEDOR a pedido do COMPRADOR pelo WhatsApp.`
      : `5. QUITAÇÃO ANTECIPADA. O COMPRADOR pode antecipar uma ou todas as parcelas a qualquer momento, sem nenhum custo adicional.`,
    ``,
    `6. INADIMPLÊNCIA. Havendo parcela vencida e não paga, o VENDEDOR poderá, após aviso prévio ao COMPRADOR, incluir o débito em cadastros de proteção ao crédito (como Serasa e SPC), nos termos do art. 43 do Código de Defesa do Consumidor. Paga a dívida, o registro será retirado em até 5 (cinco) dias úteis.`,
    ``,
    `7. ARREPENDIMENTO E TROCAS. O COMPRADOR pode desistir da compra em até 7 (sete) dias corridos a partir do recebimento (art. 49 do CDC), devolvendo o produto lacrado; nesse caso, a entrada e as parcelas pagas são devolvidas e as parcelas futuras canceladas. Valem também a Política de Trocas e os Termos de Uso do site.`,
    ``,
    `8. DADOS. Os dados do COMPRADOR, inclusive o resultado da consulta de crédito e da confirmação de identidade, são tratados conforme a Política de Privacidade do site, para análise de crédito, prevenção a fraudes e cobrança.`,
    ``,
    `9. ASSINATURA ELETRÔNICA. O COMPRADOR declara ter lido este contrato e o assina eletronicamente em "Minha Conta", desenhando sua assinatura na tela e digitando seu nome completo, ficando registrados a imagem da assinatura, data, hora, IP, navegador e o código de integridade (hash) deste texto, nos termos da MP 2.200-2/2001 (art. 10, § 2º) e da Lei 14.063/2020. A assinatura eletrônica tem a mesma validade de uma assinatura em papel.`,
    ``,
    `Emitido em ${fmtData(new Date(Date.now() - 3 * 3600 * 1000).toISOString())}.`
  ].join('\n');
}

export const hashTexto = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');

// Códigos de pagamento do crediário (o webhook usa o prefixo para saber o que foi pago)
export const nsuEntrada = (id) => `CRD-${id}-E-${Date.now().toString(36)}`;
export const nsuParcela = (id, n) => `CRD-${id}-P${n}-${Date.now().toString(36)}`;
export const nsuRestante = (id) => `CRD-${id}-R-${Date.now().toString(36)}`;
export function lerNsu(nsu) {
  const m = String(nsu || '').match(/^CRD-([A-Za-z0-9]+)-(E|R|P(\d+))-/);
  if (!m) return null;
  return { id: m[1], tipo: m[2][0], n: m[3] ? parseInt(m[3]) : null };
}

// Concretiza a venda do pedido (crediário aprovado e aceito, ou restante pago): baixa estoque,
// conta a venda, soma uso do cupom e marca o pedido como Pago. Faz isso uma vez só.
export async function efetivarVenda(pedidoId, pagamento) {
  const pedidoRef = db.collection('pedidos').doc(String(pedidoId));
  let pedidoFinal = null;
  await db.runTransaction(async (t) => {
    const snap = await t.get(pedidoRef);
    if (!snap.exists) return;
    const pedido = snap.data();
    if (pedido.status === 'Pago' || (pedido.pagamento && pedido.pagamento.efetivado)) return;
    const itens = pedido.itens || [];
    const refs = itens.map(i => db.collection('perfumes').doc(String(i.id)));
    const perfumes = refs.length ? await t.getAll(...refs) : [];
    const cupomRef = pedido.cupom ? db.collection('cupons').doc(String(pedido.cupom)) : null;
    const cupomSnap = cupomRef ? await t.get(cupomRef) : null;
    perfumes.forEach((p, i) => {
      if (!p.exists) return;
      const d = p.data();
      const qtd = parseInt(itens[i].qtd) || 1;
      const m = { vendidos: (parseInt(d.vendidos) || 0) + qtd };
      if (d.estoque !== undefined && d.estoque !== null && d.estoque !== '') m.estoque = Math.max(0, (parseInt(d.estoque) || 0) - qtd);
      t.update(p.ref, m);
    });
    if (cupomSnap && cupomSnap.exists) t.update(cupomRef, { usos: (parseInt(cupomSnap.data().usos) || 0) + 1 });
    const pag = { ...pagamento, efetivado: true, pagoEm: new Date().toISOString() };
    t.update(pedidoRef, { status: 'Pago', pagamento: pag });
    pedidoFinal = { ...pedido, pagamento: pag };
  });
  return pedidoFinal;
}

// O que o cliente pode ver do próprio crediário (sem anotações internas da loja)
export function paraCliente(id, c) {
  const aguardandoEntrada = c.status === 'Aguardando entrada';
  return {
    id, codigo: c.codigo, status: c.status, criadoEm: c.criadoEm, pedidoNsu: c.pedidoNsu,
    itens: c.itens, valores: c.valores, parcelas: (c.parcelas || []).map(p => ({ n: p.n, valor: p.valor, vencimento: p.vencimento, status: p.status, pagaEm: p.pagaEm, valorPago: p.valorPago, atualizado: p.status === 'paga' || !p.vencimento ? null : valorAtualizado(p) })),
    linkEntrada: aguardandoEntrada ? (c.entrada && c.entrada.link) : null,
    entradaNsu: aguardandoEntrada ? (c.entrada && c.entrada.order_nsu) : null,
    entradaPix: aguardandoEntrada && !!(c.entrada && c.entrada.asaasId),
    identidade: { status: (c.identidade && c.identidade.status) || 'pendente', motivo: (c.identidade && c.identidade.motivo) || null, documento: (c.identidade && c.identidade.documento) || null },
    contratoAceitoEm: c.contrato && c.contrato.aceitoEm,
    aprovadoEm: c.aprovadoEm || null,
    recusa: c.recusa ? { escolha: c.recusa.escolha || null, linkRestante: c.recusa.linkRestante || null, reembolsoFeito: !!c.recusa.reembolsoFeito } : null
  };
}

// ===== Pagamentos do crediário confirmados pelo webhook da InfinitePay =====
export async function registrarPagamentoCrediario(info, { order_nsu, transaction_nsu, conf, body, pixDesconto }) {
  const { notificarTexto, notificarVenda } = await import('./_notificar.js');
  const ref = db.collection('crediarios').doc(info.id);
  const pagoCents = Number(conf.paid_amount || conf.amount || body.paid_amount || 0);
  const fator = 1 - Math.max(0, Math.min(Number(pixDesconto) || 0, 50)) / 100;
  const dadosPag = {
    transaction_nsu, metodo: conf.capture_method || body.capture_method || '',
    parcelasCartao: conf.installments || body.installments || 1,
    valorPago: pagoCents / 100, comprovante: body.receipt_url || '', pagoEm: new Date().toISOString()
  };
  let resultado = 'ignorado', c = null, extra = {};
  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) { resultado = 'crediário não encontrado'; return; }
    c = snap.data();
    const hist = [...(c.historico || [])];
    if (info.tipo === 'E') {
      if (c.entrada && c.entrada.pago) { resultado = 'já processado'; return; }
      const esperado = Math.round((c.valores.entrada || 0) * 100);
      const entrada = { ...c.entrada, ...dadosPag, pago: true, valorAbaixo: esperado > 0 && pagoCents < Math.floor(esperado * fator) - 1 };
      hist.push({ em: dadosPag.pagoEm, o: `Entrada paga (${brl(dadosPag.valorPago)})` });
      // O Firestore exige todas as leituras antes de qualquer escrita na transação
      const pedRef = db.collection('pedidos').doc(c.pedidoId);
      const ped = await t.get(pedRef);
      t.update(ref, { entrada, status: 'Em análise', historico: hist });
      if (ped.exists && ['Aguardando Pagamento', 'Cancelado'].includes(ped.data().status)) t.update(pedRef, { status: 'Crediário em análise' });
      resultado = 'entrada';
    } else if (info.tipo === 'P') {
      const idx = (c.parcelas || []).findIndex(p => p.n === info.n);
      if (idx < 0) { resultado = 'parcela não encontrada'; return; }
      const p = c.parcelas[idx];
      if (p.status === 'paga') { resultado = 'já processado'; return; }
      const atraso = p.vencimento ? diasAtraso(p.vencimento) : 0;
      const nova = { ...p, ...dadosPag, status: 'paga', pagaEm: dadosPag.pagoEm, pagaComAtraso: atraso > 0 };
      const parcelas = c.parcelas.map((x, i) => i === idx ? nova : x);
      const quitado = parcelas.every(x => x.status === 'paga');
      hist.push({ em: dadosPag.pagoEm, o: `${p.n}ª parcela paga (${brl(dadosPag.valorPago)})` });
      t.update(ref, { parcelas, historico: hist, ...(quitado ? { status: 'Quitado', quitadoEm: dadosPag.pagoEm } : {}) });
      extra = { n: p.n, quitado, negativada: !!(p.negativacao && p.negativacao.enviadoEm && !p.negativacao.baixaEm) };
      resultado = 'parcela';
    } else if (info.tipo === 'R') {
      if (c.recusa && c.recusa.restantePago) { resultado = 'já processado'; return; }
      hist.push({ em: dadosPag.pagoEm, o: `Restante pago (${brl(dadosPag.valorPago)})` });
      t.update(ref, { status: 'Convertido', 'recusa.restantePago': dadosPag, historico: hist });
      resultado = 'restante';
    }
  });

  if (resultado === 'entrada') {
    const { avisarCliente } = await import('./_avisoCliente.js');
    await avisarCliente(c, { titulo: 'Entrada recebida', texto: `Recebemos a entrada de ${brl(dadosPag.valorPago)} do EloraCred ${c.codigo}. Agora conferimos suas fotos e analisamos o crédito. Avisamos você assim que tivermos a resposta.`, tag: `crd-${info.id}` });
    const comFotos = c.identidade && c.identidade.status === 'enviada';
    const ag = await import('./_agente.js');
    if (ag.agenteAtivo() && comFotos) {
      await ag.emSegundoPlano(ag.rodarAgente(info.id));
      return resultado;
    }
    await notificarTexto(`🧾 *Crediário ${c.codigo} para analisar*\nEntrada paga: ${brl(dadosPag.valorPago)}\nCliente: ${c.cliente.nome}\nWhatsApp: ${c.cliente.telefone}\n\n${comFotos ? '📸 Fotos do documento já enviadas: confira no painel → Crediário (prometemos resposta em até 10 minutos). Depois, consulte o CPF.' : 'Aguardando o cliente enviar as fotos do documento e a selfie.'}`, `Crediário ${c.codigo} para analisar`);
  } else if (resultado === 'parcela') {
    const { avisarCliente } = await import('./_avisoCliente.js');
    await avisarCliente(c, { titulo: extra.quitado ? 'EloraCred quitado!' : 'Parcela paga', texto: extra.quitado ? `Recebemos a última parcela do EloraCred ${c.codigo}. Obrigado! Na próxima compra a aprovação é mais rápida.` : `Recebemos o pagamento da ${extra.n}ª parcela (${brl(dadosPag.valorPago)}) do EloraCred ${c.codigo}. Obrigado!`, tag: `crd-${info.id}` });
    const aviso = extra.negativada ? `\n\n⚠️ Esta parcela estava NEGATIVADA. Dê baixa no Serasa em até 5 dias úteis e marque no painel.` : '';
    await notificarTexto(`✅ *Parcela paga* — EloraCred ${c.codigo}\n${extra.n}ª parcela: ${brl(dadosPag.valorPago)}\nCliente: ${c.cliente.nome}${extra.quitado ? '\n🎉 Crediário quitado!' : ''}${aviso}`, `Parcela paga ${c.codigo}`);
  } else if (resultado === 'restante') {
    const aVista = c.valores.totalAVista ?? c.valores.total;
    const ped = await efetivarVenda(c.pedidoId, { metodo: 'entrada + restante', crediarioId: info.id, valorPago: aVista });
    if (ped) await notificarVenda(ped, { metodo: 'Entrada + restante', parcelas: dadosPag.parcelasCartao, valorPago: aVista }).catch(() => {});
  }
  return resultado;
}
