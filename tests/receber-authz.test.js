const test = require('node:test');
const assert = require('node:assert/strict');
const { GENERIC_TABLES } = require('../api/_lib/authz');

for (const tabela of ['cr_parcelas', 'cr_movimentos']) {
  test(`${tabela} só permite GET e POST para o admin`, () => {
    const regras = GENERIC_TABLES[tabela];
    assert.ok(regras, 'tabela não liberada');
    assert.deepEqual(Object.keys(regras).sort(), ['GET', 'POST']);
    for (const metodo of ['GET', 'POST']) {
      assert.equal(regras[metodo]({ user: 'admin' }), true);
      for (const user of ['vagner', 'fabiano', 'diretoria', 'BR1', 'BR2']) {
        assert.equal(regras[metodo]({ user, isAdmin: user === 'vagner' }), false, `${metodo} ${user}`);
      }
    }
  });
}
