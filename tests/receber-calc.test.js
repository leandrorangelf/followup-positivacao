const test = require('node:test');
const assert = require('node:assert/strict');
const CR = require('../receber-calc');

// 1 item, 3 caixas x 50 pacotes x R$ 2,00 = R$ 300,00 (R$ 100,00 por caixa)
function ped(over = {}) {
  const item = { id: 'a', qty_caixas: 3, qty_faturada: 3, packs_por_caixa: 50, valor_pacote: 2 };
  return {
    id: 'p1', tipo: 'off', deleted_at: null, cliente_nome: 'Cliente A', coordenador: 'BR1', origem: null,
    prazo_tipo: 'avista', parcela_1_dias: null, parcela_2_dias: null, parcela_3_dias: null,
    faturado_at: '2026-11-10T15:00:00+00:00', faturamento_historico: [], pedidos_vendas_itens: [item], ...over,
  };
}
const item = (over) => ({ id: 'a', qty_caixas: 3, qty_faturada: 3, packs_por_caixa: 50, valor_pacote: 2, ...over });
const T1 = '2026-11-02T15:00:00.000Z';
const T2 = '2026-11-09T15:00:00.000Z';
// Informa que cada entrega a caminho chegou no próprio dia do faturamento.
const receberTudo = (pedidos, parcelas = []) => CR.sincronizar(pedidos, parcelas, []).caminho
  .flatMap((e) => CR.receberEntrega(e, e.dataFaturamento, '2026-12-03').parcelas);
const duasEtapas = [{ ts: T1, itens: [{ id: 'a', qty_faturada: 0 }] }, { ts: T2, itens: [{ id: 'a', qty_faturada: 1 }] }];

test('data em São Paulo: faturamento à noite conta no dia certo', () => {
  assert.equal(CR.dataSP('2026-11-30T01:00:00Z'), '2026-11-29');
  assert.equal(CR.somarDias('2026-12-20', 28), '2027-01-17');
});

test('28/35/42 divide R$ 100,00 sem perder centavo', () => {
  const p = ped({ prazo_tipo: 'parcelado', parcela_1_dias: 28, parcela_2_dias: 35, parcela_3_dias: 42 });
  const ps = CR.parcelar(p, { chave: 'k', dataEntrega: '2026-11-10', valorCentavos: 10000 });
  assert.deepEqual(ps.map((x) => x.valor_original), [33.33, 33.33, 33.34]);
  assert.deepEqual(ps.map((x) => x.vencimento_original), ['2026-12-08', '2026-12-15', '2026-12-22']);
  assert.deepEqual(ps.map((x) => [x.num, x.qtd]), [[1, 3], [2, 3], [3, 3]]);
  assert.equal(ps[0].pedido_id, 'p1');
  assert.equal(ps[0].cliente_nome, 'Cliente A');
});

test('à vista vence na data da entrega', () => {
  const ps = CR.parcelar(ped(), { chave: 'k', dataEntrega: '2026-11-10', valorCentavos: 30000 });
  assert.equal(ps.length, 1);
  assert.equal(ps[0].vencimento_original, '2026-11-10');
});

test('duas etapas de faturamento viram duas remessas 1:2', () => {
  const r = CR.remessas(ped({ faturamento_historico: duasEtapas }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.remessas, [
    { chave: T1, dataEntrega: '2026-11-02', valorCentavos: 10000 },
    { chave: T2, dataEntrega: '2026-11-09', valorCentavos: 20000 },
  ]);
});

test('sem histórico usa faturado_at; sem data nenhuma vai para conferir', () => {
  assert.equal(CR.remessas(ped()).remessas.length, 1);
  assert.deepEqual(CR.remessas(ped({ faturado_at: null })), { ok: false, motivo: 'sem_data' });
  const dist = ped({ faturado_at: null, origem: 'GB SP', pedidos_vendas_itens: [item({ qty_faturada: 0 })] });
  assert.deepEqual(CR.remessas(dist), { ok: false, motivo: 'distribuidora' });
  assert.equal(CR.faturadoCentavos(dist), 30000);
});

test('nada faturado não gera nada', () => {
  const r = CR.remessas(ped({ faturado_at: null, pedidos_vendas_itens: [item({ qty_faturada: 0 })] }));
  assert.deepEqual(r, { ok: true, remessas: [] });
});

test('faturamento anterior ao histórico não tem data confiável', () => {
  const p = ped({ faturamento_historico: [{ ts: T2, itens: [{ id: 'a', qty_faturada: 1 }] }] });
  assert.deepEqual(CR.remessas(p), { ok: false, motivo: 'sem_data' });
});

test('histórico que não bate com os itens vai para conferir só se faltar lançar', () => {
  const p = ped({ faturamento_historico: duasEtapas, pedidos_vendas_itens: [item({ id: 'novo' })] });
  assert.deepEqual(CR.remessas(p), { ok: false, motivo: 'historico_nao_bate' });
  assert.equal(CR.sincronizar([p], [], []).conferir[0].motivo, 'historico_nao_bate');
  const lancada = { id: 'x', pedido_id: 'p1', remessa_chave: T1, num: 1, valor_original: 300 };
  assert.deepEqual(CR.sincronizar([p], [lancada], []), { caminho: [], conferir: [] });
});

test('sincronizar duas vezes não duplica', () => {
  const p = ped({ faturamento_historico: duasEtapas });
  const primeira = receberTudo([p]);
  assert.equal(primeira.length, 2);
  assert.deepEqual(CR.sincronizar([p], primeira, []), { caminho: [], conferir: [] });
});

test('lançamento manual não é duplicado por faturamento novo', () => {
  const manual = { id: 'm', pedido_id: 'p1', remessa_chave: 'manual:2026-11-01:0', num: 1, valor_original: 100 };
  const r = CR.sincronizar([ped({ faturamento_historico: duasEtapas })], [manual], []);
  assert.equal(r.caminho.length, 0);
  assert.equal(r.conferir[0].motivo, 'saldo_novo');
});

test('remessa manual lança só o que falta, ignorando parcela cancelada', () => {
  const parcelas = [
    { id: 'm', pedido_id: 'p1', remessa_chave: 'manual:a', num: 1, valor_original: 100 },
    { id: 'c', pedido_id: 'p1', remessa_chave: 'manual:b', num: 1, valor_original: 50 },
  ];
  const movs = [{ id: '1', parcela_id: 'c', tipo: 'cancelamento', valor: 0 }];
  assert.deepEqual(CR.remessaManual(ped(), '2026-11-05', parcelas, movs),
    { chave: 'manual:2026-11-05:10000:2', dataEntrega: '2026-11-05', dataFaturamento: '2026-11-10', valorCentavos: 20000 });
});

test('pedido IN ou excluído é ignorado', () => {
  assert.deepEqual(CR.sincronizar([ped({ tipo: 'in' }), ped({ id: 'p2', deleted_at: T1 })], [], []), { caminho: [], conferir: [] });
});

const HOJE = '2026-12-03';
const parc = (over = {}) => ({ id: 'x', pedido_id: 'p1', remessa_chave: '2026-11-10T15:00:00+00:00', num: 1, qtd: 1,
  data_entrega: '2026-11-10', vencimento_original: '2026-11-10', valor_original: 300, ...over });
const mov = (id, tipo, over = {}) => ({ id, parcela_id: 'x', tipo, valor: 0, data: HOJE, ...over });

test('pagamento parcial deixa saldo e marca parcial', () => {
  const s = CR.situacao(parc(), [mov('1', 'pagamento', { valor: 120 })], HOJE);
  assert.deepEqual(s, { saldo: 18000, pago: 12000, vencimento: '2026-11-10', status: 'atrasada', parcial: true, dias: -23 });
});

test('três pagamentos com centavos quitam com saldo zero', () => {
  const movs = [33.33, 33.33, 33.34].map((v, i) => mov(String(i), 'pagamento', { valor: v }));
  const s = CR.situacao(parc({ valor_original: 100 }), movs, HOJE);
  assert.equal(s.saldo, 0);
  assert.equal(s.status, 'paga');
});

test('estorno devolve o saldo', () => {
  const s = CR.situacao(parc(), [mov('1', 'pagamento', { valor: 300 }), mov('2', 'estorno', { estorna_id: '1' })], HOJE);
  assert.equal(s.saldo, 30000);
  assert.equal(s.pago, 0);
});

test('nova data muda o vencimento; estornada, volta', () => {
  const nova = mov('1', 'nova_data', { novo_vencimento: '2026-12-10' });
  const s = CR.situacao(parc(), [nova], HOJE);
  assert.equal(s.status, 'a_vencer');
  assert.equal(s.dias, 7);
  assert.equal(CR.situacao(parc(), [nova, mov('2', 'estorno', { estorna_id: '1' })], HOJE).status, 'atrasada');
  assert.equal(CR.situacao(parc({ vencimento_original: HOJE }), [], HOJE).status, 'hoje');
});

test('juros, desconto, perda e cancelamento', () => {
  assert.equal(CR.situacao(parc(), [mov('1', 'juros', { valor: 10 }), mov('2', 'desconto', { valor: 5 })], HOJE).saldo, 30500);
  assert.equal(CR.situacao(parc(), [mov('1', 'perda', { valor: 300 })], HOJE).status, 'perdida');
  const c = CR.situacao(parc(), [mov('1', 'cancelamento')], HOJE);
  assert.deepEqual([c.status, c.saldo], ['cancelada', 0]);
});

test('resumo separa vencido, hoje, próximos 7 dias e total em aberto', () => {
  const linhas = [-1, 0, 7, 8].map((dias) => ({ sit: { dias, saldo: 100, status: dias < 0 ? 'atrasada' : dias === 0 ? 'hoje' : 'a_vencer' } }));
  linhas.push({ sit: { dias: -5, saldo: 0, status: 'paga' } });
  assert.deepEqual(CR.resumo(linhas), { vencido: 100, hoje: 100, proximos7: 100, aberto: 400 });
});

test('alerta de pedido excluído ou sumido', () => {
  assert.deepEqual(CR.alertas([ped({ deleted_at: T1 })], [parc()], []), [{ parcela_id: 'x', motivo: 'excluido' }]);
  assert.deepEqual(CR.alertas([], [parc()], []), [{ parcela_id: 'x', motivo: 'excluido' }]);
});

test('alerta de faturamento revertido', () => {
  const p = ped({ faturado_at: null, pedidos_vendas_itens: [item({ qty_faturada: 0 })] });
  assert.deepEqual(CR.alertas([p], [parc()], []), [{ parcela_id: 'x', motivo: 'revertido' }]);
});

test('alerta de valor e de prazo alterados', () => {
  assert.deepEqual(CR.alertas([ped()], [parc()], []), []);
  assert.deepEqual(CR.alertas([ped({ pedidos_vendas_itens: [item({ valor_pacote: 3 })] })], [parc()], []), [{ parcela_id: 'x', motivo: 'valor' }]);
  const novoPrazo = ped({ prazo_tipo: 'parcelado', parcela_1_dias: 28 });
  assert.deepEqual(CR.alertas([novoPrazo], [parc()], []), [{ parcela_id: 'x', motivo: 'prazo' }]);
});

test('alerta mantido ou parcela cancelada não reaparece', () => {
  const p = ped({ deleted_at: T1 });
  assert.deepEqual(CR.alertas([p], [parc()], [mov('1', 'anotacao', { texto: 'ALERTA MANTIDO: excluido' })]), []);
  assert.deepEqual(CR.alertas([p], [parc()], [mov('1', 'cancelamento')]), []);
});

test('valor de parcela cancelada volta para conferir em vez de sumir', () => {
  const [gerada] = receberTudo([ped()]);
  const r = CR.sincronizar([ped()], [{ ...gerada, id: 'x' }], [mov('1', 'cancelamento')]);
  assert.equal(r.caminho.length, 0);
  assert.equal(r.conferir[0].motivo, 'saldo_novo');
});

test('relançar após cancelar não repete a chave anterior', () => {
  const a = CR.remessaManual(ped(), '2026-11-05', [], []);
  const cancelada = { id: 'x', pedido_id: 'p1', remessa_chave: a.chave, num: 1, valor_original: 300 };
  const b = CR.remessaManual(ped(), '2026-11-05', [cancelada], [mov('1', 'cancelamento')]);
  assert.notEqual(a.chave, b.chave);
  assert.equal(b.valorCentavos, 30000);
});

test('reverter e refaturar alerta só a remessa revertida, não a que continua válida', () => {
  const T3 = '2026-11-16T15:00:00.000Z';
  const antes = ped({ faturamento_historico: duasEtapas });
  const parcelas = receberTudo([antes]).map((x, i) => ({ ...x, id: `y${i}` }));
  const revertido = ped({ faturamento_historico: [duasEtapas[0]], pedidos_vendas_itens: [item({ qty_faturada: 1 })] });
  assert.deepEqual(CR.alertas([revertido], parcelas, []), [{ parcela_id: 'y1', motivo: 'revertido' }]);
  const refaturado = ped({ faturamento_historico: [duasEtapas[0], { ts: T3, itens: [{ id: 'a', qty_faturada: 1 }] }] });
  const todas = [...parcelas, ...receberTudo([refaturado], parcelas).map((x) => ({ ...x, id: 'w' }))];
  assert.deepEqual(CR.alertas([refaturado], todas, []), [{ parcela_id: 'y1', motivo: 'revertido' }]);
});

test('nada vira parcela sem a data em que o cliente recebeu', () => {
  const r = CR.sincronizar([ped()], [], []);
  assert.equal(r.criar, undefined);
  assert.deepEqual(r.caminho.map((e) => [e.chave, e.dataFaturamento, e.valorCentavos]), [['2026-11-10T15:00:00+00:00', '2026-11-10', 30000]]);
  assert.deepEqual(r.conferir, []);
});

test('prazo conta do recebimento, não do faturamento', () => {
  const p = ped({ prazo_tipo: 'parcelado', parcela_1_dias: 28, parcela_2_dias: 35 });
  const [e] = CR.sincronizar([p], [], []).caminho;
  const r = CR.receberEntrega(e, '2026-11-15', HOJE);
  assert.deepEqual(r.parcelas.map((x) => [x.data_faturamento, x.data_entrega, x.vencimento_original, x.valor_original]),
    [['2026-11-10', '2026-11-15', '2026-12-13', 150], ['2026-11-10', '2026-11-15', '2026-12-20', 150]]);
  assert.deepEqual(CR.alertas([p], r.parcelas.map((x, i) => ({ ...x, id: `r${i}` })), []), []);
});

test('data de recebimento inválida é recusada', () => {
  const [e] = CR.sincronizar([ped()], [], []).caminho;
  assert.equal(CR.receberEntrega(e, '', HOJE).erro, 'sem_data');
  assert.equal(CR.receberEntrega(e, '2026-11-09', HOJE).erro, 'antes_do_faturamento');
  assert.equal(CR.receberEntrega(e, '2026-12-04', HOJE).erro, 'futura');
  assert.equal(CR.receberEntrega(e, '2026-02-31', HOJE).erro, 'sem_data');
});

test('corrigir o recebimento cancela, volta para a caminho e relança com chave nova', () => {
  const parcelas = receberTudo([ped()]).map((x) => ({ ...x, id: 'x' }));
  const c = CR.corrigirRecebimento(parcelas, []);
  assert.deepEqual(c, { ok: true, parcelaIds: ['x'] });
  const movs = [mov('1', 'cancelamento', { texto: CR.CORRECAO })];
  const r = CR.sincronizar([ped()], parcelas, movs);
  assert.deepEqual(r.caminho.map((e) => e.chave), ['2026-11-10T15:00:00+00:00#2']);
  assert.deepEqual(r.conferir, []);
  const novas = CR.receberEntrega(r.caminho[0], '2026-11-20', HOJE).parcelas.map((x) => ({ ...x, id: 'n' }));
  const depois = CR.sincronizar([ped()], [...parcelas, ...novas], movs);
  assert.deepEqual(depois, { caminho: [], conferir: [] });
  assert.deepEqual(CR.alertas([ped()], [...parcelas, ...novas], movs), []);
});

test('não corrige o recebimento com lançamento de dinheiro válido', () => {
  assert.equal(CR.corrigirRecebimento([parc()], [mov('1', 'pagamento', { valor: 1 })]).ok, false);
  assert.equal(CR.corrigirRecebimento([parc()], [mov('1', 'pagamento', { valor: 1 }), mov('2', 'estorno', { estorna_id: '1' })]).ok, true);
});

test('conferir não engole o valor que ainda está a caminho', () => {
  const p = ped({ faturamento_historico: duasEtapas });
  const [primeira] = receberTudo([p]);
  const r = CR.sincronizar([p], [{ ...primeira, id: 'x' }], [mov('1', 'cancelamento', { texto: 'pedido devolvido' })]);
  assert.deepEqual(r.caminho.map((e) => e.valorCentavos), [20000]);
  assert.deepEqual(r.conferir.map((c) => c.valorCentavos), [10000]);
});

test('valor digitado: só formatos sem ambiguidade', () => {
  assert.deepEqual(['1500', '1.500', '1.500,50', '1500,5', 'R$ 2.000.000,01', '0,10'].map(CR.lerValor), [150000, 150000, 150050, 150050, 200000001, 10]);
  for (const t of ['10.50', '1,500.00', '1.50,00', '-5', '', 'abc', '1,234', '1 5,0,0']) assert.equal(CR.lerValor(t), null, t);
});

const linha = (parcela, movs = []) => ({ parcela, sit: CR.situacao(parcela, movs, HOJE) });
const carteiraBase = () => {
  const parcelas = [
    parc({ id: 'a1', cliente_nome: 'Ana', coordenador: 'BR1', vencimento_original: '2026-11-01', valor_original: 100 }),
    parc({ id: 'a2', cliente_nome: 'Ana', coordenador: 'BR1', vencimento_original: '2026-12-08', valor_original: 200, remessa_chave: 'k2', pedido_id: 'p2' }),
    parc({ id: 'b1', cliente_nome: 'Bia', coordenador: 'BR2', vencimento_original: '2026-12-30', valor_original: 50, pedido_id: 'p3' }),
  ];
  const movs = [mov('1', 'pagamento', { parcela_id: 'a1', valor: 30, data: '2026-11-05' })];
  return { parcelas, movs, linhas: parcelas.map((p) => linha(p, movs)) };
};

test('pagamento do cliente abate a parcela mais antiga primeiro, sem sobrar centavo', () => {
  const { linhas } = carteiraBase();
  const r = CR.distribuir(linhas.filter((l) => l.parcela.cliente_nome === 'Ana').reverse(), 10050);
  assert.deepEqual(r.partes.map((x) => [x.parcela.id, x.parte]), [['a1', 7000], ['a2', 3050]]);
  assert.deepEqual(CR.distribuir(linhas.slice(0, 2), 27001), { ok: false, saldoCentavos: 27000 });
  assert.equal(CR.distribuir(linhas, 0).ok, false);
});

test('um filtro só: situação, atraso, coordenador, cliente e período', () => {
  const { linhas } = carteiraBase();
  const ids = (f) => CR.filtrar(linhas, f).map((l) => l.parcela.id);
  assert.deepEqual(ids({ sit: 'aberto' }), ['a1', 'a2', 'b1']);
  assert.deepEqual(ids({ sit: 'atrasada' }), ['a1']);
  assert.deepEqual(ids({ sit: 'semana' }), ['a2']);
  assert.deepEqual(ids({ sit: 'depois' }), ['b1']);
  assert.deepEqual(ids({ sit: 'todas', atraso: '31-99999' }), ['a1']);
  assert.deepEqual(ids({ sit: 'todas', atraso: '1-7' }), []);
  assert.deepEqual(ids({ sit: 'todas', coord: 'BR2' }), ['b1']);
  assert.deepEqual(ids({ sit: 'todas', cliente: 'Ana', de: '2026-12-01', ate: '2026-12-31' }), ['a2']);
});

test('devedores somam exatamente as parcelas filtradas', () => {
  const { linhas, movs } = carteiraBase();
  const d = CR.devedores(CR.filtrar(linhas, { sit: 'aberto' }), linhas, movs);
  assert.deepEqual(d.map((c) => [c.cliente, c.saldo, c.vencido, c.atraso]), [['Ana', 27000, 7000, 32], ['Bia', 5000, 0, 0]]);
  assert.equal(d[0].proximo.parcela.id, 'a2');
  assert.deepEqual(d[0].ultimo, { data: '2026-11-05', valor: 3000 });
  assert.equal(d[1].ultimo, null);
});

test('carteira e histórico do cliente fecham no mesmo saldo', () => {
  const { parcelas, movs } = carteiraBase();
  const mais = [...movs,
    mov('2', 'juros', { parcela_id: 'a1', valor: 10 }),
    mov('3', 'desconto', { parcela_id: 'a2', valor: 5 }),
    mov('4', 'pagamento', { parcela_id: 'a2', valor: 50 }),
    mov('5', 'estorno', { parcela_id: 'a2', estorna_id: '4' }),
    mov('6', 'anotacao', { parcela_id: null, cliente_nome: 'Ana', texto: 'liguei' })];
  const todas = parcelas.map((p) => linha(p, mais));
  const c = CR.carteira('Ana', todas, mais);
  assert.deepEqual([c.vendido, c.juros, c.desconto, c.perda, c.pago, c.saldo, c.vencido], [30000, 1000, 500, 0, 3000, 27500, 8000]);
  assert.equal(c.vendido + c.juros - c.desconto - c.perda - c.pago, c.saldo);
  const h = CR.historico('Ana', parcelas, mais);
  assert.equal(h[h.length - 1].saldo, c.saldo);
  assert.equal(h.filter((e) => e.tipo === 'anotacao').length, 1);
  assert.equal(h.find((e) => e.mov && e.mov.id === '4').anulado, true);
  assert.equal(CR.historico('Bia', parcelas, mais).some((e) => e.tipo === 'anotacao'), false);
});

test('histórico: cancelamento zera e recebimento corrigido não conta duas vezes', () => {
  const parcelas = [parc({ cliente_nome: 'Ana' }), parc({ id: 'n', cliente_nome: 'Ana', remessa_chave: 'k#2', data_entrega: '2026-11-20' })];
  const movs = [mov('1', 'cancelamento', { texto: CR.CORRECAO })];
  const h = CR.historico('Ana', parcelas, movs);
  assert.equal(h[h.length - 1].saldo, 30000);
  assert.equal(Math.max(...h.map((e) => e.saldo)), 30000);
  assert.equal(h.filter((e) => e.tipo === 'corrigido').length, 1);
  const canc = CR.historico('Ana', [parcelas[1]], [mov('2', 'cancelamento', { parcela_id: 'n', texto: 'devolveu' })]);
  assert.equal(canc[canc.length - 1].saldo, 0);
});

test('período do histórico traz o saldo anterior', () => {
  const { parcelas, movs } = carteiraBase();
  const h = CR.historico('Ana', parcelas, movs);
  const r = CR.periodo(h, '2026-11-11', '');
  assert.equal(r.anterior, 27000);
  assert.equal(r.linhas.every((e) => e.data >= '2026-11-11'), true);
  assert.equal(CR.periodo(h, '', '').anterior, null);
});

test('estorno que deixaria saldo negativo e correção de recebimento são recusados', () => {
  const juros = mov('1', 'juros', { valor: 10 });
  const movs = [juros, mov('2', 'pagamento', { valor: 310 })];
  assert.equal(CR.podeEstornar(juros, movs, parc()).ok, false);
  assert.equal(CR.podeEstornar(movs[1], movs, parc()).ok, true);
  const corr = mov('3', 'cancelamento', { texto: CR.CORRECAO });
  assert.equal(CR.podeEstornar(corr, [corr], parc()).ok, false);
});

test('todo movimento sai com as mesmas chaves, para gravar em lote', () => {
  const a = CR.movimento({ id: '1', tipo: 'pagamento', parcela_id: 'x', valor: 1, data: HOJE });
  const b = CR.movimento({ id: '2', tipo: 'anotacao', cliente_nome: 'Ana', texto: 't', data: HOJE });
  assert.deepEqual(Object.keys(a), Object.keys(b));
  assert.equal(b.parcela_id, null);
});

test('reverter, manter o alerta e refaturar não cobra o cliente duas vezes', () => {
  const T3 = '2026-11-16T15:00:00.000Z';
  const um = (ts) => ped({ faturamento_historico: [{ ts, itens: [{ id: 'a', qty_faturada: 0 }] }] });
  const parcelas = receberTudo([um(T1)]).map((x) => ({ ...x, id: 'x' }));
  const r = CR.sincronizar([um(T3)], parcelas, [mov('1', 'anotacao', { texto: 'ALERTA MANTIDO: revertido' })]);
  assert.deepEqual(r, { caminho: [], conferir: [] });
  const cancelada = CR.sincronizar([um(T3)], parcelas, [mov('2', 'cancelamento')]);
  assert.deepEqual(cancelada.caminho.map((e) => e.valorCentavos), [30000]);
});

test('cancelamento repetido abate o histórico uma vez só', () => {
  const parcelas = [parc({ cliente_nome: 'Ana' }), parc({ id: 'y', cliente_nome: 'Ana', pedido_id: 'p2' })];
  const h = CR.historico('Ana', parcelas, [mov('1', 'cancelamento'), mov('2', 'cancelamento')]);
  assert.equal(h[h.length - 1].saldo, 30000);
});

test('não estorna cancelamento cujo valor já foi relançado', () => {
  const canc = mov('1', 'cancelamento', { texto: 'devolveu' });
  const original = parc();
  const relancada = parc({ id: 'm', remessa_chave: 'manual:a' });
  assert.equal(CR.podeEstornar(canc, [canc], original, { pedido: ped(), parcelas: [original, relancada] }).ok, false);
  assert.equal(CR.podeEstornar(canc, [canc], original, { pedido: ped(), parcelas: [original] }).ok, true);
});

test('não corrige o recebimento de entrega com parcela cancelada de propósito', () => {
  const entrega = [parc(), parc({ id: 'y', num: 2 })];
  const r = CR.corrigirRecebimento(entrega, [mov('1', 'cancelamento', { texto: 'devolveu' })]);
  assert.deepEqual(r, { ok: false, motivo: 'parcela_cancelada', parcelaIds: [] });
});

test('cancelamento não pode ter data anterior a juros ou desconto já lançados', () => {
  const movs = [mov('1', 'juros', { valor: 10, data: '2026-12-01' })];
  assert.equal(CR.ultimaDataDeDinheiro(parc(), movs), '2026-12-01');
  assert.equal(CR.ultimaDataDeDinheiro(parc(), [...movs, mov('2', 'estorno', { estorna_id: '1' })]), '');
});

test('lançamento em Conferir não aceita data antes do primeiro faturamento', () => {
  const p = ped({ faturado_at: T2, faturamento_historico: duasEtapas, pedidos_vendas_itens: [item({ id: 'novo' })] });
  const m = CR.remessaManual(p, '2026-10-01', [], []);
  assert.equal(m.dataFaturamento, '2026-11-02');
  assert.equal(CR.receberEntrega({ pedido: p, ...m }, '2026-10-01', HOJE).erro, 'antes_do_faturamento');
});
