const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');
const corpo = (nome) => {
  const i = html.search(new RegExp(`(async )?function ${nome}\\(`));
  assert.ok(i >= 0, `função ${nome} não existe`);
  const f = html.indexOf('\n}', i);
  return html.slice(i, f);
};

test('tela A Receber existe, carrega o cálculo e é conhecida por show()', () => {
  assert.match(html, /id="s-receber"/);
  assert.match(html, /<script src="\/receber-calc\.js"><\/script>/);
  assert.match(corpo('show'), /'s-receber'/);
});

test('só o admin navega para A Receber e o menu nasce escondido', () => {
  assert.match(corpo('navTo'), /id==='receber'&&user!=='admin'/);
  assert.match(html, /id="side-receber"[^>]*style="display:none"/);
});

test('falha ao carregar vira erro na tela, nunca lista vazia', () => {
  assert.match(corpo('crListar'), /throw/);
  assert.match(corpo('crCarregar'), /catch[\s\S]*Não foi possível carregar/);
  assert.doesNotMatch(corpo('crListar'), /sb\(/);
});

test('sair limpa os dados de contas a receber', () => {
  assert.match(corpo('logout'), /crLimpar\(\)/);
});

test('ações, histórico, conferência e alertas existem', () => {
  for (const f of ['crAbrirAcao', 'crSalvarMovimento', 'crAbrirHistorico', 'crEstornar', 'crBaixaLote', 'crConferir', 'crResolverAlerta', 'crAbrirConferir', 'crAbrirAlertas']) corpo(f);
});

test('gravação não repete em clique duplo e usa id fixo por formulário', () => {
  assert.match(corpo('crSalvarMovimento'), /if\(crSalvando\)return/);
  assert.match(corpo('crAbrirAcao'), /crypto\.randomUUID\(\)/);
});

test('contas a receber nunca editam nem apagam registros', () => {
  const i = html.indexOf('// ── A RECEBER');
  const bloco = html.slice(i, html.indexOf('// ── PREMIAÇÃO', i));
  assert.doesNotMatch(bloco, /method:'(PATCH|DELETE)'/);
});

test('falha ao criar parcelas na conferência recarrega antes de permitir repetir', () => {
  assert.match(corpo('crConferir'), /catch\(e\)\{[^}]*await crCarregar\(\);crAbrirConferir\(\);/);
});

const bloco = () => { const i = html.indexOf('// ── A RECEBER'); return html.slice(i, html.indexOf('// ── PREMIAÇÃO', i)); };

test('tela única: filtro de cliente, visões, ficha, a caminho e histórico', () => {
  for (const id of ['cr-f-cli', 'cr-f-coord', 'cr-f-sit', 'cr-f-atraso', 'cr-f-de', 'cr-f-ate', 'cr-totais', 'cr-ficha', 'cr-visoes', 'cr-caminho', 'cr-devedores', 'cr-corpo', 'cr-historico']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

test('abrir a tela não cria parcela: só ao informar o recebimento', () => {
  assert.doesNotMatch(corpo('crCarregar'), /crGravar/);
  assert.match(corpo('crIniciarPrazo'), /CR\.receberEntrega\([\s\S]*crGravar\('cr_parcelas'/);
});

test('todo valor digitado passa pelo leitor estrito', () => {
  assert.doesNotMatch(bloco(), /vdParseValor/);
  for (const f of ['crSalvarMovimento', 'crPagarParcela', 'crPagarCliente']) assert.match(corpo(f), /CR\.lerValor\(/, f);
});

test('pagamentos e anotações repetidos reaproveitam o id', () => {
  for (const f of ['crPagarParcela', 'crPagarCliente', 'crAnotar']) assert.match(corpo(f), /crIds\(/, f);
});

test('estorno e cancelamento respeitam o histórico', () => {
  assert.match(corpo('crEstornar'), /crPodeEstornar\(/);
  assert.match(corpo('crSalvarMovimento'), /cancelamento'&&t\.pago>0/);
  assert.match(corpo('crResolverAlerta'), /\.pago>0/);
});

test('corrigir recebimento, extrato e limpeza na saída', () => {
  assert.match(corpo('crCorrigirRecebimento'), /CR\.CORRECAO/);
  assert.match(corpo('crExtrato'), /window\.print\(\)/);
  assert.match(corpo('crLimpar'), /crCliente=''/);
});

test('conferência, estorno e alerta usam as mesmas travas do cálculo', () => {
  assert.match(corpo('crConferir'), /CR\.receberEntrega\(/);
  assert.match(corpo('crPodeEstornar'), /CR\.podeEstornar\([\s\S]*pedido/);
  assert.match(corpo('crResolverAlerta'), /crIds\(/);
  assert.match(corpo('crSalvarMovimento'), /CR\.ultimaDataDeDinheiro\(/);
});
