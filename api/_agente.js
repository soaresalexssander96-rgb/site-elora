// ===== Agente do EloraCred =====
// 1) Lê as 3 fotos com a IA da Anthropic (precisa de ANTHROPIC_API_KEY na Vercel; sem ela, tudo segue manual).
// 2) Confere no código: nome, CPF e nascimento do documento x cadastro, sinais de fraude.
// 3) Tudo certo → aprova a identidade. Qualquer dúvida → deixa o parecer e chama a dona da loja.
// 4) Identidade aprovada + entrada paga + dentro do limite pré-aprovado → aprova o crédito.
// Nunca reprova sozinho: o que não passa vai para análise humana.
import { db } from './_firebaseAdmin.js';
import { arred, brl, gerarVencimentos, lerConfigCrediario, calcularLimite, cpfValido, idade } from './_crediario.js';

const MODELO = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
export const agenteAtivo = () => !!process.env.ANTHROPIC_API_KEY;
const agora = () => new Date().toISOString();
const TIPOS_FOTO = ['frente', 'verso', 'selfie'];

// Roda depois de responder ao cliente (Vercel waitUntil); fora da Vercel, só roda.
export async function emSegundoPlano(promessa) {
  const p = Promise.resolve(promessa).catch(e => console.error('agente', e));
  try { const { waitUntil } = await import('@vercel/functions'); waitUntil(p); }
  catch (e) { /* fora da Vercel */ }
  return p;
}

const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const PREPOSICOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
// Nome do documento x cadastro: todas as palavras do cadastro (sem "de/da/dos") precisam estar no documento, e vice-versa em pelo menos 80%
export function nomesConferem(doc, cad) {
  const a = normalizar(doc).split(' ').filter(w => w && !PREPOSICOES.has(w));
  const b = normalizar(cad).split(' ').filter(w => w && !PREPOSICOES.has(w));
  if (a.length < 2 || b.length < 2) return false;
  const emA = b.filter(w => a.includes(w)).length / b.length;
  const emB = a.filter(w => b.includes(w)).length / a.length;
  return emA === 1 && emB >= 0.8;
}
// Datas do documento podem vir como DD/MM/AAAA
function paraISO(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{2})[\/.-](\d{2})[\/.-](\d{4})$/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return s;
  return null;
}

const PROMPT = `Você confere documentos de identidade para uma loja brasileira que vende a prazo. Analise as 3 imagens:
IMAGEM 1 = frente do documento, IMAGEM 2 = verso do documento, IMAGEM 3 = selfie da pessoa segurando o documento.
O cliente disse que o documento é: {DOC}.
Responda SOMENTE com um JSON válido, sem texto fora dele, com estes campos:
{
 "tipo_documento": "RG" | "CIN" | "CNH" | "outro" | "ilegivel",
 "frente_legivel": true/false,
 "verso_legivel": true/false,
 "nome": "nome completo como escrito no documento, ou null",
 "cpf": "CPF só com números, ou null se não aparece",
 "data_nascimento": "DD/MM/AAAA ou null",
 "validade": "DD/MM/AAAA ou null (CNH tem validade)",
 "foto_de_tela_ou_copia": true/false (sinais de foto de outra tela, monitor, moiré, impressão ou xerox),
 "sinais_de_adulteracao": true/false (texto ou foto colados, fontes diferentes, recortes),
 "documento_cortado": true/false,
 "selfie_tem_pessoa_real_segurando_documento": true/false,
 "documento_da_selfie_parece_o_mesmo_da_frente": true/false,
 "rosto": "compativel" | "incompativel" | "indeterminado" (compare o rosto da selfie com a foto impressa no documento; use "indeterminado" se não for possível avaliar com segurança),
 "observacoes": "frase curta em português com o que chamou atenção"
}`;

async function lerFotos(id) {
  const fotos = {};
  for (const t of TIPOS_FOTO) {
    const f = await db.collection('crediario_fotos').doc(`${id}_${t}`).get();
    if (!f.exists) return null;
    fotos[t] = f.data().foto;
  }
  return fotos;
}

async function perguntarIA(fotos, documento) {
  const img = (url) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: String(url).replace(/^data:image\/jpeg;base64,/, '') } });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODELO(), max_tokens: 800,
      messages: [{ role: 'user', content: [
        { type: 'text', text: 'IMAGEM 1 (frente):' }, img(fotos.frente),
        { type: 'text', text: 'IMAGEM 2 (verso):' }, img(fotos.verso),
        { type: 'text', text: 'IMAGEM 3 (selfie):' }, img(fotos.selfie),
        { type: 'text', text: PROMPT.replace('{DOC}', documento === 'cnh' ? 'CNH' : documento === 'rg' ? 'RG/CIN' : 'não informado') }
      ] }]
    })
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`IA ${r.status}: ${txt.slice(0, 300)}`);
  const d = JSON.parse(txt);
  const texto = (d.content || []).map(b => b.text || '').join('');
  const m = texto.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('IA não devolveu JSON: ' + texto.slice(0, 200));
  return JSON.parse(m[0]);
}

// Regras da loja sobre a leitura da IA. Retorna { aprovar, motivos[] }
export function avaliarLeitura(r, c) {
  const motivos = [];
  if (!r || typeof r !== 'object') return { aprovar: false, motivos: ['Leitura da IA indisponível'] };
  if (!['RG', 'CIN', 'CNH'].includes(r.tipo_documento)) motivos.push(`Tipo de documento: ${r.tipo_documento || 'não identificado'}`);
  if (r.frente_legivel !== true) motivos.push('Frente do documento ilegível');
  if (r.verso_legivel !== true) motivos.push('Verso do documento ilegível');
  if (r.foto_de_tela_ou_copia === true) motivos.push('Parece foto de tela, impressão ou cópia');
  if (r.sinais_de_adulteracao === true) motivos.push('Possíveis sinais de adulteração');
  if (r.documento_cortado === true) motivos.push('Documento cortado na foto');
  if (r.selfie_tem_pessoa_real_segurando_documento !== true) motivos.push('Selfie sem pessoa segurando o documento');
  if (r.documento_da_selfie_parece_o_mesmo_da_frente !== true) motivos.push('Documento da selfie não parece o mesmo');
  if (r.rosto !== 'compativel') motivos.push(r.rosto === 'incompativel' ? 'ROSTO da selfie diferente do documento' : 'Não deu para comparar o rosto com segurança');
  if (!nomesConferem(r.nome, c.cliente && c.cliente.nome)) motivos.push(`Nome no documento ("${r.nome || '?'}") não confere com o cadastro ("${c.cliente && c.cliente.nome}")`);
  const cpfDoc = String(r.cpf || '').replace(/\D/g, '');
  const nascDoc = paraISO(r.data_nascimento);
  const nascCad = c.cadastro && c.cadastro.nascimento;
  if (cpfDoc && cpfDoc !== c.cpf) motivos.push('CPF do documento diferente do cadastro');
  if (nascDoc && nascCad && nascDoc !== nascCad) motivos.push(`Nascimento no documento (${r.data_nascimento}) diferente do informado`);
  if (!(cpfDoc === c.cpf) && !(nascDoc && nascDoc === nascCad)) motivos.push('Não deu para confirmar CPF nem data de nascimento pelo documento');
  const val = paraISO(r.validade);
  if (val && new Date(`${val}T23:59:59-03:00`).getTime() < Date.now() - 30 * 86400000) motivos.push(`Documento vencido (${r.validade})`);
  return { aprovar: motivos.length === 0, motivos };
}

// Lê as fotos (se ainda não leu este envio) e guarda o parecer no crediário
export async function analisarIdentidade(id) {
  const ref = db.collection('crediarios').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const c = snap.data();
  const envio = c.identidade && c.identidade.enviadoEm;
  if (c.agente && c.agente.envio === envio && c.agente.leitura) return c.agente;
  if (!agenteAtivo()) return null;
  // Evita ler as mesmas fotos duas vezes ao mesmo tempo (envio das fotos e pagamento da entrada podem chegar juntos)
  const pegou = await db.runTransaction(async (t) => {
    const s = await t.get(ref); const x = s.data();
    if (x.agenteLendo && x.agenteLendo.envio === envio && Date.now() - new Date(x.agenteLendo.em).getTime() < 90000) return false;
    t.update(ref, { agenteLendo: { envio, em: agora() } });
    return true;
  });
  if (!pegou) {
    for (let i = 0; i < 25; i++) {
      await new Promise(r => setTimeout(r, 3000));
      const x = (await ref.get()).data();
      if (x.agente && x.agente.envio === envio) return x.agente;
    }
    return null;
  }
  const fotos = await lerFotos(id);
  if (!fotos) return null;
  let leitura = null, erro = null;
  try { leitura = await perguntarIA(fotos, c.identidade && c.identidade.documento); }
  catch (e) { erro = String(e.message || e).slice(0, 300); console.error('agente: leitura falhou', e); }
  const { aprovar, motivos } = avaliarLeitura(leitura, c);
  const agente = { envio, em: agora(), modelo: MODELO(), leitura, erro, recomendacao: erro ? 'revisar' : aprovar ? 'aprovar' : 'revisar', motivos: erro ? ['A IA não conseguiu ler as fotos agora'] : motivos };
  await ref.update({ agente });
  return agente;
}

// Faz o que der para fazer sozinho. Chamado quando as fotos chegam e quando a entrada é paga.
export async function rodarAgente(id) {
  if (!agenteAtivo()) return 'agente desligado';
  const { notificarTexto } = await import('./_notificar.js');
  const { avisarCliente } = await import('./_avisoCliente.js');
  let snap = await db.collection('crediarios').doc(id).get();
  if (!snap.exists) return 'não encontrado';
  let c = snap.data();
  if (!['Aguardando entrada', 'Em análise'].includes(c.status) || !c.identidade || c.identidade.status !== 'enviada') {
    if (c.status === 'Em análise' && c.identidade && c.identidade.status === 'aprovada') return aprovarCredito(id);
    return 'nada a fazer';
  }
  const ag = await analisarIdentidade(id);
  if (!ag) return 'sem leitura';
  if (c.status !== 'Em análise') return 'aguardando entrada'; // decide só depois da entrada paga

  snap = await db.collection('crediarios').doc(id).get(); c = snap.data();
  if (c.identidade.status !== 'enviada') return 'já decidido';
  if (ag.recomendacao !== 'aprovar') {
    if (!(c.agente && c.agente.avisouRevisao === ag.envio)) {
      await db.collection('crediarios').doc(id).update({ 'agente.avisouRevisao': ag.envio });
      await notificarTexto(`🤖 *EloraCred ${c.codigo} precisa de você*\nCliente: ${c.cliente.nome}\nO agente não aprovou as fotos sozinho:\n• ${ag.motivos.join('\n• ')}\n\nConfira no painel → Crediário.`, `EloraCred ${c.codigo}: conferir fotos`);
    }
    return 'revisão humana';
  }
  const tiposApagar = new Date(Date.now() + 90 * 86400000).toISOString();
  await db.collection('crediarios').doc(id).update({
    identidade: { ...c.identidade, status: 'aprovada', em: agora(), metodo: 'agente (IA) + regras da loja', obs: ag.leitura && ag.leitura.observacoes ? String(ag.leitura.observacoes).slice(0, 300) : '' },
    historico: [...(c.historico || []), { em: agora(), o: 'Identidade aprovada pelo agente' }]
  });
  for (const t of TIPOS_FOTO) await db.collection('crediario_fotos').doc(`${id}_${t}`).update({ apagarApos: tiposApagar }).catch(() => {});
  const r = await aprovarCredito(id);
  if (r !== 'crédito aprovado') {
    await avisarCliente(c, { titulo: 'Fotos aprovadas', texto: `Suas fotos do EloraCred ${c.codigo} foram aprovadas. Agora estamos analisando o crédito e avisamos você assim que terminar.`, tag: `crd-${id}` });
  }
  return r;
}

// Identidade aprovada + entrada paga + dentro do limite → aprova o crédito com as parcelas pedidas
export async function aprovarCredito(id) {
  const { notificarTexto } = await import('./_notificar.js');
  const { avisarCliente } = await import('./_avisoCliente.js');
  const ref = db.collection('crediarios').doc(id);
  const c = (await ref.get()).data();
  if (c.status !== 'Em análise' || !c.identidade || c.identidade.status !== 'aprovada') return 'nada a fazer';
  const cfg = await lerConfigCrediario();
  const motivos = [];
  if (!(c.entrada && c.entrada.pago)) motivos.push('entrada não paga');
  if (c.entrada && c.entrada.valorAbaixo) motivos.push('entrada paga com valor abaixo do esperado');
  if (!cpfValido(c.cpf)) motivos.push('CPF inválido');
  const anos = c.cadastro && c.cadastro.nascimento ? idade(c.cadastro.nascimento) : null;
  if (!(anos >= 18)) motivos.push('idade não confirmada');
  const s = await db.collection('crediarios').where('cpf', '==', c.cpf).get();
  const lim = await calcularLimite(c.cpf, cfg, s.docs.map(d => ({ id: d.id, ...d.data() })));
  if (lim.usado > lim.limite + 0.009) motivos.push(`acima do limite (usa ${brl(lim.usado)} de ${brl(lim.limite)})`);
  if (motivos.length) {
    await notificarTexto(`🤖 *EloraCred ${c.codigo}: identidade ok, crédito com você*\nCliente: ${c.cliente.nome}\nMotivo: ${motivos.join(', ')}.\nDecida no painel → Crediário.`, `EloraCred ${c.codigo}: decidir crédito`);
    return 'crédito com a loja';
  }
  const n = c.valores.nParcelas;
  const restante = arred(c.valores.total - c.valores.entrada);
  const base = Math.floor((restante / n) * 100) / 100;
  const parcelas = Array.from({ length: n }, (_, i) => ({ n: i + 1, valor: i < n - 1 ? base : arred(restante - base * (n - 1)), vencimento: null, status: 'aberta' }));
  const venc = gerarVencimentos(n);
  parcelas.forEach((p, i) => { p.vencimento = venc[i]; });
  await ref.update({
    status: 'Aprovado', aprovadoEm: agora(), parcelas,
    credito: { score: null, restricoes: 'nao', fonte: 'Automático (limite pré-aprovado)', obs: `Dentro do limite: usa ${brl(lim.usado)} de ${brl(lim.limite)}`, consultadoEm: agora() },
    historico: [...(c.historico || []), { em: agora(), o: `Aprovado pelo agente (${n}x, dentro do limite pré-aprovado)` }]
  });
  await avisarCliente(c, { titulo: 'EloraCred aprovado!', texto: `Boa notícia: o EloraCred ${c.codigo} foi aprovado em ${n}x de ${brl(parcelas[0].valor)}.\n\nPara o perfume ir para separação, escolha a data da 1ª parcela e assine o contrato em Minha Conta.`, botao: 'Assinar o contrato', tag: `crd-${id}` });
  await notificarTexto(`🤖✅ *EloraCred ${c.codigo} aprovado pelo agente*\nCliente: ${c.cliente.nome}\nTotal ${brl(c.valores.total)} · entrada ${brl(c.valores.entrada)} paga · ${n}x de ${brl(parcelas[0].valor)}\nFotos conferidas e dentro do limite. Falta o cliente assinar o contrato.`, `EloraCred ${c.codigo} aprovado pelo agente`);
  return 'crédito aprovado';
}
