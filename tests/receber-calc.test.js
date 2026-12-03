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
  assert.deepEqual(CR.sincronizar([p], [lancada], []), { criar: [], conferir: [] });
});

test('sincronizar duas vezes não duplica', () => {
  const p = ped({ faturamento_historico: duasEtapas });
  const primeira = CR.sincronizar([p], [], []);
  assert.equal(primeira.criar.length, 2);
  assert.equal(CR.sincronizar([p], primeira.criar, []).criar.length, 0);
});

test('lançamento manual não é duplicado por faturamento novo', () => {
  const manual = { id: 'm', pedido_id: 'p1', remessa_chave: 'manual:2026-11-01:0', num: 1, valor_original: 100 };
  const r = CR.sincronizar([ped({ faturamento_historico: duasEtapas })], [manual], []);
  assert.equal(r.criar.length, 0);
  assert.equal(r.conferir[0].motivo, 'saldo_novo');
});

test('remessa manual lança só o que falta, ignorando parcela cancelada', () => {
  const parcelas = [
    { id: 'm', pedido_id: 'p1', remessa_chave: 'manual:a', num: 1, valor_original: 100 },
    { id: 'c', pedido_id: 'p1', remessa_chave: 'manual:b', num: 1, valor_original: 50 },
  ];
  const movs = [{ id: '1', parcela_id: 'c', tipo: 'cancelamento', valor: 0 }];
  assert.deepEqual(CR.remessaManual(ped(), '2026-11-05', parcelas, movs),
    { chave: 'manual:2026-11-05:10000', dataEntrega: '2026-11-05', valorCentavos: 20000 });
});

test('pedido IN ou excluído é ignorado', () => {
  assert.deepEqual(CR.sincronizar([ped({ tipo: 'in' }), ped({ id: 'p2', deleted_at: T1 })], [], []), { criar: [], conferir: [] });
});
