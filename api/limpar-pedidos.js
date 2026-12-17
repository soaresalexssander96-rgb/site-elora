// Cancela pedidos que ficaram mais de 24h em "Aguardando Pagamento".
// Roda sozinho 1x por dia (agendado no vercel.json). Se o cliente pagar depois, o webhook marca como Pago normalmente.
import { db } from './_firebaseAdmin.js';
import { diasAtraso } from './_crediario.js';
import { notificarTexto } from './_notificar.js';
import { avisarCliente } from './_avisoCliente.js';

export default async function handler(req, res) {
  const segredo = process.env.CRON_SECRET;
  const auth = req.headers.authorization || '';
  const ua = String(req.headers['user-agent'] || '');
  const autorizado = segredo ? auth === `Bearer ${segredo}` : ua.startsWith('vercel-cron');
  if (!autorizado) return res.status(401).json({ erro: 'não autorizado' });

  try {
    const limite = Date.now() - 24 * 60 * 60 * 1000;
    const snap = await db.collection('pedidos').where('status', '==', 'Aguardando Pagamento').get();
    let cancelados = 0;
    for (const d of snap.docs) {
      const criado = new Date(d.data().dataCriacao || 0).getTime();
      if (criado && criado < limite) {
        await d.ref.update({ status: 'Cancelado', canceladoEm: new Date().toISOString(), motivoCancelamento: 'Pagamento não concluído em 24h' });
        cancelados++;
      }
    }
    // Crediário: cancela quem não pagou a entrada em 24h e avisa a loja das parcelas vencendo/atrasadas
    let crediariosCancelados = 0;
    const lembretes = [];
    const crs = await db.collection('crediarios').where('status', 'in', ['Aguardando fotos', 'Aguardando entrada', 'Ativo']).get();
    for (const d of crs.docs) {
      const c = d.data();
      if (c.status === 'Aguardando fotos' || c.status === 'Aguardando entrada') {
        const criado = new Date(c.criadoEm || 0).getTime();
        if (criado && criado < limite) {
          await d.ref.update({ status: 'Cancelado', canceladoEm: new Date().toISOString(), motivoCancelamento: c.status === 'Aguardando fotos' ? 'Fotos não enviadas em 24h' : 'Entrada não paga em 24h' });
          // Quem desistiu antes de pagar não tem as fotos guardadas
          for (const t of ['frente', 'verso', 'selfie']) await db.collection('crediario_fotos').doc(`${d.id}_${t}`).delete().catch(() => {});
          crediariosCancelados++;
        }
        continue;
      }
      for (const p of c.parcelas || []) {
        if (p.status === 'paga' || !p.vencimento) continue;
        const dias = diasAtraso(p.vencimento);
        const faltam = Math.round((new Date(`${p.vencimento}T00:00:00Z`) - Date.now() + 3 * 3600 * 1000) / 86400000);
        const data = p.vencimento.split('-').reverse().join('/');
        const valor = `R$ ${Number(p.valor).toFixed(2).replace('.', ',')}`;
        if (dias > 0) lembretes.push(`🔴 ${c.codigo} · ${c.cliente.nome} · ${p.n}ª parcela ${dias} dia(s) em atraso`);
        else if (faltam >= 0 && faltam <= 2) lembretes.push(`🟡 ${c.codigo} · ${c.cliente.nome} · ${p.n}ª parcela vence em ${data}`);
        // Lembretes para o cliente: 3 dias antes, no dia, e com 1, 5 e 15 dias de atraso
        let aviso = null;
        if (faltam === 3) aviso = { titulo: 'Sua parcela vence em 3 dias', texto: `A ${p.n}ª parcela do EloraCred ${c.codigo} (${valor}) vence em ${data}. Pague pelo site em poucos segundos.` };
        else if (faltam === 0 && dias === 0) aviso = { titulo: 'Sua parcela vence hoje', texto: `A ${p.n}ª parcela do EloraCred ${c.codigo} (${valor}) vence hoje, ${data}. Pague pelo site para não gerar multa.` };
        else if ([1, 5, 15].includes(dias)) aviso = { titulo: 'Parcela em atraso', texto: `A ${p.n}ª parcela do EloraCred ${c.codigo} venceu em ${data} e está com ${dias} dia(s) de atraso. Regularize pelo site para evitar a inclusão nos cadastros de proteção ao crédito.` };
        if (aviso) await avisarCliente(c, { ...aviso, botao: 'Pagar parcela', tag: `parc-${d.id}-${p.n}` });
        break; // só a próxima parcela em aberto
      }
    }

    // Apaga fotos de documento/selfie 90 dias depois da análise (LGPD: guardar só o necessário)
    let fotosApagadas = 0;
    const velhas = await db.collection('crediario_fotos').where('apagarApos', '<', new Date().toISOString()).get();
    for (const d of velhas.docs) { await d.ref.delete(); fotosApagadas++; }

    // ===== Resumo do dia para a dona da loja (com o "vigia": o que está parado) =====
    const resumo = await montarResumo(lembretes);
    await notificarTexto(resumo.texto, resumo.assunto);

    return res.status(200).json({ ok: true, cancelados, crediariosCancelados, lembretes: lembretes.length, fotosApagadas });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ erro: 'falha ao limpar pedidos' });
  }
}

const brl = (v) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const diaBR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);

export async function montarResumo(lembretes = []) {
  const agoraMs = Date.now();
  const hoje = diaBR(agoraMs);
  const ontem = diaBR(agoraMs - 86400000);
  const pagos = await db.collection('pedidos').where('status', 'in', ['Pago', 'Em separação', 'Enviado', 'Entregue']).get();
  let vendasOntem = 0, valorOntem = 0;
  const paraEnviar = [];
  for (const d of pagos.docs) {
    const p = d.data();
    const pagoEm = p.pagamento && p.pagamento.pagoEm;
    if (pagoEm && diaBR(pagoEm) === ontem) { vendasOntem++; valorOntem += Number(p.valorTotal) || 0; }
    if (['Pago', 'Em separação'].includes(p.status)) {
      const dias = pagoEm ? Math.floor((agoraMs - new Date(pagoEm).getTime()) / 86400000) : 0;
      paraEnviar.push({ nsu: p.order_nsu, nome: (p.cliente && p.cliente.nome) || '', dias });
    }
  }
  const crs = await db.collection('crediarios').where('status', 'in', ['Aguardando entrada', 'Em análise', 'Aprovado', 'Recusado']).get();
  const analisar = [], semContrato = [], devolver = [];
  let aguardandoEntrada = 0;
  for (const d of crs.docs) {
    const c = d.data();
    if (c.status === 'Aguardando entrada') aguardandoEntrada++;
    if (c.status === 'Em análise') analisar.push(`${c.codigo} · ${c.cliente.nome}${c.agente && c.agente.motivos && c.agente.motivos.length ? ` (${c.agente.motivos[0]})` : ''}`);
    if (c.status === 'Aprovado') {
      const h = Math.floor((agoraMs - new Date(c.aprovadoEm || c.criadoEm).getTime()) / 3600000);
      semContrato.push(`${c.codigo} · ${c.cliente.nome} · aprovado há ${h >= 24 ? Math.floor(h / 24) + ' dia(s)' : h + 'h'}`);
    }
    if (c.status === 'Recusado' && c.recusa && c.recusa.escolha === 'reembolso' && !c.recusa.reembolsoFeito) devolver.push(`${c.codigo} · ${c.cliente.nome} · ${brl(c.valores.entrada)}`);
  }
  const linhas = [`☀️ *Resumo da Elora — ${hoje.split('-').reverse().join('/')}*`, ''];
  linhas.push(`🛍️ Vendas ontem: ${vendasOntem} (${brl(valorOntem)})`);
  linhas.push(paraEnviar.length ? `📦 Para enviar: ${paraEnviar.length}${paraEnviar.some(p => p.dias >= 2) ? ` — ⚠️ ${paraEnviar.filter(p => p.dias >= 2).length} pago(s) há 2+ dias` : ''}` : '📦 Nada para enviar');
  paraEnviar.filter(p => p.dias >= 2).slice(0, 5).forEach(p => linhas.push(`   • ${p.nsu} · ${p.nome} · ${p.dias} dias`));
  if (analisar.length) { linhas.push(`🔎 EloraCred para analisar: ${analisar.length}`); analisar.slice(0, 5).forEach(x => linhas.push(`   • ${x}`)); }
  if (semContrato.length) { linhas.push(`✍️ Aprovados sem contrato assinado: ${semContrato.length}`); semContrato.slice(0, 5).forEach(x => linhas.push(`   • ${x}`)); }
  if (aguardandoEntrada) linhas.push(`⏳ Aguardando o PIX da entrada: ${aguardandoEntrada}`);
  if (devolver.length) { linhas.push(`💸 Devolver entrada: ${devolver.length}`); devolver.forEach(x => linhas.push(`   • ${x}`)); }
  if (lembretes.length) { linhas.push(`📅 Parcelas vencendo ou atrasadas: ${lembretes.length}`); lembretes.slice(0, 10).forEach(x => linhas.push(`   ${x}`)); }
  if (linhas.length <= 4 && !analisar.length) linhas.push('', 'Tudo em dia. ✨');
  linhas.push('', 'Painel: https://eloraparfums.vercel.app/?painel=1');
  return { texto: linhas.join('\n'), assunto: `Resumo da Elora — ${hoje.split('-').reverse().join('/')}` };
}
