const { useState, useEffect, useRef, useContext, useMemo } = React;

        const Icon = ({ name, className, traco }) => {
            const ref = useRef(null);
            useEffect(() => {
                if (ref.current) {
                    ref.current.innerHTML = `<i data-lucide="${name}" class="${className || ''}"${traco ? ` stroke-width="${traco}"` : ''}></i>`;
                    lucide.createIcons({ root: ref.current });
                }
            }, [name, className, traco]);
            return <span ref={ref} className="inline-flex items-center justify-center shrink-0"></span>;
        };

        // ===== CONFIGURAÇÃO =====
        // Cole aqui o UID da conta admin (Firebase > Authentication > Users > coluna "UID do usuário").
        // O mesmo UID precisa estar no arquivo firestore.rules — é ele que protege de verdade.
        const ADMIN_UIDS = ['VDHlilV28AZEcyhCHvw76IR4PmQ2'];

        const STATUS_PEDIDO = ['Aguardando Pagamento', 'Crediário em análise', 'Pago', 'Em separação', 'Enviado', 'Entregue', 'Cancelado'];
        // Nome mostrado na tela (o valor salvo continua o mesmo)
        const rotuloStatus = (s) => s === 'Crediário em análise' ? 'EloraCred em análise' : s;
        const STATUS_CORES = {
            'Aguardando Pagamento': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
            'Crediário em análise': 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300',
            'Pago': 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
            'Em separação': 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
            'Enviado': 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400',
            'Entregue': 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
            'Cancelado': 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
        };

        // Configurações da loja (Painel → Configurações). Valores padrão até carregar do banco.
        const CREDIARIO_PADRAO = { ativo: false, entradaPct: 30, maxParcelas: 6, valorMinimo: 100, vendedor: 'Elora Parfums', limitePadrao: 300, maxAbertos: 3, acrescimoPct: 0, faixaValor: 300, parcelasAbaixo: 3 };
        const CONFIG_PADRAO = { pixDesconto: 5, parcelas: 10, avisosTopo: [], bannerSegundos: 8, crediario: CREDIARIO_PADRAO };
        const ConfigLoja = React.createContext(CONFIG_PADRAO);
        const avisosPadrao = (cfg) => [
            '🔥 Esquenta Black Friday: Condições Especiais',
            '🎁 Frete Grátis na Primeira Compra: Use o cupom PRIMEIROGRATIS',
            cfg.parcelas > 1 ? `💳 Até ${cfg.parcelas}x Sem Juros no Cartão` : null,
            cfg.pixDesconto > 0 ? `💚 ${cfg.pixDesconto}% de Desconto no PIX` : null
        ].filter(Boolean);
        const precoPix = (v, cfg) => (Number(v) || 0) * (1 - (Number(cfg.pixDesconto) || 0) / 100);

        // ===== ELORACRED (venda a prazo da própria loja) =====
        // Fica escondido do público até ser ligado no Painel → Configurações.
        // Para testar antes disso, abra o site com ?crediario=teste (fica gravado neste navegador).
        const crediarioEmTeste = () => { try { return localStorage.getItem('elora_crediario_teste') === '1'; } catch (e) { return false; } };
        const crediarioVisivel = (cfg) => !!((cfg.crediario && cfg.crediario.ativo) || crediarioEmTeste());
        const RENDAS_CREDIARIO = ['Até R$ 1.500', 'De R$ 1.500 a R$ 3.000', 'De R$ 3.000 a R$ 6.000', 'Acima de R$ 6.000'];
        // Mesma conta do servidor: entrada arredondada; centavos que sobram vão para a última parcela
        // EloraCred: preço a prazo = preço à vista + acréscimo (%); a entrada sai do total a prazo
        // Se o saldo passar do limite disponível, a entrada sobe para cobrir a diferença.
        const simularCrediario = (totalAVista, cr, n, disponivel = Infinity) => {
            const arr = (v) => Math.round(v * 100) / 100;
            const dividir = (restante) => { const base = Math.floor((restante / n) * 100) / 100; return Array.from({ length: n }, (_, i) => i < n - 1 ? base : arr(restante - base * (n - 1))); };
            const acrPct = Number(cr.acrescimoPct) || 0;
            const total0 = arr(totalAVista * (1 + acrPct / 100));
            const entradaMinima = arr(total0 * cr.entradaPct / 100);
            const restante0 = arr(total0 - entradaMinima);
            const valores0 = dividir(restante0);
            let total = total0, entrada = entradaMinima, restante = restante0, valores = valores0, entradaAjustada = false;
            // Saldo acima do limite disponível: a entrada cobre o resto, com a mesma taxa ao mês do plano normal
            if (Number.isFinite(disponivel) && restante0 > disponivel + 0.009) {
                const r = taxaMensal(totalAVista, entradaMinima, valores0);
                restante = arr(Math.max(0, Math.floor(disponivel * 100) / 100));
                valores = dividir(restante);
                const principal = valores.reduce((a, v, k) => a + v / Math.pow(1 + r, k + 1), 0);
                entrada = arr(Math.ceil((totalAVista - principal) * 100) / 100);
                total = arr(entrada + restante); entradaAjustada = true;
            }
            const mes = taxaMensal(totalAVista, entrada, valores);
            const taxa = { mes: Math.round(mes * 10000) / 100, ano: Math.round((Math.pow(1 + mes, 12) - 1) * 10000) / 100 };
            return { total, totalAVista: arr(totalAVista), acrescimo: arr(total - totalAVista), acrescimoPct: acrPct, entrada, entradaMinima, entradaAjustada, restante, parcela: valores[0], ultima: valores[n - 1], taxa };
        };
        // Custo efetivo ao mês (mesma conta do contrato): a taxa que, aplicada ao valor financiado, dá as parcelas
        const taxaMensal = (totalAVista, entrada, parcelas) => {
            const financiado = totalAVista - entrada;
            const soma = parcelas.reduce((a, v) => a + v, 0);
            if (!(financiado > 0) || soma <= financiado + 0.005) return 0;
            const vp = (i) => parcelas.reduce((a, v, k) => a + v / Math.pow(1 + i, k + 1), 0);
            let lo = 0, hi = 1;
            for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (vp(m) > financiado) lo = m; else hi = m; }
            return (lo + hi) / 2;
        };
        // Até 3x abaixo da faixa (R$ 300); a partir dela, até o máximo configurado (6x)
        const maxParcelasCred = (valor, cr) => valor < (Number(cr.faixaValor) || 0) ? Math.min(cr.maxParcelas, Number(cr.parcelasAbaixo) || cr.maxParcelas) : cr.maxParcelas;
        const pctBR = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
        const chamarCrediario = async (acao, dados = {}) => {
            const { auth } = await getFb();
            const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
            const r = await fetch('/api/crediario', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: JSON.stringify({ acao, ...dados })
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) { const e = new Error(d.erro || 'Erro no crediário. Tente novamente.'); e.dados = d; e.status = r.status; throw e; }
            return d;
        };
        const STATUS_CRED_CORES = {
            'Aguardando fotos': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
            'Aguardando entrada': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
            'Em análise': 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300',
            'Aprovado': 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
            'Ativo': 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
            'Quitado': 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
            'Recusado': 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
            'Convertido': 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
            'Cancelado': 'bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
        };
        // Foto do celular → JPEG em texto (data URL), reduzida para caber no banco (até ~900 KB)
        const fotoParaDataUrl = (file) => new Promise((resolve, reject) => {
            const leitor = new FileReader();
            leitor.onerror = () => reject(new Error('Não foi possível ler a foto.'));
            leitor.onload = (ev) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
                img.onload = () => {
                    let lado = 1600, qualidade = 0.82, url = '';
                    for (let i = 0; i < 6; i++) {
                        const k = Math.min(1, lado / Math.max(img.width, img.height));
                        const cv = document.createElement('canvas');
                        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
                        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
                        url = cv.toDataURL('image/jpeg', qualidade);
                        if (url.length < 900000) return resolve(url);
                        lado *= 0.8; qualidade = Math.max(0.6, qualidade - 0.06);
                    }
                    resolve(url);
                };
                img.src = ev.target.result;
            };
            leitor.readAsDataURL(file);
        });
        const dataBR = (iso) => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—';

        const getFb = () => new Promise((resolve) => {
            if (window.fb) return resolve(window.fb);
            window.addEventListener('firebase-ready', () => resolve(window.fb), { once: true });
        });

        const montarUsuario = async (fbUser) => {
            const { db, doc, getDoc } = await getFb();
            let perfil = {};
            try {
                const snap = await getDoc(doc(db, 'usuarios', fbUser.uid));
                if (snap.exists()) perfil = snap.data();
            } catch (e) { console.error(e); }
            return {
                uid: fbUser.uid,
                email: fbUser.email,
                nome: perfil.nome || '',
                cpf: perfil.cpf || '',
                telefone: perfil.telefone || '',
                role: ADMIN_UIDS.includes(fbUser.uid) ? 'admin' : 'cliente'
            };
        };

        const traduzirErroAuth = (code) => {
            const erros = {
                'auth/invalid-credential': 'E-mail ou senha incorretos.',
                'auth/wrong-password': 'E-mail ou senha incorretos.',
                'auth/user-not-found': 'E-mail ou senha incorretos.',
                'auth/invalid-email': 'E-mail inválido.',
                'auth/email-already-in-use': 'Este e-mail já possui uma conta. Faça login!',
                'auth/weak-password': 'Senha muito fraca.',
                'auth/too-many-requests': 'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
                'auth/network-request-failed': 'Sem conexão. Verifique sua internet.'
            };
            return erros[code] || 'Não foi possível concluir. Tente novamente.';
        };

        const temControleEstoque = (p) => p.estoque !== undefined && p.estoque !== null && p.estoque !== '';
        const estaEsgotado = (p) => temControleEstoque(p) && Number(p.estoque) <= 0;
        const qtdItem = (item) => Number(item.qtd) || 1;
        const totalItens = (cart) => cart.reduce((s, i) => s + qtdItem(i), 0);
        const totalCarrinho = (cart) => cart.reduce((s, i) => s + (Number(i.preco) || 0) * qtdItem(i), 0);
        const formatarData = (iso) => { try { return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };

        const linkProduto = (p) => `${window.location.origin}/p/${p.id}`;

        const getImagemPrincipal = (produto) => {
            if (produto.imagens && produto.imagens.length > 0) return produto.imagens[0];
            return produto.imagem || './royal-amber.jpeg';
        };

        // ===== PREÇOS =====
        const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const precoAntigoDe = (p) => { const a = Number(p.precoAntigo) || 0, v = Number(p.preco) || 0; return a > v && v > 0 ? a : 0; };
        // ===== LISTA DE PERFUMES CONHECIDOS (preenche o cadastro) =====
        // [nome, marca, público, família, topo, coração, fundo, outros nomes para a busca]
        // É uma sugestão: confira as notas antes de salvar. Para acrescentar, siga o mesmo formato.
        const BASE_PERFUMES = [
            ['Asad', 'Lattafa', 'Masculino', 'Especiado', 'Pimenta-preta, Abacaxi, Tabaco', 'Café, Patchouli, Íris', 'Baunilha, Âmbar, Madeira seca, Benjoim, Ládano'],
            ['Khamrah', 'Lattafa', 'Masculino', 'Oriental', 'Canela, Noz-moscada, Bergamota', 'Tâmaras, Praliné, Tuberosa', 'Baunilha, Fava tonka, Benjoim, Mirra, Madeira de âmbar'],
            ['Khamrah Qahwa', 'Lattafa', 'Masculino', 'Oriental', 'Canela, Cardamomo, Gengibre', 'Praliné, Frutas cristalizadas, Flores brancas', 'Baunilha, Fava tonka, Benjoim, Café arábica, Almíscar', 'kahwa qahwah'],
            ['Yara', 'Lattafa', 'Feminino', 'Adocicado', 'Orquídea, Heliotrópio, Tangerina', 'Acorde gourmand, Frutas tropicais', 'Baunilha, Almíscar, Sândalo', 'yara rose rosa pink'],
            ['Yara Tous', 'Lattafa', 'Feminino', 'Adocicado', 'Manga, Coco, Maracujá', 'Jasmim, Flor de laranjeira, Heliotrópio', 'Baunilha, Almíscar, Cashmeran'],
            ["Bade'e Al Oud Oud for Glory", 'Lattafa', 'Masculino', 'Amadeirado', 'Açafrão, Noz-moscada, Lavanda', 'Oud, Patchouli', 'Oud, Patchouli, Almíscar', 'badee bade oud for glory'],
            ['Fakhar Black', 'Lattafa', 'Masculino', 'Fresco', 'Maçã, Gengibre, Bergamota', 'Lavanda, Sálvia, Gerânio, Zimbro', 'Fava tonka, Madeira de âmbar, Cedro, Vetiver', 'fakar fakhar for men'],
            ['Eclaire', 'Lattafa', 'Feminino', 'Adocicado', 'Caramelo, Leite, Açúcar', 'Mel, Flores brancas', 'Baunilha, Praliné, Almíscar', 'eclair'],
            ['Club de Nuit Intense Man', 'Armaf', 'Masculino', 'Amadeirado', 'Limão, Abacaxi, Bergamota, Groselha preta, Maçã', 'Bétula, Jasmim, Rosa', 'Almíscar, Âmbar cinzento, Patchouli, Baunilha', 'cdnim intense'],
            ['Club de Nuit Woman', 'Armaf', 'Feminino', 'Floral', 'Laranja, Toranja, Bergamota, Pêssego', 'Rosa, Gerânio, Lichia, Jasmim', 'Vetiver, Patchouli, Almíscar, Baunilha', 'feminino'],
            ['Club de Nuit Untold', 'Armaf', 'Masculino', 'Oriental', 'Açafrão, Jasmim', 'Âmbar cinzento, Madeira de âmbar', 'Resina de abeto, Cedro'],
            ['Club de Nuit Sillage', 'Armaf', 'Masculino', 'Fresco', 'Bergamota, Limão, Groselha preta', 'Chá verde, Gengibre', 'Almíscar, Âmbar cinzento, Sândalo'],
            ['Club de Nuit Iconic', 'Armaf', 'Masculino', 'Amadeirado', 'Toranja, Limão, Hortelã, Pimenta-rosa', 'Gengibre, Noz-moscada, Jasmim', 'Incenso, Vetiver, Cedro, Sândalo'],
            ['9PM', 'Afnan', 'Masculino', 'Adocicado', 'Maçã, Canela, Lavanda, Bergamota', 'Flor de laranjeira, Lírio-do-vale', 'Baunilha, Fava tonka, Âmbar, Patchouli', '9 pm nine'],
            ['Hawas for Him', 'Rasasi', 'Masculino', 'Fresco', 'Maçã, Bergamota, Limão, Canela', 'Ameixa, Flor de laranjeira, Cardamomo, Notas aquáticas', 'Âmbar cinzento, Almíscar, Madeira flutuante, Patchouli', 'hawas'],
            ['Amber Oud Gold Edition', 'Al Haramain', 'Masculino', 'Adocicado', 'Bergamota, Notas verdes', 'Melão, Abacaxi', 'Âmbar, Almíscar, Baunilha, Notas amadeiradas', 'amber oud gold'],
            ['Asad Elixir', 'Lattafa', 'Masculino', 'Especiado', 'Pimenta-rosa, Açafrão, Toranja', 'Tabaco, Cedro, Baunilha', 'Âmbar, Incenso, Patchouli, Cashmeran'],
            ['Asad Bourbon', 'Lattafa', 'Masculino', 'Adocicado', 'Pimenta-rosa, Lavanda, Ameixa mirabelle', 'Cacau, Davana, Noz-moscada', 'Vetiver, Baunilha bourbon, Âmbar'],
            ['Afeef', 'Lattafa', 'Feminino', 'Floral', 'Bergamota, Pimenta-rosa, Pêssego', 'Jasmim, Flor de laranjeira, Tuberosa', 'Sândalo, Âmbar, Praliné, Patchouli', 'afif afef'],
            ['Sabah Al Ward', 'Al Wataniah', 'Feminino', 'Adocicado', 'Tangerina, Pimenta-rosa', 'Cacau, Flor de laranjeira, Jasmim sambac', 'Baunilha, Fava tonka, Patchouli', 'sabah alward wataniah'],
            ['Fakhar Rose', 'Lattafa', 'Feminino', 'Floral', 'Frutas, Romã, Lírio, Aldeídos', 'Tuberosa, Jasmim, Gardênia, Ylang-ylang, Madressilva, Rosa, Peônia', 'Baunilha, Almíscar branco, Sândalo, Ambroxan', 'fakar fakhar for women feminino'],
            ['Royal Amber', 'Orientica', 'Masculino', 'Adocicado', 'Bergamota, Notas verdes', 'Âmbar, Melão, Abacaxi, Acorde gourmand', 'Notas amadeiradas, Almíscar, Baunilha'],
            ['Yara Moi', 'Lattafa', 'Feminino', 'Adocicado', 'Jasmim, Pêssego', 'Caramelo, Âmbar', 'Patchouli, Sândalo', 'yara branco white'],
            ['Yara Candy', 'Lattafa', 'Feminino', 'Adocicado', 'Groselha preta, Tangerina verde', 'Bala de morango, Gardênia', 'Baunilha, Almíscar, Âmbar, Sândalo'],
            ["Bade'e Al Oud Sublime", 'Lattafa', 'Masculino', 'Adocicado', 'Maçã, Lichia, Rosa', 'Ameixa, Jasmim', 'Baunilha, Musgo, Patchouli', 'badee bade sublime'],
            ["Bade'e Al Oud Honor & Glory", 'Lattafa', 'Masculino', 'Adocicado', 'Abacaxi, Crème brûlée', 'Canela, Cúrcuma, Pimenta-preta, Benjoim', 'Baunilha, Sândalo, Cashmeran, Musgo', 'badee bade honor glory honour'],
            ["Bade'e Al Oud Amethyst", 'Lattafa', 'Feminino', 'Floral', 'Bergamota, Pimenta-rosa', 'Rosa turca, Rosa búlgara, Jasmim', 'Baunilha, Âmbar, Oud', 'badee bade amethyst ametista'],
            ['Qaed Al Fursan', 'Lattafa', 'Masculino', 'Amadeirado', 'Abacaxi, Açafrão', 'Bálsamo de abeto, Jasmim', 'Cedro, Âmbar, Oud', 'qaed fursan'],
            ['Mayar', 'Lattafa', 'Feminino', 'Floral', 'Lichia, Framboesa, Folha de violeta', 'Rosa branca, Peônia, Jasmim', 'Almíscar, Baunilha'],
            ['Ana Abiyedh', 'Lattafa', 'Feminino', 'Adocicado', 'Bergamota, Laranja', 'Pera, Baunilha', 'Almíscar, Âmbar', 'i am white abiyed'],
            ['Hayaati', 'Lattafa', 'Masculino', 'Especiado', 'Noz-moscada, Pimenta-rosa, Gengibre, Bergamota', 'Incenso, Cedro, Ládano, Notas amadeiradas', 'Âmbar, Almíscar, Âmbar cinzento', 'hayati'],
            ['Ameer Al Oudh Intense Oud', 'Lattafa', 'Masculino', 'Amadeirado', 'Notas amadeiradas, Oud', 'Açúcar, Baunilha', 'Oud, Sândalo, Notas herbais', 'ameer al oud amir'],
            ['Odyssey Mandarin Sky', 'Armaf', 'Masculino', 'Fresco', 'Tangerina, Laranja, Açafrão, Sálvia', 'Caramelo, Fava tonka, Tagete', 'Ambroxan, Vetiver, Cedro', 'mandarin sky'],
            ['Liquid Brun', 'French Avenue', 'Masculino', 'Adocicado', 'Canela, Cardamomo, Flor de laranjeira, Bergamota', 'Baunilha bourbon, Elemi', 'Praliné, Ambroxan, Madeira de guaiaco, Almíscar', 'liquido brun']
        ];
        const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const buscarPerfumesBase = (texto) => {
            const q = semAcento(texto); if (q.length < 2) return [];
            const palavras = q.split(' ');
            return BASE_PERFUMES.filter(p => { const alvo = semAcento(`${p[0]} ${p[1]} ${p[7] || ''}`); return palavras.every(w => alvo.includes(w)); }).slice(0, 6);
        };

        // Margem = lucro ÷ preço de venda. Preço para uma margem: custo ÷ (1 − margem).
        const margemDe = (preco, custo) => { const v = Number(preco) || 0, c = Number(custo); return v > 0 && c >= 0 && String(custo) !== '' ? (v - c) / v * 100 : null; };
        const precoParaMargem = (custo, margem) => { const c = Number(custo) || 0, m = Number(margem); return c > 0 && m > 0 && m < 100 ? Math.ceil(c / (1 - m / 100) * 100) / 100 : 0; };
        const corMargem = (m) => m == null ? 'text-slate-400' : m < 20 ? 'text-red-600' : m < 35 ? 'text-amber-600' : 'text-emerald-600';
        const descontoPct = (p) => { const a = precoAntigoDe(p); return a ? Math.round((1 - (Number(p.preco) || 0) / a) * 100) : 0; };

        // Símbolo do Pix (desenho simplificado do losango, na cor do Pix)
        function IconePix({ className }) {
            return (
                <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#32BCAD" d="M12 1.6c.7 0 1.4.3 1.9.8l3.3 3.3h-.6c-1 0-2 .4-2.7 1.1L12 8.7 10.1 6.8C9.4 6.1 8.4 5.7 7.4 5.7h-.6l3.3-3.3c.5-.5 1.2-.8 1.9-.8ZM5.1 7.3h2.3c.6 0 1.1.2 1.5.6l2.3 2.3c.5.5 1.2.5 1.6 0l2.3-2.3c.4-.4 1-.6 1.5-.6h2.3l2.3 2.3c1 1 1 2.7 0 3.8l-2.3 2.3h-2.3c-.6 0-1.1-.2-1.5-.6l-2.3-2.3c-.5-.5-1.2-.5-1.6 0l-2.3 2.3c-.4.4-1 .6-1.5.6H5.1l-2.3-2.3c-1-1-1-2.7 0-3.8l2.3-2.3Zm1.7 11h.6c1 0 2-.4 2.7-1.1l1.9-1.9 1.9 1.9c.7.7 1.7 1.1 2.7 1.1h.6l-3.3 3.3c-1 1-2.7 1-3.8 0l-3.3-3.3Z"/>
                </svg>
            );
        }

        // Bloco de preço: "de" riscado, preço, linha do Pix e linha do cartão
        function BlocoPreco({ produto, grande }) {
            const cfg = useContext(ConfigLoja);
            const v = Number(produto.preco) || 0, antigo = precoAntigoDe(produto);
            const parc = Math.max(1, cfg.parcelas);
            return (
                <div className={`flex flex-col ${grande ? 'items-start gap-1.5' : 'items-center gap-1'} w-full`}>
                    {antigo > 0 && <span className={`${grande ? 'text-sm' : 'text-xs'} text-slate-400 line-through`}>{brl(antigo)}</span>}
                    <span className={`${grande ? 'text-3xl font-semibold' : 'text-lg sm:text-xl font-bold'} text-slate-900 dark:text-white leading-none`}>{brl(v)}</span>
                    {cfg.pixDesconto > 0 && (
                        <span className={`flex items-center gap-1 sm:gap-1.5 ${grande ? 'text-sm mt-2' : 'text-[11px] sm:text-xs mt-1'} text-slate-600 dark:text-slate-300`}>
                            <IconePix className={grande ? 'w-5 h-5' : 'w-3.5 h-3.5 sm:w-4 sm:h-4'} />
                            <strong className="text-[#1f9a8c] dark:text-[#4fd1c1]">{brl(precoPix(v, cfg))}</strong> com Pix
                        </span>
                    )}
                    {parc > 1 && (
                        <span className={`flex items-center gap-1 sm:gap-1.5 ${grande ? 'text-sm' : 'text-[11px] sm:text-xs'} text-slate-500 dark:text-slate-400`}>
                            <Icon name="credit-card" className={`${grande ? 'w-5 h-5' : 'w-3.5 h-3.5 sm:w-4 sm:h-4 hidden sm:block'} text-slate-400`} />
                            {parc}x de <strong className="text-slate-700 dark:text-slate-200">{brl(v / parc)}</strong> <span className={grande ? '' : 'hidden sm:inline'}>sem juros</span>
                        </span>
                    )}
                    {grande && crediarioVisivel(cfg) && v >= cfg.crediario.valorMinimo && (() => {
                        const cr = cfg.crediario, nM = maxParcelasCred(v, cr), s = simularCrediario(v, cr, nM);
                        return (
                            <span className="flex items-start gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                                <Icon name="calendar-check" className="w-5 h-5 text-slate-400" />
                                <span>ou <strong className="text-slate-700 dark:text-slate-200">{brl(s.entrada)}</strong> de entrada + {nM}x de <strong className="text-slate-700 dark:text-slate-200">{brl(s.parcela)}</strong> no EloraCred{s.taxa.mes > 0 ? ` (${pctBR(s.taxa.mes)}% ao mês)` : ''}</span>
                            </span>
                        );
                    })()}
                </div>
            );
        }

        const compressImage = (file, MAX = 800) => {
            return new Promise((resolve) => {
                const reader = new FileReader();
                reader.readAsDataURL(file);
                reader.onload = (event) => {
                    const img = new Image();
                    img.src = event.target.result;
                    img.onload = () => {
                        const canvas = document.createElement('canvas');
                        const MAX_WIDTH = MAX; 
                        const MAX_HEIGHT = MAX; 
                        let width = img.width;
                        let height = img.height;

                        if (width > height && width > MAX_WIDTH) {
                            height *= MAX_WIDTH / width;
                            width = MAX_WIDTH;
                        } else if (height > MAX_HEIGHT) {
                            width *= MAX_HEIGHT / height;
                            height = MAX_HEIGHT;
                        }

                        canvas.width = width;
                        canvas.height = height;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, width, height);

                        canvas.toBlob((blob) => {
                            if (blob) {
                                resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }));
                            } else {
                                resolve(file);
                            }
                        }, 'image/jpeg', 0.65); 
                    };
                    img.onerror = () => resolve(file);
                };
                reader.onerror = () => resolve(file);
            });
        };

        function PromoTicker() {
            const cfg = useContext(ConfigLoja);
            const avisos = (cfg.avisosTopo && cfg.avisosTopo.length) ? cfg.avisosTopo : avisosPadrao(cfg);
            if (!avisos.length) return null;
            return (
                <div className="bg-black text-slate-300 py-2.5 overflow-hidden w-full relative z-50">
                    <div className="animate-marquee flex gap-12 text-[9px] sm:text-[10px] font-bold uppercase tracking-[0.2em] whitespace-nowrap cursor-default">
                        {[0, 1, 2].map(r => avisos.map((t, i) => <span key={`${r}-${i}`} className={i % 2 === 1 ? 'text-elora-gold' : ''}>{t}</span>))}
                    </div>
                </div>
            );
        }

        // ===== CONTATOS DA LOJA =====
        const WHATS_NUMERO = "5551994378685";
        const WHATS_EXIBICAO = "(51) 99437-8685";
        const INSTAGRAM = "elora.parfum_";
        const linkWhats = (msg) => `https://wa.me/${WHATS_NUMERO}?text=${encodeURIComponent(msg || "Olá, Elora Parfums!")}`;
        const PAGINAS_LEGAIS = { trocas: 'Trocas e Devoluções', privacidade: 'Política de Privacidade', termos: 'Termos de Uso' };
        const ATUALIZACAO_LEGAL = '19 de novembro de 2026';

        function IconeInstagram({ className }) {
            return (
                <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="0.8" fill="currentColor" stroke="none" />
                </svg>
            );
        }

        function IconeWhats({ className }) {
            return (
                <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.487-1.761-1.66-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51h-.57c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
                </svg>
            );
        }

        function Rodape({ darkMode, setDarkMode, irPara, irPagina }) {
            const cfg = useContext(ConfigLoja);
            const link = "text-slate-500 dark:text-slate-400 hover:text-elora-gold transition-colors text-left";
            const titulo = "text-[10px] font-bold uppercase tracking-[0.2em] text-slate-800 dark:text-slate-200 mb-4";
            return (
                <footer className={`${darkMode ? 'bg-elora-darkbg border-slate-800' : 'bg-white border-slate-200'} border-t pt-14 pb-8 mt-auto transition-colors`}>
                    <div className="max-w-7xl mx-auto px-4 grid grid-cols-1 md:grid-cols-4 gap-10 text-sm">
                        <div className="md:col-span-1 flex flex-col items-center md:items-start text-center md:text-left">
                            <LogoPremium onClick={() => irPara('store')} darkMode={darkMode} isSmall={true} />
                            <p className="text-slate-500 dark:text-slate-400 text-xs mt-4 leading-relaxed max-w-xs">Fragrâncias árabes exclusivas e refinadas, escolhidas a dedo para você.</p>
                            <div className="flex gap-3 mt-5">
                                <a href={`https://instagram.com/${INSTAGRAM}`} target="_blank" rel="noreferrer" aria-label="Instagram da Elora Parfums" className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-white hover:bg-gradient-to-tr hover:from-amber-500 hover:via-pink-500 hover:to-purple-600 hover:border-transparent transition-all"><IconeInstagram className="w-5 h-5" /></a>
                                <a href={linkWhats()} target="_blank" rel="noreferrer" aria-label="WhatsApp da Elora Parfums" className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-white hover:bg-[#25D366] hover:border-transparent transition-all"><IconeWhats className="w-5 h-5" /></a>
                            </div>
                        </div>

                        <div className="text-center md:text-left">
                            <p className={titulo}>Atendimento</p>
                            <ul className="space-y-3">
                                <li><a href={linkWhats()} target="_blank" rel="noreferrer" className={`${link} inline-flex items-center gap-2`}><IconeWhats className="w-4 h-4" /> {WHATS_EXIBICAO}</a></li>
                                <li><a href={`https://instagram.com/${INSTAGRAM}`} target="_blank" rel="noreferrer" className={`${link} inline-flex items-center gap-2`}><IconeInstagram className="w-4 h-4" /> @{INSTAGRAM}</a></li>
                                <li className="text-slate-400 text-xs">Seg. a sáb., horário comercial</li>
                            </ul>
                        </div>

                        <div className="text-center md:text-left">
                            <p className={titulo}>Institucional</p>
                            <ul className="space-y-3">
                                {Object.entries(PAGINAS_LEGAIS).map(([k, nome]) => (
                                    <li key={k}><button onClick={() => irPagina(k)} className={link}>{nome}</button></li>
                                ))}
                            </ul>
                        </div>

                        <div className="text-center md:text-left">
                            <p className={titulo}>Pagamento</p>
                            <ul className="space-y-3 text-slate-500 dark:text-slate-400">
                                <li className="flex items-center gap-2 justify-center md:justify-start"><Icon name="credit-card" className="w-4 h-4 text-elora-gold" /> {cfg.parcelas > 1 ? `Cartão em até ${cfg.parcelas}x sem juros` : 'Cartão de crédito'}</li>
                                <li className="flex items-center gap-2 justify-center md:justify-start"><Icon name="qr-code" className="w-4 h-4 text-elora-gold" /> PIX{cfg.pixDesconto > 0 ? ` com ${cfg.pixDesconto}% de desconto` : ''}</li>
                                {crediarioVisivel(cfg) && <li className="flex items-center gap-2 justify-center md:justify-start"><Icon name="calendar-check" className="w-4 h-4 text-elora-gold" /> EloraCred: entrada + parcelas sem cartão</li>}
                                <li className="flex items-center gap-2 justify-center md:justify-start"><Icon name="shield-check" className="w-4 h-4 text-elora-gold" /> Pagamento seguro via Asaas</li>
                                <li className="flex items-center gap-2 justify-center md:justify-start"><Icon name="truck" className="w-4 h-4 text-elora-gold" /> Envio para todo o Brasil</li>
                            </ul>
                        </div>
                    </div>
                    <div className="max-w-7xl mx-auto px-4 mt-12 pt-6 border-t border-slate-100 dark:border-slate-800 text-center">
                        <button onClick={() => setDarkMode(!darkMode)} className="sm:hidden mb-5 inline-flex items-center gap-2 px-4 py-2 rounded-full border border-slate-200 dark:border-slate-700 text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-300">
                            <Icon name={darkMode ? 'sun' : 'moon'} className="w-4 h-4" /> {darkMode ? 'Modo claro' : 'Modo escuro'}
                        </button>
                        <p className="text-slate-400 text-[10px] tracking-widest uppercase">Elora Parfums &copy; 2026 · Todos os direitos reservados</p>
                    </div>
                </footer>
            );
        }

        function Secao({ titulo, children }) {
            return (
                <section className="mb-8">
                    <h3 className="text-xl font-serif mb-3 text-slate-900 dark:text-slate-100">{titulo}</h3>
                    <div className="space-y-3 text-slate-600 dark:text-slate-300 leading-relaxed text-[15px]">{children}</div>
                </section>
            );
        }

        function PaginaLegal({ pagina, irPagina, voltar, darkMode }) {
            const mostraCred = crediarioVisivel(useContext(ConfigLoja));
            const cfg = useContext(ConfigLoja);
            const contato = (
                <span>pelo WhatsApp <a href={linkWhats()} target="_blank" rel="noreferrer" className="text-elora-gold font-semibold hover:underline">{WHATS_EXIBICAO}</a> ou pelo Instagram <a href={`https://instagram.com/${INSTAGRAM}`} target="_blank" rel="noreferrer" className="text-elora-gold font-semibold hover:underline">@{INSTAGRAM}</a></span>
            );
            const li = "list-disc ml-5 space-y-1.5";

            const conteudo = {
                trocas: (
                    <React.Fragment>
                        <Secao titulo="Direito de arrependimento (7 dias)">
                            <p>Comprou e se arrependeu? Pelo Código de Defesa do Consumidor (art. 49), você pode desistir da compra em até <strong>7 dias corridos a partir do recebimento</strong>, sem precisar justificar.</p>
                            <p>Para fragrâncias, pedimos que o produto seja devolvido <strong>com o lacre intacto e na embalagem original</strong>, junto com todos os itens que o acompanharam.</p>
                            <p>Nesse caso, devolvemos o valor total pago, <strong>incluindo o frete</strong>, e o custo do envio de volta é por nossa conta.</p>
                        </Secao>
                        <Secao titulo="Produto chegou quebrado, vazando ou errado">
                            <p>Se o frasco chegar quebrado ou vazando por causa do transporte, ou se você receber um produto diferente do que comprou, fale com a gente assim que receber.</p>
                            <p>Envie fotos ou um vídeo do produto e da embalagem. Você escolhe entre receber o produto certo ou o reembolso integral, e o frete de devolução é por nossa conta.</p>
                            <p>Dica: se a embalagem chegar visivelmente danificada, fotografe antes de abrir.</p>
                        </Secao>
                        <Secao titulo="Como solicitar">
                            <ol className="list-decimal ml-5 space-y-1.5">
                                <li>Fale com a gente {contato}, informando o número do pedido (está em <em>Minha Conta</em>).</li>
                                <li>Vamos orientar sobre como enviar o produto de volta, sem custo para você nos casos acima.</li>
                                <li>Assim que recebermos e conferirmos o produto, fazemos a troca ou o reembolso.</li>
                            </ol>
                        </Secao>
                        <Secao titulo="Reembolso">
                            <p>O reembolso é feito pelo mesmo meio de pagamento: <strong>PIX</strong> em até 7 dias úteis após recebermos o produto, ou <strong>estorno no cartão</strong>, que pode aparecer em até 2 faturas, conforme a operadora.</p>
                        </Secao>
                    </React.Fragment>
                ),
                privacidade: (
                    <React.Fragment>
                        <p className="text-slate-600 dark:text-slate-300 mb-8 leading-relaxed">A Elora Parfums respeita a sua privacidade e trata seus dados pessoais de acordo com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018 – LGPD). Aqui explicamos, de forma simples, o que coletamos e por quê.</p>
                        <Secao titulo="Dados que coletamos">
                            <ul className={li}>
                                <li><strong>Cadastro:</strong> nome, e-mail, CPF e WhatsApp.</li>
                                <li><strong>Compra:</strong> endereço de entrega, produtos e valores do pedido.</li>
                                <li><strong>Pagamento:</strong> é feito no ambiente da Asaas, nossa plataforma de pagamento. <strong>Nós não recebemos nem guardamos os dados do seu cartão.</strong></li>
                                <li><strong>Navegação:</strong> informações salvas no seu próprio navegador para o site funcionar (veja "Cookies" abaixo).</li>
                            </ul>
                        </Secao>
                        <Secao titulo="Para que usamos">
                            <ul className={li}>
                                <li>Criar e manter sua conta e permitir o login.</li>
                                <li>Processar pagamentos, emitir e entregar seus pedidos e calcular o frete.</li>
                                <li>Falar com você sobre seus pedidos, trocas e atendimento.</li>
                                <li>Prevenir fraudes e cumprir obrigações legais.</li>
                            </ul>
                            <p>Não vendemos seus dados e não enviamos mensagens promocionais sem a sua autorização.</p>
                        </Secao>
                        <Secao titulo="Com quem compartilhamos">
                            <p>Apenas com os serviços necessários para a loja funcionar:</p>
                            <ul className={li}>
                                <li><strong>Asaas</strong>: processamento do pagamento.</li>
                                <li><strong>Google Firebase</strong>: armazenamento seguro da conta e dos pedidos.</li>
                                <li><strong>Vercel</strong>: hospedagem do site.</li>
                                <li><strong>Correios ou transportadora</strong>: entrega do pedido (nome e endereço).</li>
                                <li><strong>ViaCEP</strong>: consulta do endereço pelo CEP.</li>
                            </ul>
                        </Secao>
                        {mostraCred && <Secao titulo="EloraCred (compra a prazo)">
                            <p>Se você escolher o EloraCred, também tratamos sua <strong>data de nascimento e faixa de renda</strong>, consultamos seu CPF em <strong>birôs de crédito</strong> (como Serasa e SPC) com a sua autorização e confirmamos sua identidade pelas <strong>fotos do seu documento e uma selfie</strong> que você envia, para analisar o crédito e evitar fraudes em seu nome (LGPD, art. 7º, X, e art. 11, II, "g"). As fotos ficam em área restrita, vistas só pela equipe da loja e pelo sistema de conferência automática (que usa inteligência artificial de um fornecedor de tecnologia, a Anthropic, apenas para ler o documento e comparar com a selfie, sem uso das imagens para outros fins), e são <strong>apagadas 90 dias depois da análise</strong>. A conferência das fotos e a aprovação dentro do limite pré-aprovado podem ser feitas de forma automatizada; nesse caso, você pode pedir que uma pessoa da equipe revise a decisão, pelo WhatsApp (LGPD, art. 20). Quando a conferência automática tem qualquer dúvida, a análise é sempre feita por uma pessoa. Da consulta de crédito guardamos só o resultado (aprovado ou não, score e se havia restrições), nunca o relatório completo. Em caso de parcela vencida e não paga, o débito pode ser informado a cadastros de proteção ao crédito, sempre com aviso prévio.</p>
                        </Secao>}
                        <Secao titulo="Cookies e armazenamento local">
                            <p>Usamos apenas o armazenamento <strong>essencial</strong> do navegador, para manter você conectado e lembrar sua sacola, seus favoritos e sua preferência de tema claro/escuro.</p>
                            <p>Hoje <strong>não usamos cookies de publicidade nem de rastreamento</strong>. Se isso mudar, vamos pedir sua permissão antes.</p>
                            <p>Você pode apagar esses dados a qualquer momento nas configurações do seu navegador. Nesse caso, sua sacola e seus favoritos serão perdidos e será preciso fazer login de novo.</p>
                        </Secao>
                        <Secao titulo="Por quanto tempo guardamos">
                            <p>Mantemos os dados da conta enquanto ela estiver ativa. Os dados de pedidos são guardados pelo prazo exigido pela legislação fiscal e de defesa do consumidor.</p>
                        </Secao>
                        <Secao titulo="Seus direitos">
                            <p>Pela LGPD, você pode a qualquer momento pedir para <strong>acessar, corrigir, atualizar ou excluir</strong> seus dados, saber com quem foram compartilhados ou revogar consentimentos. Nome, WhatsApp e CPF podem ser editados direto em <em>Minha Conta</em>.</p>
                            <p>Para os demais pedidos, inclusive a exclusão da conta, fale com a gente {contato}.</p>
                        </Secao>
                        <Secao titulo="Segurança">
                            <p>Senhas são protegidas pelo sistema de autenticação do Google e nunca ficam visíveis para a loja. O acesso aos dados é restrito: cada cliente vê apenas as próprias informações.</p>
                        </Secao>
                    </React.Fragment>
                ),
                termos: (
                    <React.Fragment>
                        <p className="text-slate-600 dark:text-slate-300 mb-8 leading-relaxed">Ao usar o site e comprar na Elora Parfums, você concorda com estes termos. Leia com atenção.</p>
                        <Secao titulo="Cadastro">
                            <p>Para comprar é preciso criar uma conta com dados verdadeiros. Você é responsável por manter sua senha em segredo. Se suspeitar de uso indevido, troque a senha e avise a gente.</p>
                        </Secao>
                        <Secao titulo="Produtos, preços e estoque">
                            <p>Fazemos o possível para que fotos e descrições sejam fiéis. As cores podem variar um pouco conforme a tela. A descrição olfativa é uma referência, e a percepção do perfume varia de pessoa para pessoa.</p>
                            <p>Preços e disponibilidade podem mudar sem aviso. O valor que vale é o confirmado no momento do pagamento. Se um item ficar indisponível depois da compra, avisamos e devolvemos o valor integral.</p>
                        </Secao>
                        <Secao titulo="Pagamento">
                            <p>Os pagamentos são processados pela Asaas, por PIX ou cartão de crédito{cfg.parcelas > 1 ? ` (em até ${cfg.parcelas}x sem juros)` : ''}. Descontos para pagamento via PIX, quando houver, são os indicados no site no momento da compra. O pedido é confirmado quando o pagamento é aprovado.</p>
                        </Secao>
                        <Secao titulo="Entrega">
                            <p>O frete e o prazo estimado são mostrados no checkout, a partir do seu CEP. O prazo começa a contar depois da confirmação do pagamento. Quando o pedido é enviado, o código de rastreio aparece em <em>Minha Conta</em>.</p>
                            <p>Confira o endereço antes de pagar. Se o pedido voltar por endereço incorreto ou ausência repetida, combinamos o reenvio com você.</p>
                        </Secao>
                        {mostraCred && <Secao titulo="EloraCred">
                            <p>Em compras a partir do valor mínimo informado no checkout, você pode pagar uma entrada e o restante em parcelas mensais, sujeito a confirmação de identidade e análise de crédito. O preço no EloraCred pode ter um acréscimo em relação ao preço à vista (venda a prazo, Lei 13.455/2017); o valor à vista, o total a prazo e o custo efetivo aparecem antes da compra e no contrato. A aprovação não é garantida; se não for aprovado, você escolhe terminar a compra no cartão ou PIX com a entrada abatida, ou receber a entrada de volta. As condições completas (vencimentos, multa de 2% e juros de 1% ao mês em caso de atraso, quitação antecipada com redução proporcional do acréscimo) ficam no contrato aceito em "Minha Conta".</p>
                        </Secao>}
                        <Secao titulo="Cupons e promoções">
                            <p>Cupons têm regras próprias (por exemplo, validade, valor mínimo ou válido só na primeira compra) e não são cumulativos: é possível usar um cupom por pedido. Promoções valem enquanto durar o estoque ou pelo período anunciado.</p>
                        </Secao>
                        <Secao titulo="Trocas e devoluções">
                            <p>Seguem a nossa <button onClick={() => irPagina('trocas')} className="text-elora-gold font-semibold hover:underline">política de Trocas e Devoluções</button>, de acordo com o Código de Defesa do Consumidor.</p>
                        </Secao>
                        <Secao titulo="Privacidade">
                            <p>O tratamento dos seus dados está descrito na <button onClick={() => irPagina('privacidade')} className="text-elora-gold font-semibold hover:underline">Política de Privacidade</button>.</p>
                        </Secao>
                        <Secao titulo="Contato">
                            <p>Dúvidas sobre estes termos? Fale com a gente {contato}.</p>
                        </Secao>
                    </React.Fragment>
                )
            };

            return (
                <div className="max-w-3xl mx-auto px-4 py-12 sm:py-16 animate-fade-in">
                    <button onClick={voltar} className="flex items-center gap-2 text-slate-400 hover:text-elora-gold mb-8 text-xs uppercase tracking-widest font-semibold transition-colors"><Icon name="arrow-left" className="w-4 h-4" /> Voltar à Loja</button>
                    <h2 className="text-3xl sm:text-4xl font-serif mb-2">{PAGINAS_LEGAIS[pagina]}</h2>
                    <p className="text-xs text-slate-400 mb-10">Última atualização: {ATUALIZACAO_LEGAL}</p>
                    {conteudo[pagina]}
                    <div className="mt-12 pt-8 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-4 text-xs">
                        {Object.entries(PAGINAS_LEGAIS).filter(([k]) => k !== pagina).map(([k, nome]) => (
                            <button key={k} onClick={() => irPagina(k)} className="text-elora-gold font-bold uppercase tracking-widest hover:underline">{nome} →</button>
                        ))}
                    </div>
                </div>
            );
        }

        function AvisoCookies({ irPagina, darkMode }) {
            const [visivel, setVisivel] = useState(() => { try { return localStorage.getItem('elora_cookies_ok') !== '1'; } catch (e) { return true; } });
            if (!visivel) return null;
            const ok = () => { try { localStorage.setItem('elora_cookies_ok', '1'); } catch (e) {} setVisivel(false); };
            return (
                <div className="fixed bottom-0 inset-x-0 z-[60] p-3 sm:p-4 sm:pr-24 animate-fade-in" role="dialog" aria-label="Aviso de cookies">
                    <div className={`max-w-3xl mx-auto ${darkMode ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-700'} border shadow-2xl rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4`}>
                        <Icon name="cookie" className="w-6 h-6 text-elora-gold shrink-0 hidden sm:block" />
                        <p className="text-xs sm:text-sm leading-relaxed flex-1">
                            Usamos apenas o armazenamento essencial do navegador para manter seu login, sua sacola e seus favoritos. Não usamos cookies de publicidade. Saiba mais na nossa <button onClick={() => irPagina('privacidade')} className="text-elora-gold font-semibold hover:underline">Política de Privacidade</button>.
                        </p>
                        <button onClick={ok} className="w-full sm:w-auto bg-elora-gold text-white px-6 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors shrink-0">Entendi</button>
                    </div>
                </div>
            );
        }

        function WhatsAppButton() {
            return (
                <a href={linkWhats("Olá, Elora Parfums! Preciso de ajuda no site.")} aria-label="Falar no WhatsApp" target="_blank" rel="noreferrer" 
                   className="fixed bottom-[max(env(safe-area-inset-bottom),16px)] right-4 sm:bottom-6 sm:right-6 bg-[#25D366] p-3 sm:p-3.5 rounded-full shadow-2xl hover:bg-[#128C7E] transition-colors z-50 flex items-center justify-center hover:scale-110">
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
                        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.487-1.761-1.66-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51h-.57c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/>
                    </svg>
                </a>
            );
        }

        function LogoPremium({ onClick, isSmall = false, darkMode, compacto = false }) {
            const textColor = darkMode ? 'text-elora-gold' : 'text-elora-deepblue';
            const lineColor = darkMode ? 'bg-elora-gold' : 'bg-elora-deepblue';
            if (compacto) return (
                <div className="font-cinzel cursor-pointer flex flex-col items-start leading-none" onClick={onClick} role="link" aria-label="Elora Parfums - início">
                    <span className={`text-[26px] tracking-[0.14em] uppercase font-semibold pb-0.5 ${textColor}`}>ELORA</span>
                    <div className="flex items-center gap-1.5 pl-[2px]">
                        <span className={`block w-3 h-[1px] ${lineColor}`}></span>
                        <span className={`text-[8px] tracking-[0.32em] font-serif font-medium uppercase ${textColor}`}>Parfums</span>
                        <span className={`block w-3 h-[1px] ${lineColor}`}></span>
                    </div>
                </div>
            );
            
            return (
                <div className={`font-cinzel cursor-pointer flex flex-col items-center leading-none ${isSmall ? 'scale-75' : ''}`} onClick={onClick}>
                    <span className={`text-3xl sm:text-4xl md:text-5xl tracking-[0.15em] uppercase font-semibold drop-shadow-sm pb-1 ${textColor} transition-colors`}>ELORA</span>
                    <div className="flex items-center justify-center gap-2">
                        <span className={`block w-5 sm:w-7 h-[1px] ${lineColor} transition-colors`}></span>
                        <span className={`text-[10px] sm:text-[12px] tracking-[0.3em] font-serif font-medium uppercase ${textColor} transition-colors`}>Parfums</span>
                        <span className={`block w-5 sm:w-7 h-[1px] ${lineColor} transition-colors`}></span>
                    </div>
                </div>
            );
        }

        // CARTÃO DE PRODUTO AGORA RECEBE isFav E onToggleFav DE FORA
        // ===== Banner do EloraCred (desenhado em código, no visual da marca: azul-noite, estrelas e dourado) =====
        const ESTRELAS_SVG = (() => {
            let s = 7, r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
            let c = '';
            for (let i = 0; i < 160; i++) c += `<circle cx="${(r() * 1600).toFixed(0)}" cy="${(r() * 900).toFixed(0)}" r="${(r() * 1.3 + 0.3).toFixed(2)}" fill="#fff" opacity="${(r() * 0.6 + 0.25).toFixed(2)}"/>`;
            for (let i = 0; i < 14; i++) {
                const x = (r() * 1600).toFixed(0), y = (r() * 900).toFixed(0), k = (r() * 7 + 5).toFixed(1);
                c += `<g transform="translate(${x} ${y})" opacity="0.9"><circle r="${k * 0.9}" fill="url(#b)"/><path d="M0 -${k}L${k * 0.18} 0 0 ${k} -${k * 0.18} 0Z M-${k} 0 0 ${k * 0.18} ${k} 0 0 -${k * 0.18}Z" fill="#f8e7a8"/></g>`;
            }
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><radialGradient id="b"><stop offset="0" stop-color="#f8e7a8" stop-opacity=".55"/><stop offset="1" stop-color="#f8e7a8" stop-opacity="0"/></radialGradient></defs>${c}</svg>`;
            return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
        })();
        // Arabesco dourado dos cantos
        function CantoArabesco({ className, girar }) {
            return (
                <svg viewBox="0 0 200 200" className={className} style={{ transform: girar }} aria-hidden="true">
                    <g fill="none" stroke="url(#ouroCanto)" strokeWidth="2.2" strokeLinecap="round">
                        <path d="M8 120 C8 60 40 18 104 10" />
                        <path d="M24 96 C30 58 58 32 98 28 C78 40 72 58 84 70 C96 82 116 70 110 52" />
                        <path d="M10 150 C22 128 22 112 14 100" />
                        <path d="M150 10 C128 22 112 22 100 14" />
                        <path d="M52 52 C44 72 52 92 70 96" />
                        <path d="M40 132 C56 120 60 102 48 90" />
                        <path d="M132 40 C120 56 102 60 90 48" />
                    </g>
                    <g fill="url(#ouroCanto)"><circle cx="104" cy="10" r="3.5" /><circle cx="8" cy="120" r="3.5" /><path d="M60 60 l6 -10 l6 10 l-6 10z" /></g>
                    <defs><linearGradient id="ouroCanto" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f6e7b0" /><stop offset=".5" stopColor="#d4af37" /><stop offset="1" stopColor="#9c7a1e" /></linearGradient></defs>
                </svg>
            );
        }
        function SlideEloraCred({ ativo, logado, onClick }) {
            const cfg = useContext(ConfigLoja);
            const cr = cfg.crediario || CREDIARIO_PADRAO;
            const ouro = { backgroundImage: 'linear-gradient(180deg,#fbf0c4 0%,#e6c25a 38%,#c9a032 62%,#f3df95 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' };
            return (
                <div className="relative w-full h-full flex-shrink-0 flex items-center justify-center overflow-hidden" aria-hidden={!ativo} style={{ background: 'radial-gradient(ellipse at 50% 40%, #1d2b63 0%, #0f1a45 45%, #070d26 100%)' }}>
                    <div className="absolute inset-0 opacity-90" style={{ backgroundImage: ESTRELAS_SVG, backgroundSize: 'cover', backgroundPosition: 'center' }}></div>
                    <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 50% 42%, rgba(212,175,55,.16), transparent 55%)' }}></div>
                    <CantoArabesco className="absolute top-3 left-3 w-24 h-24 sm:w-44 sm:h-44 opacity-80" />
                    <CantoArabesco className="absolute top-3 right-3 w-24 h-24 sm:w-44 sm:h-44 opacity-80" girar="scaleX(-1)" />
                    <CantoArabesco className="absolute bottom-3 left-3 w-24 h-24 sm:w-44 sm:h-44 opacity-80" girar="scaleY(-1)" />
                    <CantoArabesco className="absolute bottom-3 right-3 w-24 h-24 sm:w-44 sm:h-44 opacity-80" girar="scale(-1,-1)" />
                    <div className="relative z-10 text-center px-6 max-w-3xl">
                        <p className="text-[10px] sm:text-xs tracking-[0.5em] font-semibold mb-3 sm:mb-4" style={ouro}>ELORA PARFUMS APRESENTA</p>
                        <h2 className="font-serif text-6xl sm:text-8xl md:text-9xl leading-none drop-shadow-[0_4px_24px_rgba(212,175,55,.35)]" style={ouro}>EloraCred</h2>
                        <svg viewBox="0 0 320 24" className="w-56 sm:w-80 mx-auto my-4 sm:my-6" aria-hidden="true">
                            <g stroke="#d4af37" strokeWidth="1.5" fill="none"><path d="M0 12 H120" /><path d="M200 12 H320" /><path d="M120 12 C132 2 146 2 152 12 C146 22 132 22 120 12" /><path d="M200 12 C188 2 174 2 168 12 C174 22 188 22 200 12" /></g>
                            <path d="M160 2 l8 10 l-8 10 l-8 -10z" fill="#e6c25a" />
                        </svg>
                        <p className="font-serif text-2xl sm:text-4xl text-white">{brl(cr.limitePadrao ?? 300)} <span style={ouro}>pré-aprovado</span> para você</p>
                        <p className="text-xs sm:text-base text-white/75 mt-2 sm:mt-3">Entrada no PIX + até {cr.maxParcelas}x no crediário · sem cartão de crédito</p>
                        <button type="button" onClick={onClick} tabIndex={ativo ? 0 : -1} className="mt-6 sm:mt-8 bg-gradient-to-r from-[#c9a032] via-[#e6c25a] to-[#c9a032] text-[#0a1128] px-7 sm:px-10 py-3.5 sm:py-4 text-xs font-bold uppercase tracking-widest rounded-md shadow-[0_10px_30px_rgba(212,175,55,.35)] hover:brightness-110 transition">
                            {logado ? 'Ver meu limite' : 'Criar conta e ver meu limite'}
                        </button>
                        <p className="text-[10px] text-white/45 mt-3">Sujeito à confirmação de identidade e análise de crédito.</p>
                    </div>
                </div>
            );
        }

        function ProductCard({ produto, onClick, onAddToCart, onBuyNow, darkMode, isFav, onToggleFav, vitrine }) {
            const [imgIndex, setImgIndex] = useState(0);
            
            const imagens = (produto.imagens && produto.imagens.filter(Boolean).length > 0) 
                ? produto.imagens.filter(Boolean) 
                : [produto.imagem || './royal-amber.jpeg'];

            const currentImg = imagens[imgIndex] || imagens[0];
            const precoSeguro = Number(produto.preco) || 0;
            const numVendidos = parseInt(produto.vendidos) || 0;
            const esgotado = estaEsgotado(produto);

            const nextImg = (e) => { e.preventDefault(); e.stopPropagation(); setImgIndex((prev) => (prev + 1) % imagens.length); };
            const prevImg = (e) => { e.preventDefault(); e.stopPropagation(); setImgIndex((prev) => (prev === 0 ? imagens.length - 1 : prev - 1)); };
            const toggleFav = (e) => { e.preventDefault(); e.stopPropagation(); onToggleFav(); };
            
            const shareWhats = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const text = encodeURIComponent(`Olha este perfume incrível na Elora Parfums: ${produto.marca} ${produto.nome} por ${brl(precoSeguro)}!\n\n${linkProduto(produto)}`);
                window.open(`https://wa.me/?text=${text}`, '_blank');
            };

            return (
                <div className={`group flex flex-col ${vitrine ? 'bg-white/[0.03] border-white/10 hover:border-elora-gold/40' : darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border shadow-lg hover:shadow-2xl transition-all duration-500 p-2.5 sm:p-5 rounded-xl relative`}>
                    <div className="absolute top-4 right-4 sm:top-6 sm:right-6 z-30 flex flex-col gap-2 opacity-100 lg:opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={toggleFav} aria-label={isFav ? 'Tirar dos favoritos' : 'Salvar nos favoritos'} className="bg-white/90 dark:bg-slate-800/90 p-2 rounded-full shadow hover:scale-110 transition-transform">
                            <Icon name="heart" className={`w-4 h-4 ${isFav ? 'fill-red-500 text-red-500' : 'text-slate-400'}`} />
                        </button>
                        <button onClick={shareWhats} aria-label="Compartilhar" className="hidden sm:block bg-white/90 dark:bg-slate-800/90 p-2 rounded-full shadow hover:scale-110 transition-transform hover:text-green-500">
                            <Icon name="share-2" className="w-4 h-4 text-slate-400" />
                        </button>
                    </div>

                    <div className={`relative overflow-hidden flex items-center justify-center cursor-pointer group/img ${vitrine ? 'aspect-[3/4] rounded-t-[999px] rounded-b-md bg-[#1b150c] ring-1 ring-elora-gold/40 shadow-[inset_0_-30px_40px_rgba(0,0,0,.45)] mb-0' : 'aspect-[4/5] bg-slate-50 dark:bg-slate-800 sm:p-4 mb-3 sm:mb-5 rounded-md'}`} onClick={() => onClick(produto)}>
                        {vitrine && <div className="absolute inset-0 z-10 pointer-events-none bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,196,120,.32),transparent_62%)]"></div>}
                        <div className={vitrine ? 'absolute bottom-2 left-1/2 -translate-x-1/2 z-20 flex gap-1.5 items-center whitespace-nowrap' : 'absolute top-2 left-2 sm:top-3 sm:left-3 z-20 flex flex-col gap-1.5 items-start'}>
                            {produto.categoria && <span className="bg-elora-gold text-white text-[8px] font-bold uppercase tracking-widest px-2 py-1 rounded-sm shadow-sm">{produto.categoria}</span>}
                            {produto.familia && <span className="hidden sm:inline bg-slate-900/80 backdrop-blur-sm text-slate-100 text-[8px] font-bold uppercase tracking-widest px-2 py-1 rounded-sm shadow-sm">{produto.familia}</span>}
                            {esgotado && <span className="bg-red-600 text-white text-[8px] font-bold uppercase tracking-widest px-2 py-1 rounded-sm shadow-sm">Esgotado</span>}
                        </div>
                        {descontoPct(produto) > 0 && !esgotado && <span className={`absolute ${vitrine ? 'top-[18%] left-1/2 -translate-x-1/2' : 'bottom-3 left-3'} z-20 bg-red-600 text-white text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full shadow-md`}>{descontoPct(produto)}% OFF</span>}
                        
                        <img src={currentImg} loading="lazy" decoding="async" className={`w-full h-full object-cover group-hover/img:scale-110 transition-transform duration-700 shadow-sm ${vitrine ? '' : 'rounded-md'}`} alt={produto.nome} />
                        
                        {imagens.length > 1 && (
                            <React.Fragment>
                                <button onClick={prevImg} className="absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white p-2 rounded-full text-slate-800 opacity-100 lg:opacity-0 lg:group-hover/img:opacity-100 transition-opacity shadow-md z-20"><Icon name="chevron-left" className="w-4 h-4"/></button>
                                <button onClick={nextImg} className="absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white p-2 rounded-full text-slate-800 opacity-100 lg:opacity-0 lg:group-hover/img:opacity-100 transition-opacity shadow-md z-20"><Icon name="chevron-right" className="w-4 h-4"/></button>
                                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-black/60 text-white text-[10px] font-bold px-3 py-1 rounded-full backdrop-blur-sm z-20">
                                    {imgIndex + 1} / {imagens.length}
                                </div>
                            </React.Fragment>
                        )}

                        <div className="absolute inset-0 bg-black/30 opacity-0 lg:group-hover/img:opacity-100 flex items-center justify-center transition-opacity duration-300 pointer-events-none z-10">
                            <span className="text-white text-xs font-bold uppercase tracking-widest border border-white px-4 py-2 rounded shadow-lg backdrop-blur-sm">Ver Detalhes</span>
                        </div>
                    </div>
                    
                    {vitrine && <div className="h-px mx-1 mb-3 sm:mb-5 bg-gradient-to-r from-transparent via-elora-gold/80 to-transparent shadow-[0_2px_12px_rgba(201,162,77,.6)]"></div>}
                    <div className="text-center mt-auto flex flex-col items-center z-20 relative">
                        <span className="text-elora-gold text-[10px] font-bold uppercase tracking-widest mb-1 block">{produto.marca}</span>
                        <h3 className="text-[15px] sm:text-lg font-serif mb-1 hover:text-elora-gold transition-colors cursor-pointer leading-tight" onClick={() => onClick(produto)}>{produto.nome}</h3>
                        
                        {numVendidos > 0 ? (
                            <div className="flex items-center gap-1 mb-2 mt-1">
                                <Icon name="flame" className="w-3 h-3 text-orange-500" />
                                <span className="text-[9px] text-slate-500 font-semibold tracking-wider uppercase">{numVendidos} {numVendidos === 1 ? 'vendido' : 'vendidos'}</span>
                            </div>
                        ) : <div className="mb-2"></div>}

                        <div className="mb-3 sm:mb-5 w-full"><BlocoPreco produto={produto} /></div>

                        {esgotado ? (
                            <div className="w-full py-3 text-[10px] font-bold uppercase tracking-widest rounded-md bg-slate-100 dark:bg-slate-800 text-slate-400 text-center">Esgotado</div>
                        ) : (
                        <div className="grid grid-cols-[44px_1fr] sm:grid-cols-2 gap-2 w-full">
                            <button onClick={() => onAddToCart(produto)} aria-label="Adicionar à sacola" className="w-full border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-slate-50 dark:hover:bg-slate-800 transition-all rounded-md flex justify-center items-center gap-1.5" title="Adicionar à Sacola">
                                <Icon name="shopping-bag" className="w-4 h-4" /> <span className="hidden sm:inline">Sacola</span>
                            </button>
                            <button onClick={() => onBuyNow(produto)} className="w-full bg-elora-gold border border-elora-gold text-white py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-slate-900 hover:border-slate-900 transition-all rounded-md flex justify-center items-center gap-1.5 shadow-lg shadow-elora-gold/20">
                                <Icon name="zap" className="w-4 h-4 hidden sm:block" /> Comprar
                            </button>
                        </div>
                        )}
                    </div>
                </div>
            );
        }

        // PÁGINA "MEUS FAVORITOS"
        function FavoritesPage({ produtos, favorites, onToggleFav, onAddToCart, onBuyNow, darkMode, voltarParaLoja, onSwitchProduct }) {
            const favoritedProducts = produtos.filter(p => favorites.includes(p.id));

            return (
                <div className="max-w-7xl mx-auto px-4 py-12 sm:py-20 animate-fade-in">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-8 md:mb-12 border-b border-slate-200 dark:border-slate-800 pb-6">
                        <div>
                            <h2 className="text-3xl md:text-4xl font-serif">Meus Favoritos</h2>
                            <p className="text-slate-400 mt-1 text-sm">{favoritedProducts.length} {favoritedProducts.length === 1 ? 'fragrância salva' : 'fragrâncias salvas'}</p>
                        </div>
                        <button onClick={voltarParaLoja} className="flex items-center gap-2 text-slate-400 hover:text-elora-gold text-xs font-semibold uppercase tracking-widest transition-colors"><Icon name="arrow-left" className="w-4 h-4" /> Voltar à Loja</button>
                    </div>

                    {favoritedProducts.length === 0 ? (
                        <div className="text-center py-16 border border-dashed border-slate-300 dark:border-slate-800 rounded-2xl p-8">
                            <Icon name="heart" className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-4 opacity-80" />
                            <h3 className="text-2xl font-serif mb-2">Sua lista de desejos está vazia</h3>
                            <p className="text-slate-500 mb-6">Explore nosso catálogo e salve as suas fragrâncias favoritas para não as perder de vista.</p>
                            <button onClick={voltarParaLoja} className="bg-elora-gold text-white px-8 py-3 text-xs font-bold uppercase tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-lg shadow-elora-gold/20">Ver Catálogo</button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-8">
                            {favoritedProducts.map((produto) => (
                                <ProductCard 
                                    key={produto.id} 
                                    produto={produto} 
                                    onClick={onSwitchProduct} 
                                    onAddToCart={onAddToCart} 
                                    onBuyNow={onBuyNow}
                                    darkMode={darkMode}
                                    isFav={true}
                                    onToggleFav={() => onToggleFav(produto.id)}
                                />
                            ))}
                        </div>
                    )}
                </div>
            );
        }

        function ProductModal({ produto, todosProdutos, onSwitchProduct, onClose, onAddToCart, onBuyNow, darkMode }) {
            const [imgAtiva, setImgAtiva] = useState(0);
            
            const imagensArray = (produto.imagens && produto.imagens.filter(Boolean).length > 0) ? produto.imagens.filter(Boolean) : [produto.imagem || './royal-amber.jpeg'];
            const precoSeguro = Number(produto.preco) || 0;
            const numVendidos = parseInt(produto.vendidos) || 0;
            const [copiado, setCopiado] = useState(false);
            const compartilhar = async () => {
                const url = linkProduto(produto);
                const titulo = `${produto.marca} ${produto.nome} | Elora Parfums`;
                try {
                    if (navigator.share) { await navigator.share({ title: titulo, url }); return; }
                } catch (e) { if (e && e.name === 'AbortError') return; }
                try { await navigator.clipboard.writeText(url); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }
                catch (e) { window.open(`https://wa.me/?text=${encodeURIComponent(titulo + '\n' + url)}`, '_blank'); }
            };

            const similares = todosProdutos.filter(p => p.id !== produto.id && (p.familia === produto.familia || p.categoria === produto.categoria)).slice(0, 4);

            return (
                <div className="fixed inset-0 bg-slate-900/80 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 backdrop-blur-md" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
                    <div className={`${darkMode ? 'bg-slate-900 text-slate-100 border-slate-800' : 'bg-white text-slate-900 border-slate-200'} border p-5 pb-0 sm:p-8 max-w-4xl w-full relative animate-fade-in shadow-2xl rounded-t-2xl sm:rounded-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh] overflow-y-auto`}>
                        <button onClick={onClose} aria-label="Fechar" className="absolute top-3 right-3 sm:top-4 sm:right-4 w-10 h-10 rounded-full bg-white/80 dark:bg-slate-800/80 flex items-center justify-center text-slate-500 hover:text-elora-gold transition-colors z-30"><Icon name="x" className="w-6 h-6" /></button>
                        
                        <div className="flex flex-col md:flex-row gap-8">
                            <div className="w-full md:w-1/2 flex flex-col gap-4">
                                <div className={`flex items-center justify-center ${darkMode ? 'bg-slate-800' : 'bg-slate-50'} rounded-xl p-4 h-72 sm:h-96 relative`}>
                                    <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5 items-start">
                                        {produto.categoria && <span className="bg-elora-gold text-white text-[9px] font-bold uppercase tracking-widest px-2 py-1 rounded-sm shadow-sm">{produto.categoria}</span>}
                                        {produto.familia && <span className="bg-slate-900/80 backdrop-blur-sm text-slate-100 text-[9px] font-bold uppercase tracking-widest px-2 py-1 rounded-sm shadow-sm">{produto.familia}</span>}
                                        {descontoPct(produto) > 0 && <span className="bg-red-600 text-white text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full shadow-md">{descontoPct(produto)}% OFF</span>}
                                    </div>
                                    <img src={imagensArray[imgAtiva] || imagensArray[0]} loading="lazy" decoding="async" alt={produto.nome} className="w-full h-full object-contain rounded-md transition-opacity duration-300" />
                                </div>
                                {imagensArray.length > 1 && (
                                    <div className="flex gap-2 overflow-x-auto hide-scrollbar pb-2">
                                        {imagensArray.map((img, index) => (
                                            <button key={index} onClick={() => setImgAtiva(index)} className={`flex-shrink-0 w-16 h-16 rounded-md border-2 overflow-hidden transition-all ${imgAtiva === index ? 'border-elora-gold opacity-100 scale-105' : 'border-transparent opacity-60 hover:opacity-100'}`}>
                                                <img src={img} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            
                            <div className="w-full md:w-1/2 flex flex-col">
                                <span className="text-elora-gold text-[10px] font-bold uppercase tracking-widest mb-1">{produto.marca}</span>
                                <h2 className="text-3xl sm:text-4xl font-serif mb-2 leading-tight">{produto.nome}</h2>
                                
                                <div className="flex items-center justify-between gap-3 mb-4 text-slate-500">
                                    {numVendidos > 0 ? (
                                        <span className="flex items-center gap-1"><Icon name="flame" className="w-4 h-4 text-orange-500" /><span className="text-xs font-semibold tracking-wider uppercase">{numVendidos} {numVendidos === 1 ? 'vendido' : 'vendidos'}</span></span>
                                    ) : <span></span>}
                                    <button onClick={compartilhar} className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest hover:text-elora-gold transition-colors">
                                        <Icon name={copiado ? "check" : "share-2"} className="w-4 h-4" /> {copiado ? 'Link copiado!' : 'Compartilhar'}
                                    </button>
                                </div>

                                <div className="mb-6 border-b border-slate-200 dark:border-slate-800 pb-6"><BlocoPreco produto={produto} grande /></div>
                                
                                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 sm:p-5 rounded-lg border border-slate-200 dark:border-slate-700 mb-8">
                                    <h4 className="text-[10px] font-bold uppercase tracking-widest text-slate-800 dark:text-slate-200 mb-4 flex items-center gap-2">
                                        <Icon name="wind" className="w-4 h-4 text-elora-gold"/> Pirâmide Olfativa
                                    </h4>
                                    <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                                        <div className="flex gap-3"><span className="font-bold w-16 uppercase tracking-wider text-[9px] pt-0.5 text-slate-400">Topo</span> <span>{produto.notasTopo || 'Notas frescas, florais brancas e cítricas.'}</span></div>
                                        <div className="flex gap-3"><span className="font-bold w-16 uppercase tracking-wider text-[9px] pt-0.5 text-slate-400">Coração</span> <span>{produto.notasCoracao || 'Especiarias orientais, jasmim e lavanda.'}</span></div>
                                        <div className="flex gap-3"><span className="font-bold w-16 uppercase tracking-wider text-[9px] pt-0.5 text-slate-400">Fundo</span> <span>{produto.notasFundo || 'Madeiras nobres, oud clássico e âmbar quente.'}</span></div>
                                    </div>
                                </div>
                                
                                {estaEsgotado(produto) ? (
                                    <div className="w-full mt-auto py-4 text-xs font-bold uppercase tracking-widest rounded-md bg-slate-100 dark:bg-slate-800 text-slate-400 text-center">Esgotado no momento</div>
                                ) : (
                                <div className={`sticky bottom-0 -mx-5 px-5 py-3 sm:static sm:mx-0 sm:px-0 sm:py-0 mt-auto z-20 border-t sm:border-0 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'}`}>
                                    <div className="grid grid-cols-[auto_1fr] sm:grid-cols-2 gap-3 w-full">
                                        <button onClick={() => { onAddToCart(produto); onClose(); }} aria-label="Adicionar à sacola" className="w-full border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 px-4 py-4 text-xs font-bold uppercase tracking-wider sm:tracking-widest hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors rounded-md flex items-center justify-center gap-2">
                                            <Icon name="shopping-bag" className="w-4 h-4" /> <span className="hidden sm:inline">Adicionar à Sacola</span>
                                        </button>
                                        <button onClick={() => { onBuyNow(produto); onClose(); }} className="w-full bg-elora-gold text-white py-4 text-xs font-bold uppercase tracking-wider sm:tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-lg shadow-elora-gold/20 flex items-center justify-center gap-2">
                                            <Icon name="zap" className="w-4 h-4" /> Comprar · {brl(precoSeguro)}
                                        </button>
                                    </div>
                                </div>
                                )}
                            </div>
                        </div>

                        {similares.length > 0 && (
                            <div className="w-full mt-12 pt-8 pb-6 sm:pb-0 border-t border-slate-200 dark:border-slate-800">
                                <h3 className="text-xl sm:text-2xl font-serif mb-6 text-center">Você também vai amar...</h3>
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
                                    {similares.map(sim => (
                                        <div key={sim.id} className="cursor-pointer group text-center" onClick={() => { setImgAtiva(0); onSwitchProduct(sim); }}>
                                            <div className="relative aspect-[4/5] bg-slate-50 dark:bg-slate-800 overflow-hidden rounded-md mb-3">
                                                <img src={sim.imagens ? sim.imagens[0] : sim.imagem} loading="lazy" decoding="async" className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700" alt={sim.nome} />
                                            </div>
                                            <p className="text-[9px] text-elora-gold font-bold uppercase tracking-widest mb-1">{sim.marca}</p>
                                            <p className="text-sm font-serif truncate hover:text-elora-gold transition-colors">{sim.nome}</p>
                                            <p className="text-xs font-bold mt-1 text-slate-700 dark:text-slate-200">{brl(Number(sim.preco))}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            );
        }

        // ===== QUIZ: recomenda pelos 4 critérios =====
        const QUIZ_PERGUNTAS = [
            { campo: 'genero', pergunta: 'Para quem é a fragrância?', opcoes: [
                { valor: 'Feminino', texto: 'Para Ela', icone: 'flower-2' },
                { valor: 'Masculino', texto: 'Para Ele', icone: 'crown' },
                { valor: 'Todos', texto: 'Tanto faz / Presente', icone: 'gift' } ] },
            { campo: 'estilo', pergunta: 'Qual estilo de cheiro você mais gosta?', opcoes: [
                { valor: 'doce', texto: 'Doces & Gourmand', icone: 'candy' },
                { valor: 'floral', texto: 'Florais & Delicados', icone: 'flower' },
                { valor: 'amadeirado', texto: 'Madeiras, Oud & Especiarias', icone: 'trees' },
                { valor: 'fresco', texto: 'Frescos & Cítricos', icone: 'citrus' } ] },
            { campo: 'intensidade', pergunta: 'Qual a intensidade ideal?', opcoes: [
                { valor: 'suave', texto: 'Suave e Elegante', icone: 'feather' },
                { valor: 'forte', texto: 'Forte e Marcante', icone: 'flame' } ] },
            { campo: 'ocasiao', pergunta: 'Onde pretende usar essa joia?', opcoes: [
                { valor: 'dia', texto: 'Dia a dia e Trabalho', icone: 'sun' },
                { valor: 'noite', texto: 'Noite e Eventos Especiais', icone: 'moon' } ] }
        ];

        // Peso de cada família olfativa para cada resposta
        const QUIZ_FAMILIAS = {
            estilo: {
                doce: { Adocicado: 3, Oriental: 2, Floral: 1 },
                floral: { Floral: 3, Adocicado: 1, Fresco: 1 },
                amadeirado: { Amadeirado: 3, Especiado: 3, Oriental: 2 },
                fresco: { Fresco: 3, Floral: 1 }
            },
            intensidade: {
                suave: { Fresco: 2, Floral: 2, Adocicado: 1 },
                forte: { Oriental: 2, Amadeirado: 2, Especiado: 2, Adocicado: 1 }
            },
            ocasiao: {
                dia: { Fresco: 2, Floral: 2 },
                noite: { Oriental: 2, Amadeirado: 1, Especiado: 1, Adocicado: 1 }
            }
        };
        // Palavras nas notas que reforçam cada estilo
        const QUIZ_NOTAS = {
            doce: ['baunilha', 'caramelo', 'chocolate', 'mel', 'praliné', 'pralinê', 'açúcar', 'acucar', 'tonka', 'frutas vermelhas', 'café', 'cafe', 'coco'],
            floral: ['rosa', 'jasmim', 'flor', 'peônia', 'peonia', 'lírio', 'lirio', 'orquídea', 'orquidea', 'tuberosa', 'violeta', 'magnólia', 'magnolia'],
            amadeirado: ['oud', 'madeira', 'sândalo', 'sandalo', 'cedro', 'vetiver', 'patchouli', 'âmbar', 'ambar', 'couro', 'canela', 'cardamomo', 'açafrão', 'acafrao', 'pimenta', 'incenso', 'tabaco'],
            fresco: ['bergamota', 'limão', 'limao', 'laranja', 'cítric', 'citric', 'menta', 'hortelã', 'lavanda', 'marinh', 'aquátic', 'aquatic', 'maçã', 'maca', 'gengibre', 'chá', 'cha verde']
        };

        const recomendarPerfumes = (produtos, r) => {
            const disponiveis = produtos.filter(p => !estaEsgotado(p));
            let base = r.genero && r.genero !== 'Todos' ? disponiveis.filter(p => p.categoria === r.genero) : disponiveis;
            if (!base.length) base = disponiveis;
            return base.map(p => {
                const fam = p.familia || '';
                const notas = [p.notasTopo, p.notasCoracao, p.notasFundo].filter(Boolean).join(' ').toLowerCase();
                let pontos = 0;
                ['estilo', 'intensidade', 'ocasiao'].forEach(c => { pontos += ((QUIZ_FAMILIAS[c][r[c]] || {})[fam]) || 0; });
                const acertos = (QUIZ_NOTAS[r.estilo] || []).filter(k => notas.includes(k)).length;
                pontos += Math.min(acertos, 3);
                pontos += Math.min(parseInt(p.vendidos) || 0, 20) / 100; // desempate: mais vendidos
                return { p, pontos };
            }).sort((x, y) => y.pontos - x.pontos).map(x => x.p);
        };

        function QuizModal({ onClose, produtos, onAddToCart, onVerProduto, darkMode }) {
            const [step, setStep] = useState(0);
            const [respostas, setRespostas] = useState({});
            const [resultado, setResultado] = useState(null);

            const responder = (campo, valor) => {
                const novas = { ...respostas, [campo]: valor };
                setRespostas(novas);
                if (step < QUIZ_PERGUNTAS.length - 1) setStep(step + 1);
                else setResultado(recomendarPerfumes(produtos, novas).slice(0, 3));
            };
            const refazer = () => { setStep(0); setRespostas({}); setResultado(null); };
            const textoDe = (campo) => { const q = QUIZ_PERGUNTAS.find(x => x.campo === campo); const o = q && q.opcoes.find(x => x.valor === respostas[campo]); return o ? o.texto : ''; };

            const btn = `w-full border ${darkMode ? 'border-slate-800 bg-slate-800 text-slate-300' : 'border-slate-200 bg-slate-50 text-slate-600'} hover:border-elora-gold hover:text-elora-gold py-4 px-4 text-sm transition-all uppercase tracking-widest font-semibold rounded-md flex items-center justify-center gap-3`;
            const q = QUIZ_PERGUNTAS[step];
            const vazio = produtos.filter(p => !estaEsgotado(p)).length === 0;

            return (
                <div className="fixed inset-0 bg-slate-900/60 z-[100] flex items-center justify-center p-4 backdrop-blur-md">
                    <div className={`${darkMode ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'} border p-6 sm:p-10 max-w-lg w-full relative animate-fade-in shadow-2xl rounded-xl max-h-[92vh] overflow-y-auto`}>
                        <button onClick={onClose} className="absolute top-4 right-4 text-slate-400 hover:text-elora-gold transition-colors z-20" aria-label="Fechar"><Icon name="x" className="w-6 h-6" /></button>
                        {vazio ? (
                            <div className="text-center py-8">
                                <Icon name="flask-conical" className="w-12 h-12 text-elora-gold mx-auto mb-6" />
                                <h3 className="text-2xl font-serif mb-2">Catálogo em preparação</h3>
                                <p className="text-slate-500 text-sm">Volte em breve para descobrir sua fragrância ideal.</p>
                            </div>
                        ) : !resultado ? (
                            <div className="text-center">
                                <Icon name="flask-conical" className="w-12 h-12 text-elora-gold mx-auto mb-5" />
                                <h3 className="text-3xl font-serif mb-2">Descubra sua Assinatura</h3>
                                <p className="text-slate-500 text-xs mb-4 tracking-widest uppercase font-semibold">Etapa {step + 1} de {QUIZ_PERGUNTAS.length}</p>
                                <div className="flex gap-1.5 justify-center mb-8">{QUIZ_PERGUNTAS.map((_, i) => <span key={i} className={`h-1 w-10 rounded-full ${i <= step ? 'bg-elora-gold' : 'bg-slate-200 dark:bg-slate-700'}`}></span>)}</div>
                                <div key={step} className="animate-fade-in space-y-3">
                                    <p className="text-lg text-slate-500 mb-6 font-medium">{q.pergunta}</p>
                                    {q.opcoes.map(o => (
                                        <button key={o.valor} onClick={() => responder(q.campo, o.valor)} className={btn}><Icon name={o.icone} className="w-4 h-4" /> {o.texto}</button>
                                    ))}
                                </div>
                                {step > 0 && <button onClick={() => setStep(step - 1)} className="mt-6 text-xs text-slate-400 hover:text-elora-gold uppercase tracking-widest font-semibold">← Voltar</button>}
                            </div>
                        ) : (
                            <div className="text-center animate-fade-in">
                                <h3 className="text-3xl font-serif text-elora-gold mb-2">Seu Par Perfeito</h3>
                                <p className="text-slate-500 text-xs mb-6">Para quem gosta de <strong>{textoDe('estilo').toLowerCase()}</strong>, {textoDe('intensidade').toLowerCase()}, para {textoDe('ocasiao').toLowerCase()}.</p>
                                {resultado.length === 0 ? <p className="text-slate-500 py-8">Nenhum perfume disponível agora.</p> : (
                                    <React.Fragment>
                                        <div className={`${darkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-100'} border p-5 flex flex-col items-center mb-5 rounded-xl`}>
                                            <img src={getImagemPrincipal(resultado[0])} className="w-36 h-36 object-cover mb-4 rounded-md shadow-md cursor-pointer" alt={resultado[0].nome} onClick={() => onVerProduto(resultado[0])} />
                                            <span className="text-elora-gold text-[10px] font-bold uppercase tracking-widest block mb-1">{resultado[0].marca}</span>
                                            <h4 className="text-2xl font-serif">{resultado[0].nome}</h4>
                                            {resultado[0].familia && <p className="text-[10px] uppercase tracking-widest text-slate-400 mt-1">Família {resultado[0].familia}</p>}
                                            <p className="text-elora-gold font-medium text-xl mt-2">{brl((Number(resultado[0].preco) || 0))}</p>
                                            <div className="grid grid-cols-2 gap-2 w-full mt-4">
                                                <button onClick={() => onVerProduto(resultado[0])} className="border border-slate-300 dark:border-slate-600 py-3 text-[10px] font-bold uppercase tracking-widest rounded-md hover:border-elora-gold">Ver Detalhes</button>
                                                <button onClick={() => onAddToCart(resultado[0])} className="bg-elora-gold text-white py-3 text-[10px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors">Adicionar à Sacola</button>
                                            </div>
                                        </div>
                                        {resultado.length > 1 && (
                                            <div>
                                                <p className="text-[10px] uppercase tracking-widest text-slate-400 font-bold mb-3">Também combinam com você</p>
                                                <div className="grid grid-cols-2 gap-3">
                                                    {resultado.slice(1).map(p => (
                                                        <button key={p.id} onClick={() => onVerProduto(p)} className="text-left group">
                                                            <img src={getImagemPrincipal(p)} className="w-full aspect-square object-cover rounded-md mb-2 group-hover:opacity-80" alt={p.nome} />
                                                            <p className="text-[9px] text-elora-gold font-bold uppercase tracking-widest">{p.marca}</p>
                                                            <p className="text-sm font-serif truncate">{p.nome}</p>
                                                            <p className="text-xs font-bold">{brl((Number(p.preco) || 0))}</p>
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </React.Fragment>
                                )}
                                <button onClick={refazer} className="mt-6 text-xs text-slate-400 hover:text-elora-gold uppercase tracking-widest font-semibold">Refazer o quiz</button>
                            </div>
                        )}
                    </div>
                </div>
            );
        }

        function AuthModal({ onClose, onSuccess, mensagemExtra, darkMode, modoInicial }) {
            const [verSenha, setVerSenha] = useState(false);
            const [viewMode, setViewMode] = useState(modoInicial || 'login'); 
            const [loading, setLoading] = useState(false);
            const [formData, setFormData] = useState({ nome: '', email: '', telefone: '', cpf: '', senha: '', confirmarSenha: '' });
            const [aceiteTermos, setAceiteTermos] = useState(false);

            const handleChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value });

            const checkPasswordStrength = (pass) => {
                let score = 0;
                if (pass.length >= 6) score++;
                if (/[A-Z]/.test(pass)) score++;
                if (/[a-z]/.test(pass)) score++;
                if (/[0-9]/.test(pass)) score++;
                if (/[^A-Za-z0-9]/.test(pass)) score++;
                return score;
            };

            const strengthScore = checkPasswordStrength(formData.senha);
            let strengthColor = "bg-slate-200 dark:bg-slate-700";
            let strengthLabel = "";
            if (formData.senha.length > 0) {
                if (strengthScore <= 2) { strengthColor = "bg-red-500"; strengthLabel = "Fraca"; }
                else if (strengthScore === 3 || strengthScore === 4) { strengthColor = "bg-yellow-400"; strengthLabel = "Média"; }
                else if (strengthScore === 5) { strengthColor = "bg-emerald-500"; strengthLabel = "Forte"; }
            }

            const handleSubmit = async (e) => {
                e.preventDefault();
                const { db, auth, doc, setDoc, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail } = await getFb();
                const email = formData.email.trim().toLowerCase();

                if (viewMode === 'register') {
                    if (formData.senha !== formData.confirmarSenha) { alert("As senhas não coincidem. Por favor, verifique a digitação."); return; }
                    if (!aceiteTermos) { alert("Para criar sua conta, é preciso aceitar os Termos de Uso e a Política de Privacidade."); return; }
                    if (strengthScore < 5) { alert("Sua senha precisa ter pelo menos 6 caracteres, com letra maiúscula, minúscula, número e um caractere especial (!@#$)."); return; }
                }

                setLoading(true);
                try {
                    if (viewMode === 'forgot') {
                        try { await sendPasswordResetEmail(auth, email); } catch (err) {
                            if (err.code === 'auth/invalid-email') { alert('E-mail inválido.'); return; }
                        }
                        // Mensagem neutra: não revela se o e-mail tem conta.
                        alert("Se houver uma conta com este e-mail, você receberá um link para redefinir a senha em instantes. Confira também a caixa de spam.");
                        setViewMode('login');
                        return;
                    }

                    if (viewMode === 'register') {
                        const cred = await createUserWithEmailAndPassword(auth, email, formData.senha);
                        const perfil = { nome: formData.nome.trim(), email, cpf: formData.cpf.trim(), telefone: formData.telefone.trim(), dataCadastro: new Date().toISOString(), aceiteTermosEm: new Date().toISOString(), versaoTermos: ATUALIZACAO_LEGAL };
                        await setDoc(doc(db, 'usuarios', cred.user.uid), perfil);
                        onSuccess({ uid: cred.user.uid, email, nome: perfil.nome, cpf: perfil.cpf, telefone: perfil.telefone, role: ADMIN_UIDS.includes(cred.user.uid) ? 'admin' : 'cliente' });
                        return;
                    }

                    const cred = await signInWithEmailAndPassword(auth, email, formData.senha);
                    onSuccess(await montarUsuario(cred.user));
                } catch (err) {
                    console.error(err);
                    alert(traduzirErroAuth(err.code));
                    if (err.code === 'auth/email-already-in-use') setViewMode('login');
                } finally {
                    setLoading(false);
                }
            };

            return (
                <div className="fixed inset-0 bg-slate-900/80 z-[200] flex items-center justify-center p-3 sm:p-4 backdrop-blur-md">
                    <div className={`${darkMode ? 'bg-slate-900 text-slate-100 border-slate-800' : 'bg-white text-slate-900 border-slate-200'} border p-6 sm:p-8 max-w-md w-full relative animate-fade-in shadow-2xl rounded-2xl max-h-[95vh] overflow-y-auto`}>
                        <button onClick={onClose} className="absolute top-4 right-4 text-slate-400 hover:text-elora-gold transition-colors z-20" aria-label="Fechar"><Icon name="x" className="w-6 h-6" /></button>
                        
                        <div className="text-center mb-6 mt-2">
                            <Icon name={viewMode === 'forgot' ? "key" : "user"} className="w-10 h-10 text-elora-gold mx-auto mb-2" />
                            <h3 className="text-2xl font-serif">
                                {viewMode === 'login' ? 'Acessar Sua Conta' : viewMode === 'register' ? 'Criar Sua Conta' : 'Recuperar Senha'}
                            </h3>
                            {viewMode === 'forgot' && <p className="text-xs text-slate-500 mt-2">Enviaremos um link de redefinição para o seu e-mail.</p>}
                            {mensagemExtra && viewMode === 'login' && <p className="text-xs text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5 rounded-md mt-2 font-medium">{mensagemExtra}</p>}
                        </div>

                        <form onSubmit={handleSubmit} className="space-y-4">
                            {viewMode === 'register' && <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Nome Completo *</label><input name="nome" value={formData.nome} onChange={handleChange} required className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="Ex: Maria Silva" /></div>}
                            
                            <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">E-mail *</label><input type="email" autoComplete="email" name="email" value={formData.email} onChange={handleChange} required className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="seu@email.com" /></div>
                            
                            {viewMode === 'register' && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">CPF *</label><input name="cpf" value={formData.cpf} onChange={handleChange} required className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="000.000.000-00" /></div>
                                    <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">WhatsApp *</label><input name="telefone" value={formData.telefone} onChange={handleChange} required className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="(11) 99999-9999" /></div>
                                </div>
                            )}

                            {viewMode !== 'forgot' && (
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Senha *</label>
                                        <div className="relative">
                                            <input type={verSenha ? 'text' : 'password'} name="senha" value={formData.senha} onChange={handleChange} required autoComplete={viewMode === 'register' ? 'new-password' : 'current-password'} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 pr-12 text-base sm:text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="••••••••" />
                                            <button type="button" onClick={() => setVerSenha(v => !v)} aria-label={verSenha ? 'Esconder a senha' : 'Mostrar a senha'} className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-slate-400 hover:text-elora-gold"><Icon name={verSenha ? 'eye-off' : 'eye'} className="w-5 h-5" /></button>
                                        </div>
                                        
                                        {viewMode === 'register' && (
                                            <div className="mt-2">
                                                <div className="flex gap-1 h-1 w-full rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                                                    <div className={`h-full transition-all duration-300 ${strengthScore >= 1 ? strengthColor : 'bg-transparent'} w-1/5`}></div>
                                                    <div className={`h-full transition-all duration-300 ${strengthScore >= 2 ? strengthColor : 'bg-transparent'} w-1/5`}></div>
                                                    <div className={`h-full transition-all duration-300 ${strengthScore >= 3 ? strengthColor : 'bg-transparent'} w-1/5`}></div>
                                                    <div className={`h-full transition-all duration-300 ${strengthScore >= 4 ? strengthColor : 'bg-transparent'} w-1/5`}></div>
                                                    <div className={`h-full transition-all duration-300 ${strengthScore >= 5 ? strengthColor : 'bg-transparent'} w-1/5`}></div>
                                                </div>
                                                <p className="text-[9px] text-slate-500 mt-1 flex justify-between">
                                                    <span>Mín. 6 chars, Maiúscula, número e !@#$</span>
                                                    {strengthLabel && <strong className={strengthScore < 5 ? "text-slate-500" : "text-emerald-500"}>{strengthLabel}</strong>}
                                                </p>
                                            </div>
                                        )}
                                    </div>
                                    
                                    {viewMode === 'register' && (
                                        <div>
                                            <label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Confirmar Senha *</label>
                                            <input type="password" name="confirmarSenha" value={formData.confirmarSenha} onChange={handleChange} required className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`} placeholder="••••••••" />
                                            {formData.confirmarSenha && formData.senha !== formData.confirmarSenha && <p className="text-[10px] text-red-500 mt-1">As senhas não coincidem.</p>}
                                        </div>
                                    )}
                                </div>
                            )}

                            {viewMode === 'register' && (
                                <label className="flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400 cursor-pointer leading-relaxed">
                                    <input type="checkbox" checked={aceiteTermos} onChange={e => setAceiteTermos(e.target.checked)} className="mt-0.5 w-4 h-4 accent-elora-gold shrink-0" />
                                    <span>Li e aceito os <a href="#termos" target="_blank" rel="noreferrer" className="text-elora-gold font-semibold hover:underline">Termos de Uso</a> e a <a href="#privacidade" target="_blank" rel="noreferrer" className="text-elora-gold font-semibold hover:underline">Política de Privacidade</a>.</span>
                                </label>
                            )}

                            <button type="submit" disabled={loading} className="w-full bg-elora-gold text-white py-4 mt-2 text-xs font-bold uppercase tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-lg shadow-elora-gold/20 flex items-center justify-center gap-2">
                                {loading ? <Icon name="loader-2" className="w-5 h-5 animate-spin" /> : (viewMode === 'login' ? 'Entrar na Conta' : viewMode === 'register' ? 'Cadastrar e Continuar' : 'Enviar Link de Recuperação')}
                            </button>
                        </form>

                        <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 text-xs font-medium">
                            {viewMode === 'login' && (
                                <div className="flex justify-between items-center">
                                    <button type="button" onClick={() => setViewMode('register')} className="text-slate-500 hover:text-elora-gold transition-colors font-bold uppercase tracking-wider text-[10px]">Criar conta</button>
                                    <button type="button" onClick={() => setViewMode('forgot')} className="text-slate-500 hover:text-elora-gold transition-colors font-bold uppercase tracking-wider text-[10px]">Esqueci minha senha</button>
                                </div>
                            )}
                            {viewMode !== 'login' && (
                                <div className="text-center">
                                    <button type="button" onClick={() => setViewMode('login')} className="text-slate-500 hover:text-elora-gold transition-colors flex items-center justify-center gap-1 mx-auto font-bold uppercase tracking-wider text-[10px]"><Icon name="arrow-left" className="w-3 h-3"/> Voltar para o Login</button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        function CartSidebar({ isOpen, onClose, cart, removeFromCart, alterarQtd, onCheckout, darkMode }) {
            const cfgLoja = useContext(ConfigLoja);
            if (!isOpen) return null;
            const total = totalCarrinho(cart);

            return (
                <div className="fixed inset-0 z-[100] flex justify-end">
                    <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onClose}></div>
                    <div className={`${darkMode ? 'bg-slate-900 text-slate-100 border-l-slate-800' : 'bg-white text-slate-900 border-l-slate-200'} w-full sm:w-96 h-full relative z-10 flex flex-col animate-slide-in-right border-l shadow-2xl`}>
                        <div className="flex items-center justify-between p-6 border-b border-slate-200 dark:border-slate-800">
                            <h2 className="text-xl font-serif flex items-center gap-2"><Icon name="shopping-bag" className="w-5 h-5 text-elora-gold" /> Sua Sacola</h2>
                            <button onClick={onClose} className="text-slate-400 hover:text-elora-gold transition-colors"><Icon name="x" className="w-6 h-6" /></button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-6 space-y-6">
                            {cart.length === 0 ? (
                                <div className="text-center text-slate-400 py-12">
                                    <p className="mb-4">Sua sacola está vazia.</p>
                                    <button onClick={onClose} className="text-elora-gold font-bold text-xs uppercase tracking-widest hover:underline">Continuar comprando</button>
                                </div>
                            ) : (
                                cart.map((item) => (
                                    <div key={item.id} className="flex gap-4 items-center">
                                        <img src={getImagemPrincipal(item)} loading="lazy" alt={item.nome} className="w-16 h-16 object-cover rounded-md bg-slate-100 dark:bg-slate-800" />
                                        <div className="flex-1 min-w-0">
                                            <p className="font-serif text-sm truncate">{item.nome}</p>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">{item.marca}</p>
                                            <div className="flex items-center justify-between mt-2">
                                                <div className="flex items-center border border-slate-200 dark:border-slate-700 rounded-md">
                                                    <button onClick={() => alterarQtd(item.id, -1)} className="px-2 py-1 text-slate-500 hover:text-elora-gold" aria-label="Diminuir"><Icon name="minus" className="w-3 h-3" /></button>
                                                    <span className="text-xs font-bold w-6 text-center">{qtdItem(item)}</span>
                                                    <button onClick={() => alterarQtd(item.id, 1)} className="px-2 py-1 text-slate-500 hover:text-elora-gold" aria-label="Aumentar"><Icon name="plus" className="w-3 h-3" /></button>
                                                </div>
                                                <p className="font-medium text-sm">{brl(((Number(item.preco) || 0) * qtdItem(item)))}</p>
                                            </div>
                                        </div>
                                        <button onClick={() => removeFromCart(item.id)} className="text-red-400 hover:text-red-600 p-2" aria-label="Remover"><Icon name="trash-2" className="w-4 h-4" /></button>
                                    </div>
                                ))
                            )}
                        </div>
                        {cart.length > 0 && (
                            <div className="p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                                <div className="flex justify-between font-serif text-xl mb-1"><span>Subtotal</span><span className="text-elora-gold">{brl(total)}</span></div>
                                {cfgLoja.pixDesconto > 0 && <p className="text-xs text-right text-slate-600 dark:text-slate-300 flex items-center justify-end gap-1.5"><IconePix className="w-3.5 h-3.5" /> <strong className="text-[#1f9a8c] dark:text-[#4fd1c1]">{brl(precoPix(total, cfgLoja))}</strong> no PIX</p>}
                                {crediarioVisivel(cfgLoja) && <p className="text-xs text-right text-slate-500 mt-1">ou no <strong className="text-slate-700 dark:text-slate-200">EloraCred</strong>: entrada + até {maxParcelasCred(total, cfgLoja.crediario)}x{(cfgLoja.crediario.acrescimoPct || 0) > 0 ? '' : ' sem juros'}</p>}
                                <p className="text-[10px] text-slate-500 mb-5 mt-2 text-right">Frete calculado no próximo passo</p>
                                <button onClick={onCheckout} className="w-full bg-elora-gold text-white py-4 text-xs font-bold uppercase tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-lg shadow-elora-gold/20">Finalizar Compra</button>
                            </div>
                        )}
                    </div>
                </div>
            );
        }

        function Checkout({ cart, user, voltarParaLoja, darkMode, irParaCrediario }) {
            const cfg = useContext(ConfigLoja);
            const [loading, setLoading] = useState(false);
            const [endereco, setEndereco] = useState({ cep: '', rua: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' });

            const [freteValor, setFreteValor] = useState(0);
            const [freteTipo, setFreteTipo] = useState('');
            const [freteId, setFreteId] = useState('');
            const [freteOpcoes, setFreteOpcoes] = useState([]);
            const [buscandoFrete, setBuscandoFrete] = useState(false);

            const [cupomInput, setCupomInput] = useState('');
            const [cupomAtivo, setCupomAtivo] = useState(null);
            const [verificandoCupom, setVerificandoCupom] = useState(false);

            // Checkout em etapas: 1 Entrega, 2 Pagamento, 3 Confirmar (ou dados do crediário)
            const [etapa, setEtapa] = useState(1);
            const [aviso, setAviso] = useState('');
            const [resumoAberto, setResumoAberto] = useState(false);
            const digitouCep = useRef(false);

            const totalProdutos = totalCarrinho(cart);

            // EloraCred
            const cr = cfg.crediario || CREDIARIO_PADRAO;
            const mostraCrediario = crediarioVisivel(cfg);
            const [forma, setForma] = useState('agora');
            const [gateway, setGateway] = useState('infinitepay');
            const [parcCartao, setParcCartao] = useState(1);
            const comAsaas = gateway === 'asaas';
            useEffect(() => { if (comAsaas && forma === 'agora') setForma('pix'); if (!comAsaas && (forma === 'pix' || forma === 'cartao')) setForma('agora'); }, [comAsaas]);
            const [nParc, setNParc] = useState(cr.maxParcelas);
            const [cred, setCred] = useState({ nascimento: '', renda: '', autoriza: false, aceita: false });
            const [limiteCred, setLimiteCred] = useState(null);
            useEffect(() => { if (mostraCrediario && user) chamarCrediario('limite').then(setLimiteCred).catch(() => {}); }, [mostraCrediario, user && user.uid]);

            const descontoCupom = cupomAtivo ? (Number(cupomAtivo.descontoProdutos) || 0) : 0;
            const descontoFrete = (cupomAtivo && cupomAtivo.freteGratis) ? freteValor : 0;
            const totalComFrete = Math.round((totalProdutos - descontoCupom + freteValor - descontoFrete) * 100) / 100;
            const viaCrediario = forma === 'crediario' && mostraCrediario;
            const abaixoMinimo = totalComFrete < cr.valorMinimo;
            const nMaxCred = maxParcelasCred(totalComFrete, cr);
            useEffect(() => { setNParc(n => Math.min(Math.max(1, n), nMaxCred)); }, [nMaxCred]);
            const disponivelCred = limiteCred ? limiteCred.disponivel : Infinity;
            const limiteTotal = limiteCred ? limiteCred.limite : (cr.limitePadrao ?? 300);
            const semLimite = !!limiteCred && (limiteCred.bloqueado || limiteCred.abertos >= limiteCred.maxAbertos || !(limiteCred.disponivel > 0));
            const crediarioIndisponivel = abaixoMinimo || semLimite;
            const motivoCrediario = abaixoMinimo ? `Para compras a partir de ${brl(cr.valorMinimo)}`
                : !limiteCred ? null
                : limiteCred.bloqueado ? 'Indisponível para o seu CPF no momento'
                : limiteCred.abertos >= limiteCred.maxAbertos ? `Você já tem ${limiteCred.abertos} pedidos no EloraCred em andamento`
                : !(limiteCred.disponivel > 0) ? 'Seu limite está todo em uso. Quite uma parcela para liberar'
                : null;
            useEffect(() => { if (forma === 'crediario' && crediarioIndisponivel) setForma(comAsaas ? 'pix' : 'agora'); }, [crediarioIndisponivel]);
            const totalAPagar = forma === 'crediario' && crediarioVisivel(cfg) ? simularCrediario(totalComFrete, cfg.crediario || CREDIARIO_PADRAO, 1).total : comAsaas && forma === 'pix' ? precoPix(totalComFrete, cfg) : totalComFrete;

            // Navegação entre etapas (o botão "voltar" do celular volta uma etapa)
            const irEtapa = (n) => {
                setAviso(''); setEtapa(n);
                try { window.history.pushState({ etapaCheckout: n }, '', window.location.href); } catch (e) {}
                window.scrollTo(0, 0);
            };
            const voltarPara = (n) => {
                setAviso('');
                if (n < 1) return voltarParaLoja();
                if (n < etapa) window.history.go(n - etapa);
            };
            useEffect(() => {
                const antes = window.history.scrollRestoration;
                try { window.history.scrollRestoration = 'manual'; } catch (e) {}
                const onPop = (e) => { setEtapa((e.state && e.state.etapaCheckout) || 1); setAviso(''); setTimeout(() => window.scrollTo(0, 0), 0); };
                window.addEventListener('popstate', onPop);
                return () => { window.removeEventListener('popstate', onPop); try { window.history.scrollRestoration = antes || 'auto'; } catch (e) {} };
            }, []);
            const reiniciarFrete = () => { setFreteOpcoes([]); setFreteValor(0); setFreteId(''); setFreteTipo(''); setEtapa(1); window.scrollTo(0, 0); };

            const calcularFreteViaCep = async (cepInformado) => {
                const cepLimpo = String(cepInformado != null ? cepInformado : endereco.cep).replace(/\D/g, '');
                if (cepLimpo.length !== 8) {
                    setAviso("Digite um CEP válido com 8 dígitos.");
                    return;
                }
                setAviso('');
                setBuscandoFrete(true);
                try {
                    const response = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
                    const data = await response.json();

                    if (data.erro) {
                        setAviso("CEP não encontrado. Confira os números.");
                        setBuscandoFrete(false);
                        return;
                    }

                    setEndereco(prev => ({ ...prev, rua: data.logradouro || prev.rua, bairro: data.bairro || prev.bairro, cidade: data.localidade, uf: data.uf }));

                    // Frete real (Melhor Envio) calculado no servidor
                    const r = await fetch('/api/frete', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ cep: cepLimpo, itens: cart.map(i => ({ id: i.id, qtd: qtdItem(i) })) })
                    });
                    const cot = await r.json().catch(() => ({}));
                    if (!r.ok || !Array.isArray(cot.opcoes) || !cot.opcoes.length) {
                        setAviso(cot.erro || "Não foi possível calcular o frete agora. Tente novamente em instantes.");
                        setBuscandoFrete(false);
                        return;
                    }
                    const opcoes = cot.opcoes.map(o => ({ id: o.id, tipo: o.nome, prazo: o.prazo, valor: o.valor }));
                    setFreteOpcoes(opcoes);
                    if (cot.gateway) setGateway(cot.gateway);
                    // Uma opção só: já fica escolhida
                    if (opcoes.length === 1) { setFreteValor(opcoes[0].valor); setFreteTipo(opcoes[0].tipo); setFreteId(opcoes[0].id); }
                    else { setFreteValor(0); setFreteTipo(''); setFreteId(''); }

                } catch (error) {
                    setAviso("Erro de conexão ao buscar o CEP. Tente de novo.");
                }
                setBuscandoFrete(false);
            };

            const handleChange = (e) => {
                const { name } = e.target;
                let value = e.target.value;
                if (name === 'cep') {
                    digitouCep.current = true;
                    const d = value.replace(/\D/g, '').slice(0, 8);
                    value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
                    setFreteOpcoes([]); setFreteValor(0); setFreteTipo(''); setFreteId('');
                    if (d.length === 8) calcularFreteViaCep(d);
                }
                if (name === 'uf') value = value.toUpperCase();
                setEndereco(prev => ({ ...prev, [name]: value }));
            };

            // Preenche com o endereço do último pedido e já calcula o frete
            useEffect(() => {
                let ativo = true;
                (async () => {
                    try {
                        const { db, collection, query, where, getDocs } = await getFb();
                        const snap = await getDocs(query(collection(db, 'pedidos'), where('uid', '==', user.uid)));
                        const ultimo = snap.docs.map(d => d.data()).filter(p => p.cliente && p.cliente.cep && p.cliente.rua)
                            .sort((a, b) => String(b.dataCriacao || '').localeCompare(String(a.dataCriacao || '')))[0];
                        if (!ativo || !ultimo || digitouCep.current) return;
                        const c = ultimo.cliente;
                        const end = { cep: c.cep || '', rua: c.rua || '', numero: c.numero || '', complemento: c.complemento || '', bairro: c.bairro || '', cidade: c.cidade || '', uf: c.uf || '' };
                        setEndereco(end);
                        calcularFreteViaCep(end.cep);
                    } catch (e) {}
                })();
                return () => { ativo = false; };
            }, [user && user.uid]);

            const aplicarCupom = async () => {
                const codigo = cupomInput.toUpperCase().trim();
                if (!codigo) return;
                setVerificandoCupom(true);
                try {
                    const { auth } = await getFb();
                    const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
                    const r = await fetch('/api/cupom', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                        body: JSON.stringify({ codigo, itens: cart.map(i => ({ id: i.id, qtd: qtdItem(i) })) })
                    });
                    const d = await r.json().catch(() => ({}));
                    if (r.ok && d.ok) {
                        setCupomAtivo(d);
                        setCupomInput(d.codigo);
                        if (d.freteGratis && freteValor === 0) alert(`Cupom aplicado: ${d.descricao}! Calcule o frete pelo CEP para ver o desconto.`);
                    } else {
                        alert(d.erro || "Cupom inválido ou expirado.");
                    }
                } catch (e) {
                    console.error(e);
                    alert("Erro ao validar o cupom. Tente novamente.");
                }
                setVerificandoCupom(false);
            };

            const avancarEntrega = () => {
                if (!freteId) { setAviso(freteOpcoes.length ? 'Escolha uma opção de frete.' : 'Digite seu CEP para calcular o frete.'); return; }
                const falta = [['rua', 'a rua'], ['numero', 'o número'], ['bairro', 'o bairro'], ['cidade', 'a cidade'], ['uf', 'o estado']].find(([k]) => !String(endereco[k] || '').trim());
                if (falta) { setAviso(`Preencha ${falta[1]} do endereço.`); return; }
                irEtapa(2);
            };

            const avancarDados = () => {
                if (!cred.nascimento) { setAviso('Informe sua data de nascimento.'); return; }
                if (!cred.renda) { setAviso('Informe sua faixa de renda.'); return; }
                if (!cred.autoriza || !cred.aceita) { setAviso('Para usar o EloraCred, marque as duas caixas: a autorização da consulta e o aceite das condições.'); return; }
                irEtapa(4);
            };

            const avancarPagamento = () => {
                if (viaCrediario && crediarioIndisponivel) { setAviso(motivoCrediario || 'O EloraCred não está disponível para esta compra.'); return; }
                irEtapa(3);
            };

            const processarPedido = async () => {
                if (!freteId) { reiniciarFrete(); setAviso('Escolha o frete antes de continuar.'); return; }

                if (viaCrediario) {
                    if (abaixoMinimo) { setAviso(`O EloraCred vale para compras a partir de ${brl(cr.valorMinimo)}.`); return; }
                    if (!cred.nascimento) { setAviso('Informe sua data de nascimento.'); return; }
                    if (!cred.renda) { setAviso('Informe sua faixa de renda.'); return; }
                    if (!cred.autoriza || !cred.aceita) { setAviso('Para usar o EloraCred, marque as duas caixas: a autorização da consulta e o aceite das condições.'); return; }
                }
                setAviso('');

                setLoading(true);
                const orderNsu = "ELORA-" + Date.now();
                const clienteCompleto = { nome: user.nome, email: user.email, cpf: user.cpf, telefone: user.telefone, ...endereco };

                let pedidoId;
                try {
                    const { db, collection, addDoc } = await getFb();
                    const ref = await addDoc(collection(db, "pedidos"), {
                        order_nsu: orderNsu, uid: user.uid, cliente: clienteCompleto,
                        itens: cart.map(i => ({ id: i.id, nome: i.nome, marca: i.marca, preco: Number(i.preco) || 0, qtd: qtdItem(i), imagem: getImagemPrincipal(i) })),
                        valorProdutos: totalProdutos, valorFrete: freteValor, freteTipo: freteTipo, freteServicoId: freteId,
                        cupom: cupomAtivo ? cupomAtivo.codigo : null,
                        descontoCupom: descontoCupom, descontoFrete: descontoFrete, valorTotal: totalComFrete,
                        dataCriacao: new Date().toISOString(), status: "Aguardando Pagamento",
                        ...(viaCrediario ? { formaPagamento: 'crediario' } : {})
                    });
                    pedidoId = ref.id;
                } catch (err) {
                    console.error("Erro no Firebase", err);
                    setAviso("Não foi possível registrar seu pedido. Verifique sua conexão e tente novamente.");
                    setLoading(false);
                    return;
                }

                // Crediário: o servidor confere tudo, cria o crediário e devolve o link da entrada
                if (viaCrediario) {
                    try {
                        const d = await chamarCrediario('solicitar', {
                            pedidoId, nParcelas: nParc, entradaEsperada: simCred.entrada, nascimento: cred.nascimento, renda: cred.renda,
                            autorizaConsulta: cred.autoriza, aceitaCondicoes: cred.aceita, teste: crediarioEmTeste()
                        });
                        if (d.id) { if (irParaCrediario) { irParaCrediario(); return; } window.location.href = '/?crediario=1&novo=1'; return; }
                        setAviso('Não foi possível iniciar o EloraCred. Tente novamente.');
                    } catch (e) {
                        setAviso(e.message);
                        if (e.status === 409 && /frete/i.test(e.message)) reiniciarFrete();
                        if (e.dados && e.dados.cupomInvalido) { setCupomAtivo(null); setCupomInput(''); }
                    }
                    try { const { db, doc, updateDoc } = await getFb(); await updateDoc(doc(db, 'pedidos', pedidoId), { status: 'Cancelado', motivoCancelamento: 'Crediário não iniciado' }); } catch (e) {}
                    setLoading(false);
                    return;
                }

                // O servidor recalcula preços, frete e cupom e cria o link de pagamento
                try {
                    const { auth } = await getFb();
                    const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
                    const resposta = await fetch('/api/checkout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                        body: JSON.stringify({ pedidoId, forma: comAsaas ? forma : undefined, parcelas: comAsaas && forma === 'cartao' ? parcCartao : undefined })
                    });
                    const dados = await resposta.json().catch(() => ({}));

                    if (resposta.ok && dados.url) {
                        window.location.href = dados.url;
                    } else {
                        setAviso(dados.erro || "Não foi possível abrir o pagamento. Tente novamente.");
                        if (resposta.status === 409) reiniciarFrete();
                        if (dados.cupomInvalido) { setCupomAtivo(null); setCupomInput(''); }
                        setLoading(false);
                    }
                } catch (erro) {
                    console.error(erro);
                    setAviso("Erro ao tentar abrir a plataforma de pagamento. Tente novamente.");
                    setLoading(false);
                }
            };

            const enviar = (e) => {
                e.preventDefault();
                if (loading) return;
                if (etapa === 1) return avancarEntrega();
                if (etapa === 2) return avancarPagamento();
                if (ehDados) return avancarDados();
                processarPedido();
            };

            // Estilos
            const caixa = `${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-5 sm:p-8 shadow-xl rounded-xl`;
            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-base sm:text-sm outline-none focus:border-elora-gold rounded-md`;
            const rotulo = 'block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold';
            const opcaoCls = (ativa) => `flex items-start gap-3 p-4 border rounded-lg cursor-pointer transition-colors ${ativa ? 'border-elora-gold bg-elora-gold/5' : 'border-slate-200 dark:border-slate-700'}`;
            const ETAPAS = viaCrediario ? ['Entrega', 'Pagamento', 'Seus dados', 'Revisão'] : ['Entrega', 'Pagamento', 'Revisão'];
            const ehDados = viaCrediario && etapa === 3;
            const ehRevisao = etapa === ETAPAS.length;
            const simCred = simularCrediario(totalComFrete, cr, nParc, disponivelCred);
            const taxaMin = simularCrediario(totalComFrete, cr, nMaxCred, disponivelCred).taxa;
            const freteEscolhido = freteOpcoes.find(o => o.id === freteId);
            const descontoPix = comAsaas && forma === 'pix' ? Math.round((totalComFrete - totalAPagar) * 100) / 100 : 0;
            const nomeForma = viaCrediario ? 'EloraCred' : forma === 'pix' ? 'PIX' : forma === 'cartao' ? (parcCartao > 1 ? `Cartão em ${parcCartao}x de ${brl(totalComFrete / parcCartao)}` : 'Cartão de crédito à vista') : 'PIX ou cartão (InfinitePay)';
            const enderecoTexto = `${endereco.rua}, ${endereco.numero}${endereco.complemento ? ' - ' + endereco.complemento : ''} · ${endereco.bairro}, ${endereco.cidade}/${endereco.uf} · CEP ${endereco.cep}`;
            const mostraEndereco = freteOpcoes.length > 0 || !!endereco.rua;

            const caixaCupom = (
                <div>
                    <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-2 font-semibold">Tem um cupom de desconto?</label>
                    <div className="flex gap-2">
                        <input value={cupomInput} onChange={(e) => setCupomInput(e.target.value)} disabled={cupomAtivo !== null} className={`flex-1 min-w-0 ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300'} border p-3 text-base sm:text-sm outline-none focus:border-elora-gold rounded-md uppercase`} placeholder="Digite seu cupom" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); aplicarCupom(); } }} />
                        {!cupomAtivo ? (
                            <button type="button" onClick={aplicarCupom} disabled={verificandoCupom} className="bg-slate-800 dark:bg-slate-700 text-white px-4 py-3 rounded-md text-xs font-bold uppercase tracking-widest hover:bg-elora-gold transition-colors whitespace-nowrap">
                                {verificandoCupom ? 'Aguarde...' : 'Aplicar'}
                            </button>
                        ) : (
                            <button type="button" onClick={() => { setCupomAtivo(null); setCupomInput(''); }} className="bg-red-500 text-white px-4 py-3 rounded-md text-xs font-bold uppercase tracking-widest hover:bg-red-600 transition-colors whitespace-nowrap">
                                Remover
                            </button>
                        )}
                    </div>
                </div>
            );

            const linhasTotais = (
                <div>
                    <div className="space-y-2 text-sm">
                        <div className="flex justify-between text-slate-500"><span>Produtos</span><span>{brl(totalProdutos)}</span></div>
                        <div className="flex justify-between text-slate-500">
                            <span>Frete{freteTipo ? ` (${freteTipo})` : ''}</span>
                            <span className={descontoFrete > 0 ? "line-through text-slate-400" : ""}>{freteId ? brl(freteValor) : 'A calcular'}</span>
                        </div>
                        {cupomAtivo && descontoCupom > 0 && (
                            <div className="flex justify-between text-emerald-500 font-medium"><span>Cupom {cupomAtivo.codigo} ({cupomAtivo.descricao})</span><span>- {brl(descontoCupom)}</span></div>
                        )}
                        {cupomAtivo && cupomAtivo.freteGratis && (
                            <div className="flex justify-between text-emerald-500 font-medium"><span>Cupom {cupomAtivo.codigo} (Frete Grátis)</span><span>{freteValor > 0 ? `- ${brl(descontoFrete)}` : 'ao calcular'}</span></div>
                        )}
                    </div>
                    <div className="flex justify-between font-serif text-2xl sm:text-3xl mt-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                        <span>Total</span><span className="text-elora-gold">{brl(totalComFrete)}</span>
                    </div>
                    {cfg.pixDesconto > 0 && (
                        <div className="text-right mt-2">
                            <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">{brl(precoPix(totalComFrete, cfg))} à vista no PIX</span>
                        </div>
                    )}
                </div>
            );

            const listaItens = (
                <div className="space-y-4">
                    {cart.map((item) => (
                        <div key={item.id} className="flex items-center gap-4">
                            <img src={getImagemPrincipal(item)} loading="lazy" className="w-14 h-14 sm:w-16 sm:h-16 object-cover rounded-md shadow-sm" alt={item.nome} />
                            <div><p className="font-serif text-sm">{qtdItem(item) > 1 && <span className="text-elora-gold font-sans font-bold mr-1">{qtdItem(item)}x</span>}{item.nome}</p><p className="text-slate-400 font-medium text-xs mt-1">{brl(((Number(item.preco) || 0) * qtdItem(item)))}</p></div>
                        </div>
                    ))}
                </div>
            );

            const textoBotao = loading ? null
                : etapa === 1 ? 'Continuar para o pagamento'
                : etapa === 2 ? (viaCrediario ? 'Continuar' : 'Revisar pedido')
                : ehDados ? 'Revisar pedido'
                : viaCrediario ? 'Confirmar e enviar as fotos'
                : comAsaas ? (forma === 'pix' ? `Pagar ${brl(totalAPagar)} no PIX` : `Pagar ${brl(totalComFrete)} no cartão`)
                : 'Pagar via InfinitePay';

            return (
                <div className="max-w-7xl mx-auto px-4 py-6 lg:py-16 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16 animate-fade-in">
                    <div>
                        <button type="button" onClick={() => voltarPara(etapa - 1)} className="flex items-center gap-2 text-slate-400 hover:text-elora-gold mb-5 text-xs uppercase tracking-widest font-semibold transition-colors"><Icon name="arrow-left" className="w-4 h-4" /> {etapa === 1 ? 'Voltar ao carrinho' : `Voltar para ${ETAPAS[etapa - 2].toLowerCase()}`}</button>

                        <ol className="flex items-center gap-2 mb-6">
                            {ETAPAS.map((nome, i) => {
                                const n = i + 1, feito = n < etapa, atual = n === etapa;
                                return (
                                    <li key={n} className={`flex items-center gap-2 ${n < ETAPAS.length ? 'flex-1' : ''}`}>
                                        <button type="button" disabled={!feito} onClick={() => voltarPara(n)} className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${feito || atual ? 'bg-elora-gold text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'}`}>{feito ? <Icon name="check" className="w-4 h-4" /> : n}</button>
                                        <span className={`text-[11px] uppercase tracking-widest font-semibold whitespace-nowrap ${atual ? '' : 'hidden sm:inline text-slate-400'}`}>{nome}</span>
                                        {n < ETAPAS.length && <span className={`flex-1 h-px min-w-[12px] ${feito ? 'bg-elora-gold' : 'bg-slate-200 dark:bg-slate-800'}`}></span>}
                                    </li>
                                );
                            })}
                        </ol>

                        {/* Resumo compacto no celular */}
                        <div className={`lg:hidden mb-5 border rounded-xl ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} shadow`}>
                            <button type="button" onClick={() => setResumoAberto(v => !v)} className="w-full flex items-center justify-between px-4 py-3 text-sm">
                                <span className="flex items-center gap-2 text-slate-500"><Icon name="shopping-bag" className="w-4 h-4 text-elora-gold" /> {totalItens(cart)} {totalItens(cart) === 1 ? 'item' : 'itens'} · {resumoAberto ? 'ocultar' : 'ver resumo'}</span>
                                <span className="font-bold text-elora-gold">{brl(totalComFrete)}</span>
                            </button>
                            {resumoAberto && <div className="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4 animate-fade-in">{listaItens}{linhasTotais}</div>}
                        </div>

                        <form onSubmit={enviar} className="space-y-5" noValidate>
                            {etapa === 1 && (
                                <div className={`${caixa} animate-fade-in`}>
                                    <h3 className="text-xl font-serif mb-5 flex items-center gap-3"><Icon name="map-pin" className="text-elora-gold w-5 h-5" /> Onde entregamos?</h3>
                                    <label className={rotulo}>CEP</label>
                                    <div className="flex gap-2">
                                        <input name="cep" value={endereco.cep} onChange={handleChange} inputMode="numeric" autoComplete="postal-code" maxLength="9" className={`flex-1 min-w-0 ${campo}`} placeholder="00000-000" />
                                        <button type="button" onClick={() => calcularFreteViaCep()} disabled={buscandoFrete} className="bg-slate-800 dark:bg-slate-700 text-white px-4 py-3 rounded-md text-xs font-bold uppercase tracking-widest hover:bg-elora-gold transition-colors whitespace-nowrap">
                                            {buscandoFrete ? <Icon name="loader-2" className="w-4 h-4 animate-spin" /> : 'Calcular'}
                                        </button>
                                    </div>
                                    <a href="https://buscacepinter.correios.com.br/" target="_blank" rel="noreferrer" className="inline-block text-[11px] text-slate-400 hover:text-elora-gold mt-2">Não sei meu CEP</a>

                                    {freteOpcoes.length > 0 && (
                                        <div className="mt-5 space-y-2 animate-fade-in">
                                            <p className={rotulo}>Escolha o frete</p>
                                            {freteOpcoes.map((opcao, i) => (
                                                <label key={opcao.id || i} className={`flex items-center justify-between p-3 border rounded-md cursor-pointer transition-colors ${freteId === opcao.id ? 'border-elora-gold bg-elora-gold/5' : 'border-slate-200 dark:border-slate-700'}`}>
                                                    <div className="flex items-center gap-3">
                                                        <input type="radio" name="frete" onChange={() => { setFreteValor(opcao.valor); setFreteTipo(opcao.tipo); setFreteId(opcao.id); setAviso(''); }} checked={freteId === opcao.id} className="accent-elora-gold" />
                                                        <div>
                                                            <p className="text-sm font-semibold dark:text-white">{opcao.tipo}</p>
                                                            <p className="text-[10px] text-slate-500 uppercase">{opcao.prazo}</p>
                                                        </div>
                                                    </div>
                                                    <span className="font-bold dark:text-white">{cupomAtivo && cupomAtivo.freteGratis ? <><span className="line-through text-slate-400 font-normal mr-2">{brl(opcao.valor)}</span>Grátis</> : brl(opcao.valor)}</span>
                                                </label>
                                            ))}
                                        </div>
                                    )}

                                    {mostraEndereco && (
                                        <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4 animate-fade-in">
                                            <div><label className={rotulo}>Rua / Avenida *</label><input name="rua" value={endereco.rua} onChange={handleChange} autoComplete="address-line1" className={campo} placeholder="Nome da rua" /></div>
                                            <div className="grid grid-cols-3 gap-3">
                                                <div><label className={rotulo}>Número *</label><input name="numero" value={endereco.numero} onChange={handleChange} inputMode="numeric" className={campo} placeholder="123" /></div>
                                                <div className="col-span-2"><label className={rotulo}>Complemento</label><input name="complemento" value={endereco.complemento} onChange={handleChange} autoComplete="address-line2" className={campo} placeholder="Apto, bloco..." /></div>
                                            </div>
                                            <div><label className={rotulo}>Bairro *</label><input name="bairro" value={endereco.bairro} onChange={handleChange} className={campo} /></div>
                                            <div className="grid grid-cols-4 gap-3">
                                                <div className="col-span-3"><label className={rotulo}>Cidade *</label><input name="cidade" value={endereco.cidade} onChange={handleChange} className={campo} /></div>
                                                <div><label className={rotulo}>UF *</label><input name="uf" value={endereco.uf} onChange={handleChange} maxLength="2" className={`${campo} uppercase`} placeholder="SP" /></div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {etapa === 2 && (
                                <div className={`${caixa} animate-fade-in`}>
                                    <h3 className="text-xl font-serif mb-5 flex items-center gap-3"><Icon name="wallet" className="text-elora-gold w-5 h-5" /> Como você quer pagar?</h3>
                                    <div className="space-y-3">
                                        {!comAsaas && (
                                            <label className={opcaoCls(forma === 'agora')}>
                                                <input type="radio" name="forma" checked={forma === 'agora'} onChange={() => setForma('agora')} className="mt-1 accent-elora-gold" />
                                                <span><span className="block text-sm font-semibold">PIX ou cartão</span><span className="block text-xs text-slate-500 mt-0.5">Pagamento na hora pela InfinitePay</span></span>
                                            </label>
                                        )}
                                        {comAsaas && (
                                            <label className={opcaoCls(forma === 'pix')}>
                                                <input type="radio" name="forma" checked={forma === 'pix'} onChange={() => setForma('pix')} className="mt-1 accent-elora-gold" />
                                                <span className="flex-1"><span className="block text-sm font-semibold">PIX</span><span className="block text-xs text-slate-500 mt-0.5">{cfg.pixDesconto > 0 ? `${brl(precoPix(totalComFrete, cfg))} com ${cfg.pixDesconto}% de desconto` : 'Aprovação na hora'}</span></span>
                                                <IconePix className="w-6 h-6 mt-0.5" />
                                            </label>
                                        )}
                                        {comAsaas && (
                                            <label className={opcaoCls(forma === 'cartao')}>
                                                <input type="radio" name="forma" checked={forma === 'cartao'} onChange={() => setForma('cartao')} className="mt-1 accent-elora-gold" />
                                                <span className="flex-1"><span className="block text-sm font-semibold">Cartão de crédito</span><span className="block text-xs text-slate-500 mt-0.5">{cfg.parcelas > 1 ? `Até ${cfg.parcelas}x de ${brl(totalComFrete / cfg.parcelas)} sem juros` : 'À vista'}</span></span>
                                                <Icon name="credit-card" className="w-6 h-6 text-slate-400 mt-0.5" />
                                            </label>
                                        )}
                                        {mostraCrediario && (
                                            <label className={`${opcaoCls(forma === 'crediario')} relative ${crediarioIndisponivel ? 'opacity-60 cursor-not-allowed' : ''} ${!crediarioIndisponivel && forma !== 'crediario' ? 'border-elora-gold/60' : ''}`}>
                                                <input type="radio" name="forma" disabled={crediarioIndisponivel} checked={forma === 'crediario'} onChange={() => setForma('crediario')} className="mt-1 accent-elora-gold" />
                                                <span className="flex-1">
                                                    <span className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">EloraCred</span><span className="text-[10px] font-bold uppercase tracking-wider bg-emerald-500 text-white px-2 py-0.5 rounded-full">{brl(limiteTotal)} pré-aprovado</span></span>
                                                    <span className="block text-xs text-slate-500 mt-0.5">{motivoCrediario || ((cr.acrescimoPct || 0) > 0 ? `Entrada + até ${nMaxCred}x, sem cartão de crédito · a partir de ${pctBR(taxaMin.mes)}% ao mês` : `Entrada + até ${nMaxCred}x sem juros, sem cartão de crédito`)}</span>
                                                    {!crediarioIndisponivel && limiteCred && limiteCred.usado > 0 && <span className="block text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">Disponível: {brl(limiteCred.disponivel)}</span>}
                                                </span>
                                                <Icon name="calendar-check" className="w-6 h-6 text-slate-400 mt-0.5" />
                                            </label>
                                        )}
                                    </div>

                                    {comAsaas && forma === 'cartao' && cfg.parcelas > 1 && (
                                        <div className="mt-5 animate-fade-in">
                                            <label className={rotulo}>Parcelas</label>
                                            <select value={parcCartao} onChange={e => setParcCartao(parseInt(e.target.value))} className={campo}>
                                                {Array.from({ length: cfg.parcelas }, (_, i) => i + 1).map(k => <option key={k} value={k}>{k}x de {brl(totalComFrete / k)} sem juros</option>)}
                                            </select>
                                        </div>
                                    )}

                                    {viaCrediario && !crediarioIndisponivel && (() => {
                                        const sim = simCred;
                                        return (
                                            <div className="mt-5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg p-4 animate-fade-in">
                                                <div className="flex justify-between items-baseline text-sm"><span className="text-slate-500">Entrada agora no PIX{sim.entradaAjustada ? '' : ` (${cr.entradaPct}%)`}</span><strong className="text-lg">{brl(sim.entrada)}</strong></div>
                                                {sim.entradaAjustada && (
                                                    <div className="flex gap-2 items-start mt-2 text-xs bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md p-2.5">
                                                        <Icon name="info" className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                                                        <span>Sua entrada ficou maior para a compra caber no seu limite disponível de <strong>{brl(limiteCred.disponivel)}</strong>. A entrada normal seria {brl(sim.entradaMinima)} ({cr.entradaPct}%). Com a entrada maior, você parcela menos e o acréscimo também fica menor. Se preferir, pague no PIX ou no cartão.</span>
                                                    </div>
                                                )}
                                                <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold mt-4 mb-2">Restante em</p>
                                                <div className="flex flex-wrap gap-2">
                                                    {Array.from({ length: nMaxCred }, (_, i) => i + 1).map(k => (
                                                        <button key={k} type="button" onClick={() => setNParc(k)} className={`min-w-[52px] h-11 px-3 rounded-md text-sm font-bold border transition-colors ${nParc === k ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-300 dark:border-slate-600 hover:border-elora-gold'}`}>{k}x</button>
                                                    ))}
                                                </div>
                                                {nMaxCred < cr.maxParcelas && <p className="text-[11px] text-slate-400 mt-2">Compras a partir de {brl(cr.faixaValor)} parcelam em até {cr.maxParcelas}x.</p>}
                                                <div className="flex justify-between items-baseline mt-4 pt-4 border-t border-dashed border-slate-300 dark:border-slate-600">
                                                    <span className="text-sm">{nParc}x {sim.acrescimo > 0 ? '' : 'sem juros '}de</span>
                                                    <strong className="font-serif text-2xl text-elora-gold">{brl(sim.parcela)}</strong>
                                                </div>
                                                {sim.ultima !== sim.parcela && <p className="text-[11px] text-slate-400 text-right">última parcela {brl(sim.ultima)}</p>}
                                                {sim.acrescimo > 0
                                                    ? <p className="text-[11px] text-slate-500 mt-1"><strong>{pctBR(sim.taxa.mes)}% ao mês</strong> ({pctBR(sim.taxa.ano)}% ao ano) · total a prazo {brl(sim.total)} · à vista {brl(sim.totalAVista)}</p>
                                                    : <p className="text-[11px] text-slate-400 mt-1">Total a prazo {brl(sim.total)} · juros 0% · CET 0%</p>}
                                            </div>
                                        );
                                    })()}

                                    <div className="lg:hidden mt-6 pt-6 border-t border-slate-100 dark:border-slate-800">{caixaCupom}</div>
                                </div>
                            )}

                            {ehRevisao && (
                                <div className="space-y-4 animate-fade-in">
                                    <div className="lg:hidden">{caixaCupom}</div>

                                    <div className={caixa}>
                                        <h3 className="text-xl font-serif mb-4 flex items-center gap-3"><Icon name="clipboard-check" className="text-elora-gold w-5 h-5" /> Revisão do pedido</h3>
                                        <div className="space-y-2 text-sm">
                                            <div className="flex justify-between"><span>Produtos ({totalItens(cart)})</span><span>{brl(totalProdutos)}</span></div>
                                            <div className="flex justify-between"><span>Frete</span><span className={descontoFrete > 0 ? 'line-through text-slate-400' : ''}>{brl(freteValor)}</span></div>
                                            {cupomAtivo && descontoCupom > 0 && <div className="flex justify-between text-emerald-600"><span>Cupom {cupomAtivo.codigo}</span><span>- {brl(descontoCupom)}</span></div>}
                                            {descontoFrete > 0 && <div className="flex justify-between text-emerald-600"><span>Frete grátis ({cupomAtivo.codigo})</span><span>- {brl(descontoFrete)}</span></div>}
                                            {descontoPix > 0 && <div className="flex justify-between text-emerald-600"><span>Desconto no PIX ({cfg.pixDesconto}%)</span><span>- {brl(descontoPix)}</span></div>}
                                            {viaCrediario && simCred.acrescimo > 0 && <div className="flex justify-between"><span>Parcelamento EloraCred ({pctBR(simCred.taxa.mes)}% ao mês)</span><span>+ {brl(simCred.acrescimo)}</span></div>}
                                        </div>
                                        <div className="flex justify-between items-baseline mt-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                                            <span className="font-semibold">Total</span>
                                            <span className="text-right"><strong className="font-serif text-2xl text-elora-gold block">{brl(totalAPagar)}</strong><span className="text-xs text-slate-500">{viaCrediario ? `entrada de ${brl(simCred.entrada)} hoje + ${nParc}x de ${brl(simCred.parcela)}${simCred.acrescimo > 0 ? "" : " sem juros"}` : forma === 'pix' ? 'no PIX' : forma === 'cartao' ? (parcCartao > 1 ? `em ${parcCartao}x de ${brl(totalComFrete / parcCartao)} sem juros` : 'no cartão, à vista') : ''}</span></span>
                                        </div>
                                    </div>

                                    <div className={caixa}>
                                        <div className="flex items-center justify-between mb-3"><p className="font-semibold">Endereço de entrega</p><button type="button" onClick={() => voltarPara(1)} className="text-sm font-semibold text-elora-gold">Alterar</button></div>
                                        <div className="flex gap-3 items-start border-2 border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 rounded-lg p-3 mb-3">
                                            <Icon name="triangle-alert" className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                                            <p className="text-sm">Antes de continuar, <strong>revise se o endereço de entrega está correto.</strong></p>
                                        </div>
                                        <p className="text-sm font-semibold">{endereco.rua}, {endereco.numero}{endereco.complemento ? ` - ${endereco.complemento}` : ''}</p>
                                        <p className="text-sm text-slate-600 dark:text-slate-300 uppercase">{endereco.bairro} - {endereco.cidade}/{endereco.uf}</p>
                                        <p className="text-sm text-slate-600 dark:text-slate-300">CEP: {endereco.cep}</p>
                                    </div>

                                    <div className={caixa}>
                                        <p className="font-semibold mb-3">Forma de entrega</p>
                                        <div className="mb-4">{listaItens}</div>
                                        <div className="flex items-center justify-between border border-elora-gold bg-elora-gold/5 rounded-lg p-3">
                                            <div className="flex items-center gap-3"><Icon name="truck" className="w-5 h-5 text-elora-gold" /><div><p className="text-sm font-semibold">{freteTipo}</p>{freteEscolhido && freteEscolhido.prazo && <p className="text-xs text-slate-500">Chega em {freteEscolhido.prazo} após a confirmação do pagamento</p>}</div></div>
                                            <span className="text-sm font-semibold">{descontoFrete > 0 ? 'Grátis' : brl(freteValor)}</span>
                                        </div>
                                    </div>

                                    <div className={caixa}>
                                        <div className="flex items-center justify-between mb-2"><p className="font-semibold">Pagamento</p><button type="button" onClick={() => voltarPara(2)} className="text-sm font-semibold text-elora-gold">Alterar</button></div>
                                        <p className="text-sm">{nomeForma}</p>
                                        {viaCrediario && (
                                            <div className="mt-3 text-sm bg-slate-50 dark:bg-slate-800/50 rounded-lg p-3 space-y-1.5">
                                                <div className="flex justify-between"><span className="text-slate-500">Entrada hoje no PIX</span><strong>{brl(simCred.entrada)}</strong></div>
                                                {simCred.entradaAjustada && <p className="text-[11px] text-amber-600 dark:text-amber-400">Entrada maior para caber no seu limite disponível de {brl(limiteCred.disponivel)}.</p>}
                                                <div className="flex justify-between"><span className="text-slate-500">Restante</span><strong>{nParc}x de {brl(simCred.parcela)}{simCred.ultima !== simCred.parcela ? ` (última ${brl(simCred.ultima)})` : ''}</strong></div>
                                                <div className="flex justify-between"><span className="text-slate-500">1ª parcela</span><span>você escolhe a data, até 30 dias</span></div>
                                                <p className="text-[11px] text-slate-400 pt-1">{simCred.acrescimo > 0 ? `Preço à vista ${brl(simCred.totalAVista)}; no EloraCred ${brl(simCred.total)}. Custo efetivo ${pctBR(simCred.taxa.mes)}% ao mês (${pctBR(simCred.taxa.ano)}% ao ano).` : 'Juros 0% · CET 0%.'} Depois de confirmar: fotos do documento → entrada no PIX → análise → contrato.</p>
                                            </div>
                                        )}
                                        {viaCrediario && (
                                            <div className="flex items-center justify-between mt-3 text-sm"><span className="text-slate-500">Nascimento {dataBR(cred.nascimento)} · renda {cred.renda}</span><button type="button" onClick={() => voltarPara(3)} className="text-sm font-semibold text-elora-gold">Alterar</button></div>
                                        )}
                                    </div>
                                    {!viaCrediario && <p className="text-[11px] text-slate-400 flex items-center gap-1.5"><Icon name="shield-check" className="w-3.5 h-3.5" /> Você será levado para a página segura de pagamento.</p>}
                                </div>
                            )}

                            {ehDados && (
                                <div className={`${caixa} animate-fade-in space-y-5`}>
                                    <h3 className="text-xl font-serif flex items-center gap-3"><Icon name="user" className="text-elora-gold w-5 h-5" /> Seus dados para o EloraCred</h3>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div><label className={rotulo}>Data de nascimento *</label><input type="date" value={cred.nascimento} onChange={e => setCred({ ...cred, nascimento: e.target.value })} className={campo} /></div>
                                        <div><label className={rotulo}>Renda mensal *</label>
                                            <select value={cred.renda} onChange={e => setCred({ ...cred, renda: e.target.value })} className={campo}><option value="">Selecione</option>{RENDAS_CREDIARIO.map(r => <option key={r} value={r}>{r}</option>)}</select>
                                        </div>
                                    </div>
                                    <div className="text-xs text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-md p-3 leading-relaxed space-y-1">
                                        <p><strong className="text-slate-700 dark:text-slate-200">Próximos passos:</strong> 1) você envia 3 fotos: frente e verso do documento (RG ou CNH) e uma selfie segurando o documento; 2) paga a entrada de {brl(simCred.entrada)} no PIX, pelo próprio site; 3) conferimos as fotos em até 10 minutos e analisamos seu crédito, e você recebe a resposta por aviso e e-mail; 4) aprovado, você escolhe a data da 1ª parcela (até 30 dias) e assina o contrato com o dedo. Pronto: o perfume vai para separação.</p>
                                        <p>Use seus próprios dados: o CPF e o endereço precisam ser seus. Se não for aprovado, você termina no cartão ou no PIX com a entrada abatida, ou recebe a entrada de volta.</p>
                                    </div>
                                    <label className="flex gap-3 text-xs leading-relaxed cursor-pointer"><input type="checkbox" checked={cred.autoriza} onChange={e => setCred({ ...cred, autoriza: e.target.checked })} className="mt-0.5 w-5 h-5 accent-elora-gold shrink-0" /><span>Autorizo a Elora Parfums a consultar meu CPF em birôs de crédito (como Serasa e SPC) e a confirmar minha identidade para analisar este pedido.</span></label>
                                    <label className="flex gap-3 text-xs leading-relaxed cursor-pointer"><input type="checkbox" checked={cred.aceita} onChange={e => setCred({ ...cred, aceita: e.target.checked })} className="mt-0.5 w-5 h-5 accent-elora-gold shrink-0" /><span>Li e aceito as condições do EloraCred (multa de 2% e juros de 1% ao mês só em caso de atraso; débito vencido pode ser incluído em cadastros de proteção ao crédito após aviso) e a <a href="#privacidade" target="_blank" rel="noreferrer" className="text-elora-gold font-semibold hover:underline">Política de Privacidade</a>.</span></label>
                                </div>
                            )}

                            {aviso && <p role="alert" className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/40 rounded-md p-3 animate-fade-in">{aviso}</p>}

                            <button type="submit" disabled={loading || buscandoFrete} className="w-full bg-elora-gold text-white py-4 text-xs sm:text-sm font-bold uppercase tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-xl shadow-elora-gold/20 flex items-center justify-center gap-3 disabled:opacity-70">
                                {loading ? <Icon name="loader-2" className="w-5 h-5 animate-spin" /> : <>{textoBotao} <Icon name="chevron-right" className="w-4 h-4" /></>}
                            </button>
                        </form>
                    </div>

                    <div className={`hidden lg:block ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-10 h-fit shadow-2xl rounded-xl relative overflow-hidden lg:sticky lg:top-28`}>
                        <h3 className="text-xl sm:text-2xl font-serif mb-6">Resumo do Pedido ({totalItens(cart)} {totalItens(cart) === 1 ? 'item' : 'itens'})</h3>
                        {cfg.pixDesconto > 0 && (
                            <div className="bg-emerald-500/10 border border-emerald-500/20 p-3.5 rounded-lg flex items-center gap-3 mb-6">
                                <Icon name="sparkles" className="w-5 h-5 text-emerald-500 flex-shrink-0" />
                                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium"><strong>Ganhe {cfg.pixDesconto}% OFF no PIX!</strong> Aplicado no pagamento.</p>
                            </div>
                        )}
                        <div className="max-h-60 overflow-y-auto pr-2 mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">{listaItens}</div>
                        <div className="mb-6 pb-6 border-b border-slate-200 dark:border-slate-800">{caixaCupom}</div>
                        {linhasTotais}
                    </div>
                </div>
            );
        }

        function ItensPedido({ itens }) {
            return (
                <div className="space-y-2">
                    {(itens || []).map((it, i) => (
                        <div key={i} className="flex items-center gap-3 text-xs">
                            <img src={it.imagem || getImagemPrincipal(it)} className="w-10 h-10 object-cover rounded" alt={it.nome} />
                            <span className="flex-1"><strong className="text-elora-gold">{qtdItem(it)}x</strong> {it.marca} — {it.nome}</span>
                            <span className="font-medium">{brl(((Number(it.preco) || 0) * qtdItem(it)))}</span>
                        </div>
                    ))}
                </div>
            );
        }

        function CustomerAccount({ user, setUser, logout, voltar, irFavoritos, darkMode, destacarCrediario }) {
            const [pedidos, setPedidos] = useState(null);
            const [editando, setEditando] = useState(false);
            const [dados, setDados] = useState({ nome: user.nome, telefone: user.telefone, cpf: user.cpf });
            const [salvando, setSalvando] = useState(false);

            useEffect(() => {
                (async () => {
                    try {
                        const { db, collection, query, where, getDocs } = await getFb();
                        const snap = await getDocs(query(collection(db, 'pedidos'), where('uid', '==', user.uid)));
                        const lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                        lista.sort((a, b) => new Date(b.dataCriacao) - new Date(a.dataCriacao));
                        setPedidos(lista);
                    } catch (e) { console.error(e); setPedidos([]); }
                })();
            }, [user.uid]);

            const salvarDados = async (e) => {
                e.preventDefault();
                setSalvando(true);
                try {
                    const { db, doc, setDoc } = await getFb();
                    await setDoc(doc(db, 'usuarios', user.uid), { nome: dados.nome.trim(), telefone: dados.telefone.trim(), cpf: dados.cpf.trim(), email: user.email }, { merge: true });
                    setUser({ ...user, ...dados });
                    setEditando(false);
                } catch (err) { console.error(err); alert('Não foi possível salvar. Tente novamente.'); }
                setSalvando(false);
            };

            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`;
            const card = `${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-8 rounded-xl shadow-xl`;
            const cpfMascarado = user.cpf ? user.cpf.replace(/\D/g, '').replace(/^(\d{3})\d{6}(\d{2})$/, '$1.***.***-$2') : '—';

            return (
                <div className="max-w-6xl mx-auto px-4 py-12 sm:py-16 animate-fade-in">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-10 border-b border-slate-200 dark:border-slate-800 pb-6">
                        <div>
                            <h2 className="text-3xl md:text-4xl font-serif">Olá, {(user.nome || 'cliente').split(' ')[0]}</h2>
                            <p className="text-slate-400 mt-1 text-sm">Acompanhe seus pedidos e seus dados.</p>
                        </div>
                        <div className="flex gap-4">
                            <button onClick={irFavoritos} className="flex items-center gap-2 text-slate-400 hover:text-red-500 text-xs font-semibold uppercase tracking-widest"><Icon name="heart" className="w-4 h-4" /> Favoritos</button>
                            <button onClick={voltar} className="flex items-center gap-2 text-slate-400 hover:text-elora-gold text-xs font-semibold uppercase tracking-widest"><Icon name="arrow-left" className="w-4 h-4" /> Loja</button>
                            <button onClick={logout} className="flex items-center gap-2 text-red-500 hover:text-red-700 text-xs font-semibold uppercase tracking-widest"><Icon name="log-out" className="w-4 h-4" /> Sair</button>
                        </div>
                    </div>

                    <LimiteCredito darkMode={darkMode} />
                    <MeuCrediario darkMode={darkMode} destacar={destacarCrediario} email={user && user.email} />

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        <div className={`${card} h-fit`}>
                            <h3 className="text-lg font-serif mb-6 flex items-center gap-2"><Icon name="user" className="w-5 h-5 text-elora-gold" /> Meus Dados</h3>
                            {editando ? (
                                <form onSubmit={salvarDados} className="space-y-3">
                                    <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Nome</label><input value={dados.nome} onChange={e => setDados({ ...dados, nome: e.target.value })} required className={campo} /></div>
                                    <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">WhatsApp</label><input value={dados.telefone} onChange={e => setDados({ ...dados, telefone: e.target.value })} required className={campo} /></div>
                                    <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">CPF</label><input value={dados.cpf} onChange={e => setDados({ ...dados, cpf: e.target.value })} required className={campo} /></div>
                                    <div className="flex gap-2 pt-2">
                                        <button type="submit" disabled={salvando} className="flex-1 bg-elora-gold text-white py-3 text-[11px] font-bold uppercase tracking-widest rounded-md">{salvando ? 'Salvando...' : 'Salvar'}</button>
                                        <button type="button" onClick={() => setEditando(false)} className="px-4 py-3 text-[11px] font-bold uppercase tracking-widest rounded-md bg-slate-200 dark:bg-slate-700">Cancelar</button>
                                    </div>
                                </form>
                            ) : (
                                <div className="space-y-4 text-sm">
                                    <div><p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">Nome</p><p>{user.nome || '—'}</p></div>
                                    <div><p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">E-mail</p><p className="break-all">{user.email}</p></div>
                                    <div><p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">WhatsApp</p><p>{user.telefone || '—'}</p></div>
                                    <div><p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">CPF</p><p>{cpfMascarado}</p></div>
                                    <button onClick={() => setEditando(true)} className="text-elora-gold font-bold text-xs uppercase tracking-widest hover:underline pt-2">Editar dados</button>
                                </div>
                            )}
                        </div>

                        <div className={`lg:col-span-2 ${card}`}>
                            <h3 className="text-lg font-serif mb-6 flex items-center gap-2"><Icon name="package" className="w-5 h-5 text-elora-gold" /> Meus Pedidos</h3>
                            {pedidos === null ? (
                                <div className="flex justify-center py-12"><Icon name="loader-2" className="w-6 h-6 animate-spin text-elora-gold" /></div>
                            ) : pedidos.length === 0 ? (
                                <div className="text-center py-12">
                                    <p className="text-slate-500 mb-4">Você ainda não fez nenhum pedido.</p>
                                    <button onClick={voltar} className="bg-elora-gold text-white px-8 py-3 text-xs font-bold uppercase tracking-widest rounded-md">Ver Catálogo</button>
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {pedidos.map(p => (
                                        <div key={p.id} className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 sm:p-5">
                                            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                                <div>
                                                    <p className="text-xs font-bold tracking-wider">{p.order_nsu}</p>
                                                    <p className="text-[10px] text-slate-400">{formatarData(p.dataCriacao)}</p>
                                                </div>
                                                <span className={`text-[10px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-full ${STATUS_CORES[p.status] || STATUS_CORES['Aguardando Pagamento']}`}>{rotuloStatus(p.status)}</span>
                                            </div>
                                            <ItensPedido itens={p.itens} />
                                            <div className="flex flex-wrap justify-between items-end gap-2 mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                                                <div className="text-xs text-slate-500">
                                                    {p.pagamento && p.pagamento.comprovante && <a href={p.pagamento.comprovante} target="_blank" rel="noreferrer" className="text-elora-gold font-bold hover:underline mr-3">Ver comprovante</a>}
                                                    {p.rastreio ? (
                                                        <span>Rastreio: <a href={`https://rastreamento.correios.com.br/app/index.php?objeto=${encodeURIComponent(p.rastreio)}`} target="_blank" rel="noreferrer" className="text-elora-gold font-bold hover:underline">{p.rastreio}</a></span>
                                                    ) : p.freteTipo ? <span>{p.freteTipo}</span> : null}
                                                </div>
                                                <p className="font-serif text-lg">Total <span className="text-elora-gold">{brl((Number(p.valorTotal) || 0))}</span></p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        // ===== Envio das fotos de identidade (documento + selfie com código) =====
        // ===== CÂMERA COM CONTORNO DO DOCUMENTO =====
        const DOCS_ID = {
            rg: { nome: 'RG', art: 'do', longo: 'RG (carteira de identidade)', proporcao: 1.5, dicaFrente: 'o lado com a sua foto', dicaVerso: 'o lado com os seus dados' },
            cnh: { nome: 'CNH', art: 'da', longo: 'CNH (carteira de motorista)', proporcao: 1.42, dicaFrente: 'o lado com a sua foto', dicaVerso: 'o lado de trás' }
        };
        // Desenho dentro do contorno, para o cliente saber como encaixar o documento
        function DesenhoDoc({ documento, lado }) {
            const linhas = (x, y0, n, larg) => Array.from({ length: n }, (_, i) => <rect key={i} x={x} y={y0 + i * 9} width={larg - (i % 2) * 14} height="3.2" rx="1.6" />);
            return (
                <svg viewBox="0 0 150 100" className="absolute inset-0 w-full h-full" preserveAspectRatio="none" aria-hidden="true">
                    <g fill="rgba(255,255,255,.28)" stroke="none">
                        {lado === 'frente' && documento === 'cnh' && <><rect x="10" y="22" width="34" height="44" rx="3" /><rect x="10" y="10" width="80" height="5" rx="2.5" />{linhas(52, 26, 6, 86)}</>}
                        {lado === 'frente' && documento === 'rg' && <><rect x="10" y="14" width="34" height="44" rx="3" /><ellipse cx="27" cy="80" rx="10" ry="8" />{linhas(54, 18, 3, 80)}<rect x="54" y="74" width="80" height="4" rx="2" /></>}
                        {lado === 'verso' && documento === 'cnh' && <>{linhas(10, 14, 8, 88)}<rect x="108" y="40" width="32" height="32" rx="2" /></>}
                        {lado === 'verso' && documento === 'rg' && <>{linhas(10, 12, 9, 130)}</>}
                    </g>
                </svg>
            );
        }
        // Brilho médio e nitidez (variância do Laplaciano) numa versão pequena da foto
        const qualidadeFoto = (canvas) => {
            const w = 160, h = Math.max(1, Math.round(canvas.height * 160 / canvas.width));
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const g = c.getContext('2d'); g.drawImage(canvas, 0, 0, w, h);
            const px = g.getImageData(0, 0, w, h).data;
            const cinza = new Float32Array(w * h);
            let soma = 0;
            for (let i = 0; i < w * h; i++) { const v = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; cinza[i] = v; soma += v; }
            let m = 0, m2 = 0, n = 0;
            for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
                const i = y * w + x;
                const l = 4 * cinza[i] - cinza[i - 1] - cinza[i + 1] - cinza[i - w] - cinza[i + w];
                m += l; m2 += l * l; n++;
            }
            const media = m / n;
            return { brilho: soma / (w * h), nitidez: m2 / n - media * media };
        };
        const canvasParaJpeg = (canvas) => {
            let lado = 1600, q = 0.85, url = '';
            for (let i = 0; i < 6; i++) {
                const k = Math.min(1, lado / Math.max(canvas.width, canvas.height));
                const c = document.createElement('canvas'); c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k);
                c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
                url = c.toDataURL('image/jpeg', q);
                if (url.length < 900000) return url;
                lado *= 0.8; q = Math.max(0.6, q - 0.06);
            }
            return url;
        };

        function CameraDoc({ tipo, documento, onFoto, onFechar }) {
            const videoRef = useRef(null), streamRef = useRef(null), caixaRef = useRef(null), guiaRef = useRef(null), arquivoRef = useRef(null);
            const [estado, setEstado] = useState('abrindo'); // abrindo | pronta | negada | indisponivel
            const [previa, setPrevia] = useState(null);
            const selfie = tipo === 'selfie';
            const doc = DOCS_ID[documento] || DOCS_ID.rg;
            useEffect(() => {
                const antes = document.body.style.overflow; document.body.style.overflow = 'hidden';
                return () => { document.body.style.overflow = antes; };
            }, []);
            const parar = () => { if (streamRef.current) { streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null; } };
            const abrir = async () => {
                parar(); setEstado('abrindo');
                try {
                    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('x'), { name: 'Indisponivel' });
                    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: selfie ? 'user' : { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
                    streamRef.current = s;
                    if (videoRef.current) { videoRef.current.srcObject = s; await videoRef.current.play().catch(() => {}); }
                    setEstado('pronta');
                } catch (e) { setEstado(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'negada' : 'indisponivel'); }
            };
            useEffect(() => { abrir(); return parar; }, [tipo]);

            const avaliar = (canvas) => {
                const q = qualidadeFoto(canvas);
                const avisos = [];
                if (q.brilho < 55) avisos.push('A foto ficou escura. Procure um lugar mais iluminado.');
                else if (q.brilho > 225) avisos.push('A foto ficou muito clara. Evite luz direta e reflexo.');
                if (q.nitidez < 45) avisos.push('A foto parece tremida ou fora de foco. Segure firme e toque na tela para focar.');
                return avisos;
            };
            const capturar = () => {
                const v = videoRef.current, caixa = caixaRef.current, guia = guiaRef.current;
                if (!v || !v.videoWidth) return;
                const cr = caixa.getBoundingClientRect();
                const k = Math.max(cr.width / v.videoWidth, cr.height / v.videoHeight);
                const ox = (cr.width - v.videoWidth * k) / 2, oy = (cr.height - v.videoHeight * k) / 2;
                let sx, sy, sw, sh;
                if (selfie) {
                    // Selfie: a área visível inteira (rosto e documento)
                    sx = -ox / k; sy = -oy / k; sw = cr.width / k; sh = cr.height / k;
                } else {
                    // Documento: só o contorno, com uma pequena margem
                    const gr = guia.getBoundingClientRect();
                    const mx = gr.width * 0.06, my = gr.height * 0.08;
                    sx = (gr.left - cr.left - mx - ox) / k; sy = (gr.top - cr.top - my - oy) / k;
                    sw = (gr.width + 2 * mx) / k; sh = (gr.height + 2 * my) / k;
                }
                sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(v.videoWidth - sx, sw); sh = Math.min(v.videoHeight - sy, sh);
                const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
                c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
                setPrevia({ url: canvasParaJpeg(c), avisos: avaliar(c) });
            };
            const daGaleria = async (file) => {
                if (!file) return;
                try {
                    const url = await fotoParaDataUrl(file);
                    const img = new Image();
                    img.onload = () => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); setPrevia({ url, avisos: avaliar(c) }); };
                    img.src = url;
                } catch (e) { alert(e.message); }
            };
            const titulo = selfie ? 'Selfie com o documento' : `${tipo === 'frente' ? 'Frente' : 'Verso'} ${doc.art} ${doc.nome}`;
            const dica = selfie ? 'Rosto dentro do oval e o documento aberto no retângulo, os dois bem visíveis' : `Encaixe ${tipo === 'frente' ? doc.dicaFrente : doc.dicaVerso} no contorno, sem reflexo e sem dedos na frente`;

            return ReactDOM.createPortal(
                <div className="fixed inset-0 z-[200] bg-black text-white flex flex-col" role="dialog" aria-label={titulo}>
                    <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3 relative z-10">
                        <button type="button" onClick={() => { parar(); onFechar(); }} className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Fechar"><Icon name="x" className="w-5 h-5" /></button>
                        <p className="text-sm font-semibold">{titulo}</p>
                        <span className="w-10"></span>
                    </div>

                    {previa ? (
                        <div className="flex-1 flex flex-col items-center justify-center px-5 gap-4 overflow-y-auto">
                            <img src={previa.url} alt="Prévia" className="max-h-[55vh] max-w-full rounded-lg border border-white/20" />
                            {previa.avisos.length > 0 ? (
                                <div className="w-full max-w-md bg-amber-500/15 border border-amber-400/40 text-amber-200 rounded-lg p-3 text-sm space-y-1">{previa.avisos.map(a => <p key={a}>{a}</p>)}</div>
                            ) : <p className="text-sm text-white/80">Confira se dá para ler tudo e se não tem reflexo.</p>}
                            <div className="w-full max-w-md grid grid-cols-2 gap-3 pb-[max(env(safe-area-inset-bottom),16px)]">
                                <button type="button" onClick={() => { setPrevia(null); if (estado !== 'pronta') abrir(); }} className="py-3.5 rounded-md border border-white/30 text-xs font-bold uppercase tracking-widest">Tirar de novo</button>
                                <button type="button" onClick={() => { parar(); onFoto(previa.url); }} className="py-3.5 rounded-md bg-elora-gold text-xs font-bold uppercase tracking-widest">Usar esta foto</button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div ref={caixaRef} className="relative flex-1 overflow-hidden">
                                <video ref={videoRef} playsInline muted autoPlay className={`absolute inset-0 w-full h-full object-cover ${selfie ? '-scale-x-100' : ''}`}></video>
                                {estado === 'pronta' && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center px-[7%] pointer-events-none">
                                        {selfie ? (
                                            <div ref={guiaRef} className="relative w-full max-w-sm" style={{ aspectRatio: '3 / 4' }}>
                                                <div className="absolute left-1/2 -translate-x-1/2 top-0 w-[58%] h-[56%] rounded-[50%] border-[3px] border-white shadow-[0_0_0_9999px_rgba(0,0,0,.5)]"></div>
                                                <div className="absolute left-1/2 -translate-x-1/2 bottom-0 w-[70%] rounded-lg border-[3px] border-dashed border-elora-gold" style={{ aspectRatio: String(doc.proporcao) }}><span className="absolute -top-6 left-0 right-0 text-center text-[11px] font-semibold text-elora-gold">documento aqui</span></div>
                                            </div>
                                        ) : (
                                            <div ref={guiaRef} className="relative w-full max-w-md rounded-xl border-[3px] border-white shadow-[0_0_0_9999px_rgba(0,0,0,.55)]" style={{ aspectRatio: String(doc.proporcao) }}>
                                                <DesenhoDoc documento={documento} lado={tipo} />
                                                {['top-0 left-0 border-t-4 border-l-4 rounded-tl-xl', 'top-0 right-0 border-t-4 border-r-4 rounded-tr-xl', 'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-xl'].map(cl => <span key={cl} className={`absolute w-7 h-7 -m-[3px] border-elora-gold ${cl}`}></span>)}
                                            </div>
                                        )}
                                        <p className="mt-5 text-center text-sm font-medium max-w-xs drop-shadow">{dica}</p>
                                    </div>
                                )}
                                {estado === 'abrindo' && <div className="absolute inset-0 flex items-center justify-center"><Icon name="loader-2" className="w-8 h-8 animate-spin" /></div>}
                                {(estado === 'negada' || estado === 'indisponivel') && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-8 gap-4">
                                        <Icon name="camera-off" className="w-10 h-10 text-white/60" />
                                        <p className="text-sm text-white/90">{estado === 'negada' ? 'O acesso à câmera foi bloqueado. Libere a câmera para este site nas configurações do navegador, ou tire a foto pelo app de câmera.' : 'Não conseguimos abrir a câmera aqui. Tire a foto pelo app de câmera do celular.'}</p>
                                        <div className="flex flex-col gap-2 w-full max-w-xs">
                                            {estado === 'negada' && <button type="button" onClick={abrir} className="py-3 rounded-md border border-white/30 text-xs font-bold uppercase tracking-widest">Tentar de novo</button>}
                                            <button type="button" onClick={() => arquivoRef.current && arquivoRef.current.click()} className="py-3 rounded-md bg-elora-gold text-xs font-bold uppercase tracking-widest">Tirar pelo app de câmera</button>
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="flex items-center justify-between px-8 pt-5 pb-[max(env(safe-area-inset-bottom),20px)]">
                                <button type="button" onClick={() => arquivoRef.current && arquivoRef.current.click()} className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center" aria-label="Escolher da galeria"><Icon name="image" className="w-5 h-5" /></button>
                                <button type="button" onClick={capturar} disabled={estado !== 'pronta'} className="w-[72px] h-[72px] rounded-full border-4 border-white flex items-center justify-center disabled:opacity-40" aria-label="Tirar foto"><span className="w-14 h-14 rounded-full bg-white"></span></button>
                                <span className="w-12"></span>
                            </div>
                        </>
                    )}
                    <input ref={arquivoRef} type="file" accept="image/*" capture={selfie ? 'user' : 'environment'} className="hidden" onChange={e => { daGaleria(e.target.files && e.target.files[0]); e.target.value = ''; }} />
                </div>,
                document.body
            );
        }

        // ===== ENVIO DAS FOTOS (passo a passo) =====
        function EnvioIdentidade({ c, onEnviado, darkMode }) {
            const [documento, setDocumento] = useState(c.identidade.documento || '');
            const [fotos, setFotos] = useState({ frente: null, verso: null, selfie: null });
            const [passo, setPasso] = useState(c.identidade.documento ? 'frente' : 'doc');
            const [camera, setCamera] = useState(null);
            const [enviando, setEnviando] = useState('');
            const [erro, setErro] = useState('');
            const doc = DOCS_ID[documento];
            const PASSOS = ['doc', 'frente', 'verso', 'selfie', 'revisar'];
            const idx = PASSOS.indexOf(passo);
            const ir = (p) => { setErro(''); setPasso(p); };
            const recebeu = (tipo, url) => {
                const n = { ...fotos, [tipo]: url };
                setFotos(n); setCamera(null);
                ir(['frente', 'verso', 'selfie'].find(t => !n[t]) || 'revisar');
            };
            const enviar = async () => {
                if (!fotos.frente || !fotos.verso || !fotos.selfie) return setErro('Faltam fotos.');
                setErro('');
                try {
                    const rot = { frente: 'frente do documento', verso: 'verso do documento', selfie: 'selfie' };
                    for (const tipo of ['frente', 'verso', 'selfie']) { setEnviando(`Enviando ${rot[tipo]}...`); await chamarCrediario('enviar-foto', { id: c.id, tipo, foto: fotos[tipo] }); }
                    setEnviando('Finalizando...');
                    const r = await chamarCrediario('concluir-identidade', { id: c.id, documento });
                    if (r && r.url) { setEnviando('Abrindo o pagamento da entrada...'); window.location.href = r.url; return; }
                    await onEnviado();
                } catch (e) { setErro(e.message); }
                setEnviando('');
            };
            const caixa = 'border border-slate-200 dark:border-slate-700 rounded-lg p-4';
            const btn = "bg-elora-gold text-white px-6 py-3.5 text-xs font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors disabled:opacity-60 w-full sm:w-auto";
            const passoFoto = (tipo) => {
                const titulo = tipo === 'selfie' ? 'Selfie segurando o documento' : `${tipo === 'frente' ? 'Frente' : 'Verso'} ${doc.art} ${doc.nome}`;
                const texto = tipo === 'selfie' ? 'Segure o documento aberto ao lado do rosto. Seu rosto e o documento precisam aparecer bem.' : `Coloque o documento numa mesa, em lugar claro, e encaixe ${tipo === 'frente' ? doc.dicaFrente : doc.dicaVerso} no contorno.`;
                return (
                    <div className="space-y-4 animate-fade-in">
                        <div>
                            <p className="text-base font-semibold">{titulo}</p>
                            <p className="text-sm text-slate-500 mt-1">{texto}</p>
                        </div>
                        {fotos[tipo] ? <img src={fotos[tipo]} alt={titulo} className="w-full max-h-56 object-contain rounded-lg bg-slate-100 dark:bg-slate-800" /> : (
                            <div className="relative mx-auto w-full max-w-xs rounded-xl bg-slate-800 overflow-hidden" style={{ aspectRatio: tipo === 'selfie' ? '4 / 3' : String(doc.proporcao) }}>
                                {tipo === 'selfie' ? (
                                    <div className="absolute inset-0 flex items-center justify-center gap-3"><Icon name="scan-face" className="w-14 h-14 text-white/40" /><div className="w-20 rounded border-2 border-dashed border-elora-gold/70" style={{ aspectRatio: String(doc.proporcao) }}></div></div>
                                ) : <div className="absolute inset-3 rounded-lg border-2 border-white/70"><DesenhoDoc documento={documento} lado={tipo} /></div>}
                            </div>
                        )}
                        <ul className="text-xs text-slate-500 space-y-1">
                            <li className="flex gap-2"><Icon name="sun" className="w-4 h-4 text-elora-gold shrink-0" /> Lugar bem iluminado, sem reflexo de luz no documento</li>
                            <li className="flex gap-2"><Icon name="scan" className="w-4 h-4 text-elora-gold shrink-0" /> {tipo === 'selfie' ? 'Sem óculos escuros, boné ou máscara' : 'Documento inteiro, sem cortar as bordas, fora do plástico'}</li>
                            <li className="flex gap-2"><Icon name="monitor-off" className="w-4 h-4 text-elora-gold shrink-0" /> Não vale foto de outra tela ou de cópia</li>
                        </ul>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <button type="button" onClick={() => setCamera(tipo)} className={btn}><span className="inline-flex items-center gap-2 justify-center"><Icon name="camera" className="w-4 h-4" /> {fotos[tipo] ? 'Tirar de novo' : 'Abrir a câmera'}</span></button>
                            {fotos[tipo] && <button type="button" onClick={() => ir(PASSOS[idx + 1])} className="border border-slate-300 dark:border-slate-600 px-6 py-3.5 text-xs font-bold uppercase tracking-widest rounded-md">Continuar</button>}
                        </div>
                    </div>
                );
            };

            return (
                <div className="space-y-4">
                    {c.identidade.status === 'reenviar' ? (
                        <div className="text-sm bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 rounded-md p-3"><strong>Precisamos de novas fotos:</strong> {c.identidade.motivo}</div>
                    ) : passo === 'doc' && (
                        <p className="text-sm text-slate-600 dark:text-slate-300">{c.status === 'Aguardando fotos' ? <><strong>Primeiro passo:</strong> confirme que é você com 3 fotos rápidas. Depois você paga a entrada no PIX e nós conferimos tudo em até 10 minutos (seg. a sáb., horário comercial).</> : <>Envie 3 fotos para confirmarmos que é você.</>}</p>
                    )}

                    {passo !== 'doc' && (
                        <div className="flex items-center gap-2">
                            {['frente', 'verso', 'selfie'].map((t, i) => (
                                <div key={t} className={`flex-1 h-1.5 rounded-full ${fotos[t] ? 'bg-emerald-500' : passo === t ? 'bg-elora-gold' : 'bg-slate-200 dark:bg-slate-700'}`}></div>
                            ))}
                            <span className="text-[10px] text-slate-400 uppercase tracking-widest ml-1">{passo === 'revisar' ? 'Revisar' : `Foto ${['frente', 'verso', 'selfie'].indexOf(passo) + 1} de 3`}</span>
                        </div>
                    )}

                    <div className={caixa}>
                        {passo === 'doc' && (
                            <div className="space-y-3 animate-fade-in">
                                <p className="text-base font-semibold">Qual documento com foto você vai usar?</p>
                                <div className="grid grid-cols-2 gap-3">
                                    {Object.entries(DOCS_ID).map(([k, d]) => (
                                        <button key={k} type="button" onClick={() => { setDocumento(k); setFotos({ frente: null, verso: null, selfie: null }); ir('frente'); }} className={`text-left border-2 rounded-xl p-4 transition-colors ${documento === k ? 'border-elora-gold bg-elora-gold/5' : 'border-slate-200 dark:border-slate-700 hover:border-elora-gold'}`}>
                                            <div className="relative w-full rounded-md bg-slate-800 mb-3" style={{ aspectRatio: String(d.proporcao) }}><div className="absolute inset-2 rounded border border-white/60"><DesenhoDoc documento={k} lado="frente" /></div></div>
                                            <p className="text-sm font-bold">{d.nome}</p>
                                            <p className="text-[11px] text-slate-500">{k === 'rg' ? 'Identidade ou nova CIN' : 'Carteira de motorista'}</p>
                                        </button>
                                    ))}
                                </div>
                                <p className="text-[11px] text-slate-400">O documento precisa ser seu, original e dentro da validade.</p>
                            </div>
                        )}
                        {['frente', 'verso', 'selfie'].includes(passo) && doc && passoFoto(passo)}
                        {passo === 'revisar' && (
                            <div className="space-y-4 animate-fade-in">
                                <p className="text-base font-semibold">Confira as fotos</p>
                                <div className="grid grid-cols-3 gap-2">
                                    {[['frente', 'Frente'], ['verso', 'Verso'], ['selfie', 'Selfie']].map(([t, r]) => (
                                        <button key={t} type="button" onClick={() => setCamera(t)} className="text-left">
                                            <img src={fotos[t]} alt={r} className="w-full h-24 object-cover rounded-md border border-slate-200 dark:border-slate-700" />
                                            <p className="text-[11px] font-semibold mt-1">{r}</p>
                                            <p className="text-[10px] text-elora-gold">Refazer</p>
                                        </button>
                                    ))}
                                </div>
                                <p className="text-[11px] text-slate-400 flex gap-1.5"><Icon name="lock" className="w-3.5 h-3.5 shrink-0" /> As fotos ficam em área restrita, só a equipe da Elora vê, e são apagadas 90 dias após a análise.</p>
                                <button type="button" onClick={enviar} disabled={!!enviando} className={btn}>{enviando || (c.status === 'Aguardando fotos' ? 'Enviar e pagar a entrada' : 'Enviar fotos para análise')}</button>
                            </div>
                        )}
                    </div>
                    {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-md p-3">{erro}</p>}
                    {idx > 0 && !enviando && <button type="button" onClick={() => ir(PASSOS[idx - 1])} className="text-xs text-slate-400 hover:text-elora-gold flex items-center gap-1"><Icon name="arrow-left" className="w-3.5 h-3.5" /> Voltar</button>}
                    {camera && <CameraDoc tipo={camera} documento={documento} onFoto={(url) => recebeu(camera, url)} onFechar={() => setCamera(null)} />}
                </div>
            );
        }

        // ===== PAGAMENTO NO PIX DENTRO DO SITE (entrada e parcelas) =====
        // carregar(): busca { imagem, copiaecola, valor, order_nsu?, link? } no servidor
        function PixPagamento({ titulo, valor, nsu, carregar, onPago, aviso }) {
            const [pix, setPix] = useState(null);
            const [erro, setErro] = useState('');
            const [copiado, setCopiado] = useState(false);
            const [verificando, setVerificando] = useState(false);
            const buscar = async () => {
                setErro('');
                try { setPix(await carregar()); }
                catch (e) { setErro(e.message); }
            };
            useEffect(() => { buscar(); }, []);
            const ref = (pix && pix.order_nsu) || nsu;
            const conferir = async (manual) => {
                if (!ref) return false;
                if (manual) setVerificando(true);
                try {
                    const r = await chamarCrediario('confirmar-pagamento', { order_nsu: ref });
                    if (['entrada', 'parcela', 'já processado'].includes(r.resultado)) { await onPago(); return true; }
                    if (manual) setErro('Ainda não recebemos o PIX. Se você acabou de pagar, espere alguns segundos: a confirmação chega sozinha.');
                } catch (e) { if (manual) setErro(e.message); }
                finally { if (manual) setVerificando(false); }
                return false;
            };
            // Confere sozinho a cada 6 segundos enquanto a tela está aberta (até 20 minutos)
            useEffect(() => {
                if (!ref) return;
                let n = 0;
                const t = setInterval(() => { if (document.hidden) return; if (++n > 200) return clearInterval(t); conferir(false); }, 6000);
                return () => clearInterval(t);
            }, [ref]);
            const copiar = async () => {
                try { await navigator.clipboard.writeText(pix.copiaecola); }
                catch (e) { const ta = document.createElement('textarea'); ta.value = pix.copiaecola; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
                setCopiado(true); setTimeout(() => setCopiado(false), 2500);
            };
            if (pix && !pix.imagem && pix.link) return <a href={pix.link} className="inline-block bg-elora-gold text-white px-6 py-3 text-xs font-bold uppercase tracking-widest rounded-md">Pagar {brl(pix.valor || valor)}</a>;
            return (
                <div className="space-y-3">
                    <div className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 sm:p-5 text-center">
                        <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">{titulo}</p>
                        <p className="font-serif text-3xl text-elora-gold mt-1">{brl((pix && pix.valor) || valor)}</p>
                        {pix && pix.atraso > 0 && <p className="text-[11px] text-red-500 mt-1">Inclui multa de {brl(pix.multa)} e juros de {brl(pix.juros)} ({pix.atraso} dia(s) de atraso)</p>}
                        {!pix && !erro && <div className="h-56 flex items-center justify-center"><Icon name="loader-2" className="w-7 h-7 animate-spin text-elora-gold" /></div>}
                        {pix && pix.imagem && (
                            <>
                                <img src={pix.imagem} alt="QR Code do PIX" className="w-52 h-52 mx-auto my-4 rounded-lg bg-white p-2" />
                                <button type="button" onClick={copiar} className="w-full bg-elora-gold text-white py-3.5 text-xs font-bold uppercase tracking-widest rounded-md flex items-center justify-center gap-2"><Icon name={copiado ? 'check' : 'copy'} className="w-4 h-4" /> {copiado ? 'Código copiado!' : 'Copiar código PIX'}</button>
                                <p className="text-[11px] text-slate-500 mt-3 text-left leading-relaxed">No celular: toque em <strong>Copiar código PIX</strong>, abra o app do seu banco, escolha <strong>PIX copia e cola</strong> e cole o código. No computador: leia o QR Code com o app do banco.</p>
                                {aviso && <p className="text-[11px] text-slate-500 mt-2 text-left">{aviso}</p>}
                            </>
                        )}
                        {pix && pix.imagem && <div className="flex items-center justify-center gap-2 text-xs text-slate-500 mt-4"><span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span> Aguardando o pagamento... esta tela atualiza sozinha</div>}
                    </div>
                    {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-md p-3">{erro} {!pix && <button type="button" onClick={buscar} className="underline font-semibold ml-1">Tentar de novo</button>}</p>}
                    {pix && pix.imagem && <button type="button" onClick={() => conferir(true)} disabled={verificando} className="text-xs font-semibold text-elora-gold disabled:opacity-60">{verificando ? 'Verificando...' : 'Já paguei'}</button>}
                </div>
            );
        }

        function PixEntrada({ c, onPago }) {
            return (
                <div className="space-y-3">
                    <p className="text-sm text-slate-600 dark:text-slate-300"><strong>Fotos recebidas!</strong> Agora pague a entrada no PIX. Assim que cair, conferimos suas fotos e analisamos o crédito.</p>
                    <PixPagamento titulo="Entrada no PIX" valor={c.valores.entrada} nsu={c.entradaNsu} carregar={() => chamarCrediario('pix-entrada', { id: c.id })} onPago={onPago} aviso="O PIX precisa sair de uma conta no seu nome (mesmo CPF do cadastro)." />
                    <p className="text-[11px] text-slate-400">Sem pagamento em 24h, o pedido é cancelado.</p>
                </div>
            );
        }

        // ===== ASSINATURA COM O DEDO =====
        function AssinaturaCanvas({ onChange, darkMode }) {
            const ref = useRef(null), traco = useRef({ desenhando: false, ultimo: null, comprimento: 0 });
            const [vazia, setVazia] = useState(true);
            const preparar = () => {
                const cv = ref.current; if (!cv) return;
                const dpr = Math.min(2, window.devicePixelRatio || 1);
                const r = cv.getBoundingClientRect();
                cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
                const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
                g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2.4; g.strokeStyle = '#0A1128';
                traco.current.comprimento = 0; setVazia(true); onChange(null);
            };
            useEffect(() => { preparar(); }, []);
            const ponto = (e) => { const r = ref.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
            const inicio = (e) => { e.preventDefault(); ref.current.setPointerCapture && ref.current.setPointerCapture(e.pointerId); traco.current.desenhando = true; traco.current.ultimo = ponto(e); const g = ref.current.getContext('2d'); g.beginPath(); g.arc(traco.current.ultimo.x, traco.current.ultimo.y, 1.1, 0, Math.PI * 2); g.fillStyle = '#0A1128'; g.fill(); };
            const mover = (e) => {
                if (!traco.current.desenhando) return;
                e.preventDefault();
                const p = ponto(e), u = traco.current.ultimo, g = ref.current.getContext('2d');
                g.beginPath(); g.moveTo(u.x, u.y); g.quadraticCurveTo(u.x, u.y, (u.x + p.x) / 2, (u.y + p.y) / 2); g.lineTo(p.x, p.y); g.stroke();
                traco.current.comprimento += Math.hypot(p.x - u.x, p.y - u.y); traco.current.ultimo = p;
            };
            const fim = () => {
                if (!traco.current.desenhando) return;
                traco.current.desenhando = false;
                const valida = traco.current.comprimento > 120;
                setVazia(!valida);
                onChange(valida ? ref.current.toDataURL('image/png') : null);
            };
            return (
                <div>
                    <div className="relative rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-600 bg-white overflow-hidden">
                        <canvas ref={ref} className="block w-full h-44 touch-none cursor-crosshair" onPointerDown={inicio} onPointerMove={mover} onPointerUp={fim} onPointerLeave={fim} onPointerCancel={fim}></canvas>
                        <div className="pointer-events-none absolute left-6 right-6 bottom-10 border-b border-slate-300"></div>
                        {vazia && <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm text-slate-300">Assine aqui com o dedo</p>}
                    </div>
                    <div className="flex justify-between items-center mt-1.5">
                        <p className="text-[11px] text-slate-400">Use o dedo (no celular) ou o mouse.</p>
                        <button type="button" onClick={preparar} className="text-xs font-semibold text-elora-gold">Limpar</button>
                    </div>
                </div>
            );
        }

        // ===== AVISOS NO CELULAR (Web Push) =====
        const b64ParaBytes = (b64) => { const p = '='.repeat((4 - b64.length % 4) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, ch => ch.charCodeAt(0)); };
        const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        const appInstalado = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
        const pushSuportado = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
        const registrarSW = () => navigator.serviceWorker.register('/sw.js');

        function AvisosBotao({ email, compacto, loja }) {
            const [estado, setEstado] = useState('verificando');
            const [ocupado, setOcupado] = useState(false);
            const [ajudaIOS, setAjudaIOS] = useState(false);
            useEffect(() => {
                (async () => {
                    if (!pushSuportado()) return setEstado(ehIOS() && !appInstalado() ? 'ios' : 'indisponivel');
                    if (Notification.permission === 'denied') return setEstado('negado');
                    try {
                        const reg = await navigator.serviceWorker.getRegistration('/');
                        const sub = reg && await reg.pushManager.getSubscription();
                        setEstado(sub && Notification.permission === 'granted' ? 'ativo' : 'desligado');
                    } catch (e) { setEstado('desligado'); }
                })();
            }, []);
            const ativar = async () => {
                setOcupado(true);
                try {
                    const reg = await registrarSW();
                    await navigator.serviceWorker.ready;
                    const perm = await Notification.requestPermission();
                    if (perm !== 'granted') { setEstado(perm === 'denied' ? 'negado' : 'desligado'); setOcupado(false); return; }
                    const { chave } = await chamarCrediario('push-chave');
                    if (!chave) throw new Error('Avisos indisponíveis no momento.');
                    let sub = await reg.pushManager.getSubscription();
                    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ParaBytes(chave) });
                    await chamarCrediario('push-inscrever', { inscricao: sub.toJSON(), navegador: navigator.userAgent.slice(0, 180) });
                    setEstado('ativo');
                    chamarCrediario('push-teste').catch(() => {});
                } catch (e) { alert(e.message || 'Não foi possível ativar os avisos neste aparelho.'); }
                setOcupado(false);
            };
            const textoEmail = email ? <> Também mandamos por e-mail para <strong>{email}</strong>.</> : null;
            if (estado === 'verificando') return null;
            const base = 'flex items-start gap-3 rounded-lg p-3 text-xs border';
            if (estado === 'ativo') return <div className={`${base} border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-900/10 text-emerald-800 dark:text-emerald-300`}><Icon name="bell-ring" className="w-4 h-4 shrink-0 mt-0.5" /><p><strong>Avisos ativados neste aparelho.</strong> {loja ? 'Você recebe aqui cada venda, cada EloraCred para conferir e o resumo do dia.' : <>Você recebe a resposta na hora.{textoEmail}</>}</p></div>;
            if (estado === 'ios') return (
                <div className={`${base} border-slate-200 dark:border-slate-700`}>
                    <Icon name="bell" className="w-4 h-4 shrink-0 mt-0.5 text-elora-gold" />
                    <div>
                        <p><strong>Quer receber o aviso no iPhone?</strong>{textoEmail}</p>
                        {!ajudaIOS ? <button type="button" onClick={() => setAjudaIOS(true)} className="text-elora-gold font-semibold mt-1">Ver como ativar</button> : (
                            <ol className="list-decimal ml-4 mt-2 space-y-1 text-slate-600 dark:text-slate-300">
                                <li>No Safari, toque em <strong>Compartilhar</strong> <Icon name="share" className="w-3.5 h-3.5 inline -mt-0.5" /> embaixo da tela.</li>
                                <li>Escolha <strong>Adicionar à Tela de Início</strong>.</li>
                                <li>Abra a Elora pelo ícone novo, entre em Minha Conta e toque em <strong>Ativar avisos</strong>.</li>
                            </ol>
                        )}
                    </div>
                </div>
            );
            if (estado === 'negado') return <div className={`${base} border-slate-200 dark:border-slate-700`}><Icon name="bell-off" className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" /><p>Os avisos estão bloqueados neste navegador. Para ativar, libere as notificações deste site nas configurações.{textoEmail}</p></div>;
            if (estado === 'indisponivel') return email ? <div className={`${base} border-slate-200 dark:border-slate-700`}><Icon name="mail" className="w-4 h-4 shrink-0 mt-0.5 text-elora-gold" /><p>Avisamos por e-mail para <strong>{email}</strong> assim que tivermos a resposta.</p></div> : null;
            return (
                <div className={`${base} border-elora-gold/40 bg-elora-gold/5`}>
                    <Icon name="bell" className="w-5 h-5 shrink-0 text-elora-gold" />
                    <div className="flex-1">
                        <p className="text-sm font-semibold">{loja ? 'Avisos da loja neste celular' : compacto ? 'Lembretes das parcelas no celular' : 'Receba a resposta na hora'}</p>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-300">{loja ? 'Cada venda, cada EloraCred que precisa de você e o resumo do dia, mesmo com o site fechado.' : compacto ? 'Avisamos antes de cada vencimento.' : 'Avisamos neste aparelho, mesmo com o site fechado.'}{loja ? null : textoEmail}</p>
                        <button type="button" onClick={ativar} disabled={ocupado} className="mt-3 w-full sm:w-auto bg-elora-gold text-white px-5 py-3 rounded-md text-[11px] font-bold uppercase tracking-widest disabled:opacity-60 inline-flex items-center justify-center gap-2"><Icon name="bell-ring" className="w-4 h-4" /> {ocupado ? 'Ativando...' : 'Ativar avisos'}</button>
                    </div>
                </div>
            );
        }

        // ===== CONTRATO: DATA DA 1ª PARCELA + ASSINATURA =====
        function AssinarContrato({ c, onAssinado, darkMode }) {
            const [ct, setCt] = useState(null);
            const [data, setData] = useState('');
            const [carregando, setCarregando] = useState(true);
            const [nome, setNome] = useState('');
            const [li, setLi] = useState(false);
            const [assinatura, setAssinatura] = useState(null);
            const [verTexto, setVerTexto] = useState(false);
            const [erro, setErro] = useState('');
            const [enviando, setEnviando] = useState(false);
            const buscar = async (d) => {
                setCarregando(true); setErro('');
                try { const r = await chamarCrediario('contrato', { id: c.id, primeiroVencimento: d || undefined }); setCt(r); setData(r.primeiroVencimento); }
                catch (e) { setErro(e.message); }
                setCarregando(false);
            };
            useEffect(() => { buscar(''); }, [c.id]);
            const somaDias = (n) => { const b = new Date(Date.now() - 3 * 3600 * 1000); return new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + n)).toISOString().slice(0, 10); };
            const atalhos = [7, 10, 15, 20, 30].map(n => somaDias(n));
            const assinar = async () => {
                setErro('');
                if (!assinatura) return setErro('Faça sua assinatura com o dedo no quadro.');
                if (!nome.trim()) return setErro('Digite seu nome completo.');
                if (!li) return setErro('Marque que leu e concorda com o contrato.');
                setEnviando(true);
                try {
                    await chamarCrediario('aceitar-contrato', { id: c.id, nome, hash: ct.hash, primeiroVencimento: data, assinatura });
                    await onAssinado();
                } catch (e) { setErro(e.message); if (e.status === 409) buscar(data); }
                setEnviando(false);
            };
            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-base sm:text-sm outline-none focus:border-elora-gold rounded-md`;
            const rot = 'block text-[10px] text-slate-400 uppercase tracking-widest mb-2 font-semibold';
            const diaSemana = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
            if (!ct && carregando) return <div className="py-6 flex justify-center"><Icon name="loader-2" className="w-6 h-6 animate-spin text-elora-gold" /></div>;
            if (!ct) return <p className="text-sm text-red-600">{erro} <button type="button" onClick={() => buscar('')} className="underline">Tentar de novo</button></p>;
            return (
                <div className="space-y-6">
                    <p className="text-sm text-slate-600 dark:text-slate-300"><strong className="text-emerald-600">EloraCred aprovado!</strong> Falta pouco: escolha quando quer pagar a 1ª parcela e assine o contrato.</p>

                    <div>
                        <p className={rot}>1. Quando você quer pagar a 1ª parcela?</p>
                        <div className="flex flex-wrap gap-2 mb-3">
                            {atalhos.map(d => (
                                <button key={d} type="button" onClick={() => buscar(d)} className={`px-3 py-2 rounded-md text-xs font-semibold border capitalize transition-colors ${data === d ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-300 dark:border-slate-600 hover:border-elora-gold'}`}>{diaSemana(d)}</button>
                            ))}
                        </div>
                        <label className="text-xs text-slate-500 flex items-center gap-2">Ou escolha outro dia:
                            <input type="date" value={data} min={ct.limites && ct.limites.min} max={ct.limites && ct.limites.max} onChange={e => e.target.value && buscar(e.target.value)} className={`${campo} w-auto py-2`} />
                        </label>
                        <p className="text-[11px] text-slate-400 mt-1">Até 30 dias a partir de hoje. As outras parcelas vencem no mesmo dia dos meses seguintes.</p>
                        <div className={`mt-3 rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 ${carregando ? 'opacity-50' : ''}`}>
                            {(ct.parcelas || []).map(p => (
                                <div key={p.n} className="flex justify-between px-4 py-2.5 text-sm"><span>{p.n}ª parcela · <span className="text-slate-500">{dataBR(p.vencimento)}</span></span><strong>{brl(p.valor)}</strong></div>
                            ))}
                        </div>
                    </div>

                    <div>
                        <p className={rot}>2. Leia o contrato</p>
                        <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-md p-3 space-y-1">
                            {(c.valores.totalAVista != null && c.valores.total > c.valores.totalAVista)
                                ? <p>• Preço a prazo: {brl(c.valores.total)} no total (entrada + parcelas). À vista seria {brl(c.valores.totalAVista)}: diferença de {brl(c.valores.total - c.valores.totalAVista)}.</p>
                                : <p>• Juros 0%: você paga {brl(c.valores.total)} no total (entrada + parcelas).</p>}
                            <p>• Atraso: multa de 2% + juros de 1% ao mês. Pode antecipar parcelas sem custo.</p>
                            <p>• Parcela vencida e não paga pode ir para o Serasa/SPC, sempre com aviso antes.</p>
                        </div>
                        <button type="button" onClick={() => setVerTexto(v => !v)} className="text-xs font-semibold text-elora-gold mt-2">{verTexto ? 'Esconder o contrato completo' : 'Ler o contrato completo'}</button>
                        {verTexto && <pre className="mt-2 whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-md p-4 max-h-80 overflow-y-auto">{ct.texto}</pre>}
                    </div>

                    <div className="space-y-3">
                        <p className={rot}>3. Assine</p>
                        <AssinaturaCanvas onChange={(v) => { setAssinatura(v); if (v) setErro(''); }} darkMode={darkMode} />
                        <div><label className="block text-[11px] text-slate-500 mb-1">Seu nome completo, como no documento</label><input value={nome} onChange={e => setNome(e.target.value)} autoComplete="name" className={campo} placeholder={c.cliente && c.cliente.nome ? '' : 'Nome completo'} /></div>
                        <label className="flex gap-3 text-xs cursor-pointer"><input type="checkbox" checked={li} onChange={e => setLi(e.target.checked)} className="mt-0.5 w-5 h-5 accent-elora-gold shrink-0" /><span>Li o contrato e concordo com todas as condições.</span></label>
                    </div>
                    {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-md p-3">{erro}</p>}
                    <button type="button" onClick={assinar} disabled={enviando || carregando} className="w-full sm:w-auto bg-elora-gold text-white px-8 py-4 text-xs font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors disabled:opacity-60">{enviando ? 'Registrando...' : 'Assinar contrato'}</button>
                </div>
            );
        }

        // Contrato já assinado (para o cliente consultar)
        function VerContrato({ c }) {
            const [ct, setCt] = useState(null);
            const [aberto, setAberto] = useState(false);
            const abrir = async () => { setAberto(a => !a); if (!ct) { try { setCt(await chamarCrediario('contrato', { id: c.id })); } catch (e) { alert(e.message); setAberto(false); } } };
            return (
                <div className="pt-3">
                    <button type="button" onClick={abrir} className="text-xs font-semibold text-elora-gold flex items-center gap-1.5"><Icon name="file-text" className="w-3.5 h-3.5" /> {aberto ? 'Esconder o contrato' : 'Ver o contrato assinado'}</button>
                    {aberto && (ct ? (
                        <div className="mt-2 space-y-2">
                            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-md p-4 max-h-80 overflow-y-auto">{ct.texto}</pre>
                            {ct.assinatura && <div className="bg-white rounded-md border border-slate-200 p-2 inline-block"><img src={ct.assinatura} alt="Sua assinatura" className="h-20" /><p className="text-[10px] text-slate-500 px-1">{ct.nome} · assinado em {new Date(ct.aceitoEm).toLocaleString('pt-BR')}</p></div>}
                        </div>
                    ) : <Icon name="loader-2" className="w-5 h-5 animate-spin text-elora-gold mt-2" />)}
                </div>
            );
        }

        // ===== MINHA CONTA → LIMITE PRÉ-APROVADO =====
        function LimiteCredito({ darkMode }) {
            const cfg = useContext(ConfigLoja);
            const [l, setL] = useState(null);
            const visivel = crediarioVisivel(cfg);
            useEffect(() => { if (visivel) chamarCrediario('limite').then(setL).catch(() => {}); }, [visivel]);
            if (!visivel || !l || l.bloqueado) return null;
            const pct = l.limite > 0 ? Math.min(100, Math.round(l.usado / l.limite * 100)) : 0;
            return (
                <div className="mb-8 rounded-xl p-6 sm:p-8 shadow-xl bg-gradient-to-br from-[#0A1128] to-[#1b2550] text-white relative overflow-hidden">
                    <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-elora-gold/10"></div>
                    <p className="text-[10px] uppercase tracking-[0.3em] text-elora-gold font-bold">EloraCred</p>
                    <p className="text-sm text-white/70 mt-3">Seu limite pré-aprovado</p>
                    <p className="font-serif text-4xl text-white mt-1">{brl(l.limite)}</p>
                    <div className="mt-4 h-2 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-elora-gold rounded-full" style={{ width: `${pct}%` }}></div></div>
                    <div className="flex justify-between text-xs text-white/70 mt-2"><span>Usado {brl(l.usado)}</span><span className="text-white font-semibold">Disponível {brl(l.disponivel)}</span></div>
                    <p className="text-[11px] text-white/50 mt-4 leading-relaxed">Compre com entrada + parcelas, sem cartão de crédito. Até {l.maxAbertos} compras ao mesmo tempo dentro do limite. Sujeito à confirmação de identidade e análise de crédito em cada compra.</p>
                </div>
            );
        }

        // ===== MINHA CONTA → MEU CREDIÁRIO =====
        function MeuCrediario({ darkMode, destacar, email }) {
            const [lista, setLista] = useState(null);
            const [ocupado, setOcupado] = useState('');
            const [novidade, setNovidade] = useState(null);
            const [pagando, setPagando] = useState(null);
            const anteriores = useRef(null);
            const MSG_STATUS = {
                'Em análise': ['Entrada recebida', 'Agora conferimos suas fotos e analisamos o crédito.'],
                'Aprovado': ['EloraCred aprovado!', 'Escolha a data da 1ª parcela e assine o contrato.'],
                'Recusado': ['Resposta do seu EloraCred', 'Veja abaixo como seguir com a compra.'],
                'Ativo': ['Contrato assinado', 'Seu perfume já foi para separação.']
            };
            const avisarMudanca = async (novaLista) => {
                const antes = anteriores.current;
                anteriores.current = Object.fromEntries(novaLista.map(c => [c.id, `${c.status}|${c.identidade.status}`]));
                if (!antes) return;
                for (const c of novaLista) {
                    const era = antes[c.id];
                    if (!era || era === anteriores.current[c.id]) continue;
                    const [stAntes] = era.split('|');
                    let msg = stAntes !== c.status ? MSG_STATUS[c.status] : null;
                    if (!msg && c.identidade.status === 'reenviar') msg = ['Precisamos de novas fotos', c.identidade.motivo || 'Veja o que corrigir.'];
                    if (!msg && c.identidade.status === 'aprovada') msg = ['Fotos aprovadas', 'Agora estamos analisando o crédito.'];
                    if (!msg) continue;
                    setNovidade({ titulo: msg[0], texto: msg[1], id: c.id });
                    try {
                        if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
                            const reg = await navigator.serviceWorker.getRegistration('/');
                            if (reg) reg.showNotification(msg[0], { body: msg[1], icon: '/icone-192.png', tag: `crd-${c.id}`, data: { url: '/?crediario=1' } });
                        }
                    } catch (e) {}
                }
            };
            const carregar = async () => {
                try {
                    let pend = null;
                    try { pend = JSON.parse(sessionStorage.getItem('elora_crd_confirmar') || 'null'); } catch (e) {}
                    if (pend) {
                        try { await chamarCrediario('confirmar-pagamento', pend); } catch (e) { console.error(e); }
                        try { sessionStorage.removeItem('elora_crd_confirmar'); } catch (e) {}
                    }
                    const d = await chamarCrediario('meus'); setLista(d.crediarios || []); avisarMudanca(d.crediarios || []);
                }
                catch (e) { console.error(e); setLista([]); }
            };
            useEffect(() => { carregar(); }, []);
            const aguardando = (lista || []).some(c => c.status === 'Em análise' && c.identidade.status !== 'pendente' && c.identidade.status !== 'reenviar');
            useEffect(() => {
                if (!aguardando) return;
                const t = setInterval(() => { if (!document.hidden) carregar(); }, 20000);
                const volta = () => { if (!document.hidden) carregar(); };
                document.addEventListener('visibilitychange', volta);
                return () => { clearInterval(t); document.removeEventListener('visibilitychange', volta); };
            }, [aguardando]);
            useEffect(() => { if (novidade) { const t = setTimeout(() => setNovidade(null), 12000); return () => clearTimeout(t); } }, [novidade]);
            useEffect(() => {
                if (destacar && lista && lista.length) { const el = document.getElementById('meu-crediario'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            }, [destacar, lista]);
            if (!lista || !lista.length) return null;

            const fazer = async (chave, fn) => {
                setOcupado(chave);
                try { await fn(); } catch (e) { alert(e.message); }
                setOcupado('');
            };
            const abrirLink = (acao, dados, chave) => fazer(chave, async () => { const d = await chamarCrediario(acao, dados); if (d.url) window.location.href = d.url; });
            const pedirReembolso = (c) => {
                if (!confirm(`Cancelar o pedido e receber de volta a entrada de ${brl(c.valores.entrada)}?`)) return;
                fazer('reemb-' + c.id, async () => { await chamarCrediario('alternativa', { id: c.id, opcao: 'reembolso' }); alert('Pedido de devolução registrado. O valor volta pela mesma forma de pagamento em até 7 dias úteis.'); await carregar(); });
            };
            const card = `${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-8 rounded-xl shadow-xl`;
            const btn = "bg-elora-gold text-white px-6 py-3 text-xs font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors disabled:opacity-60";
            const btn2 = "border border-slate-300 dark:border-slate-600 px-6 py-3 text-xs font-bold uppercase tracking-widest rounded-md hover:border-elora-gold transition-colors disabled:opacity-60";
            const etapas = ['Fotos', 'Entrada', 'Análise', 'Contrato', 'Parcelas'];
            const etapaAtual = (c) => c.status === 'Aguardando fotos' ? 0 : c.status === 'Aguardando entrada' ? 1 : c.status === 'Em análise' ? 2 : c.status === 'Aprovado' ? 3 : ['Ativo', 'Quitado'].includes(c.status) ? 4 : -1;

            return (
                <div id="meu-crediario" className={`${card} mb-8 scroll-mt-28`}>
                    <h3 className="text-lg font-serif mb-6 flex items-center gap-2"><Icon name="calendar-check" className="w-5 h-5 text-elora-gold" /> Meu EloraCred</h3>
                    {novidade && ReactDOM.createPortal(
                        <div role="status" className="fixed top-4 left-1/2 -translate-x-1/2 z-[150] w-[92%] max-w-md bg-slate-900 text-white rounded-xl shadow-2xl p-4 flex gap-3 items-start animate-fade-in">
                            <Icon name="bell-ring" className="w-5 h-5 text-elora-gold shrink-0 mt-0.5" />
                            <div className="flex-1"><p className="text-sm font-semibold">{novidade.titulo}</p><p className="text-xs text-white/70 mt-0.5">{novidade.texto}</p></div>
                            <button type="button" onClick={() => setNovidade(null)} aria-label="Fechar"><Icon name="x" className="w-4 h-4 text-white/60" /></button>
                        </div>,
                        document.body
                    )}
                    <div className="space-y-6">
                        {lista.map(c => {
                            const et = etapaAtual(c);
                            const proxima = (c.parcelas || []).find(p => p.status !== 'paga');
                            return (
                                <div key={c.id} className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 sm:p-5">
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                                        <div><p className="text-xs font-bold tracking-wider">EloraCred {c.codigo}</p><p className="text-[10px] text-slate-400">Pedido {c.pedidoNsu} · {brl(c.valores.total)} · entrada {brl(c.valores.entrada)} + {c.valores.nParcelas}x</p></div>
                                        <span className={`text-[10px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-full ${STATUS_CRED_CORES[c.status] || ''}`}>{c.status}</span>
                                    </div>
                                    {et >= 0 && (
                                        <div className="grid grid-cols-5 gap-1 mb-5">
                                            {etapas.map((e, i) => (
                                                <div key={e} className="text-center">
                                                    <div className={`h-1.5 rounded-full mb-1.5 ${i < et || c.status === 'Quitado' ? 'bg-emerald-500' : i === et ? 'bg-elora-gold' : 'bg-slate-200 dark:bg-slate-700'}`}></div>
                                                    <span className={`block text-[9px] sm:text-[10px] uppercase sm:tracking-wider leading-tight ${i === et ? 'text-elora-gold font-bold' : 'text-slate-400'}`}><span className="sm:hidden">{e}</span><span className="hidden sm:inline">{e}</span></span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {c.status === 'Aguardando fotos' && ['pendente', 'reenviar'].includes(c.identidade.status) && (
                                        <EnvioIdentidade c={c} onEnviado={carregar} darkMode={darkMode} />
                                    )}
                                    {c.status === 'Aguardando entrada' && (c.entradaPix ? <PixEntrada c={c} onPago={carregar} /> : (
                                        <div className="space-y-3">
                                            <p className="text-sm text-slate-600 dark:text-slate-300"><strong>Fotos recebidas.</strong> Agora pague a entrada de <strong>{brl(c.valores.entrada)}</strong>: assim que o pagamento cair, conferimos suas fotos e analisamos o crédito. Sem pagamento em 24h, o pedido é cancelado.</p>
                                            <div className="flex flex-wrap gap-3">
                                                {c.linkEntrada && <a href={c.linkEntrada} className={`${btn} inline-block`}>Pagar entrada</a>}
                                                {c.entradaNsu && <button onClick={() => fazer('verif-' + c.id, async () => { const r = await chamarCrediario('confirmar-pagamento', { order_nsu: c.entradaNsu }); if (r.resultado === 'entrada' || r.resultado === 'já processado') await carregar(); else alert('Ainda não recebemos a confirmação do pagamento. Se você acabou de pagar, aguarde 1 ou 2 minutos e tente de novo.'); })} disabled={ocupado === 'verif-' + c.id} className={btn2}>{ocupado === 'verif-' + c.id ? 'Verificando...' : 'Já paguei'}</button>}
                                            </div>
                                        </div>
                                    ))}
                                    {c.status === 'Em análise' && ['pendente', 'reenviar'].includes(c.identidade.status) && (
                                        <EnvioIdentidade c={c} onEnviado={carregar} darkMode={darkMode} />
                                    )}
                                    {c.status === 'Em análise' && c.identidade.status === 'enviada' && (
                                        <div className="flex items-start gap-3 text-sm text-slate-600 dark:text-slate-300">
                                            <Icon name="loader-2" className="w-5 h-5 animate-spin text-elora-gold shrink-0 mt-0.5" />
                                            <p><strong>Entrada e fotos recebidas!</strong> Estamos conferindo suas fotos, em até 10 minutos (seg. a sáb., horário comercial), e depois analisamos o crédito. Esta página atualiza sozinha.</p>
                                        </div>
                                    )}
                                    {c.status === 'Em análise' && ['enviada', 'aprovada'].includes(c.identidade.status) && <div className="mt-4"><AvisosBotao email={email} /></div>}
                                    {c.status === 'Em análise' && c.identidade.status === 'reprovada' && (
                                        <p className="text-sm text-slate-600 dark:text-slate-300">Não conseguimos confirmar sua identidade pelas fotos. Fale com a gente no <a href={linkWhats(`Olá! Sobre o Crediário ${c.codigo}.`)} target="_blank" rel="noreferrer" className="text-elora-gold font-semibold">WhatsApp</a>.</p>
                                    )}
                                    {c.status === 'Em análise' && c.identidade.status === 'aprovada' && (
                                        <p className="text-sm text-slate-600 dark:text-slate-300"><strong>Fotos aprovadas.</strong> Estamos analisando o seu crédito, em até 1 dia útil. Você recebe a resposta aqui{email ? ', por e-mail' : ''} e no WhatsApp.</p>
                                    )}
                                    {c.status === 'Aprovado' && <AssinarContrato c={c} darkMode={darkMode} onAssinado={carregar} />}
                                    {['Ativo', 'Quitado'].includes(c.status) && (
                                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                                            {c.parcelas.map(p => {
                                                const at = p.atualizado;
                                                const atrasada = at && at.atraso > 0;
                                                return (
                                                    <div key={p.n} className="py-3">
                                                    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                                                        <div><p className="font-semibold">{p.n}ª parcela</p><p className={`text-xs ${atrasada ? 'text-red-500 font-semibold' : 'text-slate-400'}`}>{p.status === 'paga' ? `Paga em ${dataBR(p.pagaEm)}` : atrasada ? `Venceu em ${dataBR(p.vencimento)} · ${at.atraso} dia(s) de atraso` : `Vence em ${dataBR(p.vencimento)}`}</p></div>
                                                        <div className="flex items-center gap-3">
                                                            <span className="font-semibold">{brl(p.status === 'paga' ? (p.valorPago || p.valor) : (at ? at.valor : p.valor))}</span>
                                                            {p.status === 'paga' ? <Icon name="check-circle-2" className="w-5 h-5 text-emerald-500" /> : (proxima && proxima.n === p.n && c.status === 'Ativo') ? (
                                                                <button onClick={() => setPagando(pagando === `${c.id}-${p.n}` ? null : `${c.id}-${p.n}`)} className="bg-elora-gold text-white px-4 py-2 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900">{pagando === `${c.id}-${p.n}` ? 'Fechar' : 'Pagar no PIX'}</button>
                                                            ) : <span className="text-[10px] text-slate-400 uppercase tracking-wider">em aberto</span>}
                                                        </div>
                                                    </div>
                                                    {pagando === `${c.id}-${p.n}` && <div className="mt-3 animate-fade-in"><PixPagamento titulo={`${p.n}ª parcela no PIX`} valor={at ? at.valor : p.valor} carregar={() => chamarCrediario('pix-parcela', { id: c.id, n: p.n })} onPago={async () => { setPagando(null); setNovidade({ titulo: 'Parcela paga!', texto: `Recebemos o pagamento da ${p.n}ª parcela. Obrigado!` }); await carregar(); }} /></div>}
                                                    </div>
                                                );
                                            })}
                                            {c.status === 'Quitado' && <p className="pt-3 text-sm text-emerald-600 font-semibold">EloraCred quitado. Obrigado! Na próxima compra a aprovação é mais rápida.</p>}
                                            {c.status === 'Ativo' && <p className="pt-3 text-[11px] text-slate-400">Pague cada parcela no PIX, aqui mesmo. Atraso: multa de 2% + juros de 1% ao mês. Você pode antecipar parcelas quando quiser.</p>}
                                            {c.status === 'Ativo' && <div className="pt-3"><AvisosBotao email={email} compacto /></div>}
                                            {c.contratoAceitoEm && <VerContrato c={c} />}
                                        </div>
                                    )}
                                    {c.status === 'Recusado' && (
                                        <div className="space-y-3">
                                            <p className="text-sm text-slate-600 dark:text-slate-300">Não conseguimos aprovar o EloraCred desta vez. Sua entrada de <strong>{brl(c.valores.entrada)}</strong> está guardada. Como prefere seguir?</p>
                                            {c.recusa && c.recusa.escolha === 'reembolso' ? (
                                                <p className="text-sm text-amber-700 dark:text-amber-400">Devolução da entrada solicitada. O valor volta pela mesma forma de pagamento em até 7 dias úteis.</p>
                                            ) : (
                                                <div className="flex flex-col sm:flex-row gap-3">
                                                    <button onClick={() => (c.recusa && c.recusa.linkRestante) ? (window.location.href = c.recusa.linkRestante) : abrirLink('alternativa', { id: c.id, opcao: 'restante' }, 'rest-' + c.id)} disabled={ocupado === 'rest-' + c.id} className={btn}>Pagar o restante ({brl((c.valores.totalAVista ?? c.valores.total) - c.valores.entrada)}) no cartão ou PIX</button>
                                                    <button onClick={() => pedirReembolso(c)} disabled={ocupado === 'reemb-' + c.id} className={btn2}>Cancelar e receber a entrada</button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {c.status === 'Convertido' && <p className="text-sm text-emerald-600">Pedido pago (entrada + restante). Já está em separação.</p>}
                                    {c.status === 'Cancelado' && <p className="text-sm text-slate-500">EloraCred cancelado.{c.recusa && c.recusa.reembolsoFeito ? ' A entrada foi devolvida.' : ''}</p>}
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        }

        function PedidoConfirmado({ nsu, user, irConta, irLoja }) {
            return (
                <div className="max-w-xl mx-auto px-4 py-20 text-center animate-fade-in">
                    <div className="w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto mb-6"><Icon name="check" className="w-8 h-8 text-emerald-500" /></div>
                    <h2 className="text-3xl sm:text-4xl font-serif mb-3">Obrigado pela sua compra!</h2>
                    <p className="text-slate-500 mb-2">Recebemos o seu pedido <strong>{nsu}</strong>.</p>
                    <p className="text-slate-500 text-sm mb-10">Assim que o pagamento for confirmado, o status é atualizado em "Minha Conta". Qualquer dúvida, fale com a gente no WhatsApp.</p>
                    <div className="flex flex-col sm:flex-row gap-3 justify-center">
                        {user && <button onClick={irConta} className="bg-elora-gold text-white px-8 py-3 text-xs font-bold uppercase tracking-widest rounded-md shadow-lg shadow-elora-gold/20">Ver Meus Pedidos</button>}
                        <button onClick={irLoja} className="border border-slate-300 dark:border-slate-700 px-8 py-3 text-xs font-bold uppercase tracking-widest rounded-md">Continuar Comprando</button>
                    </div>
                </div>
            );
        }

        // ===== PAINEL: RESUMO DE VENDAS =====
        const STATUS_VENDIDO = ['Pago', 'Em separação', 'Enviado', 'Entregue'];
        const valorRecebido = (p) => (p.pagamento && Number(p.pagamento.valorPago) > 0) ? Number(p.pagamento.valorPago) : (Number(p.valorTotal) || 0);
        const pedidosAbandonados = (lista) => lista.filter(p => p.status === 'Aguardando Pagamento' && new Date(p.dataCriacao).getTime() < Date.now() - 24 * 3600 * 1000);

        function AdminResumo({ pedidos, produtos, darkMode, irPedidos, carregando }) {
            const [periodo, setPeriodo] = useState('mes');
            const agora = new Date();
            const intervalo = (() => {
                const ini = new Date(agora.getFullYear(), agora.getMonth(), 1);
                if (periodo === 'mes') return [ini, null];
                if (periodo === 'mesPassado') return [new Date(agora.getFullYear(), agora.getMonth() - 1, 1), ini];
                if (periodo === '7d') return [new Date(Date.now() - 7 * 864e5), null];
                if (periodo === '30d') return [new Date(Date.now() - 30 * 864e5), null];
                return [new Date(0), null];
            })();
            const noPeriodo = (p) => { const d = new Date((p.pagamento && p.pagamento.pagoEm) || p.dataCriacao); return d >= intervalo[0] && (!intervalo[1] || d < intervalo[1]); };
            const vendas = pedidos.filter(p => STATUS_VENDIDO.includes(p.status) && noPeriodo(p));
            const faturamento = vendas.reduce((s, p) => s + valorRecebido(p), 0);
            const ticket = vendas.length ? faturamento / vendas.length : 0;
            const unidades = vendas.reduce((s, p) => s + (p.itens || []).reduce((a, i) => a + qtdItem(i), 0), 0);
            const aEnviar = pedidos.filter(p => p.status === 'Pago' || p.status === 'Em separação');
            const aguardando = pedidos.filter(p => p.status === 'Aguardando Pagamento');
            const ranking = {};
            vendas.forEach(p => (p.itens || []).forEach(i => {
                const k = i.id || i.nome;
                if (!ranking[k]) ranking[k] = { nome: i.nome, marca: i.marca, imagem: i.imagem, qtd: 0, valor: 0 };
                ranking[k].qtd += qtdItem(i);
                ranking[k].valor += (Number(i.preco) || 0) * qtdItem(i);
            }));
            const top = Object.values(ranking).sort((a, b) => b.qtd - a.qtd).slice(0, 5);
            const estoqueBaixo = produtos.filter(p => temControleEstoque(p) && Number(p.estoque) <= 2).sort((a, b) => Number(a.estoque) - Number(b.estoque));
            const cupons = {};
            vendas.forEach(p => { if (p.cupom) cupons[p.cupom] = (cupons[p.cupom] || 0) + 1; });

            const card = `${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl shadow-md p-5`;
            const rotulo = "text-[10px] uppercase tracking-widest text-slate-400 font-bold";
            const periodos = [['mes', 'Este mês'], ['mesPassado', 'Mês passado'], ['7d', '7 dias'], ['30d', '30 dias'], ['tudo', 'Tudo']];

            return (
                <div className="animate-fade-in space-y-6">
                    <div className="flex flex-wrap gap-2">
                        {periodos.map(([k, t]) => <button key={k} onClick={() => setPeriodo(k)} className={`px-4 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest border transition-colors ${periodo === k ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>{t}</button>)}
                        {carregando && <span className="text-xs text-slate-400 flex items-center gap-2"><Icon name="loader-2" className="w-4 h-4 animate-spin" /> carregando...</span>}
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className={card}><p className={rotulo}>Faturamento</p><p className="text-2xl sm:text-3xl font-serif text-elora-gold mt-2">{brl(faturamento)}</p></div>
                        <div className={card}><p className={rotulo}>Vendas</p><p className="text-2xl sm:text-3xl font-serif mt-2">{vendas.length}</p><p className="text-[11px] text-slate-400">{unidades} {unidades === 1 ? 'perfume' : 'perfumes'}</p></div>
                        <div className={card}><p className={rotulo}>Ticket médio</p><p className="text-2xl sm:text-3xl font-serif mt-2">{brl(ticket)}</p></div>
                        <button onClick={irPedidos} className={`${card} text-left hover:border-elora-gold transition-colors`}><p className={rotulo}>A enviar agora</p><p className={`text-2xl sm:text-3xl font-serif mt-2 ${aEnviar.length ? 'text-blue-500' : ''}`}>{aEnviar.length}</p><p className="text-[11px] text-slate-400">{aguardando.length} aguardando pagamento</p></button>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className={card}>
                            <p className={`${rotulo} mb-4`}>Mais vendidos no período</p>
                            {top.length === 0 ? <p className="text-sm text-slate-400 py-6 text-center">Nenhuma venda neste período.</p> : (
                                <div className="space-y-3">
                                    {top.map((t, i) => (
                                        <div key={i} className="flex items-center gap-3 text-sm">
                                            <span className="w-5 text-center font-bold text-elora-gold">{i + 1}</span>
                                            {t.imagem && <img src={t.imagem} className="w-10 h-10 rounded object-cover" alt="" />}
                                            <span className="flex-1 min-w-0 truncate">{t.marca} — {t.nome}</span>
                                            <span className="text-xs text-slate-400 whitespace-nowrap">{t.qtd} un · {brl(t.valor)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {Object.keys(cupons).length > 0 && <p className="text-[11px] text-slate-400 mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">Cupons usados: {Object.entries(cupons).map(([c, n]) => `${c} (${n})`).join(', ')}</p>}
                        </div>
                        <div className={card}>
                            <p className={`${rotulo} mb-4`}>Estoque baixo (2 ou menos)</p>
                            {estoqueBaixo.length === 0 ? <p className="text-sm text-slate-400 py-6 text-center">Tudo certo com o estoque. 👍</p> : (
                                <div className="space-y-2">
                                    {estoqueBaixo.map(p => (
                                        <div key={p.id} className="flex items-center gap-3 text-sm">
                                            <img src={getImagemPrincipal(p)} className="w-10 h-10 rounded object-cover" alt="" />
                                            <span className="flex-1 min-w-0 truncate">{p.marca} — {p.nome}</span>
                                            <span className={`text-[10px] font-bold uppercase px-2 py-1 rounded ${Number(p.estoque) <= 0 ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'}`}>{Number(p.estoque) <= 0 ? 'Esgotado' : `${p.estoque} un`}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            );
        }

        // ===== PAINEL: CUPONS =====
        function AdminCupons({ darkMode }) {
            const vazio = { codigo: '', tipo: 'percentual', valor: '', minimo: '', minItens: '', inicio: '', validade: '', limiteUsos: '', primeiraCompra: false, umPorCpf: false, ativo: true };
            const [cupons, setCupons] = useState(null);
            const [form, setForm] = useState(vazio);
            const [editando, setEditando] = useState(false);
            const [salvando, setSalvando] = useState(false);

            const carregar = async () => {
                try {
                    const { db, collection, getDocs } = await getFb();
                    const s = await getDocs(collection(db, 'cupons'));
                    setCupons(s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || '')));
                } catch (e) { console.error(e); setCupons([]); }
            };
            useEffect(() => { carregar(); }, []);

            const salvar = async (e) => {
                e.preventDefault();
                const codigo = form.codigo.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
                if (!codigo) return alert('Digite o código do cupom (só letras e números).');
                const valor = Number(String(form.valor).replace(',', '.')) || 0;
                if (form.tipo !== 'frete' && valor <= 0) return alert('Informe o valor do desconto.');
                if (form.tipo === 'percentual' && valor > 90) return alert('O desconto percentual máximo é 90%.');
                if (form.inicio && form.validade && form.validade < form.inicio) return alert('A data final é antes da data de início.');
                if (!editando && cupons && cupons.some(c => c.id === codigo)) return alert('Já existe um cupom com esse código.');
                setSalvando(true);
                try {
                    const { db, doc, setDoc } = await getFb();
                    const dados = {
                        codigo, tipo: form.tipo, valor: form.tipo === 'frete' ? 0 : valor,
                        minimo: Number(String(form.minimo).replace(',', '.')) || 0,
                        inicio: form.inicio || '', validade: form.validade || '', limiteUsos: parseInt(form.limiteUsos) || 0,
                        minItens: parseInt(form.minItens) || 0, umPorCpf: !!form.umPorCpf,
                        primeiraCompra: !!form.primeiraCompra, ativo: !!form.ativo
                    };
                    if (!editando) { dados.usos = 0; dados.criadoEm = new Date().toISOString(); }
                    await setDoc(doc(db, 'cupons', codigo), dados, { merge: true });
                    setForm(vazio); setEditando(false);
                    await carregar();
                } catch (err) { console.error(err); alert('Não foi possível salvar o cupom.'); }
                setSalvando(false);
            };

            const alternar = async (c) => {
                const { db, doc, updateDoc } = await getFb();
                await updateDoc(doc(db, 'cupons', c.id), { ativo: !c.ativo });
                setCupons(cupons.map(x => x.id === c.id ? { ...x, ativo: !c.ativo } : x));
            };
            const apagar = async (c) => {
                if (!confirm(`Excluir o cupom ${c.id}? Pedidos antigos continuam com o registro do cupom.`)) return;
                const { db, doc, deleteDoc } = await getFb();
                await deleteDoc(doc(db, 'cupons', c.id));
                setCupons(cupons.filter(x => x.id !== c.id));
            };
            const editar = (c) => { setEditando(true); setForm({ codigo: c.id, tipo: c.tipo, valor: c.valor || '', minimo: c.minimo || '', minItens: c.minItens || '', inicio: c.inicio || '', validade: c.validade || '', limiteUsos: c.limiteUsos || '', primeiraCompra: !!c.primeiraCompra, umPorCpf: !!c.umPorCpf, ativo: c.ativo !== false }); window.scrollTo(0, 0); };

            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`;
            const rotulo = "block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold";
            const hoje = new Date().toISOString().slice(0, 10);
            const situacao = (c) => {
                if (c.ativo === false) return ['Pausado', 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'];
                if (c.inicio && c.inicio > hoje) return ['Agendado', 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'];
                if (c.validade && c.validade < hoje) return ['Expirado', 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'];
                if (c.limiteUsos > 0 && (c.usos || 0) >= c.limiteUsos) return ['Esgotado', 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'];
                return ['Ativo', 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'];
            };
            const descricao = (c) => c.tipo === 'percentual' ? `${c.valor}% OFF` : c.tipo === 'valor' ? `${brl(c.valor)} OFF` : 'Frete Grátis';

            return (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-fade-in">
                    <form onSubmit={salvar} className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 rounded-xl shadow-xl h-fit space-y-4`}>
                        <h3 className="text-lg font-serif flex items-center gap-2"><Icon name="ticket" className="w-5 h-5 text-elora-gold" /> {editando ? `Editar ${form.codigo}` : 'Novo Cupom'}</h3>
                        <div><label className={rotulo}>Código *</label><input value={form.codigo} disabled={editando} onChange={e => setForm({ ...form, codigo: e.target.value.toUpperCase() })} className={`${campo} uppercase`} placeholder="BLACK10" /></div>
                        <div><label className={rotulo}>Tipo de desconto</label>
                            <select value={form.tipo} onChange={e => setForm({ ...form, tipo: e.target.value })} className={campo}>
                                <option value="percentual">Porcentagem (%) nos produtos</option>
                                <option value="valor">Valor fixo (R$) nos produtos</option>
                                <option value="frete">Frete grátis</option>
                            </select>
                        </div>
                        {form.tipo !== 'frete' && <div><label className={rotulo}>{form.tipo === 'percentual' ? 'Desconto (%) *' : 'Desconto (R$) *'}</label><input type="number" step="0.01" min="0" value={form.valor} onChange={e => setForm({ ...form, valor: e.target.value })} className={campo} placeholder={form.tipo === 'percentual' ? '10' : '20,00'} /></div>}
                        <div className="grid grid-cols-2 gap-3">
                            <div><label className={rotulo}>Compra mínima (R$)</label><input type="number" step="0.01" min="0" value={form.minimo} onChange={e => setForm({ ...form, minimo: e.target.value })} className={campo} placeholder="0 = sem mínimo" /></div>
                            <div><label className={rotulo}>Limite de usos</label><input type="number" min="0" value={form.limiteUsos} onChange={e => setForm({ ...form, limiteUsos: e.target.value })} className={campo} placeholder="0 = sem limite" /></div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div><label className={rotulo}>Começa em</label><input type="date" value={form.inicio} onChange={e => setForm({ ...form, inicio: e.target.value })} className={campo} /></div>
                            <div><label className={rotulo}>Válido até (inclusive)</label><input type="date" value={form.validade} onChange={e => setForm({ ...form, validade: e.target.value })} className={campo} /></div>
                        </div>
                        <p className="text-[10px] text-slate-400 -mt-2">Datas em branco = vale desde já e não expira.</p>
                        <div><label className={rotulo}>Mínimo de perfumes no pedido</label><input type="number" min="0" value={form.minItens} onChange={e => setForm({ ...form, minItens: e.target.value })} className={campo} placeholder="0 = sem mínimo (ex: 2 para 'compre 2')" /></div>
                        <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={form.umPorCpf} onChange={e => setForm({ ...form, umPorCpf: e.target.checked })} className="w-4 h-4 accent-elora-gold" /> Só 1 uso por CPF</label>
                        <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={form.primeiraCompra} onChange={e => setForm({ ...form, primeiraCompra: e.target.checked })} className="w-4 h-4 accent-elora-gold" /> Só para a primeira compra do cliente</label>
                        <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={form.ativo} onChange={e => setForm({ ...form, ativo: e.target.checked })} className="w-4 h-4 accent-elora-gold" /> Cupom ativo</label>
                        <div className="flex gap-2 pt-2">
                            <button type="submit" disabled={salvando} className="flex-1 bg-elora-gold text-white py-3 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors">{salvando ? 'Salvando...' : editando ? 'Salvar alterações' : 'Criar cupom'}</button>
                            {editando && <button type="button" onClick={() => { setEditando(false); setForm(vazio); }} className="px-4 py-3 text-[11px] font-bold uppercase tracking-widest rounded-md bg-slate-200 dark:bg-slate-700">Cancelar</button>}
                        </div>
                    </form>

                    <div className="lg:col-span-2 space-y-3">
                        {cupons === null ? <div className="flex justify-center py-12"><Icon name="loader-2" className="w-6 h-6 animate-spin text-elora-gold" /></div>
                        : cupons.length === 0 ? (
                            <div className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl p-10 text-center text-sm text-slate-500`}>
                                Nenhum cupom criado ainda.<br />O cupom <strong>PRIMEIROGRATIS</strong> (frete grátis na 1ª compra) continua funcionando. Para pausar ou mudar as regras dele, crie aqui um cupom com esse mesmo código.
                            </div>
                        ) : cupons.map(c => {
                            const [txt, cor] = situacao(c);
                            return (
                                <div key={c.id} className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl shadow-md p-4 sm:p-5 flex flex-wrap items-center gap-4`}>
                                    <div className="flex-1 min-w-[180px]">
                                        <div className="flex items-center gap-2 flex-wrap"><span className="font-bold tracking-wider">{c.id}</span><span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${cor}`}>{txt}</span></div>
                                        <p className="text-elora-gold font-semibold text-sm mt-1">{descricao(c)}</p>
                                        <p className="text-[11px] text-slate-400 mt-1">
                                            {[c.minimo > 0 ? `mín. ${brl(c.minimo)}` : null, c.minItens > 1 ? `${c.minItens}+ perfumes` : null, c.inicio ? `de ${c.inicio.split('-').reverse().join('/')}` : null, c.validade ? `até ${c.validade.split('-').reverse().join('/')}` : 'sem validade', c.primeiraCompra ? '1ª compra' : null, c.umPorCpf ? '1 por CPF' : null, `${c.usos || 0}${c.limiteUsos > 0 ? '/' + c.limiteUsos : ''} usos`].filter(Boolean).join(' · ')}
                                        </p>
                                    </div>
                                    <div className="flex gap-2">
                                        <button onClick={() => alternar(c)} className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest rounded-md border border-slate-200 dark:border-slate-700 hover:border-elora-gold">{c.ativo === false ? 'Ativar' : 'Pausar'}</button>
                                        <button onClick={() => editar(c)} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 hover:text-elora-gold" aria-label="Editar"><Icon name="edit-3" className="w-4 h-4" /></button>
                                        <button onClick={() => apagar(c)} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20" aria-label="Excluir"><Icon name="trash-2" className="w-4 h-4" /></button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        }

        // ===== PAINEL: CONFIGURAÇÕES DA LOJA =====
        function AdminConfig({ darkMode, recarregarConfig }) {
            const cfgAtual = useContext(ConfigLoja);
            const crAtual = cfgAtual.crediario || CREDIARIO_PADRAO;
            const crediarioAtivoAntes = !!crAtual.ativo;
            const [form, setForm] = useState({ pixDesconto: String(cfgAtual.pixDesconto), parcelas: String(cfgAtual.parcelas), avisos: (cfgAtual.avisosTopo || []).join('\n'), bannerSegundos: String(cfgAtual.bannerSegundos || 8),
                crAtivo: !!crAtual.ativo, crEntrada: String(crAtual.entradaPct), crParcelas: String(crAtual.maxParcelas), crMinimo: String(crAtual.valorMinimo), crAcrescimo: String(crAtual.acrescimoPct ?? 0), crVendedor: crAtual.vendedor || '', crLimite: String(crAtual.limitePadrao ?? 300), crMaxAbertos: String(crAtual.maxAbertos ?? 3), crFaixa: String(crAtual.faixaValor ?? 300), crParcAbaixo: String(crAtual.parcelasAbaixo ?? 3) });
            const [salvando, setSalvando] = useState(false);
            const [salvo, setSalvo] = useState(false);

            const salvar = async (e) => {
                e.preventDefault();
                const pix = Number(String(form.pixDesconto).replace(',', '.'));
                const parc = parseInt(form.parcelas);
                if (isNaN(pix) || pix < 0 || pix > 50) return alert('Desconto PIX deve ser entre 0 e 50%.');
                if (isNaN(parc) || parc < 1 || parc > 12) return alert('Parcelas sem juros devem ser entre 1 e 12.');
                const seg = Number(String(form.bannerSegundos).replace(',', '.'));
                if (isNaN(seg) || seg < 3 || seg > 30) return alert('O tempo de cada banner deve ser entre 3 e 30 segundos.');
                const crEnt = Number(String(form.crEntrada).replace(',', '.'));
                const crPar = parseInt(form.crParcelas);
                const crMin = Number(String(form.crMinimo).replace(',', '.'));
                if (isNaN(crEnt) || crEnt < 10 || crEnt > 90) return alert('A entrada do crediário deve ser entre 10% e 90%.');
                if (isNaN(crPar) || crPar < 1 || crPar > 12) return alert('As parcelas do EloraCred devem ser entre 1 e 12.');
                const crAcr = Number(String(form.crAcrescimo || '0').replace(',', '.'));
                if (isNaN(crAcr) || crAcr < 0 || crAcr > 50) return alert('O acréscimo do preço a prazo deve ser entre 0% e 50%.');
                if (isNaN(crMin) || crMin < 0) return alert('Valor mínimo do crediário inválido.');
                const crFaixa = Number(String(form.crFaixa || '0').replace(',', '.'));
                const crParcAb = parseInt(form.crParcAbaixo);
                if (isNaN(crFaixa) || crFaixa < 0) return alert('Valor da faixa de parcelas inválido.');
                if (isNaN(crParcAb) || crParcAb < 1 || crParcAb > crPar) return alert(`Parcelas abaixo de ${brl(crFaixa)}: de 1 a ${crPar}.`);
                const crLim = Number(String(form.crLimite).replace(',', '.'));
                const crMaxA = parseInt(form.crMaxAbertos);
                if (isNaN(crLim) || crLim < 0) return alert('Limite pré-aprovado inválido.');
                if (isNaN(crMaxA) || crMaxA < 1 || crMaxA > 10) return alert('Compras no EloraCred ao mesmo tempo: de 1 a 10.');
                if (form.crAtivo && !crediarioAtivoAntes && !confirm('Ligar o EloraCred para TODOS os clientes? Confira antes: CNPJ, contrato revisado por advogado e conta para consulta de CPF.')) return;
                setSalvando(true);
                try {
                    const { db, doc, setDoc } = await getFb();
                    await setDoc(doc(db, 'config', 'loja'), {
                        crediario: { ativo: !!form.crAtivo, entradaPct: crEnt, maxParcelas: crPar, acrescimoPct: crAcr, valorMinimo: crMin, vendedor: String(form.crVendedor || '').trim().slice(0, 200) || CREDIARIO_PADRAO.vendedor, limitePadrao: crLim, maxAbertos: crMaxA, faixaValor: crFaixa, parcelasAbaixo: crParcAb },
                        pixDesconto: pix, parcelas: parc, bannerSegundos: seg,
                        avisosTopo: form.avisos.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 8),
                        atualizadoEm: new Date().toISOString()
                    }, { merge: true });
                    await recarregarConfig();
                    setSalvo(true); setTimeout(() => setSalvo(false), 4000);
                } catch (err) { console.error(err); alert('Não foi possível salvar.'); }
                setSalvando(false);
            };

            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`;
            const rotulo = "block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold";
            const exemplo = 199.9;
            const pixN = Number(String(form.pixDesconto).replace(',', '.')) || 0;
            const parcN = parseInt(form.parcelas) || 1;

            return (
                <form onSubmit={salvar} className={`max-w-2xl ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-8 rounded-xl shadow-xl space-y-6 animate-fade-in`}>
                    <h3 className="text-lg font-serif flex items-center gap-2"><Icon name="settings" className="w-5 h-5 text-elora-gold" /> Pagamento e Avisos</h3>
                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs p-3 rounded-md">
                        ⚠️ Estes valores só mudam o que <strong>aparece no site</strong>. Com a Asaas, o site já cobra o desconto PIX e as parcelas sem juros daqui. (Se ainda estiver na InfinitePay, ajuste também no app dela.)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div><label className={rotulo}>Desconto no PIX (%)</label><input type="number" step="0.5" min="0" max="50" value={form.pixDesconto} onChange={e => setForm({ ...form, pixDesconto: e.target.value })} className={campo} /><p className="text-[10px] text-slate-400 mt-1">0 = sem desconto (some do site)</p></div>
                        <div><label className={rotulo}>Parcelas sem juros</label><input type="number" min="1" max="12" value={form.parcelas} onChange={e => setForm({ ...form, parcelas: e.target.value })} className={campo} /><p className="text-[10px] text-slate-400 mt-1">1 = não mostra parcelamento</p></div>
                    </div>
                    <div className="text-xs text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-md p-3">
                        Prévia num perfume de {brl(exemplo)}: {parcN > 1 && <span><strong>{parcN}x de {brl(exemplo / parcN)}</strong> sem juros</span>}{parcN > 1 && pixN > 0 && ' · '}{pixN > 0 && <span className="text-emerald-600"><strong>{brl(exemplo * (1 - pixN / 100))}</strong> no PIX</span>}
                    </div>
                    <div>
                        <label className={rotulo}>Tempo de cada banner no topo (segundos)</label>
                        <input type="number" min="3" max="30" step="1" value={form.bannerSegundos} onChange={e => setForm({ ...form, bannerSegundos: e.target.value })} className={campo} />
                        <p className="text-[10px] text-slate-400 mt-1">Quanto tempo cada banner (incluindo a foto principal) fica na tela antes de passar para o próximo. Entre 3 e 30.</p>
                    </div>
                    <div>
                        <label className={rotulo}>Frases da faixa preta do topo (uma por linha)</label>
                        <textarea rows="5" value={form.avisos} onChange={e => setForm({ ...form, avisos: e.target.value })} className={campo} placeholder={avisosPadrao({ pixDesconto: pixN, parcelas: parcN }).join('\n')} />
                        <p className="text-[10px] text-slate-400 mt-1">Deixe em branco para usar as frases padrão (mostradas acima em cinza). Use para Black Friday, Natal, cupons do momento etc. Máximo 8 frases.</p>
                    </div>
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-6 space-y-4">
                        <h3 className="text-lg font-serif flex items-center gap-2"><Icon name="calendar-check" className="w-5 h-5 text-elora-gold" /> EloraCred</h3>
                        <label className={`flex items-start gap-3 p-4 rounded-md border cursor-pointer ${form.crAtivo ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-900/20' : 'border-slate-200 dark:border-slate-700'}`}>
                            <input type="checkbox" checked={form.crAtivo} onChange={e => setForm({ ...form, crAtivo: e.target.checked })} className="mt-0.5 w-4 h-4 accent-elora-gold" />
                            <span className="text-sm"><strong>{form.crAtivo ? 'Ligado para todos os clientes' : 'Desligado para o público'}</strong><span className="block text-xs text-slate-500 mt-1">Desligado, só aparece em navegadores com o modo de teste (abra o site com <code>?crediario=teste</code>; para sair, <code>?crediario=sair</code>).</span></span>
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div><label className={rotulo}>Entrada (%)</label><input type="number" min="10" max="90" step="1" value={form.crEntrada} onChange={e => setForm({ ...form, crEntrada: e.target.value })} className={campo} /></div>
                            <div><label className={rotulo}>Compra mínima (R$)</label><input type="number" min="0" step="10" value={form.crMinimo} onChange={e => setForm({ ...form, crMinimo: e.target.value })} className={campo} /></div>
                            <div><label className={rotulo}>Parcelar em até (vezes)</label><input type="number" min="1" max="12" value={form.crParcelas} onChange={e => setForm({ ...form, crParcelas: e.target.value })} className={campo} /><p className="text-[11px] text-slate-400 mt-1">Para compras a partir da faixa abaixo.</p></div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div><label className={rotulo}>Faixa de valor (R$)</label><input type="number" min="0" step="10" value={form.crFaixa} onChange={e => setForm({ ...form, crFaixa: e.target.value })} className={campo} /></div>
                            <div><label className={rotulo}>Abaixo da faixa, parcelar em até (vezes)</label><input type="number" min="1" max="12" value={form.crParcAbaixo} onChange={e => setForm({ ...form, crParcAbaixo: e.target.value })} className={campo} /></div>
                        </div>
                        <p className="text-[11px] text-slate-400 -mt-2">Compras abaixo de {brl(Number(form.crFaixa) || 0)} em até {parseInt(form.crParcAbaixo) || 1}x; a partir disso, em até {parseInt(form.crParcelas) || 1}x.</p>
                        <div>
                            <label className={rotulo}>Acréscimo do preço a prazo (%)</label>
                            <div className="flex flex-wrap items-center gap-2">
                                {[0, 10, 15, 20].map(v => (
                                    <button key={v} type="button" onClick={() => setForm({ ...form, crAcrescimo: String(v) })} className={`px-4 py-2.5 rounded-md text-sm font-bold border transition-colors ${Number(String(form.crAcrescimo).replace(',', '.')) === v ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-300 dark:border-slate-600 hover:border-elora-gold'}`}>{v === 0 ? 'Sem acréscimo' : `+${v}%`}</button>
                                ))}
                                <span className="text-xs text-slate-400">ou</span>
                                <input type="number" min="0" max="50" step="0.5" value={form.crAcrescimo} onChange={e => setForm({ ...form, crAcrescimo: e.target.value })} className={`${campo} w-24`} aria-label="Outro acréscimo (%)" />
                                <span className="text-sm text-slate-500">%</span>
                            </div>
                            <p className="text-[11px] text-slate-400 mt-1">O preço no EloraCred fica este percentual acima do preço à vista (PIX e cartão não mudam). A entrada é calculada sobre o total a prazo. Para o cliente, o site mostra o custo como taxa ao mês (o custo efetivo real, que muda com o número de parcelas), além do preço à vista e do total a prazo.</p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div><label className={rotulo}>Limite pré-aprovado por cliente (R$)</label><input type="number" min="0" step="50" value={form.crLimite} onChange={e => setForm({ ...form, crLimite: e.target.value })} className={campo} /><p className="text-[11px] text-slate-400 mt-1">Vale para o saldo a prazo em aberto (o que o cliente ainda deve). Dá para mudar por cliente na aba EloraCred.</p></div>
                            <div><label className={rotulo}>Compras no EloraCred ao mesmo tempo</label><input type="number" min="1" max="10" value={form.crMaxAbertos} onChange={e => setForm({ ...form, crMaxAbertos: e.target.value })} className={campo} /></div>
                        </div>
                        <div>
                            <label className={rotulo}>Vendedor no contrato (nome, CPF ou CNPJ e endereço)</label>
                            <input value={form.crVendedor} onChange={e => setForm({ ...form, crVendedor: e.target.value })} className={campo} placeholder="Elora Parfums — CNPJ 00.000.000/0001-00 — Rua..., Cidade/UF" />
                            <p className="text-[10px] text-slate-400 mt-1">Aparece no topo de cada contrato. Quando abrir o CNPJ, coloque razão social, CNPJ e endereço aqui.</p>
                        </div>
                        {(() => {
                            const crPrev = { entradaPct: Number(form.crEntrada) || 30, acrescimoPct: Number(String(form.crAcrescimo || '0').replace(',', '.')) || 0 };
                            const nP = parseInt(form.crParcelas) || 1, nA = Math.min(nP, parseInt(form.crParcAbaixo) || nP);
                            const s = simularCrediario(400, crPrev, nP);
                            return (
                            <div className="text-xs text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-md p-3 space-y-0.5">
                                <p>Prévia num pedido de {brl(400)} à vista:</p>
                                {s.acrescimo > 0 && <p>Preço no EloraCred: <strong>{brl(s.total)}</strong> ({brl(s.acrescimo)} a mais para você)</p>}
                                <p>Entrada de <strong>{brl(s.entrada)}</strong> ({Number(form.crEntrada) || 30}% do total a prazo) + {nP}x de <strong>{brl(s.parcela)}</strong>{s.ultima !== s.parcela ? ` (última ${brl(s.ultima)})` : ''}{s.acrescimo > 0 ? '' : ' sem juros'}.</p>
                                {s.acrescimo > 0 && <p>O cliente vê: <strong>{Array.from(new Set([nA, nP])).map(k => `${k}x = ${pctBR(simularCrediario(400, crPrev, k).taxa.mes)}% ao mês`).join(' · ')}</strong></p>}
                            </div>
                        ); })()}
                    </div>
                    <button type="submit" disabled={salvando} className="w-full bg-elora-gold text-white py-3.5 text-xs font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors">{salvando ? 'Salvando...' : salvo ? '✓ Salvo! Já está no site' : 'Salvar configurações'}</button>
                </form>
            );
        }

        // ===== BANNERS DE CAMPANHA (Painel → Banners) =====
        const IMGBB_KEY = "ba8a5660412f8f7e42b2fddb2fe006c3";
        const enviarImagem = async (file, max) => {
            const leve = await compressImage(file, max);
            const fd = new FormData(); fd.append('image', leve);
            const r = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_KEY}`, { method: 'POST', body: fd });
            const d = await r.json();
            if (!d || !d.success) throw new Error('falha no envio da imagem');
            return d.data.url;
        };
        const hojeISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
        const situacaoBanner = (b) => {
            const hoje = hojeISO();
            if (b.ativo === false) return 'Pausado';
            if (b.inicio && b.inicio > hoje) return 'Agendado';
            if (b.fim && b.fim < hoje) return 'Encerrado';
            return 'No ar';
        };

        // ===== VITRINE: fotos exclusivas da Elora no banner =====
        // busca: grupos de palavras; o slide aparece só se o perfume estiver no catálogo e com estoque
        const VITRINE_FOTOS = [
            { foto: './vitrine/asad-bourbon.jpg', busca: ['asad bourbon'], tom: '120,60,30' },
            { foto: './vitrine/fakhar-rose.jpg', busca: ['fakhar rose', 'fakar rose', 'fakhar women', 'fakhar feminino'], tom: '200,150,110' },
            { foto: './vitrine/sabah-al-ward.jpg', busca: ['sabah al ward', 'sabah alward'], tom: '150,20,50' },
            { foto: './vitrine/royal-amber.jpg', busca: ['royal amber'], tom: '200,140,40' },
            { foto: './vitrine/fakhar-black.jpg', busca: ['fakhar black', 'fakar black', 'fakhar men', 'fakhar masculino'], tom: '120,130,150' },
            { foto: './vitrine/afeef.jpg', busca: ['afeef', 'affef', 'afef'], tom: '190,150,90' },
            { foto: './vitrine/club-de-nuit.jpg', busca: ['club de nuit intense', 'club de nuit man', 'club de nuit'], tom: '90,100,130' },
            { foto: './vitrine/ameerat-al-arab.jpg', busca: ['ameerat', 'amirat'], tom: '210,40,110' },
            { foto: './vitrine/montblanc-signature.jpg', busca: ['montblanc signature', 'signature'], tom: '220,190,120' }
        ];
        const acharProduto = (produtos, buscas) => {
            for (const b of buscas) {
                const palavras = semAcento(b).split(' ');
                const p = produtos.find(x => { const alvo = semAcento(`${x.nome} ${x.marca}`); return palavras.every(w => alvo.includes(w)); });
                if (p) return p;
            }
            return null;
        };
        const notasResumo = (p) => [p.notasTopo, p.notasCoracao, p.notasFundo].filter(Boolean).join(', ').split(',').map(t => t.trim()).filter(Boolean).slice(0, 4).join(' · ');

        // Aparece quando entra na tela (uma vez)
        function useNaTela(limite = 0.2) {
            const ref = useRef(null);
            const [visto, setVisto] = useState(false);
            useEffect(() => {
                if (visto || !ref.current) return;
                if (!('IntersectionObserver' in window)) { setVisto(true); return; }
                const ob = new IntersectionObserver((es) => { if (es.some(e => e.isIntersecting)) { setVisto(true); ob.disconnect(); } }, { threshold: limite });
                ob.observe(ref.current);
                return () => ob.disconnect();
            }, [visto]);
            return [ref, visto];
        }

        function SlideVitrine({ item, produto, ativo, onVer }) {
            const cfg = useContext(ConfigLoja);
            const preco = Number(produto.preco) || 0;
            const antigo = Number(produto.precoAntigo) || 0;
            const notas = notasResumo(produto);
            return (
                <div className="relative w-full h-full flex-shrink-0 overflow-hidden bg-[#070b16]" aria-hidden={!ativo}>
                    <div className="absolute inset-0 sm:left-auto sm:w-[60%] overflow-hidden">
                        <img src={item.foto} alt={`${produto.marca} ${produto.nome}`} loading="lazy" decoding="async" className={`w-full h-full object-cover transition-transform ease-out ${ativo ? 'scale-110 duration-[9000ms]' : 'scale-100 duration-700'}`} />
                    </div>
                    <div className="absolute inset-0 bg-gradient-to-t from-[#070b16] via-[#070b16]/60 to-transparent sm:bg-gradient-to-r sm:from-[#070b16] sm:from-40% sm:via-[#070b16]/70 sm:via-55% sm:to-transparent"></div>
                    <div className="absolute inset-0 pointer-events-none" style={{ background: `radial-gradient(ellipse at 30% 90%, rgba(${item.tom},.35), transparent 60%)` }}></div>
                    <div className="relative z-10 h-full max-w-7xl mx-auto px-6 sm:px-12 flex flex-col justify-end sm:justify-center pb-12 sm:pb-0">
                        <div className={`max-w-md transition-all duration-700 delay-200 ${ativo ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'}`}>
                            <p className="text-elora-gold text-[10px] sm:text-xs font-bold uppercase tracking-[0.3em]">{produto.marca}{produto.categoria ? ` · ${produto.categoria}` : ''}</p>
                            <h2 className="font-serif text-4xl sm:text-7xl text-white leading-[1.05] mt-2 drop-shadow-xl">{produto.nome}</h2>
                            {notas && <p className="text-slate-300 text-xs sm:text-sm mt-3 tracking-wide">{notas}</p>}
                            <div className="flex items-baseline flex-wrap gap-x-3 gap-y-1 mt-4">
                                {antigo > preco && <span className="text-slate-400 line-through text-sm">{brl(antigo)}</span>}
                                <span className="font-serif text-2xl sm:text-3xl text-white">{brl(preco)}</span>
                                {cfg.pixDesconto > 0 && <span className="text-elora-gold text-xs font-semibold">{brl(precoPix(preco, cfg))} no PIX</span>}
                            </div>
                            <button type="button" onClick={() => onVer(produto)} tabIndex={ativo ? 0 : -1} className="mt-5 inline-flex items-center gap-2 bg-elora-gold text-white px-6 py-3.5 text-[11px] font-bold uppercase tracking-widest rounded-md shadow-2xl shadow-elora-gold/30 hover:bg-white hover:text-slate-900 transition-colors">
                                Ver o perfume <Icon name="arrow-right" className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        // ===== COMO FUNCIONA (linha dourada que se desenha ao rolar) =====
        function ComoFunciona() {
            const [ref, visto] = useNaTela(0.25);
            const etapas = [
                { n: '01', titulo: 'Original e lacrado', texto: 'Frascos originais, lacrados de fábrica, das grandes casas árabes.', foto: './vitrine/fakhar-black.jpg' },
                { n: '02', titulo: 'Embalagem Elora', texto: 'Seu perfume chega na embalagem Elora, pronto para presentear.', foto: './vitrine/embalagem-elora.jpg' },
                { n: '03', titulo: 'Na sua porta', texto: 'Enviado pelos Correios com código de rastreio. Pague no PIX, no cartão ou no EloraCred.', icone: 'truck' }
            ];
            return (
                <section ref={ref} className="dark vitrine-fundo relative overflow-hidden text-slate-100 py-16 sm:py-24" aria-labelledby="como-funciona-titulo">
                    <div className="max-w-6xl mx-auto px-6">
                        <p className={`text-center text-elora-gold text-[10px] sm:text-xs font-bold uppercase tracking-[0.35em] transition-all duration-700 ${visto ? 'opacity-100' : 'opacity-0'}`}>Da Elora até você</p>
                        <h2 id="como-funciona-titulo" className={`text-center font-serif text-3xl sm:text-5xl mt-3 transition-all duration-700 ${visto ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'}`}>Como <em className="text-elora-gold">funciona</em></h2>
                        <div className="relative mt-12 sm:mt-16">
                            {/* linha vertical (celular) */}
                            <div className={`sm:hidden absolute left-[3.25rem] top-10 bottom-10 w-px bg-gradient-to-b from-elora-gold via-elora-gold/60 to-transparent origin-top transition-transform duration-[1800ms] ease-out ${visto ? 'scale-y-100' : 'scale-y-0'}`}></div>
                            {/* linha ondulada (computador) */}
                            <svg className="hidden sm:block absolute left-0 right-0 top-[5.5rem] w-full h-24 pointer-events-none" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                                <path d="M0,60 C120,10 220,10 330,50 S540,95 660,50 S880,5 1000,45" fill="none" stroke="#c9a24d" strokeWidth="1.5" strokeLinecap="round" pathLength="1" strokeDasharray="1" strokeDashoffset={visto ? 0 : 1} style={{ transition: 'stroke-dashoffset 2.2s ease-out' }} />
                            </svg>
                            <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-10 sm:gap-8">
                                {etapas.map((e, i) => (
                                    <div key={e.n} className={`flex sm:flex-col items-center gap-5 sm:gap-0 sm:text-center transition-all duration-700 ${visto ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'}`} style={{ transitionDelay: `${300 + i * 450}ms` }}>
                                        <div className="relative shrink-0 w-[6.5rem] h-[8.5rem] sm:w-40 sm:h-52 rounded-t-full rounded-b-lg overflow-hidden ring-1 ring-elora-gold/50 shadow-2xl shadow-black/60 bg-[#141a2b]">
                                            {e.foto ? <img src={e.foto} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                                                : <div className="w-full h-full flex items-center justify-center"><Icon name={e.icone} className="w-10 h-10 sm:w-14 sm:h-14 text-elora-gold" /></div>}
                                            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,200,130,.28),transparent_65%)]"></div>
                                        </div>
                                        <div className="sm:mt-6">
                                            <p className="font-serif text-elora-gold text-3xl sm:text-4xl leading-none">{e.n}</p>
                                            <h3 className="font-serif text-xl sm:text-2xl text-white mt-1">{e.titulo}</h3>
                                            <p className="text-slate-400 text-sm mt-2 sm:max-w-[16rem] sm:mx-auto leading-relaxed">{e.texto}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </section>
            );
        }

        function HeroCarrossel({ banners, onQuiz, onClicarBanner, logado, onEloraCred, produtos = [], onVerProduto }) {
            const cfgCar = useContext(ConfigLoja);
            const vitrine = useMemo(() => VITRINE_FOTOS.map((item, k) => { const p = acharProduto(produtos, item.busca); return p && !estaEsgotado(p) ? { id: 'vitrine-' + k, item, produto: p } : null; }).filter(Boolean)
                .filter((v, k, arr) => arr.findIndex(o => o.produto.id === v.produto.id) === k), [produtos]);
            const slides = [{ id: 'principal' }].concat(vitrine.slice(0, 2), crediarioVisivel(cfgCar) ? [{ id: 'eloracred' }] : [], vitrine.slice(2), banners);
            const [atual, setAtual] = useState(0);
            const [pausado, setPausado] = useState(false);
            const toque = useRef(null);
            const cfg = useContext(ConfigLoja);
            const tempo = (cfg.bannerSegundos || 8) * 1000;
            const total = slides.length;
            const ir = (i) => setAtual(((i % total) + total) % total);
            useEffect(() => { if (atual >= total) setAtual(0); }, [total]);
            useEffect(() => {
                if (total < 2 || pausado) return;
                const t = setTimeout(() => ir(atual + 1), tempo);
                return () => clearTimeout(t);
            }, [atual, total, pausado, tempo]);
            const inicioToque = (e) => { toque.current = e.touches[0].clientX; setPausado(true); };
            const fimToque = (e) => {
                const x0 = toque.current; toque.current = null; setPausado(false);
                if (x0 === null) return;
                const dx = e.changedTouches[0].clientX - x0;
                if (Math.abs(dx) > 40) ir(atual + (dx < 0 ? 1 : -1));
            };
            return (
                <section className="relative h-[65vh] sm:h-[80vh] w-full overflow-hidden bg-slate-950" onTouchStart={inicioToque} onTouchEnd={fimToque} onTouchCancel={() => setPausado(false)} aria-roledescription="carrossel">
                    <div className="flex h-full transition-transform duration-700 ease-out" style={{ transform: `translateX(-${atual * 100}%)` }}>
                        {slides.map((b, i) => b.item ? (
                            <SlideVitrine key={b.id} item={b.item} produto={b.produto} ativo={atual === i} onVer={onVerProduto} />
                        ) : b.id === 'eloracred' ? (
                            <SlideEloraCred key="eloracred" ativo={atual === i} logado={logado} onClick={onEloraCred} />
                        ) : b.id === 'principal' ? (
                            <div key="principal" className="relative w-full h-full flex-shrink-0 flex items-center justify-center" aria-hidden={atual !== i}>
                                <img src="./banner-promo.jpeg" fetchpriority="high" decoding="async" alt="Perfumes árabes Elora Parfums" className="absolute inset-0 w-full h-full object-cover z-0 opacity-80" />
                                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-transparent z-10"></div>
                                <div className="relative z-20 text-center px-4 mt-8 max-w-4xl">
                                    <h1 className="text-4xl sm:text-6xl md:text-8xl font-serif mb-4 sm:mb-6 text-white tracking-tight drop-shadow-2xl">A Essência do <span className="text-elora-gold">Oriente</span>.</h1>
                                    <p className="text-sm sm:text-lg text-slate-200 mb-8 max-w-2xl mx-auto font-medium drop-shadow">Fragrâncias árabes exclusivas e refinadas.</p>
                                    <button onClick={onQuiz} tabIndex={atual === i ? 0 : -1} className="bg-elora-gold text-white px-6 sm:px-10 py-4 text-xs font-bold uppercase tracking-widest hover:bg-slate-900 transition-all shadow-2xl flex items-center mx-auto gap-2.5 rounded-md hover:scale-105">
                                        <Icon name="flask-conical" className="w-4 h-4" /> Encontrar Minha Fragrância
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <button key={b.id} type="button" onClick={() => onClicarBanner(b)} tabIndex={atual === i ? 0 : -1} aria-hidden={atual !== i} aria-label={b.titulo || 'Campanha'} className={`relative w-full h-full flex-shrink-0 overflow-hidden ${b.linkTipo && b.linkTipo !== 'nenhum' ? 'cursor-pointer' : 'cursor-default'}`}>
                                {/* fundo desfocado preenche as sobras; a arte aparece inteira, sem cortar textos */}
                                <picture>
                                    {b.imagemMobile && <source media="(max-width: 640px)" srcSet={b.imagemMobile} />}
                                    <img src={b.imagem} alt="" aria-hidden="true" loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60" />
                                </picture>
                                <picture>
                                    {b.imagemMobile && <source media="(max-width: 640px)" srcSet={b.imagemMobile} />}
                                    <img src={b.imagem} alt={b.titulo || 'Campanha Elora Parfums'} loading="lazy" decoding="async" className="relative w-full h-full object-contain" />
                                </picture>
                            </button>
                        ))}
                    </div>
                    {total > 1 && (
                        <React.Fragment>
                            <button onClick={() => ir(atual - 1)} aria-label="Banner anterior" className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-30 w-11 h-11 items-center justify-center rounded-full bg-white/15 hover:bg-white/30 backdrop-blur text-white transition-colors"><Icon name="chevron-left" className="w-5 h-5" /></button>
                            <button onClick={() => ir(atual + 1)} aria-label="Próximo banner" className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-30 w-11 h-11 items-center justify-center rounded-full bg-white/15 hover:bg-white/30 backdrop-blur text-white transition-colors"><Icon name="chevron-right" className="w-5 h-5" /></button>
                            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex gap-2">
                                {slides.map((b, i) => <button key={i} onClick={() => ir(i)} aria-label={`Ir para o banner ${i + 1}`} className={`h-1.5 rounded-full transition-all ${atual === i ? 'w-6 bg-elora-gold' : 'w-1.5 bg-white/50 hover:bg-white/80'}`}></button>)}
                            </div>
                        </React.Fragment>
                    )}
                </section>
            );
        }

        function AdminBanners({ produtos, darkMode, recarregarBanners }) {
            const vazio = { titulo: '', linkTipo: 'nenhum', linkValor: '', inicio: '', fim: '', ativo: true, ordem: '' };
            const [lista, setLista] = useState(null);
            const [form, setForm] = useState(vazio);
            const [editando, setEditando] = useState(null);
            const [arqPc, setArqPc] = useState(null);
            const [arqCel, setArqCel] = useState(null);
            const [prevPc, setPrevPc] = useState('');
            const [prevCel, setPrevCel] = useState('');
            const [salvando, setSalvando] = useState('');

            const carregar = async () => {
                try {
                    const { db, collection, getDocs } = await getFb();
                    const sn = await getDocs(collection(db, 'banners'));
                    setLista(sn.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0)));
                } catch (e) { console.error(e); setLista([]); }
            };
            useEffect(() => { carregar(); }, []);

            const limpar = () => { setForm(vazio); setEditando(null); setArqPc(null); setArqCel(null); setPrevPc(''); setPrevCel(''); };
            const editar = (b) => {
                setEditando(b); setForm({ titulo: b.titulo || '', linkTipo: b.linkTipo || 'nenhum', linkValor: b.linkValor || '', inicio: b.inicio || '', fim: b.fim || '', ativo: b.ativo !== false, ordem: b.ordem ?? '' });
                setPrevPc(b.imagem || ''); setPrevCel(b.imagemMobile || ''); setArqPc(null); setArqCel(null); window.scrollTo(0, 0);
            };
            const escolher = (e, setArq, setPrev) => { const f = e.target.files && e.target.files[0]; if (f) { setArq(f); setPrev(URL.createObjectURL(f)); } };

            const salvar = async (e) => {
                e.preventDefault();
                if (!arqPc && !(editando && editando.imagem)) return alert('Escolha a imagem do banner (computador).');
                if (form.inicio && form.fim && form.fim < form.inicio) return alert('A data de fim é antes da data de início.');
                if (form.linkTipo === 'url' && form.linkValor && !/^https?:\/\//.test(form.linkValor)) return alert('O link precisa começar com https://');
                try {
                    let imagem = editando ? editando.imagem : '', imagemMobile = editando ? (editando.imagemMobile || '') : '';
                    if (arqPc) { setSalvando('Enviando imagem do computador...'); imagem = await enviarImagem(arqPc, 1920); }
                    if (arqCel) { setSalvando('Enviando imagem do celular...'); imagemMobile = await enviarImagem(arqCel, 1350); }
                    setSalvando('Salvando...');
                    const { db, collection, addDoc, doc, updateDoc } = await getFb();
                    const dados = {
                        titulo: form.titulo.trim(), imagem, imagemMobile,
                        linkTipo: form.linkTipo, linkValor: form.linkTipo === 'nenhum' ? '' : form.linkValor,
                        inicio: form.inicio || '', fim: form.fim || '', ativo: !!form.ativo,
                        ordem: form.ordem === '' ? (lista ? lista.length + 1 : 1) : Number(form.ordem)
                    };
                    if (editando) await updateDoc(doc(db, 'banners', editando.id), dados);
                    else await addDoc(collection(db, 'banners'), { ...dados, criadoEm: new Date().toISOString() });
                    limpar(); await carregar(); recarregarBanners();
                } catch (err) { console.error(err); alert('Não foi possível salvar o banner. Tente uma imagem menor.'); }
                setSalvando('');
            };
            const alternar = async (b) => {
                const { db, doc, updateDoc } = await getFb();
                await updateDoc(doc(db, 'banners', b.id), { ativo: b.ativo === false });
                await carregar(); recarregarBanners();
            };
            const mover = async (b, dir) => {
                const i = lista.findIndex(x => x.id === b.id), j = i + dir;
                if (j < 0 || j >= lista.length) return;
                const nova = lista.slice(); nova[i] = lista[j]; nova[j] = lista[i];
                const { db, doc, updateDoc } = await getFb();
                await Promise.all(nova.map((x, k) => updateDoc(doc(db, 'banners', x.id), { ordem: k + 1 })));
                await carregar(); recarregarBanners();
            };
            const apagar = async (b) => {
                if (!confirm(`Excluir o banner "${b.titulo || 'sem título'}"?`)) return;
                const { db, doc, deleteDoc } = await getFb();
                await deleteDoc(doc(db, 'banners', b.id));
                await carregar(); recarregarBanners();
            };

            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-sm outline-none focus:border-elora-gold rounded-md`;
            const rotulo = "block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold";
            const corSit = { 'No ar': 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300', 'Agendado': 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300', 'Encerrado': 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300', 'Pausado': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300' };
            const dataBR = (d) => d ? d.split('-').reverse().join('/') : '';
            const descLink = (b) => b.linkTipo === 'perfume' ? `abre: ${((produtos.find(p => p.id === b.linkValor) || {}).nome) || 'perfume'}` : b.linkTipo === 'categoria' ? `mostra: ${b.linkValor}` : b.linkTipo === 'url' ? 'abre link externo' : 'sem link';

            return (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-fade-in">
                    <form onSubmit={salvar} className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 rounded-xl shadow-xl h-fit space-y-4`}>
                        <h3 className="text-lg font-serif flex items-center gap-2"><Icon name="image" className="w-5 h-5 text-elora-gold" /> {editando ? 'Editar Banner' : 'Novo Banner'}</h3>
                        <div><label className={rotulo}>Nome da campanha (só para você)</label><input value={form.titulo} onChange={e => setForm({ ...form, titulo: e.target.value })} className={campo} placeholder="Ex: Black Friday 40% OFF" /></div>
                        <div>
                            <label className={rotulo}>Imagem para computador *</label>
                            <input type="file" accept="image/*" onChange={e => escolher(e, setArqPc, setPrevPc)} className="w-full text-xs" />
                            <p className="text-[10px] text-slate-400 mt-1">Ideal: 1920 × 800 px (horizontal).</p>
                            {prevPc && <img src={prevPc} className="mt-2 w-full rounded-md border border-slate-200 dark:border-slate-700" alt="" />}
                        </div>
                        <div>
                            <label className={rotulo}>Imagem para celular <span className="normal-case tracking-normal font-normal">(opcional, recomendado)</span></label>
                            <input type="file" accept="image/*" onChange={e => escolher(e, setArqCel, setPrevCel)} className="w-full text-xs" />
                            <p className="text-[10px] text-slate-400 mt-1">Ideal: 1080 × 1350 px (em pé). Sem ela, o celular mostra a de computador inteira, menor.</p>
                            {prevCel && <img src={prevCel} className="mt-2 w-1/2 rounded-md border border-slate-200 dark:border-slate-700" alt="" />}
                        </div>
                        <div>
                            <label className={rotulo}>Ao tocar no banner</label>
                            <select value={form.linkTipo} onChange={e => setForm({ ...form, linkTipo: e.target.value, linkValor: '' })} className={campo}>
                                <option value="nenhum">Não faz nada</option>
                                <option value="perfume">Abre um perfume</option>
                                <option value="categoria">Mostra uma categoria</option>
                                <option value="url">Abre um link (ex: Instagram)</option>
                            </select>
                        </div>
                        {form.linkTipo === 'perfume' && <select value={form.linkValor} onChange={e => setForm({ ...form, linkValor: e.target.value })} className={campo} required><option value="">Escolha o perfume...</option>{produtos.map(p => <option key={p.id} value={p.id}>{p.marca} — {p.nome}</option>)}</select>}
                        {form.linkTipo === 'categoria' && <select value={form.linkValor} onChange={e => setForm({ ...form, linkValor: e.target.value })} className={campo} required><option value="">Escolha...</option><option value="Feminino">Feminino</option><option value="Masculino">Masculino</option><option value="Todos">Todos os perfumes</option></select>}
                        {form.linkTipo === 'url' && <input value={form.linkValor} onChange={e => setForm({ ...form, linkValor: e.target.value })} className={campo} placeholder="https://..." required />}
                        <div className="grid grid-cols-2 gap-3">
                            <div><label className={rotulo}>Começa em</label><input type="date" value={form.inicio} onChange={e => setForm({ ...form, inicio: e.target.value })} className={campo} /></div>
                            <div><label className={rotulo}>Termina em</label><input type="date" value={form.fim} onChange={e => setForm({ ...form, fim: e.target.value })} className={campo} /></div>
                        </div>
                        <p className="text-[10px] text-slate-400 -mt-2">Datas vazias = começa agora e não termina. O banner sai do ar sozinho depois do último dia.</p>
                        <label className="flex items-center gap-2 text-sm cursor-pointer"><input type="checkbox" checked={form.ativo} onChange={e => setForm({ ...form, ativo: e.target.checked })} className="w-4 h-4 accent-elora-gold" /> Banner ativo</label>
                        <div className="flex gap-2 pt-2">
                            <button type="submit" disabled={!!salvando} className="flex-1 bg-elora-gold text-white py-3 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 transition-colors">{salvando || (editando ? 'Salvar alterações' : 'Publicar banner')}</button>
                            {editando && <button type="button" onClick={limpar} className="px-4 py-3 text-[11px] font-bold uppercase tracking-widest rounded-md bg-slate-200 dark:bg-slate-700">Cancelar</button>}
                        </div>
                    </form>

                    <div className="lg:col-span-2 space-y-3">
                        <div className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl p-4 text-xs text-slate-500 flex gap-3 items-start`}>
                            <Icon name="info" className="w-4 h-4 text-elora-gold flex-shrink-0 mt-0.5" />
                            <span>O site sempre abre com a foto principal ("A Essência do Oriente"). Depois de alguns segundos, passam os banners <strong>No ar</strong>, nesta ordem, e o ciclo recomeça.</span>
                        </div>
                        {lista === null ? <div className="flex justify-center py-12"><Icon name="loader-2" className="w-6 h-6 animate-spin text-elora-gold" /></div>
                        : lista.length === 0 ? <div className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl p-10 text-center text-sm text-slate-500`}>Nenhum banner ainda. Crie o primeiro ao lado.</div>
                        : lista.map((b, i) => {
                            const sit = situacaoBanner(b);
                            return (
                                <div key={b.id} className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl shadow-md p-3 sm:p-4 flex flex-wrap items-center gap-4`}>
                                    <img src={b.imagem} className="w-40 h-20 object-cover rounded-md bg-slate-100" alt="" />
                                    <div className="flex-1 min-w-[160px]">
                                        <div className="flex items-center gap-2 flex-wrap"><span className="font-semibold text-sm">{b.titulo || 'Sem título'}</span><span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${corSit[sit]}`}>{sit}</span>{b.imagemMobile && <span className="text-[10px] text-slate-400">+ versão celular</span>}</div>
                                        <p className="text-[11px] text-slate-400 mt-1">{[b.inicio ? `de ${dataBR(b.inicio)}` : null, b.fim ? `até ${dataBR(b.fim)}` : 'sem data de fim', descLink(b)].filter(Boolean).join(' · ')}</p>
                                    </div>
                                    <div className="flex gap-1.5">
                                        <button onClick={() => mover(b, -1)} disabled={i === 0} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-30" aria-label="Subir"><Icon name="arrow-up" className="w-4 h-4" /></button>
                                        <button onClick={() => mover(b, 1)} disabled={i === lista.length - 1} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 disabled:opacity-30" aria-label="Descer"><Icon name="arrow-down" className="w-4 h-4" /></button>
                                        <button onClick={() => alternar(b)} className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest rounded-md border border-slate-200 dark:border-slate-700 hover:border-elora-gold">{b.ativo === false ? 'Ativar' : 'Pausar'}</button>
                                        <button onClick={() => editar(b)} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 hover:text-elora-gold" aria-label="Editar"><Icon name="edit-3" className="w-4 h-4" /></button>
                                        <button onClick={() => apagar(b)} className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-red-500" aria-label="Excluir"><Icon name="trash-2" className="w-4 h-4" /></button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            );
        }

        // ===== PAINEL: CREDIÁRIO (análise, antifraude, contrato e parcelas) =====
        function AdminCrediario({ darkMode }) {
            const cfg = useContext(ConfigLoja);
            const [lista, setLista] = useState(null);
            const [filtro, setFiltro] = useState('analisar');
            const [selId, setSelId] = useState(null);
            const [ocupado, setOcupado] = useState(false);
            const [credForm, setCredForm] = useState({ score: '', restricoes: '', obs: '' });
            const [idObs, setIdObs] = useState('');
            const [nDecisao, setNDecisao] = useState('');
            const [obsInterna, setObsInterna] = useState('');
            const [fotos, setFotos] = useState({});
            const [zoom, setZoom] = useState(null);
            const [agenteLigado, setAgenteLigado] = useState(null);

            const carregar = async () => {
                try { const d = await chamarCrediario('admin-listar'); setLista(d.crediarios || []); setAgenteLigado(!!d.agenteAtivo); }
                catch (e) { alert(e.message); setLista([]); }
            };
            useEffect(() => { carregar(); }, []);

            const filtros = [
                ['analisar', 'Para analisar', c => c.status === 'Em análise'],
                ['entrada', 'Aguardando entrada', c => c.status === 'Aguardando entrada'],
                ['fotos', 'Aguardando fotos', c => c.status === 'Aguardando fotos'],
                ['contrato', 'Aguardando contrato', c => c.status === 'Aprovado'],
                ['ativos', 'Ativos', c => c.status === 'Ativo'],
                ['atraso', 'Em atraso', c => c.status === 'Ativo' && c.maiorAtraso > 0],
                ['devolver', 'Devolver entrada', c => c.recusa && c.recusa.escolha === 'reembolso' && !c.recusa.reembolsoFeito],
                ['todos', 'Todos', () => true]
            ];
            const visiveis = (lista || []).filter((filtros.find(f => f[0] === filtro) || filtros[filtros.length - 1])[2]);
            const sel = (lista || []).find(c => c.id === selId) || null;
            useEffect(() => {
                if (!sel) return;
                setCredForm({ score: sel.credito && sel.credito.score != null ? String(sel.credito.score) : '', restricoes: (sel.credito && sel.credito.restricoes) || '', obs: (sel.credito && sel.credito.obs) || '' });
                setIdObs((sel.identidade && sel.identidade.obs) || '');
                setNDecisao(String(sel.valores.nParcelas));
                setObsInterna(sel.obsInterna || '');
            }, [selId, lista]);

            const agir = async (acao, dados, msgOk) => {
                setOcupado(true);
                try { const r = await chamarCrediario(acao, { id: sel.id, ...dados }); await carregar(); if (msgOk) alert(msgOk); return r; }
                catch (e) { alert(e.message); }
                finally { setOcupado(false); }
            };
            const wa = (tel, msg) => `https://wa.me/55${String(tel || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')}?text=${encodeURIComponent(msg)}`;
            const site = window.location.origin;
            const card = `${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl shadow-xl`;
            const campo = `w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-2.5 text-sm outline-none focus:border-elora-gold rounded-md`;
            const rot = "block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold";
            const sec = "border-t border-slate-100 dark:border-slate-800 pt-4 mt-4";
            const b1 = "bg-elora-gold text-white px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-slate-900 disabled:opacity-50";
            const b2 = "border border-slate-300 dark:border-slate-600 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-md hover:border-elora-gold disabled:opacity-50";
            const bR = "border border-red-300 text-red-600 px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50";
            const Check = ({ ok, aviso, children }) => (
                <div className="flex gap-2 text-sm"><Icon name={ok ? 'check-circle-2' : aviso ? 'alert-triangle' : 'x-circle'} className={`w-4 h-4 mt-0.5 shrink-0 ${ok ? 'text-emerald-500' : aviso ? 'text-amber-500' : 'text-red-500'}`} /><span>{children}</span></div>
            );

            if (zoom) return (
                <div className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4" onClick={() => setZoom(null)}>
                    <img src={zoom} alt="Foto ampliada" className="max-w-full max-h-full object-contain rounded-md" />
                    <button className="absolute top-4 right-4 text-white text-xs font-bold uppercase tracking-widest border border-white/40 rounded-md px-3 py-2">Fechar</button>
                </div>
            );
            if (lista === null) return <div className="flex justify-center py-16"><Icon name="loader-2" className="w-6 h-6 animate-spin text-elora-gold" /></div>;

            return (
                <div className="animate-fade-in space-y-6">
                    <AvisosBotao loja />
                    {agenteLigado !== null && (
                        <div className={`text-xs p-3 rounded-md border flex gap-2 items-start ${agenteLigado ? 'bg-emerald-50 dark:bg-emerald-900/10 border-emerald-200 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300' : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`}>
                            <Icon name="bot" className="w-4 h-4 shrink-0" />
                            {agenteLigado ? <p><strong>Agente ligado.</strong> Ele confere as fotos assim que chegam e, depois da entrada paga, aprova identidade e crédito quando tudo bate e a compra está dentro do limite. O que não passa fica aqui em "Para analisar", com o motivo.</p>
                                : <p><strong>Agente desligado.</strong> Para ligar, crie a variável <code>ANTHROPIC_API_KEY</code> na Vercel com uma chave de console.anthropic.com. Enquanto isso, tudo segue manual.</p>}
                        </div>
                    )}
                    {!(cfg.crediario && cfg.crediario.ativo) && (
                        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs p-3 rounded-md">
                            O crediário está <strong>desligado para o público</strong>. Para testar com uma conta de cliente, abra <code>{site}/?crediario=teste</code> no navegador. Ligue em Configurações quando estiver pronto.
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        {filtros.map(([k, t, f]) => {
                            const n = (lista || []).filter(f).length;
                            return <button key={k} onClick={() => { setFiltro(k); setSelId(null); }} className={`px-3 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider border ${filtro === k ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-300 dark:border-slate-700 text-slate-500'}`}>{t} {k !== 'todos' && n > 0 ? `(${n})` : ''}</button>;
                        })}
                        <button onClick={carregar} className="ml-auto text-xs text-slate-400 hover:text-elora-gold flex items-center gap-1"><Icon name="refresh-cw" className="w-3.5 h-3.5" /> Atualizar</button>
                    </div>

                    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
                        <div className={`${card} xl:col-span-2 overflow-hidden`}>
                            {visiveis.length === 0 ? <p className="text-sm text-slate-400 text-center py-12">Nada por aqui.</p> : (
                                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {visiveis.map(c => (
                                        <button key={c.id} onClick={() => setSelId(c.id)} className={`w-full text-left p-4 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 ${selId === c.id ? 'bg-elora-gold/10' : ''}`}>
                                            <div className="min-w-0">
                                                <p className="text-sm font-semibold truncate">{c.cliente.nome}</p>
                                                <p className="text-[11px] text-slate-400">{c.codigo} · {brl(c.valores.total)} · {dataBR(c.criadoEm)}</p>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <span className={`text-[9px] font-bold uppercase tracking-widest px-2 py-1 rounded-full ${STATUS_CRED_CORES[c.status] || ''}`}>{c.status}</span>
                                                {c.maiorAtraso > 0 && <p className="text-[10px] text-red-500 font-bold mt-1">{c.maiorAtraso} dia(s) de atraso</p>}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className={`${card} xl:col-span-3 p-5 sm:p-6`}>
                            {!sel ? <p className="text-sm text-slate-400 text-center py-12">Escolha um crediário na lista.</p> : (() => {
                                const c = sel, ch = c.checagens || {};
                                const end = [c.cliente.rua, c.cliente.numero, c.cliente.complemento, c.cliente.bairro, `${c.cliente.cidade}/${c.cliente.uf}`, c.cliente.cep].filter(Boolean).join(', ');
                                return (
                                    <div>
                                        <div className="flex flex-wrap justify-between items-start gap-3">
                                            <div>
                                                <h3 className="font-serif text-xl">{c.cliente.nome}</h3>
                                                <p className="text-xs text-slate-400">{c.codigo} · pedido {c.pedidoNsu} · {dataBR(c.criadoEm)}</p>
                                            </div>
                                            <span className={`text-[10px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-full ${STATUS_CRED_CORES[c.status] || ''}`}>{c.status}</span>
                                        </div>
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-center">
                                            {[['Total', brl(c.valores.total)], ['Entrada', brl(c.valores.entrada)], ['Parcelas', `${c.valores.nParcelas}x`], ['Renda', c.cadastro.renda]].map(([k, v]) => (
                                                <div key={k} className="bg-slate-50 dark:bg-slate-800/50 rounded-md p-2"><p className="text-[10px] text-slate-400 uppercase tracking-widest">{k}</p><p className="text-sm font-semibold">{v}</p></div>
                                            ))}
                                        </div>
                                        <div className="text-xs text-slate-500 mt-3 space-y-0.5">
                                            <p>CPF {c.cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')} · {ch.idade ?? '—'} anos · {c.cliente.email}</p>
                                            {c.limiteCliente && <p>Limite do cliente <strong>{brl(c.limiteCliente.limite)}</strong> · usado {brl(c.limiteCliente.usado)} · disponível {brl(c.limiteCliente.disponivel)} · {c.limiteCliente.abertos} crediário(s) em andamento <button type="button" disabled={ocupado} onClick={() => { const v = prompt(`Novo limite para ${c.cliente.nome} (R$). Deixe vazio para voltar ao padrão da loja.`, String(c.limiteCliente.limite)); if (v === null) return; agir('admin-limite', { cpf: c.cpf, limite: v.trim() }, 'Limite atualizado.'); }} className="text-elora-gold font-semibold ml-1">Alterar</button></p>}
                                            <p>WhatsApp <a className="text-elora-gold font-semibold" href={wa(c.cliente.telefone, `Olá, ${c.cliente.nome.split(' ')[0]}! Aqui é da Elora Parfums, sobre o seu Crediário ${c.codigo}.`)} target="_blank" rel="noreferrer">{c.cliente.telefone}</a> · Entrega: {end}</p>
                                        </div>

                                        <div className={sec}>
                                            <p className={rot}>Antifraude</p>
                                            <div className="space-y-1.5">
                                                <Check ok={ch.cpfValido}>CPF {ch.cpfValido ? 'válido' : 'inválido'}</Check>
                                                <Check ok={ch.maiorDeIdade}>{ch.maiorDeIdade ? 'Maior de 18 anos' : 'Menor de idade ou data inválida'}</Check>
                                                <Check ok={ch.entradaPaga && ch.valorEntradaOk} aviso={ch.entradaPaga && !ch.valorEntradaOk}>{!ch.entradaPaga ? 'Entrada ainda não paga' : ch.valorEntradaOk ? `Entrada paga (${brl(c.entrada.valorPago)} via ${c.entrada.metodo || '—'})` : `Entrada paga com valor abaixo do esperado (${brl(c.entrada.valorPago)})`}</Check>
                                                {ch.entradaPaga && <Check aviso>Confira no app da Asaas se o pagador da entrada é {c.cliente.nome} (PIX de terceiros = sinal de fraude){c.entrada.comprovante && <> · <a href={c.entrada.comprovante} target="_blank" rel="noreferrer" className="text-elora-gold font-semibold">comprovante</a></>}</Check>}
                                                <Check ok={c.identidade.status === 'aprovada'} aviso={c.identidade.status !== 'aprovada' && c.identidade.status !== 'reprovada'}>Identidade: {({ aprovada: 'fotos conferidas e aprovadas', reprovada: 'REPROVADA', enviada: 'fotos enviadas, aguardando sua conferência', reenviar: 'aguardando novas fotos do cliente', pendente: 'cliente ainda não enviou as fotos' })[c.identidade.status] || c.identidade.status}</Check>
                                                <Check ok={!!c.credito || ch.recorrente} aviso={!c.credito && !ch.recorrente}>{c.credito ? `Crédito consultado: score ${c.credito.score ?? '—'}, ${c.credito.restricoes === 'sim' ? 'COM restrições' : 'sem restrições'}` : ch.recorrente ? 'Cliente recorrente sem atraso (pode pular a consulta)' : 'Consulta de crédito pendente'}</Check>
                                            </div>
                                        </div>

                                        {c.status === 'Em análise' && (
                                            <>
                                                <div className={sec}>
                                                    <p className={rot}>1. Identidade (fotos)</p>
                                                    {c.agente && (
                                                        <div className={`mb-3 rounded-md p-3 text-xs border ${c.agente.recomendacao === 'aprovar' ? 'border-emerald-200 bg-emerald-50 dark:bg-emerald-900/10 dark:border-emerald-900/40' : 'border-amber-200 bg-amber-50 dark:bg-amber-900/10 dark:border-amber-900/40'}`}>
                                                            <p className="font-semibold flex items-center gap-1.5"><Icon name="bot" className="w-3.5 h-3.5" /> Parecer do agente: {c.agente.recomendacao === 'aprovar' ? 'tudo confere' : 'precisa de você'}</p>
                                                            {c.agente.motivos && c.agente.motivos.length > 0 && <ul className="list-disc ml-5 mt-1 space-y-0.5">{c.agente.motivos.map(m => <li key={m}>{m}</li>)}</ul>}
                                                            {c.agente.leitura && <p className="mt-1.5 text-slate-500">Leu: {c.agente.leitura.tipo_documento} · {c.agente.leitura.nome || '—'} · CPF {c.agente.leitura.cpf || '—'} · nasc. {c.agente.leitura.data_nascimento || '—'} · rosto {c.agente.leitura.rosto || '—'}{c.agente.leitura.observacoes ? ` · ${c.agente.leitura.observacoes}` : ''}</p>}
                                                        </div>
                                                    )}
                                                    {['pendente', 'reenviar'].includes(c.identidade.status) && <p className="text-sm text-slate-500">{c.identidade.status === 'reenviar' ? `Novas fotos pedidas: ${c.identidade.motivo}. ` : ''}Aguardando o cliente enviar as fotos. </p>}
                                                    {['enviada', 'aprovada', 'reprovada'].includes(c.identidade.status) && (
                                                        !fotos[c.id] ? (
                                                            <button disabled={ocupado} onClick={async () => { setOcupado(true); try { const d = await chamarCrediario('admin-fotos', { id: c.id }); setFotos(f => ({ ...f, [c.id]: d })); } catch (e) { alert(e.message); } setOcupado(false); }} className={b1}>Ver as fotos</button>
                                                        ) : (
                                                            <div className="space-y-3">
                                                                <div className="grid grid-cols-3 gap-2">
                                                                    {[['frente', 'Frente'], ['verso', 'Verso'], ['selfie', 'Selfie']].map(([t, r]) => fotos[c.id].fotos[t] ? (
                                                                        <button key={t} onClick={() => setZoom(fotos[c.id].fotos[t])} className="text-left"><img src={fotos[c.id].fotos[t]} alt={r} className="w-full h-28 object-cover rounded-md border border-slate-200 dark:border-slate-700" /><span className="text-[10px] uppercase tracking-widest text-slate-400">{r} · ampliar</span></button>
                                                                    ) : <div key={t} className="h-28 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-[10px] text-slate-400 text-center p-2">{r}: apagada ou não enviada</div>)}
                                                                </div>
                                                                <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-md p-3 space-y-1">
                                                                    <p><strong>Confira antes de aprovar:</strong>{c.identidade.documento && <> o cliente disse que enviou <strong>{(DOCS_ID[c.identidade.documento] || {}).longo || c.identidade.documento}</strong>.</>}</p>
                                                                    <p>• Na selfie, a pessoa segura o mesmo documento das outras fotos.</p>
                                                                    <p>• O rosto da selfie é o mesmo da foto do documento.</p>
                                                                    <p>• Nome e CPF do documento: <strong>{c.cliente.nome}</strong> · {c.cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')}.</p>
                                                                    <p>• Não é foto de tela: procure listras/moiré, brilho de monitor, bordas de celular ou cantos cortados.</p>
                                                                </div>
                                                            </div>
                                                        )
                                                    )}
                                                    {c.identidade.status === 'enviada' && (
                                                        <div className="mt-3 space-y-2">
                                                            <input value={idObs} onChange={e => setIdObs(e.target.value)} className={campo} placeholder="Observação ou o que o cliente deve corrigir" />
                                                            <div className="flex flex-wrap gap-2">
                                                                <button disabled={ocupado || !fotos[c.id]} onClick={() => agir('admin-atualizar', { identidade: { status: 'aprovada', obs: idObs } })} className={b1}>Aprovar identidade</button>
                                                                <button disabled={ocupado} onClick={() => { if (!idObs.trim()) return alert('Escreva no campo acima o que o cliente deve corrigir (ex.: documento cortado na selfie).'); agir('admin-atualizar', { identidade: { status: 'reenviar', obs: idObs.trim() } }).then(r => { if (r) window.open(wa(c.cliente.telefone, `Olá, ${c.cliente.nome.split(' ')[0]}! Precisamos de novas fotos para o seu EloraCred ${c.codigo}: ${idObs.trim()}. É só enviar de novo em Minha Conta: ${site}`), '_blank'); }); }} className={b2}>Pedir novas fotos</button>
                                                                <button disabled={ocupado} onClick={() => { if (confirm('Reprovar a identidade? Use quando houver sinal de fraude.')) agir('admin-atualizar', { identidade: { status: 'reprovada', obs: idObs } }); }} className={bR}>Reprovar</button>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className={sec}>
                                                    <p className={rot}>2. Consulta de crédito</p>
                                                    <p className="text-xs text-slate-500 mb-2">Consulte o CPF {c.cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')} no <a href="https://www.serasaexperian.com.br/" target="_blank" rel="noreferrer" className="text-elora-gold font-semibold">portal da Serasa Experian</a> e registre só o resultado. Faça isso depois da identidade, para não pagar consulta à toa.</p>
                                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                        <input type="number" value={credForm.score} onChange={e => setCredForm({ ...credForm, score: e.target.value })} className={campo} placeholder="Score (0–1000)" />
                                                        <select value={credForm.restricoes} onChange={e => setCredForm({ ...credForm, restricoes: e.target.value })} className={campo}><option value="">Restrições?</option><option value="nao">Sem restrições</option><option value="sim">Com restrições</option></select>
                                                        <button disabled={ocupado} onClick={() => agir('admin-atualizar', { credito: { ...credForm, fonte: 'Serasa' } })} className={b2}>Salvar resultado</button>
                                                    </div>
                                                    <input value={credForm.obs} onChange={e => setCredForm({ ...credForm, obs: e.target.value })} className={`${campo} mt-2`} placeholder="Observação (opcional)" />
                                                </div>
                                                <div className={sec}>
                                                    <p className={rot}>3. Decisão</p>
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <select value={nDecisao} onChange={e => setNDecisao(e.target.value)} className={`${campo} w-auto`}>{Array.from({ length: maxParcelasCred(c.valores.totalAVista ?? c.valores.total, cfg.crediario || CREDIARIO_PADRAO) }, (_, i) => i + 1).map(k => <option key={k} value={k}>{k}x de {brl((c.valores.total - c.valores.entrada) / k)}</option>)}</select>
                                                        <button disabled={ocupado} onClick={async () => { if (!confirm(`Aprovar o crediário de ${c.cliente.nome} em ${nDecisao}x?`)) return; const r = await agir('admin-decidir', { decisao: 'aprovar', nParcelas: nDecisao }); if (r) window.open(wa(c.cliente.telefone, `Boa notícia, ${c.cliente.nome.split(' ')[0]}! Seu EloraCred ${c.codigo} foi aprovado. Para o perfume ir para separação, escolha a data da 1ª parcela e assine o contrato em Minha Conta: ${site}`), '_blank'); }} className={b1}>Aprovar</button>
                                                        <button disabled={ocupado} onClick={async () => { const motivo = prompt('Motivo interno da recusa (o cliente não vê):', ''); if (motivo === null) return; const r = await agir('admin-decidir', { decisao: 'recusar', motivo }); if (r) window.open(wa(c.cliente.telefone, `Olá, ${c.cliente.nome.split(' ')[0]}. Infelizmente não conseguimos aprovar o Crediário ${c.codigo} desta vez. Em Minha Conta você pode terminar a compra no cartão ou PIX com a entrada abatida, ou pedir a devolução da entrada: ${site}`), '_blank'); }} className={bR}>Recusar</button>
                                                    </div>
                                                </div>
                                            </>
                                        )}

                                        {(c.status === 'Aguardando entrada' || (c.status === 'Cancelado' && !(c.entrada && c.entrada.pago))) && (
                                            <div className={sec}>
                                                <p className="text-sm">O site ainda não recebeu a confirmação da entrada de <strong>{brl(c.valores.entrada)}</strong>.</p>
                                                <p className="text-xs text-slate-500 mt-1">Se o cliente pagou, confira no app da Asaas (busque pela referência <code>{c.entrada && c.entrada.order_nsu}</code>) e libere aqui.</p>
                                                <button disabled={ocupado} onClick={() => { const v = prompt(`Confirmou no app da Asaas que a entrada foi paga? Digite o valor recebido:`, String(c.valores.entrada.toFixed(2))); if (v === null) return; agir('admin-entrada-manual', { valor: Number(String(v).replace(',', '.')) }, 'Entrada registrada. O cliente já pode enviar as fotos.'); }} className={`${b1} mt-3`}>Entrada recebida (conferi no app)</button>
                                            </div>
                                        )}

                                        {c.status === 'Aprovado' && (
                                            <div className={sec}>
                                                <p className="text-sm">Aprovado em {dataBR(c.aprovadoEm)}. Aguardando o cliente aceitar o contrato em Minha Conta.</p>
                                                <a href={wa(c.cliente.telefone, `Olá, ${c.cliente.nome.split(' ')[0]}! Seu EloraCred ${c.codigo} está aprovado. Falta só aceitar o contrato em Minha Conta para enviarmos o perfume: ${site}`)} target="_blank" rel="noreferrer" className={`${b2} inline-flex items-center gap-1.5 mt-2`}><IconeWhats className="w-3.5 h-3.5" /> Lembrar o cliente</a>
                                            </div>
                                        )}

                                        {['Ativo', 'Quitado'].includes(c.status) && (
                                            <div className={sec}>
                                                <p className={rot}>Parcelas</p>
                                                <div className="overflow-x-auto">
                                                    <table className="w-full text-sm">
                                                        <thead><tr className="text-[10px] uppercase tracking-widest text-slate-400 text-left"><th className="py-2 pr-2 font-semibold">Nº</th><th className="py-2 pr-2 font-semibold">Vencimento</th><th className="py-2 pr-2 font-semibold">Valor</th><th className="py-2 pr-2 font-semibold">Situação</th><th className="py-2 font-semibold">Ações</th></tr></thead>
                                                        <tbody>
                                                            {c.parcelas.map(p => (
                                                                <tr key={p.n} className="border-t border-slate-100 dark:border-slate-800 align-top">
                                                                    <td className="py-2.5 pr-2 font-semibold">{p.n}ª</td>
                                                                    <td className="py-2.5 pr-2">{dataBR(p.vencimento)}</td>
                                                                    <td className="py-2.5 pr-2">{brl(p.status === 'paga' ? (p.valorPago || p.valor) : (p.atualizado ? p.atualizado.valor : p.valor))}</td>
                                                                    <td className="py-2.5 pr-2 text-xs">
                                                                        {p.status === 'paga' ? <span className="text-emerald-600 font-semibold">Paga {dataBR(p.pagaEm)}{p.manual ? ' (manual)' : ''}</span> : p.atraso > 0 ? <span className="text-red-500 font-semibold">{p.atraso} dia(s) em atraso</span> : <span className="text-slate-500">Em aberto</span>}
                                                                        {p.negativacao && p.negativacao.enviadoEm && <span className={`block ${p.negativacao.baixaEm ? 'text-slate-400' : 'text-red-600 font-semibold'}`}>Negativada {dataBR(p.negativacao.enviadoEm)}{p.negativacao.baixaEm ? ` · baixa ${dataBR(p.negativacao.baixaEm)}` : ''}</span>}
                                                                        {p.status === 'paga' && p.negativacao && p.negativacao.enviadoEm && !p.negativacao.baixaEm && <span className="block text-red-600 font-bold">DAR BAIXA em até 5 dias úteis!</span>}
                                                                    </td>
                                                                    <td className="py-2.5">
                                                                        <div className="flex flex-wrap gap-1.5">
                                                                            {p.status !== 'paga' && <a href={wa(c.cliente.telefone, p.atraso > 0 ? `Olá, ${c.cliente.nome.split(' ')[0]}. A ${p.n}ª parcela do seu EloraCred venceu em ${dataBR(p.vencimento)}. Valor atualizado hoje: ${brl(p.atualizado ? p.atualizado.valor : p.valor)}. Pague em Minha Conta: ${site} — qualquer dúvida, estamos aqui.` : `Olá, ${c.cliente.nome.split(' ')[0]}! Lembrete: a ${p.n}ª parcela do seu EloraCred, de ${brl(p.valor)}, vence em ${dataBR(p.vencimento)}. Pague por PIX ou cartão em Minha Conta: ${site}`)} target="_blank" rel="noreferrer" className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 border border-emerald-300 rounded px-2 py-1">Cobrar</a>}
                                                                            {p.status !== 'paga' && <button disabled={ocupado} onClick={() => { const v = prompt(`Valor recebido na ${p.n}ª parcela (fora do site):`, String((p.atualizado ? p.atualizado.valor : p.valor).toFixed(2))); if (v === null) return; agir('admin-parcela', { n: p.n, op: 'paga-manual', valor: Number(String(v).replace(',', '.')) }); }} className="text-[10px] font-bold uppercase tracking-wider border border-slate-300 dark:border-slate-600 rounded px-2 py-1">Marcar paga</button>}
                                                                            {p.status !== 'paga' && p.atraso > 0 && !(p.negativacao && p.negativacao.enviadoEm) && <button disabled={ocupado} onClick={() => { if (!confirm(`Registrar que a ${p.n}ª parcela foi enviada para negativação?\n\nAntes, no portal da Serasa: confira valor e dados (negativação indevida gera processo). A Serasa avisa o cliente e dá prazo para pagar antes de incluir.\n\nSe o cliente pagar depois, a baixa é obrigatória em até 5 dias úteis.`)) return; agir('admin-parcela', { n: p.n, op: 'negativada' }); }} className="text-[10px] font-bold uppercase tracking-wider border border-red-300 text-red-600 rounded px-2 py-1">Negativei</button>}
                                                                            {p.negativacao && p.negativacao.enviadoEm && !p.negativacao.baixaEm && p.status === 'paga' && <button disabled={ocupado} onClick={() => agir('admin-parcela', { n: p.n, op: 'baixa' })} className="text-[10px] font-bold uppercase tracking-wider bg-red-600 text-white rounded px-2 py-1">Baixa feita</button>}
                                                                        </div>
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                                {c.contrato && (
                                                    <div className="mt-3 flex flex-wrap items-end gap-3">
                                                        {c.contrato.assinatura && <div className="bg-white rounded-md border border-slate-200 p-1.5"><img src={c.contrato.assinatura} alt="Assinatura" className="h-14" /></div>}
                                                        <p className="text-[11px] text-slate-400">Contrato assinado em {new Date(c.contrato.aceitoEm).toLocaleString('pt-BR')}{c.contrato.nomeDigitado ? ` por ${c.contrato.nomeDigitado}` : ''} · IP {c.contrato.ip || '—'} · código {String(c.contrato.hash || '').slice(0, 16)}…{c.contrato.primeiroVencimento ? ` · 1ª parcela escolhida: ${dataBR(c.contrato.primeiroVencimento)}` : ''}</p>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {c.status === 'Recusado' && (
                                            <div className={sec}>
                                                <p className="text-sm">Recusado em {dataBR(c.recusa && c.recusa.em)}{c.recusa && c.recusa.motivoInterno ? ` · motivo: ${c.recusa.motivoInterno}` : ''}.</p>
                                                <p className="text-sm text-slate-500 mt-1">{c.recusa && c.recusa.escolha === 'restante' ? 'Cliente escolheu pagar o restante (link gerado).' : c.recusa && c.recusa.escolha === 'reembolso' ? 'Cliente pediu a devolução da entrada.' : 'Aguardando o cliente escolher: pagar o restante ou receber a entrada de volta.'}</p>
                                                {c.entrada && c.entrada.pago && <button disabled={ocupado} onClick={() => { if (confirm(`Confirma que JÁ devolveu ${brl(c.entrada.valorPago || c.valores.entrada)} ao cliente pelo app da Asaas?`)) agir('admin-reembolso', {}, 'Registrado. Pedido cancelado.'); }} className={`${b1} mt-3`}>Reembolso feito</button>}
                                            </div>
                                        )}

                                        {['Aguardando fotos', 'Aguardando entrada', 'Em análise', 'Aprovado'].includes(c.status) && (
                                            <div className="mt-4">
                                                <button disabled={ocupado} onClick={async () => { const motivo = prompt('Cancelar este crediário (ex.: suspeita de fraude). Motivo:', ''); if (motivo === null) return; const r = await agir('admin-cancelar', { motivo }); if (r && r.avisoEntrada) alert('Atenção: a entrada já foi paga. Devolva o valor ao cliente pelo app da Asaas.'); }} className="text-[11px] text-red-500 hover:underline">Cancelar crediário</button>
                                            </div>
                                        )}

                                        <div className={sec}>
                                            <p className={rot}>Anotações internas</p>
                                            <textarea rows="2" value={obsInterna} onChange={e => setObsInterna(e.target.value)} className={campo} placeholder="Só a loja vê" />
                                            <button disabled={ocupado} onClick={() => agir('admin-atualizar', { obs: obsInterna }, 'Anotação salva.')} className={`${b2} mt-2`}>Salvar anotação</button>
                                        </div>
                                        <div className={sec}>
                                            <p className={rot}>Histórico</p>
                                            <div className="space-y-1">{(c.historico || []).slice().reverse().map((h, i) => <p key={i} className="text-xs text-slate-500"><span className="text-slate-400">{new Date(h.em).toLocaleString('pt-BR')}</span> · {h.o}</p>)}</div>
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>
                    </div>
                </div>
            );
        }

        const ABAS_ADMIN = [['resumo', 'Resumo', 'bar-chart-3'], ['pedidos', 'Pedidos', 'package'], ['produtos', 'Catálogo', 'flask-conical'], ['banners', 'Banners', 'image'], ['cupons', 'Cupons', 'ticket'], ['crediario', 'EloraCred', 'calendar-check'], ['config', 'Configurações', 'settings']];
        function AdminDashboard({ produtos, setProdutos, darkMode, logout, recarregarConfig, recarregarBanners }) {
            const [menuAberto, setMenuAberto] = useState(false);
            // O botão de menu fica no topo do site (cabeçalho) e abre este menu
            useEffect(() => { const abrir = () => setMenuAberto(true); window.addEventListener('elora-menu-admin', abrir); return () => window.removeEventListener('elora-menu-admin', abrir); }, []);
            useEffect(() => { if (!menuAberto) return; const fechar = (e) => { if (e.key === 'Escape') setMenuAberto(false); }; window.addEventListener('keydown', fechar); const antes = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { window.removeEventListener('keydown', fechar); document.body.style.overflow = antes; }; }, [menuAberto]);
            const [aba, setAba] = useState(() => { try { const v = sessionStorage.getItem('elora_painel'); if (v) { sessionStorage.removeItem('elora_painel'); return v; } } catch (e) {} return 'resumo'; });
            const [pedidosAll, setPedidosAll] = useState([]);
            const [carregandoPedidos, setCarregandoPedidos] = useState(false);
            

            const [produtoEditando, setProdutoEditando] = useState(null);
            const [novoProduto, setNovoProduto] = useState({ 
                nome: '', marca: '', preco: '', precoAntigo: '', estoque: '', 
                categoria: 'Feminino', familia: 'Floral', 
                notasTopo: '', notasCoracao: '', notasFundo: '', 
                imagensExistentes: [] 
            });
            const [imagensArquivos, setImagensArquivos] = useState([]); 
            const cfgLojaAdm = useContext(ConfigLoja);
            const [custos, setCustos] = useState({});
            const [custoForm, setCustoForm] = useState({ custo: '', margem: '40' });
            const [sugestoesNome, setSugestoesNome] = useState([]);
            const usarPerfumeBase = (p) => {
                setNovoProduto(np => ({ ...np, nome: p[0], marca: p[1], categoria: p[2], familia: p[3], notasTopo: p[4], notasCoracao: p[5], notasFundo: p[6] }));
                setSugestoesNome([]);
            };
            useEffect(() => { if (aba !== 'produtos') return; chamarCrediario('admin-custos').then(r => setCustos(r.custos || {})).catch(() => {}); }, [aba]);
            const [previewImgs, setPreviewImgs] = useState([]); 
            const [carregando, setCarregando] = useState(false);
            const [carregandoText, setCarregandoText] = useState('');

            useEffect(() => {
                if (aba === 'pedidos' || aba === 'resumo') {
                    (async () => {
                        setCarregandoPedidos(true);
                        try {
                            const { db, collection, getDocs } = await getFb();
                            const qs = await getDocs(collection(db, "pedidos"));
                            const lista = [];
                            qs.forEach(d => lista.push({ id: d.id, ...d.data() }));
                            lista.sort((a,b) => new Date(b.dataCriacao) - new Date(a.dataCriacao));
                            setPedidosAll(lista);
                        } catch (e) { console.error(e); }
                        setCarregandoPedidos(false);
                    })();
                }
            }, [aba]);

            const cancelarAbandonados = async () => {
                const lista = pedidosAbandonados(pedidosAll);
                if (!lista.length) return alert('Nenhum pedido aguardando pagamento há mais de 24h.');
                if (!confirm(`Cancelar ${lista.length} pedido(s) aguardando pagamento há mais de 24h? Se algum cliente pagar depois, o pedido volta para "Pago" automaticamente.`)) return;
                const agora = new Date().toISOString();
                for (const p of lista) await atualizarPedido(p.id, { status: 'Cancelado', canceladoEm: agora, motivoCancelamento: 'Pagamento não concluído em 24h' });
            };

            const handleImageChange = (e) => {
                const files = Array.from(e.target.files);
                if (files.length > 0) {
                    setImagensArquivos(files);
                    const previews = files.map(file => URL.createObjectURL(file));
                    setPreviewImgs(previews);
                }
            };

            const handleSubmitProduto = async (e) => {
                e.preventDefault();
                setCarregando(true);
                setCarregandoText("A iniciar compressão...");
                
                try {
                    let urlsFinais = produtoEditando && novoProduto.imagensExistentes ? [...novoProduto.imagensExistentes] : [];

                    if (imagensArquivos.length > 0) {
                        for (let i = 0; i < imagensArquivos.length; i++) {
                            setCarregandoText(`A enviar foto ${i + 1} de ${imagensArquivos.length}...`);
                            
                            const imagemLeve = await compressImage(imagensArquivos[i]);
                            const formData = new FormData();
                            formData.append('image', imagemLeve);
                            
                            const response = await fetch(`https://api.imgbb.com/1/upload?key=${IMGBB_KEY}`, { method: 'POST', body: formData });
                            const data = await response.json();
                            if (data && data.success) urlsFinais.push(data.data.url);
                        }
                    }

                    urlsFinais = urlsFinais.filter(Boolean); 
                    if (urlsFinais.length === 0) urlsFinais = ['./royal-amber.jpeg']; 

                    setCarregandoText("A guardar produto...");
                    
                    const obj = {
                        nome: novoProduto.nome, 
                        marca: novoProduto.marca,
                        preco: Number(novoProduto.preco) || 0, 
                        precoAntigo: (Number(novoProduto.precoAntigo) || 0) > (Number(novoProduto.preco) || 0) ? Number(novoProduto.precoAntigo) : 0,
                        estoque: parseInt(novoProduto.estoque) || 0,
                        categoria: novoProduto.categoria || 'Feminino',
                        familia: novoProduto.familia || 'Floral',
                        notasTopo: novoProduto.notasTopo || '',
                        notasCoracao: novoProduto.notasCoracao || '',
                        notasFundo: novoProduto.notasFundo || '',
                        imagens: urlsFinais, 
                        tag: 'Oficial'
                    };

                    const salvarCusto = async (id) => {
                        const antes = custos[id];
                        if (custoForm.custo === '' && !antes) return;
                        try {
                            const r = await chamarCrediario('admin-custo', { id, custo: custoForm.custo, margemAlvo: custoForm.margem });
                            setCustos(cs => { const n = { ...cs }; if (r.custo == null) delete n[id]; else n[id] = { custo: r.custo, margemAlvo: r.margemAlvo }; return n; });
                        } catch (e) { alert('O produto foi salvo, mas o custo não: ' + (e.message || 'tente de novo.')); }
                    };
                    if (window.db && window.collection && window.addDoc && window.updateDoc && window.doc) {
                        if (produtoEditando) {
                            await window.updateDoc(window.doc(window.db, "perfumes", produtoEditando), obj);
                            setProdutos(produtos.map(p => p.id === produtoEditando ? { ...p, ...obj, id: produtoEditando } : p));
                            await salvarCusto(produtoEditando);
                            alert("Produto atualizado com sucesso!");
                        } else {
                            const docRef = await window.addDoc(window.collection(window.db, "perfumes"), obj);
                            setProdutos([...produtos, { ...obj, id: docRef.id }]);
                            await salvarCusto(docRef.id);
                            alert("Produto cadastrado com Pirâmide Olfativa!");
                        }
                    }
                    cancelarEdicao();
                } catch (error) { 
                    alert("Aviso: Ocorreu uma instabilidade na rede. Tente enviar fotos menores ou uma de cada vez."); 
                } finally {
                    setCarregando(false);
                    setCarregandoText('');
                }
            };

            const editarProduto = (p) => {
                setProdutoEditando(p.id);
                setNovoProduto({ 
                    nome: p.nome || '', marca: p.marca || '', preco: p.preco || '', precoAntigo: p.precoAntigo || '', estoque: p.estoque || '', 
                    categoria: p.categoria || 'Feminino', familia: p.familia || 'Floral',
                    notasTopo: p.notasTopo || '', notasCoracao: p.notasCoracao || '', notasFundo: p.notasFundo || '',
                    imagensExistentes: p.imagens ? p.imagens.filter(Boolean) : (p.imagem ? [p.imagem] : []) 
                });
 setPreviewImgs(p.imagens ? p.imagens.filter(Boolean) : (p.imagem ? [p.imagem] : []));
                setImagensArquivos([]); 
                const cs = custos[p.id];
                setCustoForm({ custo: cs ? String(cs.custo) : '', margem: cs && cs.margemAlvo != null ? String(cs.margemAlvo) : '40' });
                window.scrollTo({ top: 0, behavior: 'smooth' });
            };

            const cancelarEdicao = () => {
                setProdutoEditando(null);
                setNovoProduto({ nome: '', marca: '', preco: '', precoAntigo: '', estoque: '', categoria: 'Feminino', familia: 'Floral', notasTopo: '', notasCoracao: '', notasFundo: '', imagensExistentes: [] });
                setPreviewImgs([]);
                setImagensArquivos([]);
                setCustoForm({ custo: '', margem: '40' });
            };

            const apagarProduto = async (id) => {
                if(!confirm("Tem a certeza que deseja excluir este produto?")) return;
                try {
                    await window.deleteDoc(window.doc(window.db, "perfumes", id));
                    setProdutos(produtos.filter(p => p.id !== id));
                } catch (e) { alert("Erro ao excluir."); }
            };

            const [filtroStatus, setFiltroStatus] = useState('Para enviar');
            const [pedidoAberto, setPedidoAberto] = useState(null);
            const passaFiltro = (p, f) => f === 'Todos' || (f === 'Para enviar' ? ['Pago', 'Em separação'].includes(p.status) : p.status === f);
            const atualizarPedido = async (id, campos) => {
                try {
                    await window.updateDoc(window.doc(window.db, "pedidos", id), campos);
                    setPedidosAll(prev => prev.map(p => p.id === id ? { ...p, ...campos } : p));
                } catch (e) { console.error(e); alert("Erro ao atualizar o pedido."); }
            };

            return (
                <div className="max-w-7xl mx-auto px-4 py-8 md:py-12 animate-fade-in">
                    <div className="flex items-center justify-between gap-3 mb-6 sm:mb-8 border-b border-slate-200 dark:border-slate-800 pb-4 sm:pb-6">
                        <div className="flex items-center gap-3 min-w-0">
                            <span className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-elora-gold/10 flex items-center justify-center shrink-0"><Icon name={(ABAS_ADMIN.find(x => x[0] === aba) || ABAS_ADMIN[0])[2]} className="text-elora-gold w-5 h-5 sm:w-6 sm:h-6" /></span>
                            <div className="min-w-0">
                                <p className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-semibold">Painel de Gestão</p>
                                <h2 className="text-2xl sm:text-3xl font-serif truncate">{(ABAS_ADMIN.find(x => x[0] === aba) || ABAS_ADMIN[0])[1]}</h2>
                            </div>
                        </div>
                    </div>
                    {menuAberto && ReactDOM.createPortal(
                        <div className="fixed inset-0 z-[160]" role="dialog" aria-label="Menu do painel">
                            <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={() => setMenuAberto(false)}></div>
                            <nav className={`absolute right-0 top-0 h-full w-[82%] max-w-xs ${darkMode ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'} shadow-2xl flex flex-col animate-fade-in`}>
                                <div className="flex items-center justify-between px-5 pt-[max(env(safe-area-inset-top),20px)] pb-4 border-b border-slate-100 dark:border-slate-800">
                                    <div><p className="text-[10px] text-slate-400 uppercase tracking-[0.2em] font-semibold">Painel de Gestão</p><p className="font-serif text-lg">Elora Parfums</p></div>
                                    <button type="button" onClick={() => setMenuAberto(false)} aria-label="Fechar o menu" className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center"><Icon name="x" className="w-5 h-5" /></button>
                                </div>
                                <div className="flex-1 overflow-y-auto py-2">
                                    {ABAS_ADMIN.map(([k, l, ic]) => (
                                        <button key={k} type="button" onClick={() => { setAba(k); setMenuAberto(false); window.scrollTo(0, 0); }} className={`w-full flex items-center gap-3 px-5 py-3.5 text-sm font-semibold transition-colors ${aba === k ? 'text-elora-gold bg-elora-gold/10 border-r-4 border-elora-gold' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                                            <Icon name={ic} className="w-5 h-5" /> {l}
                                        </button>
                                    ))}
                                </div>
                                <div className="border-t border-slate-100 dark:border-slate-800 p-4 pb-[max(env(safe-area-inset-bottom),16px)]">
                                    <button type="button" onClick={() => { setMenuAberto(false); logout(); }} className="w-full flex items-center gap-3 px-1 py-2 text-red-500 text-xs font-bold uppercase tracking-widest"><Icon name="log-out" className="w-4 h-4" /> Sair do painel</button>
                                </div>
                            </nav>
                        </div>,
                        document.body
                    )}

                    {aba === 'resumo' && <AdminResumo pedidos={pedidosAll} produtos={produtos} darkMode={darkMode} carregando={carregandoPedidos} irPedidos={() => { setAba('pedidos'); setFiltroStatus('Para enviar'); }} />}
                    {aba === 'cupons' && <AdminCupons darkMode={darkMode} />}
                    {aba === 'crediario' && <AdminCrediario darkMode={darkMode} />}
                    {aba === 'banners' && <AdminBanners produtos={produtos} darkMode={darkMode} recarregarBanners={recarregarBanners} />}
                    {aba === 'config' && <AdminConfig darkMode={darkMode} recarregarConfig={recarregarConfig} />}

                    {aba === 'produtos' && (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-fade-in">
                            <div className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-8 h-fit rounded-xl shadow-xl`}>
                                <h3 className="text-lg font-serif mb-6 flex items-center gap-2"><Icon name={produtoEditando ? "edit-3" : "plus-circle"} className="w-5 h-5 text-elora-gold" />{produtoEditando ? "Editar Fragrância" : "Nova Fragrância"}</h3>
                                <form onSubmit={handleSubmitProduto} className="space-y-4">
                                    <div className="relative"><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Nome</label><input value={novoProduto.nome} autoComplete="off" onChange={(e) => { setNovoProduto({...novoProduto, nome: e.target.value}); setSugestoesNome(buscarPerfumesBase(e.target.value)); }} onBlur={() => setTimeout(() => setSugestoesNome([]), 200)} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Digite o nome para ver sugestões" required />
                                        {sugestoesNome.length > 0 && (
                                            <div className={`absolute z-20 left-0 right-0 mt-1 rounded-md border shadow-xl overflow-hidden ${darkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'}`}>
                                                <p className="px-3 pt-2 pb-1 text-[10px] text-slate-400">Toque para preencher marca, público, família e notas:</p>
                                                {sugestoesNome.map(p => (
                                                    <button key={p[0] + p[1]} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => usarPerfumeBase(p)} className="w-full text-left px-3 py-2.5 text-xs hover:bg-elora-gold/10 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between gap-2">
                                                        <span><strong className="text-slate-800 dark:text-slate-100">{p[0]}</strong> <span className="text-slate-400">· {p[1]}</span></span>
                                                        <span className="text-[10px] text-elora-gold font-bold uppercase tracking-widest shrink-0">Usar</span>
                                                    </button>
                                                ))}
                                            </div>
                                        )}</div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Marca</label><input value={novoProduto.marca} onChange={(e) => setNovoProduto({...novoProduto, marca: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} required /></div>
                                        <div>
                                            <label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Público</label>
                                            <select value={novoProduto.categoria} onChange={(e) => setNovoProduto({...novoProduto, categoria: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md cursor-pointer`}>
                                                <option value="Feminino">Feminino</option><option value="Masculino">Masculino</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="border border-elora-gold/30 bg-elora-gold/5 rounded-lg p-3 space-y-3">
                                        <p className="text-[10px] text-elora-gold uppercase tracking-widest font-bold flex items-center gap-1"><Icon name="calculator" className="w-3 h-3" /> Custo e margem <span className="normal-case tracking-normal font-normal text-slate-400">· só você vê</span></p>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Valor que paguei (R$)</label><input type="number" step="0.01" min="0" inputMode="decimal" value={custoForm.custo} onChange={(e) => setCustoForm({...custoForm, custo: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Ex: 180,00" /></div>
                                            <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Margem desejada (%)</label><input type="number" step="1" min="0" max="95" inputMode="decimal" value={custoForm.margem} onChange={(e) => setCustoForm({...custoForm, margem: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} /></div>
                                        </div>
                                        <div className="flex gap-1.5">
                                            {['30', '35', '40', '45', '50'].map(m => <button key={m} type="button" onClick={() => setCustoForm({...custoForm, margem: m})} className={`flex-1 py-1.5 rounded text-[11px] font-bold border ${custoForm.margem === m ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}>{m}%</button>)}
                                        </div>
                                        {(() => {
                                            const sug = precoParaMargem(custoForm.custo, custoForm.margem);
                                            const mAtual = margemDe(novoProduto.preco, custoForm.custo);
                                            const pix = Number(cfgLojaAdm.pixDesconto) || 0;
                                            const mPix = margemDe((Number(novoProduto.preco) || 0) * (1 - pix / 100), custoForm.custo);
                                            if (!(Number(custoForm.custo) > 0)) return <p className="text-[11px] text-slate-400">Coloque quanto pagou no perfume para ver o preço de venda e a margem.</p>;
                                            return (
                                                <div className="space-y-2">
                                                    {sug > 0 && (
                                                        <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-800 rounded-md p-2.5 border border-slate-200 dark:border-slate-700">
                                                            <div><p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">Preço de venda para {custoForm.margem}%</p><p className="text-lg font-bold text-slate-800 dark:text-slate-100">{brl(sug)}</p><p className="text-[10px] text-slate-400">lucro de {brl(sug - Number(custoForm.custo))} por unidade</p></div>
                                                            <button type="button" onClick={() => setNovoProduto({...novoProduto, preco: sug.toFixed(2)})} className="shrink-0 bg-elora-gold text-white text-[10px] font-bold uppercase tracking-widest px-3 py-2 rounded-md">Usar este preço</button>
                                                        </div>
                                                    )}
                                                    {mAtual != null && Number(novoProduto.preco) > 0 && (
                                                        <div className="text-xs bg-white dark:bg-slate-800 rounded-md p-2.5 border border-slate-200 dark:border-slate-700">
                                                            <p>Com o preço de <strong>{brl(novoProduto.preco)}</strong>, sua margem está em <strong className={corMargem(mAtual)}>{pctBR(Math.round(mAtual * 10) / 10)}%</strong> (lucro de {brl(Number(novoProduto.preco) - Number(custoForm.custo))}).</p>
                                                            {pix > 0 && mPix != null && <p className="text-[11px] text-slate-400 mt-1">Vendendo no PIX ({pix}% de desconto): {pctBR(Math.round(mPix * 10) / 10)}%.</p>}
                                                            {mAtual < 0 && <p className="text-[11px] text-red-600 font-semibold mt-1">Esse preço está abaixo do que você pagou.</p>}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Preço de venda (R$)</label><input type="number" step="0.01" value={novoProduto.preco} onChange={(e) => setNovoProduto({...novoProduto, preco: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} required /></div>
                                        <div><label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Estoque</label><input type="number" value={novoProduto.estoque} onChange={(e) => setNovoProduto({...novoProduto, estoque: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} required /></div>
                                    </div>
                                    <div>
                                        <label className="block text-[10px] text-slate-400 uppercase tracking-widest mb-1 font-semibold">Preço antigo "de" (R$) <span className="normal-case tracking-normal font-normal">opcional</span></label>
                                        <input type="number" step="0.01" min="0" value={novoProduto.precoAntigo} onChange={(e) => setNovoProduto({...novoProduto, precoAntigo: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Deixe vazio se não estiver em promoção" />
                                        {(Number(novoProduto.precoAntigo) || 0) > (Number(novoProduto.preco) || 0) && (Number(novoProduto.preco) || 0) > 0 && <p className="text-[11px] text-red-600 mt-1 font-semibold">Vai aparecer: <span className="line-through text-slate-400 font-normal">{brl(novoProduto.precoAntigo)}</span> {brl(novoProduto.preco)} · etiqueta {Math.round((1 - novoProduto.preco / novoProduto.precoAntigo) * 100)}% OFF</p>}
                                    </div>
                                    
                                    <div className="border-t border-slate-200 dark:border-slate-700 pt-4 mt-2">
                                        <label className="block text-[10px] text-elora-gold uppercase tracking-widest mb-3 font-bold"><Icon name="wind" className="w-3 h-3 inline mr-1"/> Pirâmide Olfativa</label>
                                        <div className="space-y-3">
                                            <div>
                                                <select value={novoProduto.familia} onChange={(e) => setNovoProduto({...novoProduto, familia: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md cursor-pointer`}>
                                                    <option value="Floral">Família: Floral</option><option value="Amadeirado">Família: Amadeirado</option><option value="Oriental">Família: Oriental</option><option value="Especiado">Família: Especiado</option><option value="Adocicado">Família: Adocicado</option><option value="Fresco">Família: Fresco</option>
                                                </select>
                                            </div>
                                            <input value={novoProduto.notasTopo} onChange={(e) => setNovoProduto({...novoProduto, notasTopo: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Notas de Topo (Ex: Bergamota)" />
                                            <input value={novoProduto.notasCoracao} onChange={(e) => setNovoProduto({...novoProduto, notasCoracao: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Notas de Coração (Ex: Jasmim)" />
                                            <input value={novoProduto.notasFundo} onChange={(e) => setNovoProduto({...novoProduto, notasFundo: e.target.value})} className={`w-full ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-3 text-xs outline-none focus:border-elora-gold rounded-md`} placeholder="Notas de Fundo (Ex: Oud, Âmbar)" />
                                        </div>
                                    </div>

                                    <div className="border border-dashed border-slate-300 dark:border-slate-700 p-4 rounded-md text-center bg-slate-50 dark:bg-slate-800/50">
                                        <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-2 font-semibold cursor-pointer">
                                            <Icon name="upload-cloud" className="w-6 h-6 mx-auto mb-2 text-elora-gold" />
                                            {produtoEditando && !imagensArquivos.length ? 'Adicionar mais fotos' : 'Anexar Fotos'}
                                            <input type="file" accept="image/*" multiple onChange={handleImageChange} className="hidden" />
                                        </label>
                                        {previewImgs.length > 0 && (
                                            <div className="mt-3 flex flex-wrap gap-2 justify-center">
                                                {previewImgs.map((src, i) => (<img key={i} src={src} className="h-12 w-12 object-cover rounded border border-slate-200 dark:border-slate-600" />))}
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex gap-2 mt-4">
                                        <button type="submit" disabled={carregando} className="flex-1 bg-elora-gold text-white py-3.5 text-[11px] font-bold uppercase tracking-widest hover:bg-slate-900 transition-colors rounded-md shadow-md">{carregando ? carregandoText : (produtoEditando ? 'Guardar' : 'Cadastrar')}</button>
                                        {produtoEditando && <button type="button" onClick={cancelarEdicao} className="bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-4 py-3.5 rounded-md text-[11px] font-bold uppercase tracking-widest hover:bg-slate-300 transition-colors">Cancelar</button>}
                                    </div>
                                </form>
                            </div>
                            <div className={`lg:col-span-2 ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border p-6 sm:p-8 rounded-xl shadow-xl`}>
                                <h3 className="text-lg font-serif mb-6 flex items-center gap-2"><Icon name="package" className="w-5 h-5 text-elora-gold" /> Catálogo Ativo</h3>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs sm:text-sm text-slate-400">
                                        <thead><tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-widest"><th className="pb-3 font-semibold">Produto</th><th className="pb-3 font-semibold">Preço / Estoque</th><th className="pb-3 font-semibold text-right">Ações</th></tr></thead>
                                        <tbody>
                                            {produtos.length === 0 ? <tr><td colSpan="3" className="py-8 text-center text-slate-500 text-xs">Catálogo vazio.</td></tr> : (
                                                produtos.map(p => {
                                                    const imgValida = p.imagens ? p.imagens.filter(Boolean)[0] : p.imagem;
                                                    return (
                                                    <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/50 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                                                        <td className="py-3 flex items-center gap-3"><img src={imgValida} className="w-10 h-10 object-cover rounded" /><div><span className="text-elora-gold text-[9px] uppercase font-bold block tracking-widest">{p.marca} - {p.familia}</span><span className="font-medium text-slate-700 dark:text-slate-200">{p.nome}</span></div></td>
                                                        <td className="py-3"><div className="font-medium">{precoAntigoDe(p) > 0 && <span className="line-through text-slate-400 text-[10px] mr-1">{brl(p.precoAntigo)}</span>}{brl((Number(p.preco)||0))}{descontoPct(p) > 0 && <span className="ml-1 text-[9px] font-bold text-white bg-red-600 rounded-full px-1.5 py-0.5">{descontoPct(p)}% OFF</span>}</div><div className="text-[10px] mt-0.5">{p.estoque} un. disponíveis</div>{custos[p.id] ? (() => { const m = margemDe(p.preco, custos[p.id].custo); return <div className="text-[10px] mt-0.5">custo {brl(custos[p.id].custo)} · margem <strong className={corMargem(m)}>{m == null ? '–' : pctBR(Math.round(m * 10) / 10) + '%'}</strong></div>; })() : <div className="text-[10px] mt-0.5 text-slate-300 dark:text-slate-600">sem custo cadastrado</div>}</td>
                                                        <td className="py-3 text-right space-x-2">
                                                            <button onClick={() => editarProduto(p)} className="p-1.5 text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded transition-colors"><Icon name="pencil" className="w-4 h-4" /></button>
                                                            <button onClick={() => apagarProduto(p.id)} className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors"><Icon name="trash-2" className="w-4 h-4" /></button>
                                                        </td>
                                                    </tr>
                                                )})
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {aba === 'pedidos' && (
                        <div className="animate-fade-in">
                            {pedidosAbandonados(pedidosAll).length > 0 && (
                                <div className="flex flex-wrap items-center justify-between gap-3 mb-5 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                                    <span>{pedidosAbandonados(pedidosAll).length} pedido(s) aguardando pagamento há mais de 24h. O site cancela esses pedidos sozinho todo dia de manhã.</span>
                                    <button onClick={cancelarAbandonados} className="px-3 py-2 bg-amber-600 text-white rounded-md font-bold uppercase tracking-widest text-[10px]">Cancelar agora</button>
                                </div>
                            )}
                            <div className="flex flex-wrap gap-2 mb-6">
                                {['Para enviar', 'Todos', ...STATUS_PEDIDO].map(s => {
                                    const n = pedidosAll.filter(p => passaFiltro(p, s)).length;
                                    return <button key={s} onClick={() => setFiltroStatus(s)} className={`px-4 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest border transition-colors ${filtroStatus === s ? 'bg-elora-gold border-elora-gold text-white' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}>{rotuloStatus(s)} ({n})</button>;
                                })}
                            </div>
                            {pedidosAll.filter(p => passaFiltro(p, filtroStatus)).length === 0 ? (
                                <p className="text-center text-slate-500 py-16 text-sm">Nenhum pedido aqui.</p>
                            ) : (
                                <div className="space-y-4">
                                    {pedidosAll.filter(p => passaFiltro(p, filtroStatus)).map(p => {
                                        const c = p.cliente || {};
                                        const tel = (c.telefone || '').replace(/\D/g, '');
                                        const aberto = pedidoAberto === p.id;
                                        const nItens = (p.itens || []).reduce((s, i) => s + (parseInt(i.qtd) || 1), 0);
                                        return (
                                            <div key={p.id} className={`${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-100'} border rounded-xl shadow-md p-4 sm:p-6`}>
                                                <div className={`flex flex-wrap items-start justify-between gap-3 ${aberto ? 'mb-4' : ''}`}>
                                                    <button type="button" onClick={() => setPedidoAberto(aberto ? null : p.id)} className="text-left flex-1 min-w-[160px]" aria-expanded={aberto}>
                                                        <p className="font-bold text-sm tracking-wider flex items-center gap-1.5">{p.order_nsu} <Icon name={aberto ? 'chevron-up' : 'chevron-down'} className="w-4 h-4 text-slate-400" /></p>
                                                        <p className="text-[11px] text-slate-500 mt-0.5">{c.nome || '—'} · {nItens} {nItens === 1 ? 'item' : 'itens'} · <strong className="text-slate-700 dark:text-slate-200">{brl(Number(p.valorTotal) || 0)}</strong></p>
                                                        <p className="text-[10px] text-slate-400">{formatarData(p.dataCriacao)}{p.freteTipo ? ` · ${p.freteTipo}` : ''}</p>
                                                    </button>
                                                    <select value={p.status || 'Aguardando Pagamento'} onChange={e => atualizarPedido(p.id, { status: e.target.value })} className={`text-[11px] font-bold uppercase tracking-wider px-3 py-2 rounded-md border-0 cursor-pointer ${STATUS_CORES[p.status] || STATUS_CORES['Aguardando Pagamento']}`}>
                                                        {STATUS_PEDIDO.map(s => <option key={s} value={s}>{rotuloStatus(s)}</option>)}
                                                    </select>
                                                </div>
                                                {aberto && <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs animate-fade-in">
                                                    <div className="space-y-1 text-slate-600 dark:text-slate-300">
                                                        <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold mb-1">Cliente</p>
                                                        <p className="font-semibold">{c.nome}</p>
                                                        <p className="break-all">{c.email}</p>
                                                        <p>CPF: {c.cpf}</p>
                                                        {tel && <a href={`https://wa.me/55${tel.replace(/^55/, '')}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-emerald-600 font-bold hover:underline">WhatsApp {c.telefone}</a>}
                                                    </div>
                                                    <div className="space-y-1 text-slate-600 dark:text-slate-300">
                                                        <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold mb-1">Entrega {p.freteTipo ? `· ${p.freteTipo}` : ''}</p>
                                                        <p>{c.rua}, {c.numero} {c.complemento}</p>
                                                        <p>{c.bairro} — {c.cidade}/{c.uf}</p>
                                                        <p>CEP {c.cep}</p>
                                                        <input defaultValue={p.rastreio || ''} onBlur={e => { const v = e.target.value.trim().toUpperCase(); if (v !== (p.rastreio || '')) atualizarPedido(p.id, { rastreio: v }); }} placeholder="Código de rastreio (salva ao sair do campo)" className={`w-full mt-2 ${darkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-200'} border p-2 text-xs outline-none focus:border-elora-gold rounded-md uppercase`} />
                                                    </div>
                                                    <div>
                                                        <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold mb-2">Itens</p>
                                                        <ItensPedido itens={p.itens} />
                                                        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-0.5 text-slate-500">
                                                            <p className="flex justify-between"><span>Frete</span><span>{brl((Number(p.valorFrete) || 0))}</span></p>
                                                            {p.cupom && <p className="flex justify-between text-emerald-600"><span>Cupom {p.cupom}</span><span>- {brl(((Number(p.descontoFrete) || 0) + (Number(p.descontoCupom) || 0)))}</span></p>}
                                                            <p className="flex justify-between font-bold text-slate-800 dark:text-slate-100 text-sm"><span>Total</span><span>{brl((Number(p.valorTotal) || 0))}</span></p>
                                                            {p.pagamento && (
                                                                <div className={`mt-2 p-2 rounded text-[11px] ${p.pagamento.valorAbaixoDoEsperado ? 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'}`}>
                                                                    <p className="font-bold">{p.pagamento.valorAbaixoDoEsperado ? '⚠ Valor pago abaixo do esperado' : 'Pagamento confirmado'}</p>
                                                                    <p>{brl((Number(p.pagamento.valorPago) || 0))} via {p.pagamento.metodo === 'pix' ? 'PIX' : p.pagamento.metodo === 'credit_card' ? `cartão (${p.pagamento.parcelas}x)` : p.pagamento.metodo}</p>
                                                                    {p.pagamento.comprovante && <a href={p.pagamento.comprovante} target="_blank" rel="noreferrer" className="underline">Comprovante</a>}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            );
        }

        // --- APP PRINCIPAL INTEGRANDO FAVORITOS ---
        function App() {
            const [view, setView] = useState('store'); 
            const [quizOpen, setQuizOpen] = useState(false);
            const [authModalOpen, setAuthModalOpen] = useState(false);
            const [authModo, setAuthModo] = useState('login');
            const [authNotice, setAuthNotice] = useState('');
            const [produtos, setProdutos] = useState([]); 
            
            const [termoBusca, setTermoBusca] = useState('');
            const [filtroAtivo, setFiltroAtivo] = useState('Todos');

            const [cart, setCart] = useState(() => {
                try { const s = localStorage.getItem('elora_cart'); return s ? JSON.parse(s).map(i => ({ ...i, qtd: qtdItem(i) })) : []; } catch (e) { return []; }
            });
            const [cartOpen, setCartOpen] = useState(false);
            const [produtoSelecionado, setProdutoSelecionado] = useState(null);
            const [darkMode, setDarkMode] = useState(() => { try { return localStorage.getItem('elora_dark') === '1'; } catch (e) { return false; } });
            const [pedidoConfirmado, setPedidoConfirmado] = useState(null);

            const [favorites, setFavorites] = useState(() => {
                try { const saved = localStorage.getItem('elora_favorites'); return saved ? JSON.parse(saved) : []; } catch (e) { return []; }
            });

            const [user, setUser] = useState(null);
            const [authCarregando, setAuthCarregando] = useState(true);
            const [configLoja, setConfigLoja] = useState(CONFIG_PADRAO);
            const carregarConfig = async () => {
                try {
                    const { db, doc, getDoc } = await getFb();
                    const s = await getDoc(doc(db, 'config', 'loja'));
                    if (s.exists()) {
                        const d = s.data();
                        setConfigLoja({
                            pixDesconto: (d.pixDesconto === undefined || d.pixDesconto === null) ? CONFIG_PADRAO.pixDesconto : (Number(d.pixDesconto) || 0),
                            parcelas: (d.parcelas === undefined || d.parcelas === null) ? CONFIG_PADRAO.parcelas : (parseInt(d.parcelas) || 1),
                            avisosTopo: Array.isArray(d.avisosTopo) ? d.avisosTopo.filter(Boolean) : [],
                            bannerSegundos: Math.min(30, Math.max(3, Number(d.bannerSegundos) || CONFIG_PADRAO.bannerSegundos)),
                            crediario: (() => {
                                const c = d.crediario || {};
                                return {
                                    ativo: c.ativo === true,
                                    entradaPct: Math.min(90, Math.max(10, Number(c.entradaPct ?? CREDIARIO_PADRAO.entradaPct) || CREDIARIO_PADRAO.entradaPct)),
                                    maxParcelas: Math.min(12, Math.max(1, parseInt(c.maxParcelas ?? CREDIARIO_PADRAO.maxParcelas) || CREDIARIO_PADRAO.maxParcelas)),
                                    valorMinimo: Math.max(0, Number(c.valorMinimo ?? CREDIARIO_PADRAO.valorMinimo) || 0),
                                    vendedor: c.vendedor || CREDIARIO_PADRAO.vendedor,
                                    acrescimoPct: Math.min(50, Math.max(0, Number(c.acrescimoPct ?? 0) || 0)),
                                    limitePadrao: Math.max(0, Number(c.limitePadrao ?? CREDIARIO_PADRAO.limitePadrao) || 0),
                                    maxAbertos: Math.min(10, Math.max(1, parseInt(c.maxAbertos ?? CREDIARIO_PADRAO.maxAbertos) || CREDIARIO_PADRAO.maxAbertos)),
                                    faixaValor: Math.max(0, Number(c.faixaValor ?? CREDIARIO_PADRAO.faixaValor) || 0),
                                    parcelasAbaixo: Math.min(12, Math.max(1, parseInt(c.parcelasAbaixo ?? CREDIARIO_PADRAO.parcelasAbaixo) || CREDIARIO_PADRAO.parcelasAbaixo))
                                };
                            })()
                        });
                    }
                } catch (e) { console.error(e); }
            };
            useEffect(() => { carregarConfig(); }, []);

            const [banners, setBanners] = useState([]);
            const carregarBanners = async () => {
                try {
                    const { db, collection, getDocs } = await getFb();
                    const sn = await getDocs(collection(db, 'banners'));
                    setBanners(sn.docs.map(d => ({ id: d.id, ...d.data() })).filter(b => b.imagem && situacaoBanner(b) === 'No ar').sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0)));
                } catch (e) { console.error(e); }
            };
            useEffect(() => { carregarBanners(); }, []);

            // Sessão real do Firebase Auth (não dá mais para "virar admin" pelo localStorage)
            useEffect(() => {
                localStorage.removeItem('elora_user'); // limpa sessões do sistema antigo
                let unsub = () => {};
                getFb().then(({ auth, onAuthStateChanged }) => {
                    unsub = onAuthStateChanged(auth, async (fbUser) => {
                        if (!fbUser) { setUser(null); setAuthCarregando(false); return; }
                        const novo = await montarUsuario(fbUser);
                        setUser(prev => (prev && prev.uid === novo.uid && prev.nome) ? prev : novo);
                        setAuthCarregando(false);
                    });
                });
                return () => unsub();
            }, []);

            // Admin que tocou numa notificação da loja: abre o painel assim que o login carregar
            useEffect(() => {
                if (!user || user.role !== 'admin') return;
                try { if (sessionStorage.getItem('elora_painel')) setView('admin'); } catch (e) {}
            }, [user && user.uid]);

            useEffect(() => { try { localStorage.setItem('elora_cart', JSON.stringify(cart)); } catch (e) {} }, [cart]);
            useEffect(() => { try { localStorage.setItem('elora_dark', darkMode ? '1' : '0'); } catch (e) {} }, [darkMode]);

            // Retorno da InfinitePay: o /api/checkout deve usar redirect_url = https://site-elora.vercel.app/?pedido=ELORA-...
            const [destacarCrediario, setDestacarCrediario] = useState(false);
            useEffect(() => {
                const params = new URLSearchParams(window.location.search);
                const nsu = params.get('pedido') || params.get('order_nsu');
                const modo = params.get('crediario');
                // ?crediario=teste mostra o crediário neste navegador antes de ser ligado; ?crediario=sair desfaz
                if (modo === 'teste' || modo === 'sair') {
                    try { if (modo === 'teste') localStorage.setItem('elora_crediario_teste', '1'); else localStorage.removeItem('elora_crediario_teste'); } catch (e) {}
                    alert(modo === 'teste' ? 'Modo de teste do EloraCred ligado neste navegador.' : 'Modo de teste do EloraCred desligado.');
                    window.history.replaceState({}, '', '/');
                    return;
                }
                // Toque na notificação da loja: abre o painel na aba do crediário
                if (params.get('painel')) {
                    try { sessionStorage.setItem('elora_painel', 'crediario'); } catch (e) {}
                    window.history.replaceState({}, '', '/');
                }
                // Volta da InfinitePay depois de pagar entrada, parcela ou restante do crediário
                if ((nsu && nsu.startsWith('CRD-')) || modo === '1') {
                    if ((nsu && /^CRD-[A-Za-z0-9]+-(E|R)-/.test(nsu)) || params.get('novo')) setCart([]);
                    // Guarda os dados do pagamento para Minha Conta conferir com a InfinitePay
                    const tnsu = params.get('transaction_nsu') || params.get('transaction_id');
                    const slug = params.get('slug') || params.get('invoice_slug');
                    if (nsu && nsu.startsWith('CRD-')) { try { sessionStorage.setItem('elora_crd_confirmar', JSON.stringify({ order_nsu: nsu, transaction_nsu: tnsu || '', slug: slug || '', receipt_url: params.get('receipt_url') || '' })); } catch (e) {} }
                    setDestacarCrediario(true);
                    setView('account');
                    window.history.replaceState({}, '', '/');
                    return;
                }
                if (nsu) {
                    setPedidoConfirmado(nsu);
                    setCart([]);
                    setView('pedido-confirmado');
                    window.history.replaceState({}, '', '/');
                }
            }, []);

            useEffect(() => {
                const carregarPerfumes = async () => {
                    const { db, collection, getDocs } = await getFb();
                    try {
                        const qs = await getDocs(collection(db, "perfumes"));
                        const lista = [];
                        qs.forEach(d => lista.push({ id: d.id, ...d.data() }));
                        setProdutos(lista);
                    } catch (e) { console.error(e); setProdutos([]); }
                };
                carregarPerfumes();
            }, [view]);

            const produtosFiltrados = produtos.filter(p => {
                const nome = p.nome ? p.nome.toLowerCase() : '';
                const marca = p.marca ? p.marca.toLowerCase() : '';
                const busca = termoBusca.toLowerCase();
                const matchBusca = nome.includes(busca) || marca.includes(busca);
                const matchFiltro = filtroAtivo === 'Todos' || p.categoria === filtroAtivo;
                return matchBusca && matchFiltro;
            });

            // Usa sempre o estoque mais recente do catálogo
            const estoqueAtual = (id) => { const p = produtos.find(x => x.id === id); return p ? p : null; };

            const adicionarItem = (lista, produto, apenasGarantir = false) => {
                const ref = estoqueAtual(produto.id) || produto;
                if (estaEsgotado(ref)) { alert('Este perfume está esgotado no momento.'); return null; }
                const existente = lista.find(i => i.id === produto.id);
                if (existente && apenasGarantir) return lista;
                const novaQtd = (existente ? qtdItem(existente) : 0) + 1;
                if (temControleEstoque(ref) && novaQtd > Number(ref.estoque)) { alert(`Temos apenas ${ref.estoque} unidade(s) deste perfume em estoque.`); return null; }
                if (existente) return lista.map(i => i.id === produto.id ? { ...i, qtd: novaQtd } : i);
                return [...lista, { ...produto, qtd: 1 }];
            };

            const addToCart = (produto) => {
                const novo = adicionarItem(cart, produto);
                if (!novo) return;
                setCart(novo);
                setCartOpen(true);
            };

            const handleBuyNow = (produto) => {
                const novo = adicionarItem(cart, produto, true);
                if (!novo) return;
                setCart(novo);
                setQuizOpen(false);
                if (!user) {
                    setAuthNotice('Crie sua conta ou faça login para finalizar a sua compra.');
                    setAuthModalOpen(true);
                } else {
                    setView('checkout');
                    window.scrollTo(0,0);
                }
            };

            const alterarQtd = (id, delta) => {
                const item = cart.find(i => i.id === id);
                if (!item) return;
                const novaQtd = qtdItem(item) + delta;
                if (novaQtd <= 0) return removeFromCart(id);
                const ref = estoqueAtual(id) || item;
                if (delta > 0 && temControleEstoque(ref) && novaQtd > Number(ref.estoque)) { alert(`Temos apenas ${ref.estoque} unidade(s) deste perfume em estoque.`); return; }
                setCart(cart.map(i => i.id === id ? { ...i, qtd: novaQtd } : i));
            };

            const removeFromCart = (id) => {
                const newCart = cart.filter(i => i.id !== id);
                setCart(newCart);
                if (newCart.length === 0) setCartOpen(false);
            };

            const toggleFav = (id) => {
                setFavorites(prev => {
                    const newFavs = prev.includes(id) ? prev.filter(f => f !== id) : [...prev, id];
                    try { localStorage.setItem('elora_favorites', JSON.stringify(newFavs)); } catch (e) {}
                    return newFavs;
                });
            };

            const iniciarCheckout = () => {
                setCartOpen(false);
                if (!user) { setAuthNotice('Crie sua conta ou faça login para prosseguir com a compra.'); setAuthModalOpen(true); }
                else { setView('checkout'); window.scrollTo(0,0); }
            };

            const logout = async () => {
                const { auth, signOut } = await getFb();
                await signOut(auth);
                setUser(null);
                setView('store');
            };

            const abrirContaDepoisDoLogin = useRef(false);
            const handleAuthSuccess = (loggedUser) => {
                setUser(loggedUser);
                setAuthModalOpen(false);
                setAuthNotice('');
                if (loggedUser && loggedUser.role === 'admin') setView('admin');
                else if (cart.length > 0) { setView('checkout'); window.scrollTo(0,0); }
                else if (abrirContaDepoisDoLogin.current) { abrirContaDepoisDoLogin.current = false; setView('account'); window.scrollTo(0, 0); }
                else { setView('store'); window.scrollTo(0, 0); }
            };

            const clicarBanner = (b) => {
                if (b.linkTipo === 'perfume') { const p = produtos.find(x => x.id === b.linkValor); if (p) setProdutoSelecionado(p); }
                else if (b.linkTipo === 'categoria') {
                    setFiltroAtivo(b.linkValor || 'Todos');
                    const alvo = document.getElementById('catalogo'); if (alvo) alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
                else if (b.linkTipo === 'url' && /^https?:\/\//.test(b.linkValor || '')) window.open(b.linkValor, '_blank', 'noopener');
            };

            const irPara = (v) => {
                setView(v);
                if (window.location.hash || window.location.pathname !== '/') window.history.replaceState({}, '', '/');
                window.scrollTo(0,0);
            };
            // Abrir um perfume muda o endereço para /p/ID (link compartilhável); fechar volta para /
            const produtosRef = useRef([]);
            const linkInicial = useRef((window.location.pathname.match(/^\/p\/([^/?#]+)/) || [])[1] || null);
            useEffect(() => { produtosRef.current = produtos; }, [produtos]);
            useEffect(() => {
                const path = window.location.pathname;
                if (produtoSelecionado) {
                    const alvo = `/p/${produtoSelecionado.id}`;
                    if (path !== alvo) window.history.pushState({}, '', alvo);
                } else if (path.startsWith('/p/') && !linkInicial.current) {
                    window.history.replaceState({}, '', '/');
                }
            }, [produtoSelecionado]);
            useEffect(() => {
                if (!linkInicial.current || !produtos.length) return;
                const id = linkInicial.current;
                linkInicial.current = null;
                const p = produtos.find(x => x.id === id);
                if (p) setProdutoSelecionado(p); else window.history.replaceState({}, '', '/');
            }, [produtos]);
            useEffect(() => {
                const onPop = () => {
                    const m = window.location.pathname.match(/^\/p\/([^/?#]+)/);
                    const p = m && produtosRef.current.find(x => x.id === m[1]);
                    setProdutoSelecionado(p || null);
                };
                window.addEventListener('popstate', onPop);
                return () => window.removeEventListener('popstate', onPop);
            }, []);

            const irPagina = (p) => { setProdutoSelecionado(null); setAuthModalOpen(false); setView('legal-' + p); window.location.hash = p; window.scrollTo(0,0); };

            useEffect(() => {
                const lerHash = () => {
                    const h = window.location.hash.replace('#', '');
                    if (PAGINAS_LEGAIS[h]) { setView('legal-' + h); window.scrollTo(0,0); }
                };
                lerHash();
                window.addEventListener('hashchange', lerHash);
                return () => window.removeEventListener('hashchange', lerHash);
            }, []);

            return (
                <ConfigLoja.Provider value={configLoja}>
                <div className={`min-h-screen font-sans flex flex-col transition-colors duration-300 ${darkMode ? 'bg-slate-950 text-slate-100 dark' : 'bg-[#FDFBF7] text-slate-900'}`}>
                    
                    <PromoTicker />
                    {!['checkout', 'admin'].includes(view) && !produtoSelecionado && <WhatsAppButton />}

                    <header className={`${darkMode ? 'bg-elora-darkbg border-slate-800' : 'bg-white/95 border-slate-200'} backdrop-blur-md border-b py-3 sm:py-4 md:py-6 sticky top-0 z-40 shadow-sm transition-colors`}>
                        <div className="max-w-7xl w-full mx-auto px-4 flex justify-between items-center relative">
                            <div className="sm:hidden">
                                <LogoPremium compacto onClick={() => irPara('store')} darkMode={darkMode} />
                            </div>
                            <div className="hidden sm:flex w-1/3 items-center gap-3">
                                <button onClick={() => setDarkMode(!darkMode)} className="p-2 rounded-full border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-elora-gold transition-colors flex items-center gap-2 text-xs">
                                    <Icon name={darkMode ? "sun" : "moon"} className={`w-4 h-4 ${darkMode ? 'text-amber-400' : ''}`} />
                                    <span className="hidden md:inline font-semibold uppercase tracking-wider text-[10px]">{darkMode ? 'Claro' : 'Escuro'}</span>
                                </button>
                                {user && user.role === 'admin' && view !== 'admin' && (
                                    <button onClick={() => setView('admin')} className="text-[10px] font-bold uppercase tracking-widest text-elora-gold hover:text-amber-600 hidden lg:block border border-elora-gold px-3 py-1.5 rounded">Painel</button>
                                )}
                            </div>

                            <div className="hidden sm:block absolute left-1/2 -translate-x-1/2">
                                <LogoPremium onClick={() => setView('store')} darkMode={darkMode} />
                            </div>

                            {/* Estilo Magalu: ícones grandes e firmes; ordem Favoritos → Sacola → Entrar */}
                            <div className="flex items-center justify-end gap-4 sm:gap-5 sm:w-1/3">
                                {(!user || user.role !== 'admin') && (
                                    <button onClick={() => irPara('favorites')} className="relative text-slate-700 dark:text-slate-200 hover:text-red-500 transition-colors p-0.5" title="Meus Favoritos" aria-label="Meus Favoritos">
                                        <Icon name="heart" traco="2.25" className="w-[26px] h-[26px] sm:w-6 sm:h-6" />
                                        {favorites.length > 0 && <span className="absolute -top-1.5 -right-2 min-w-[19px] h-[19px] px-1 bg-red-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full ring-2 ring-white dark:ring-slate-900">{favorites.length}</span>}
                                    </button>
                                )}

                                {(!user || user.role !== 'admin') && (
                                    <button onClick={() => setCartOpen(true)} className="relative text-slate-700 dark:text-slate-200 hover:text-elora-gold transition-colors p-0.5" title="Sacola" aria-label="Sacola">
                                        <Icon name="shopping-bag" traco="2.25" className="w-[26px] h-[26px] sm:w-6 sm:h-6" />
                                        <span className={`absolute -top-1.5 -right-2 min-w-[19px] h-[19px] px-1 text-[10px] font-bold flex items-center justify-center rounded-full ring-2 ring-white dark:ring-slate-900 ${cart.length > 0 ? 'bg-elora-gold text-white' : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-300'}`}>{totalItens(cart)}</span>
                                    </button>
                                )}

                                <button onClick={() => {
                                    if (authCarregando) return;
                                    if (user && user.role === 'admin') {
                                        if (view === 'admin') window.dispatchEvent(new Event('elora-menu-admin'));
                                        else { irPara('admin'); setTimeout(() => window.dispatchEvent(new Event('elora-menu-admin')), 350); }
                                    }
                                    else if (user) irPara('account');
                                    else { setAuthNotice(''); setAuthModalOpen(true); }
                                }} aria-label={user && user.role === 'admin' ? 'Menu do painel' : (user ? 'Minha conta' : 'Entrar')} className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-700 dark:text-slate-200 hover:text-elora-gold transition-colors p-0.5">
                                    <Icon name={user && user.role === 'admin' ? "menu" : "circle-user-round"} traco="2" className="w-7 h-7 sm:w-6 sm:h-6" />
                                    <span className="hidden md:inline">{user && user.role === 'admin' ? 'Menu' : (user ? 'Conta' : 'Entrar')}</span>
                                </button>
                            </div>
                        </div>
                    </header>

                    <main className="flex-grow">
                        {view === 'admin' && user && user.role === 'admin' && <AdminDashboard produtos={produtos} setProdutos={setProdutos} darkMode={darkMode} logout={logout} recarregarConfig={carregarConfig} recarregarBanners={carregarBanners} />}
                        {view === 'account' && user && user.role !== 'admin' && <CustomerAccount user={user} setUser={setUser} logout={logout} voltar={() => irPara('store')} irFavoritos={() => irPara('favorites')} darkMode={darkMode} destacarCrediario={destacarCrediario} />}
                        {view === 'account' && !user && !authCarregando && (
                            <div className="max-w-md mx-auto text-center py-24 px-4">
                                <h2 className="text-2xl font-serif mb-4">Faça login para ver sua conta</h2>
                                <button onClick={() => { setAuthNotice(''); setAuthModalOpen(true); }} className="bg-elora-gold text-white px-8 py-3 text-xs font-bold uppercase tracking-widest rounded-md">Entrar</button>
                            </div>
                        )}
                        {view.startsWith('legal-') && <PaginaLegal pagina={view.replace('legal-', '')} irPagina={irPagina} voltar={() => irPara('store')} darkMode={darkMode} />}
                        {view === 'pedido-confirmado' && <PedidoConfirmado nsu={pedidoConfirmado} user={user} darkMode={darkMode} irConta={() => irPara('account')} irLoja={() => irPara('store')} />}
                        {view === 'checkout' && cart.length > 0 && user && <Checkout cart={cart} user={user} voltarParaLoja={() => {setView('store'); setCartOpen(true);}} darkMode={darkMode} irParaCrediario={() => { setCart([]); setDestacarCrediario(true); setView('account'); window.scrollTo(0, 0); }} />}
                        
                        {view === 'favorites' && (!user || user.role !== 'admin') && (
                            <FavoritesPage 
                                produtos={produtos} 
                                favorites={favorites} 
                                onToggleFav={toggleFav} 
                                onAddToCart={addToCart} 
                                onBuyNow={handleBuyNow} 
                                darkMode={darkMode} 
                                voltarParaLoja={() => irPara('store')} 
                                onSwitchProduct={setProdutoSelecionado} 
                            />
                        )}

                        {view === 'store' && (
                            <div className="animate-fade-in">
                                <HeroCarrossel banners={banners} produtos={produtos} onVerProduto={setProdutoSelecionado} onQuiz={() => setQuizOpen(true)} onClicarBanner={clicarBanner} logado={!!user} onEloraCred={() => { if (user) { setView('account'); window.scrollTo(0, 0); } else { abrirContaDepoisDoLogin.current = true; setAuthNotice('Crie sua conta grátis para ver seu limite do EloraCred. Já tem conta? Toque em "Entrar" lá embaixo.'); setAuthModo('register'); setAuthModalOpen(true); } }} />

                                <ComoFunciona />
                                <div className="dark vitrine-fundo text-slate-100">
                                <section id="catalogo" className="max-w-7xl mx-auto px-4 py-12 sm:py-20 scroll-mt-24">
                                    <div className="mb-12 flex flex-col items-center">
                                        <p className="text-elora-gold text-[10px] sm:text-xs font-bold uppercase tracking-[0.35em] mb-3">Catálogo exclusivo</p>
                                        <h2 className="text-3xl sm:text-5xl font-serif mb-8 text-center text-white">A <em className="text-elora-gold">Vitrine</em></h2>
                                        
                                        <div className="w-full max-w-3xl space-y-4">
                                            <div className="relative">
                                                <input 
                                                    type="text" 
                                                    placeholder="Buscar por nome ou marca da fragrância..." 
                                                    value={termoBusca}
                                                    onChange={(e) => setTermoBusca(e.target.value)}
                                                    className="w-full p-4 pl-12 rounded-full border bg-white/5 border-white/15 text-white placeholder:text-slate-400 focus:border-elora-gold outline-none shadow-sm transition-all"
                                                />
                                                <Icon name="search" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
                                            </div>

                                            <div className="flex flex-wrap justify-center gap-2">
                                                {['Todos', 'Feminino', 'Masculino'].map((cat) => (
                                                    <button 
                                                        key={cat}
                                                        onClick={() => setFiltroAtivo(cat)}
                                                        className={`px-5 py-2 rounded-full text-[10px] font-bold uppercase tracking-widest border transition-colors ${filtroAtivo === cat ? 'bg-elora-gold border-elora-gold text-white' : 'border-white/20 text-slate-300 hover:border-elora-gold'}`}
                                                    >
                                                        {cat}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    {produtos.length === 0 ? (
                                        <div className="text-center py-16 border border-dashed border-slate-300 dark:border-slate-800 rounded-2xl p-8">
                                            <Icon name="sparkles" className="w-12 h-12 text-elora-gold mx-auto mb-4 opacity-80" />
                                            <h3 className="text-2xl font-serif mb-2">Catálogo Oficial em Preparação</h3>
                                        </div>
                                    ) : produtosFiltrados.length === 0 ? (
                                        <div className="text-center py-16">
                                            <Icon name="search-x" className="w-12 h-12 text-slate-300 dark:text-slate-700 mx-auto mb-4" />
                                            <p className="text-slate-500">Nenhuma fragrância encontrada com estes filtros.</p>
                                            <button onClick={() => {setTermoBusca(''); setFiltroAtivo('Todos');}} className="mt-4 text-elora-gold font-bold text-xs uppercase tracking-widest hover:underline">Limpar Filtros</button>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-8">
                                            {produtosFiltrados.map((produto) => (
                                                <ProductCard 
                                                    key={produto.id} 
                                                    produto={produto} 
                                                    onClick={setProdutoSelecionado} 
                                                    onAddToCart={addToCart} 
                                                    onBuyNow={handleBuyNow}
                                                    darkMode={true} vitrine 
                                                    isFav={favorites.includes(produto.id)}
                                                    onToggleFav={() => toggleFav(produto.id)}
                                                />
                                            ))}
                                        </div>
                                    )}
                                </section>
                                </div>
                            </div>
                        )}
                    </main>

                    {view !== 'admin' && <Rodape darkMode={darkMode} setDarkMode={setDarkMode} irPara={irPara} irPagina={irPagina} />}
                    <AvisoCookies irPagina={irPagina} darkMode={darkMode} />

                    <CartSidebar isOpen={cartOpen} onClose={() => setCartOpen(false)} cart={cart} removeFromCart={removeFromCart} alterarQtd={alterarQtd} onCheckout={iniciarCheckout} darkMode={darkMode} />
                    {produtoSelecionado && <ProductModal produto={produtoSelecionado} todosProdutos={produtos} onSwitchProduct={setProdutoSelecionado} onClose={() => setProdutoSelecionado(null)} onAddToCart={addToCart} onBuyNow={handleBuyNow} darkMode={darkMode} />}
                    {quizOpen && <QuizModal onClose={() => setQuizOpen(false)} produtos={produtos} onAddToCart={(p) => { setQuizOpen(false); addToCart(p); }} onVerProduto={(p) => { setQuizOpen(false); setProdutoSelecionado(p); }} darkMode={darkMode} />}
                    {authModalOpen && <AuthModal onClose={() => { setAuthModalOpen(false); setAuthModo('login'); abrirContaDepoisDoLogin.current = false; }} onSuccess={(u) => { setAuthModo('login'); handleAuthSuccess(u); }} mensagemExtra={authNotice} darkMode={darkMode} modoInicial={authModo} />}
                </div>
                </ConfigLoja.Provider>
            );
        }

        const root = ReactDOM.createRoot(document.getElementById('root'));
        root.render(<App />);
