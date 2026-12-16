// Cancela pedidos que ficaram mais de 24h em "Aguardando Pagamento".
// Roda sozinho 1x por dia (agendado no vercel.json). Se o cliente pagar depois, o webhook marca como Pago normalmente.
import { db } from './_firebaseAdmin.js';
import { diasAtraso } from './_crediario.js';
import { notificarTexto } from './_notificar.js';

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
        if (dias > 0) lembretes.push(`🔴 ${c.codigo} · ${c.cliente.nome} · ${p.n}ª parcela ${dias} dia(s) em atraso`);
        else if (faltam >= 0 && faltam <= 2) lembretes.push(`🟡 ${c.codigo} · ${c.cliente.nome} · ${p.n}ª parcela vence em ${p.vencimento.split('-').reverse().join('/')}`);
      }
    }
    if (lembretes.length) await notificarTexto(`📅 *Crediário hoje*\n${lembretes.slice(0, 25).join('\n')}\n\nCobre pelo painel → Crediário (botão WhatsApp).`, 'Crediário: parcelas de hoje');

    // Apaga fotos de documento/selfie 90 dias depois da análise (LGPD: guardar só o necessário)
    let fotosApagadas = 0;
    const velhas = await db.collection('crediario_fotos').where('apagarApos', '<', new Date().toISOString()).get();
    for (const d of velhas.docs) { await d.ref.delete(); fotosApagadas++; }

    return res.status(200).json({ ok: true, cancelados, crediariosCancelados, lembretes: lembretes.length, fotosApagadas });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ erro: 'falha ao limpar pedidos' });
  }
}
