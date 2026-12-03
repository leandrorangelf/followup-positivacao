// Cálculo puro das contas a receber dos pedidos OFF (sem DOM, sem rede).
// Roda no navegador (window.CR) e no Node (testes). Dinheiro é calculado em centavos.
(function (raiz) {
  const cent = (v) => Math.round(Number(v || 0) * 100);

  const dataSP = (iso) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(iso));

  function somarDias(data, n) {
    const d = new Date(`${data}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + Number(n || 0));
    return d.toISOString().slice(0, 10);
  }

  const ehDistribuidora = (p) => !!p.origem && p.origem !== 'Fábrica';
  const itensDe = (p) => p.pedidos_vendas_itens || [];
  const precoCaixa = (i) => cent(Number(i.packs_por_caixa || 0) * Number(i.valor_pacote || 0));

  // Distribuidora é entregue por definição: sem qty_faturada, vale o pedido inteiro.
  function quantidades(p) {
    const itens = itensDe(p);
    const inteiro = ehDistribuidora(p) && !itens.some((i) => Number(i.qty_faturada || 0) > 0);
    return new Map(itens.map((i) => [String(i.id), Number((inteiro ? i.qty_caixas : i.qty_faturada) || 0)]));
  }

  function faturadoCentavos(p) {
    const qtd = quantidades(p);
    return itensDe(p).reduce((s, i) => s + qtd.get(String(i.id)) * precoCaixa(i), 0);
  }

  // Cada registro do histórico guarda o horário de uma ação de faturamento e o estado ANTES dela.
  function remessasDoHistorico(p, historico) {
    const preco = new Map(itensDe(p).map((i) => [String(i.id), precoCaixa(i)]));
    const estados = historico.map((h) => new Map((h.itens || []).map((i) => [String(i.id), Number(i.qty_faturada || 0)])));
    estados.push(new Map(itensDe(p).map((i) => [String(i.id), Number(i.qty_faturada || 0)])));
    if (estados.some((e) => [...e.keys()].some((id) => !preco.has(id)))) return { ok: false, motivo: 'historico_nao_bate' };
    if ([...estados[0].values()].some((q) => q > 0)) return { ok: false, motivo: 'sem_data' };

    const lista = [];
    for (let k = 0; k < historico.length; k += 1) {
      let valor = 0;
      for (const [id, unitario] of preco) {
        const delta = (estados[k + 1].get(id) || 0) - (estados[k].get(id) || 0);
        if (delta < 0) return { ok: false, motivo: 'historico_nao_bate' };
        valor += delta * unitario;
      }
      if (valor > 0) lista.push({ chave: historico[k].ts, dataEntrega: dataSP(historico[k].ts), valorCentavos: valor });
    }
    return { ok: true, remessas: lista };
  }

  function remessas(p) {
    const historico = Array.isArray(p.faturamento_historico) ? p.faturamento_historico : [];
    if (historico.length) return remessasDoHistorico(p, historico);
    const total = faturadoCentavos(p);
    if (total <= 0) return { ok: true, remessas: [] };
    if (p.faturado_at) return { ok: true, remessas: [{ chave: p.faturado_at, dataEntrega: dataSP(p.faturado_at), valorCentavos: total }] };
    return { ok: false, motivo: ehDistribuidora(p) ? 'distribuidora' : 'sem_data' };
  }

  function diasDoPrazo(p) {
    if (p.prazo_tipo !== 'parcelado') return [0];
    const dias = [p.parcela_1_dias, p.parcela_2_dias, p.parcela_3_dias]
      .filter((v) => v !== null && v !== undefined && v !== '').map(Number);
    return dias.length ? dias : [0];
  }

  function parcelar(p, remessa) {
    const dias = diasDoPrazo(p);
    const base = Math.floor(remessa.valorCentavos / dias.length);
    return dias.map((d, i) => ({
      pedido_id: p.id,
      remessa_chave: remessa.chave,
      num: i + 1,
      qtd: dias.length,
      cliente_nome: p.cliente_nome || 'Sem nome',
      coordenador: p.coordenador || null,
      data_faturamento: remessa.dataFaturamento || null,
      data_entrega: remessa.dataEntrega,
      vencimento_original: somarDias(remessa.dataEntrega, d),
      valor_original: (i === dias.length - 1 ? remessa.valorCentavos - base * i : base) / 100,
    })).filter((x) => x.valor_original > 0);
  }

  // Movimentos que continuam valendo (nem são estorno, nem foram estornados).
  function movimentosValidos(movimentos) {
    const estornados = new Set(movimentos.filter((m) => m.tipo === 'estorno').map((m) => m.estorna_id));
    return movimentos.filter((m) => m.tipo !== 'estorno' && !estornados.has(m.id));
  }

  function canceladas(movimentos) {
    return new Set(movimentosValidos(movimentos).filter((m) => m.tipo === 'cancelamento').map((m) => m.parcela_id));
  }

  function lancadoCentavos(pedidoId, parcelas, movimentos) {
    const fora = canceladas(movimentos);
    return parcelas.filter((x) => x.pedido_id === pedidoId && !fora.has(x.id))
      .reduce((s, x) => s + cent(x.valor_original), 0);
  }

  function primeiroFaturamento(p) {
    const iso = (Array.isArray(p.faturamento_historico) && p.faturamento_historico[0]?.ts) || p.faturado_at;
    return iso ? dataSP(iso) : null;
  }

  // `reservado` é o que ainda está a caminho: não entra no lançamento manual.
  function remessaManual(p, dataEntrega, parcelas, movimentos, reservado = 0) {
    const lancado = lancadoCentavos(p.id, parcelas, movimentos);
    const anteriores = parcelas.filter((x) => x.pedido_id === p.id).length;
    return {
      chave: `manual:${dataEntrega}:${lancado}:${anteriores}`,
      dataEntrega,
      dataFaturamento: primeiroFaturamento(p),
      valorCentavos: Math.max(0, faturadoCentavos(p) - lancado - reservado),
    };
  }

  const temManual = (pedidoId, parcelas) => parcelas.some((x) => x.pedido_id === pedidoId && String(x.remessa_chave).startsWith('manual:'));
  const consideravel = (p) => String(p.tipo || '').toLowerCase() === 'off' && !p.deleted_at;

  // Data de recebimento informada errada: as parcelas são canceladas com este motivo e a entrega volta para "A caminho".
  const CORRECAO = 'RECEBIMENTO CORRIGIDO';
  const corrigidas = (movimentos) => new Set(movimentosValidos(movimentos)
    .filter((m) => m.tipo === 'cancelamento' && m.texto === CORRECAO).map((m) => m.parcela_id));
  const baseChave = (chave) => String(chave).split('#')[0];

  // Nada vira parcela aqui: o prazo só começa quando se informa o dia em que o cliente recebeu.
  function sincronizar(pedidos, parcelas, movimentos) {
    const refeitas = corrigidas(movimentos);
    const caminho = [];
    const conferir = [];
    for (const p of pedidos.filter(consideravel)) {
      const manual = temManual(p.id, parcelas);
      const r = manual ? { ok: false, motivo: 'saldo_novo' } : remessas(p);
      let aCaminho = 0;
      for (const rem of r.ok ? r.remessas : []) {
        const anteriores = parcelas.filter((x) => x.pedido_id === p.id && baseChave(x.remessa_chave) === rem.chave);
        if (!anteriores.every((x) => refeitas.has(x.id))) continue;
        // Parcelas ativas mais o que está a caminho nunca passam do faturado (ex.: reverter e refaturar).
        if (rem.valorCentavos > faturadoCentavos(p) - lancadoCentavos(p.id, parcelas, movimentos) - aCaminho + 1) continue;
        const versoes = new Set(anteriores.map((x) => x.remessa_chave)).size;
        caminho.push({
          pedido: p,
          chave: versoes ? `${rem.chave}#${versoes + 1}` : rem.chave,
          dataFaturamento: rem.dataEntrega,
          valorCentavos: rem.valorCentavos,
        });
        aCaminho += rem.valorCentavos;
      }
      // Todo valor faturado que não está em parcela ativa nem a caminho aparece em "Conferir".
      const falta = faturadoCentavos(p) - lancadoCentavos(p.id, parcelas, movimentos) - aCaminho;
      if (falta > 1) conferir.push({ pedido: p, motivo: r.ok ? 'saldo_novo' : r.motivo, valorCentavos: falta });
    }
    return { caminho, conferir };
  }

  const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && somarDias(d, 0) === d;

  function receberEntrega(entrega, data, hoje) {
    if (!dataValida(data)) return { ok: false, erro: 'sem_data' };
    if (data < entrega.dataFaturamento) return { ok: false, erro: 'antes_do_faturamento' };
    if (data > hoje) return { ok: false, erro: 'futura' };
    return { ok: true, parcelas: parcelar(entrega.pedido, { chave: entrega.chave, dataEntrega: data, dataFaturamento: entrega.dataFaturamento, valorCentavos: entrega.valorCentavos }) };
  }

  const DINHEIRO = ['pagamento', 'juros', 'desconto', 'perda'];

  function corrigirRecebimento(parcelasDaEntrega, movimentos) {
    const fora = canceladas(movimentos);
    const refeitas = corrigidas(movimentos);
    if (parcelasDaEntrega.some((x) => fora.has(x.id) && !refeitas.has(x.id))) return { ok: false, motivo: 'parcela_cancelada', parcelaIds: [] };
    const ativas = parcelasDaEntrega.filter((x) => !fora.has(x.id));
    const ids = new Set(ativas.map((x) => x.id));
    const temDinheiro = movimentosValidos(movimentos).some((m) => ids.has(m.parcela_id) && DINHEIRO.includes(m.tipo));
    if (temDinheiro || !ativas.length) return { ok: false, parcelaIds: [] };
    return { ok: true, parcelaIds: [...ids] };
  }

  const diferencaDias = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

  function situacao(parcela, movimentos, hoje) {
    const validos = movimentosValidos(movimentos.filter((m) => m.parcela_id === parcela.id));
    const soma = (tipo) => validos.filter((m) => m.tipo === tipo).reduce((s, m) => s + cent(m.valor), 0);
    const datas = validos.filter((m) => m.tipo === 'nova_data')
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const vencimento = datas.length ? datas[datas.length - 1].novo_vencimento : parcela.vencimento_original;
    const pago = soma('pagamento');
    const perda = soma('perda');
    const cancelada = validos.some((m) => m.tipo === 'cancelamento');
    const saldo = cancelada ? 0 : cent(parcela.valor_original) + soma('juros') - soma('desconto') - pago - perda;
    const dias = diferencaDias(hoje, vencimento);
    let status = dias < 0 ? 'atrasada' : dias === 0 ? 'hoje' : 'a_vencer';
    if (saldo <= 0) status = perda > 0 ? 'perdida' : 'paga';
    if (cancelada) status = 'cancelada';
    return { saldo: Math.max(0, saldo), pago, vencimento, status, parcial: pago > 0 && saldo > 0, dias };
  }

  function resumo(linhas) {
    const r = { vencido: 0, hoje: 0, proximos7: 0, aberto: 0 };
    for (const { sit } of linhas) {
      if (sit.saldo <= 0) continue;
      r.aberto += sit.saldo;
      if (sit.dias < 0) r.vencido += sit.saldo;
      else if (sit.dias === 0) r.hoje += sit.saldo;
      else if (sit.dias <= 7) r.proximos7 += sit.saldo;
    }
    return r;
  }

  // Nada é corrigido sozinho: só aponta o que deixou de bater com o pedido.
  function alertas(pedidos, parcelas, movimentos) {
    const porId = new Map(pedidos.map((p) => [p.id, p]));
    const fora = canceladas(movimentos);
    const mantidos = new Set(movimentosValidos(movimentos)
      .filter((m) => m.tipo === 'anotacao' && String(m.texto || '').startsWith('ALERTA MANTIDO: '))
      .map((m) => `${m.parcela_id}|${m.texto.slice('ALERTA MANTIDO: '.length)}`));

    function motivoDe(x) {
      const p = porId.get(x.pedido_id);
      if (!p || p.deleted_at) return 'excluido';
      const manual = String(x.remessa_chave).startsWith('manual:');
      const r = remessas(p);
      const faturado = faturadoCentavos(p);
      const remessa = !manual && r.ok ? r.remessas.find((m) => m.chave === baseChave(x.remessa_chave)) : null;
      if (faturado <= 0 || (!manual && r.ok && !remessa)) return 'revertido';
      // Com a entrega identificada, a comparação é só dela (abaixo): o total do pedido acusaria parcelas certas.
      if (!remessa && lancadoCentavos(p.id, parcelas, movimentos) > faturado + 1) return 'valor';
      if (remessa) {
        const soma = parcelas.filter((y) => y.pedido_id === p.id && y.remessa_chave === x.remessa_chave)
          .reduce((s, y) => s + cent(y.valor_original), 0);
        if (soma !== remessa.valorCentavos) return 'valor';
      }
      const dias = diasDoPrazo(p);
      if (Number(x.qtd) !== dias.length || x.vencimento_original !== somarDias(x.data_entrega, dias[x.num - 1])) return 'prazo';
      return null;
    }

    return parcelas.filter((x) => !fora.has(x.id))
      .map((x) => ({ parcela_id: x.id, motivo: motivoDe(x) }))
      .filter((a) => a.motivo && !mantidos.has(`${a.parcela_id}|${a.motivo}`));
  }

  // Aceita 1500 · 1.500 · 1.500,50. Qualquer outra forma é recusada: nunca se adivinha um valor.
  function lerValor(texto) {
    const t = String(texto).replace(/^\s*R\$/, '').trim();
    if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) return null;
    const [inteiro, decimal = ''] = t.replace(/\./g, '').split(',');
    return Number(inteiro) * 100 + Number(decimal.padEnd(2, '0'));
  }

  const soma = (lista, f) => lista.reduce((s, x) => s + f(x), 0);
  const porVencimento = (a, b) => a.sit.vencimento.localeCompare(b.sit.vencimento)
    || String(a.parcela.data_entrega).localeCompare(String(b.parcela.data_entrega))
    || a.parcela.num - b.parcela.num
    || String(a.parcela.id).localeCompare(String(b.parcela.id));

  // Pagamento solto do cliente: abate sempre a parcela mais antiga primeiro.
  function distribuir(linhasDoCliente, valorCentavos) {
    const abertas = linhasDoCliente.filter((l) => l.sit.saldo > 0).sort(porVencimento);
    const saldoCentavos = soma(abertas, (l) => l.sit.saldo);
    if (!(valorCentavos > 0) || valorCentavos > saldoCentavos) return { ok: false, saldoCentavos };
    const partes = [];
    let resta = valorCentavos;
    for (const l of abertas) {
      if (resta <= 0) break;
      const parte = Math.min(resta, l.sit.saldo);
      partes.push({ ...l, parte });
      resta -= parte;
    }
    return { ok: true, partes };
  }

  function faixa(sit) {
    if (sit.status !== 'a_vencer') return sit.status;
    return sit.dias <= 7 ? 'semana' : 'depois';
  }

  // Filtro único da tela: lista, devedores e rodapés saem do mesmo resultado.
  function filtrar(linhas, { cliente, coord, sit = 'aberto', atraso, de, ate } = {}) {
    const [min, max] = atraso ? atraso.split('-').map(Number) : [0, 0];
    return linhas.filter((l) => (!cliente || l.parcela.cliente_nome === cliente)
      && (!coord || l.parcela.coordenador === coord)
      && (sit === 'todas' || (sit === 'aberto' ? l.sit.saldo > 0 : faixa(l.sit) === sit))
      && (!max || (l.sit.saldo > 0 && -l.sit.dias >= min && -l.sit.dias <= max))
      && (!de || l.sit.vencimento >= de)
      && (!ate || l.sit.vencimento <= ate))
      .sort((a, b) => (a.sit.saldo > 0 ? 0 : 1) - (b.sit.saldo > 0 ? 0 : 1) || porVencimento(a, b));
  }

  function pagamentos(linhas, movimentos) {
    const ids = new Set(linhas.map((l) => l.parcela.id));
    return movimentosValidos(movimentos).filter((m) => m.tipo === 'pagamento' && ids.has(m.parcela_id));
  }

  const recebidoNoMes = (linhas, movimentos, mes) => soma(pagamentos(linhas, movimentos).filter((m) => m.data.slice(0, 7) === mes), (m) => cent(m.valor));

  function devedores(filtradas, todas, movimentos) {
    return [...new Set(filtradas.map((l) => l.parcela.cliente_nome))].map((cliente) => {
      const doFiltro = filtradas.filter((l) => l.parcela.cliente_nome === cliente);
      const abertas = doFiltro.filter((l) => l.sit.saldo > 0).sort(porVencimento);
      const vencidas = abertas.filter((l) => l.sit.dias < 0);
      const pagos = pagamentos(todas.filter((l) => l.parcela.cliente_nome === cliente), movimentos);
      const data = pagos.map((m) => m.data).sort().pop();
      return {
        cliente,
        coordenadores: [...new Set(doFiltro.map((l) => l.parcela.coordenador).filter(Boolean))],
        saldo: soma(abertas, (l) => l.sit.saldo),
        vencido: soma(vencidas, (l) => l.sit.saldo),
        atraso: Math.max(0, ...vencidas.map((l) => -l.sit.dias)),
        proximo: abertas.find((l) => l.sit.dias >= 0) || null,
        ultimo: data ? { data, valor: soma(pagos.filter((m) => m.data === data), (m) => cent(m.valor)) } : null,
      };
    }).sort((a, b) => b.vencido - a.vencido || b.saldo - a.saldo || a.cliente.localeCompare(b.cliente, 'pt-BR'));
  }

  // Acumulado do cliente, sem recorte de período. vendido + juros - desconto - perda - pago = saldo.
  function carteira(cliente, linhas, movimentos) {
    const ativas = linhas.filter((l) => l.parcela.cliente_nome === cliente && l.sit.status !== 'cancelada');
    const ids = new Set(ativas.map((l) => l.parcela.id));
    const validos = movimentosValidos(movimentos).filter((m) => ids.has(m.parcela_id));
    const total = (tipo) => soma(validos.filter((m) => m.tipo === tipo), (m) => cent(m.valor));
    const abertas = ativas.filter((l) => l.sit.saldo > 0);
    return {
      vendido: soma(ativas, (l) => cent(l.parcela.valor_original)),
      juros: total('juros'),
      desconto: total('desconto'),
      perda: total('perda'),
      pago: total('pagamento'),
      saldo: soma(abertas, (l) => l.sit.saldo),
      vencido: soma(abertas.filter((l) => l.sit.dias < 0), (l) => l.sit.saldo),
      abertas: abertas.length,
    };
  }

  // Conta corrente do cliente: tudo que aconteceu, em ordem, com o saldo devedor depois de cada linha.
  function historico(cliente, parcelas, movimentos) {
    const minhas = parcelas.filter((x) => x.cliente_nome === cliente);
    const porId = new Map(minhas.map((x) => [x.id, x]));
    const refeitas = corrigidas(movimentos);
    const validos = new Set(movimentosValidos(movimentos).map((m) => m.id));
    const eventos = [];
    const jaCanceladas = new Set();

    const entregas = new Map();
    for (const x of minhas) {
      const chave = `${x.pedido_id}|${x.remessa_chave}`;
      entregas.set(chave, [...(entregas.get(chave) || []), x]);
    }
    for (const grupo of entregas.values()) {
      const x = grupo[0];
      const valendo = grupo.filter((y) => !refeitas.has(y.id));
      const valor = soma(grupo, (y) => cent(y.valor_original));
      if (!valendo.length) {
        eventos.push({ tipo: 'corrigido', data: x.data_entrega, ordem: 1, parcela: x, valor, anulado: true });
        continue;
      }
      if (x.data_faturamento) eventos.push({ tipo: 'faturado', data: x.data_faturamento, ordem: 0, parcela: x, valor });
      const deb = soma(valendo, (y) => cent(y.valor_original));
      eventos.push({ tipo: 'recebido', data: x.data_entrega, ordem: 1, parcela: x, valor: deb, deb });
    }

    for (const m of movimentos) {
      const x = porId.get(m.parcela_id);
      if (!x && !(m.parcela_id == null && m.cliente_nome === cliente)) continue;
      // O cancelamento de uma correção de data já está contado na linha "corrigido".
      if (m.tipo === 'cancelamento' && m.texto === CORRECAO) continue;
      const vale = validos.has(m.id);
      const e = { tipo: m.tipo, data: m.data, ordem: 2, parcela: x || null, mov: m, valor: cent(m.valor), anulado: !vale && m.tipo !== 'estorno' };
      if (vale && x && !refeitas.has(x.id)) {
        if (m.tipo === 'juros') e.deb = e.valor;
        if (['pagamento', 'desconto', 'perda'].includes(m.tipo)) e.cred = e.valor;
        if (m.tipo === 'cancelamento' && !jaCanceladas.has(x.id)) {
          jaCanceladas.add(x.id);
          const doX = movimentosValidos(movimentos.filter((y) => y.parcela_id === x.id));
          const t = (tipo) => soma(doX.filter((y) => y.tipo === tipo), (y) => cent(y.valor));
          e.cred = cent(x.valor_original) + t('juros') - t('desconto') - t('pagamento') - t('perda');
          e.valor = e.cred;
        }
      }
      eventos.push(e);
    }

    let saldo = 0;
    return eventos
      .sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem
        || String(a.mov?.created_at || '').localeCompare(String(b.mov?.created_at || '')))
      .map((e) => {
        saldo += (e.deb || 0) - (e.cred || 0);
        return { deb: 0, cred: 0, anulado: false, ...e, saldo };
      });
  }

  function periodo(eventos, de, ate) {
    const antes = de ? eventos.filter((e) => e.data < de) : [];
    return {
      anterior: de ? (antes.length ? antes[antes.length - 1].saldo : 0) : null,
      linhas: eventos.filter((e) => (!de || e.data >= de) && (!ate || e.data <= ate)),
    };
  }

  const ultimaDataDeDinheiro = (parcela, movimentos) => movimentosValidos(movimentos.filter((m) => m.parcela_id === parcela.id))
    .filter((m) => DINHEIRO.includes(m.tipo)).map((m) => m.data).sort().pop() || '';

  function podeEstornar(mov, movimentos, parcela, { pedido, parcelas } = {}) {
    if (mov.tipo === 'estorno') return { ok: false, motivo: 'Estorno não se estorna' };
    if (mov.tipo === 'cancelamento' && mov.texto === CORRECAO) return { ok: false, motivo: 'Para isso, informe de novo a data em A caminho' };
    if (mov.tipo === 'cancelamento' && pedido && !pedido.deleted_at) {
      const reativa = !canceladas(movimentos.filter((m) => m.id !== mov.id)).has(parcela.id);
      if (reativa && lancadoCentavos(parcela.pedido_id, parcelas, movimentos) + cent(parcela.valor_original) > faturadoCentavos(pedido) + 1) {
        return { ok: false, motivo: 'Esse valor já foi relançado ou não está mais faturado' };
      }
    }
    if (mov.tipo === 'juros') {
      const resto = movimentosValidos(movimentos.filter((m) => m.parcela_id === parcela.id && m.id !== mov.id));
      const t = (tipo) => soma(resto.filter((m) => m.tipo === tipo), (m) => cent(m.valor));
      if (cent(parcela.valor_original) + t('juros') - t('desconto') - t('pagamento') - t('perda') < 0) {
        return { ok: false, motivo: 'Estorne antes o pagamento que quitou esses juros' };
      }
    }
    return { ok: true };
  }

  // Gravação em lote exige as mesmas chaves em todas as linhas.
  const movimento = (m) => ({
    id: m.id, parcela_id: m.parcela_id || null, cliente_nome: m.cliente_nome || null, tipo: m.tipo,
    valor: m.valor || 0, data: m.data, novo_vencimento: m.novo_vencimento || null, texto: m.texto || null, estorna_id: m.estorna_id || null,
  });

  const CR = {
    cent, dataSP, somarDias, ehDistribuidora, faturadoCentavos, remessas, diasDoPrazo, parcelar,
    movimentosValidos, canceladas, lancadoCentavos, remessaManual, sincronizar, consideravel, situacao, resumo, alertas,
    CORRECAO, corrigidas, receberEntrega, corrigirRecebimento, lerValor, distribuir, faixa, filtrar,
    recebidoNoMes, devedores, carteira, historico, periodo, podeEstornar, movimento, ultimaDataDeDinheiro,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = CR;
  else raiz.CR = CR;
})(typeof window !== 'undefined' ? window : globalThis);
