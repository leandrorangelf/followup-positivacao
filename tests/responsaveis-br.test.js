const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { getSession, setSessionCookie } = require('../api/_lib/auth');
const { SENHAS_HASH, COORD_KEYS } = require('../api/_lib/senhas');
const html = fs.readFileSync('index.html', 'utf8');

function session(user) {
  process.env.SESSION_SECRET = 'test-br-session-secret';
  let cookie;
  setSessionCookie({ setHeader: (_, value) => { cookie = value; } }, { user, coordAtual: 'Igor Cater' });
  return getSession({ headers: { cookie } });
}

test('existing management logins restore the assigned BR without changing roles', () => {
  assert.equal(session('admin').coordAtual, 'BR1');
  assert.equal(session('vagner').cliCoordAtual, 'BR2');
  assert.deepEqual(COORD_KEYS, ['BR1', 'BR2']);
});

test('dismissed employees cannot reuse either credentials or signed sessions', () => {
  for (const user of ['Igor Cater', 'Rosana', 'Junior', 'Vitor Valle']) {
    assert.equal(SENHAS_HASH[user], undefined);
    assert.equal(session(user), null);
  }
});

test('defaults combine portfolios and use the approved December targets', () => {
  const metas = JSON.parse(html.match(/const METAS=(\{[^\n]+\});/)[1]);
  assert.equal(metas.BR1[0], 131 + 541);
  assert.equal(metas.BR1[11], 1169);
  assert.equal(metas.BR2[0], 310 + 122);
  assert.equal(metas.BR2[11], 486);
});

test('state and client reporting keeps separate client IDs and exposes missing UF', () => {
  const source = html.slice(html.indexOf('function dashApuracaoBrHTML'), html.indexOf('function dashMapColor'));
  const context = { MESES: ['Janeiro'], mesAtual: 0, anoAtual: 2026, vdEsc: String, vdFmtQtd: String,
    dashUfPedido: p => p.uf, dashMapVolumePedido: p => p.cx };
  vm.createContext(context);
  vm.runInContext(source, context);
  const result = context.dashApuracaoBrHTML([
    { coordenador: 'BR1', uf: 'MG', cliente_id: '1', cliente_nome: 'Mesmo nome', cx: 10 },
    { coordenador: 'BR1', uf: 'MG', cliente_id: '2', cliente_nome: 'Mesmo nome', cx: 20 },
    { coordenador: 'BR2', cliente_id: '3', cliente_nome: 'Outro', cx: 5 },
  ]);
  assert.match(result, /BR1 · MG · 30 cx/);
  assert.equal((result.match(/<td>Mesmo nome<\/td>/g) || []).length, 2);
  assert.match(result, /BR2 · Sem UF · 5 cx/);
});
