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

  function remessaManual(p, dataEntrega, parcelas, movimentos) {
    const lancado = lancadoCentavos(p.id, parcelas, movimentos);
    const anteriores = parcelas.filter((x) => x.pedido_id === p.id).length;
    return { chave: `manual:${dataEntrega}:${lancado}:${anteriores}`, dataEntrega, valorCentavos: Math.max(0, faturadoCentavos(p) - lancado) };
  }

  const chaveParcela = (x) => `${x.pedido_id}|${x.remessa_chave}|${x.num}`;
  const temManual = (pedidoId, parcelas) => parcelas.some((x) => x.pedido_id === pedidoId && String(x.remessa_chave).startsWith('manual:'));
  const consideravel = (p) => String(p.tipo || '').toLowerCase() === 'off' && !p.deleted_at;

  function sincronizar(pedidos, parcelas, movimentos) {
    const existentes = new Set(parcelas.map(chaveParcela));
    const criar = [];
    const conferir = [];
    for (const p of pedidos.filter(consideravel)) {
      const manual = temManual(p.id, parcelas);
      const r = manual ? { ok: false, motivo: 'saldo_novo' } : remessas(p);
      const novas = r.ok
        ? r.remessas.flatMap((rem) => parcelar(p, rem)).filter((x) => !existentes.has(chaveParcela(x)))
        : [];
      criar.push(...novas);
      // Todo valor faturado sem parcela ativa (sem data, cancelada, alterada) aparece em "Conferir".
      const coberto = lancadoCentavos(p.id, parcelas, movimentos) + novas.reduce((s, x) => s + cent(x.valor_original), 0);
      if (faturadoCentavos(p) > coberto + 1) conferir.push({ pedido: p, motivo: r.ok ? 'saldo_novo' : r.motivo });
    }
    return { criar, conferir };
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
      const remessa = !manual && r.ok ? r.remessas.find((m) => m.chave === x.remessa_chave) : null;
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

  const CR = {
    cent, dataSP, somarDias, ehDistribuidora, faturadoCentavos, remessas, diasDoPrazo, parcelar,
    movimentosValidos, canceladas, lancadoCentavos, remessaManual, sincronizar, consideravel, situacao, resumo, alertas,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = CR;
  else raiz.CR = CR;
})(typeof window !== 'undefined' ? window : globalThis);
