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
