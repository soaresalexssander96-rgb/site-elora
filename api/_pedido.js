// Recalcula um pedido no servidor (preços e estoque do catálogo, frete e cupom) e grava os valores oficiais.
// Mesma regra do /api/checkout, usada pelo crediário. Lança { status, erro } quando algo não confere.
import { db } from './_firebaseAdmin.js';
import { validarCupom } from './_cupons.js';
import { cotarFrete } from './_frete.js';

export const arred = (v) => Math.round(v * 100) / 100;

function falha(status, erro, extra = {}) {
  const e = new Error(erro);
  e.status = status; e.erro = erro; Object.assign(e, extra);
  return e;
}

export async function recalcularPedido(pedidoRef, pedido, uid) {
  const itens = [];
  for (const it of pedido.itens || []) {
    const qtd = Math.max(1, parseInt(it.qtd) || 1);
    const snap = await db.collection('perfumes').doc(String(it.id)).get();
    if (!snap.exists) throw falha(400, `O perfume "${it.nome}" não está mais disponível.`);
    const p = snap.data();
    const temEstoque = p.estoque !== undefined && p.estoque !== null && p.estoque !== '';
    if (temEstoque && Number(p.estoque) < qtd) {
      throw falha(400, `Estoque insuficiente de "${p.nome}" (disponível: ${Math.max(0, Number(p.estoque))}).`);
    }
    itens.push({ id: snap.id, nome: p.nome, marca: p.marca, preco: Number(p.preco) || 0, qtd, imagem: it.imagem || '' });
  }
  if (!itens.length) throw falha(400, 'Sacola vazia.');
  const valorProdutos = arred(itens.reduce((s, i) => s + i.preco * i.qtd, 0));

  const cliente = pedido.cliente || {};
  let cotacao;
  try { cotacao = await cotarFrete(cliente.cep, itens.map(i => ({ id: i.id, qtd: i.qtd }))); }
  catch (e) { throw falha(400, 'CEP inválido. Confira o endereço.'); }
  const uf = cotacao.uf || String(cliente.uf || '').toUpperCase();
  const opcao = cotacao.opcoes.find(o => o.id === pedido.freteServicoId) || cotacao.opcoes.find(o => o.nome === pedido.freteTipo);
  if (!opcao) throw falha(409, 'As opções de frete mudaram. Clique em Calcular de novo e escolha o frete.');
  const valorFrete = opcao.valor;

  let descontoFrete = 0, descontoCupom = 0, cupom = null;
  if (pedido.cupom) {
    const perfil = await db.collection('usuarios').doc(uid).get();
    const cpf = (perfil.exists && perfil.data().cpf) || cliente.cpf || '';
    const qtdItens = itens.reduce((t, i) => t + i.qtd, 0);
    const c = await validarCupom(pedido.cupom, uid, valorProdutos, pedidoRef.id, { qtdItens, cpf });
    if (!c.ok) throw falha(400, `Cupom ${String(pedido.cupom).toUpperCase()}: ${c.erro} Remova o cupom e tente de novo.`, { cupomInvalido: true });
    cupom = c.codigo;
    descontoCupom = c.descontoProdutos;
    if (c.freteGratis) descontoFrete = valorFrete;
  }
  const valorTotal = arred(valorProdutos - descontoCupom + valorFrete - descontoFrete);
  if (valorTotal < 1) throw falha(400, 'O valor final do pedido ficou abaixo do mínimo para pagamento.');

  const oficial = {
    itens, valorProdutos, valorFrete, descontoFrete, descontoCupom, cupom, valorTotal,
    freteTipo: opcao.nome, fretePrazo: opcao.prazo, freteServicoId: opcao.id,
    'cliente.uf': uf, validadoServidor: true
  };
  await pedidoRef.update(oficial);
  return { ...oficial, uf, cliente: { ...cliente, uf } };
}
