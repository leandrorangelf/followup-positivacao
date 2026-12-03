# Contas a receber OFF — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tela "A Receber", só para o login `admin`, que gera parcelas dos pedidos OFF faturados e registra tudo o que acontece com cada uma.

**Architecture:** Cálculo puro em `receber-calc.js` (navegador e Node). Duas tabelas novas acessadas pelo proxy `api/db/[table].js`. A tela fica em `index.html` e sincroniza as parcelas ao abrir; o fluxo do Fabiano não muda.

**Tech Stack:** HTML/CSS/JS vanilla sem build, Vercel Functions, Supabase, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-03-contas-a-receber-off-design.md`

## Global Constraints
- Pedidos considerados: `tipo = off` e `deleted_at` nulo. Acesso só de `session.user === 'admin'`, bloqueado no servidor.
- `cr_parcelas` e `cr_movimentos`: RLS ligado, sem policy; só `GET` e `POST`. Nada é editado nem apagado.
- Nenhuma função nova em `api/`. Nenhuma alteração em `api/pedidos-vendas/`.
- Datas em `America/Sao_Paulo`, formato `YYYY-MM-DD`. Vencimento em fim de semana não se move. Cálculo em centavos inteiros.
- Escape de texto na tela com `vdEsc`. Textos em português com acentos.
- Todo trabalho na branch `feat/a-receber-off` (o hook faz commit e push a cada `Write`/`Edit`). Merge em `main` e SQL no banco só com OK do Leandro.
- Referência de testes: o código publicado já tem cerca de 10 testes falhando. Nenhuma falha **nova** é aceita.

## Review Focus
1. Falha de rede/API ao carregar: mostrar erro e não criar nada; nunca exibir "nada a receber". (Task 4)
2. Pedido com lançamento manual que recebe novo faturamento: não duplicar. (Task 2)
3. Faturamento à noite (`2026-11-30T01:00:00Z`) conta como 29/11. (Task 2)
4. Centavos: R$ 100,00 em 3 parcelas soma exatamente 100,00 e quita com saldo 0. (Tasks 2 e 3)
5. Clique duplo em "Receber": um só lançamento. (Task 5)

---

### Task 0: Alinhar a cópia local e abrir a branch
A cópia local está 2 commits atrás de `origin/main`; as alterações pendentes de código são iguais às já publicadas (ignorando fim de linha).

- [ ] `git stash push -u -m copia-local-br -- api index.html tests supabase-responsaveis-br.sql supabase-diretoria-br-por-uf.sql` (o stash fica guardado, não apagar)
- [ ] `git pull --ff-only` — esperado: avança até `90d7779` ou posterior
- [ ] `git switch -c feat/a-receber-off` e `git push -u origin feat/a-receber-off`
- [ ] `node --test` e anotar os nomes dos testes que já falham

### Task 1: Tabelas e autorização
**Files:** Create `supabase-contas-a-receber.sql`, `tests/receber-authz.test.js`; Modify `api/_lib/authz.js` (`GENERIC_TABLES`).

**Produces:**
- `cr_parcelas(id uuid pk default gen_random_uuid(), pedido_id uuid not null, remessa_chave text not null, num int not null, qtd int not null, cliente_nome text not null, coordenador text, data_entrega date not null, vencimento_original date not null, valor_original numeric(14,2) not null check (>0), created_at timestamptz default now(), unique(pedido_id,remessa_chave,num))` — sem FK para `pedidos_vendas`, para não interferir no fluxo existente.
- `cr_movimentos(id uuid pk, parcela_id uuid not null references cr_parcelas, tipo text not null check in ('pagamento','juros','desconto','nova_data','anotacao','perda','cancelamento','estorno'), valor numeric(14,2) not null default 0 check (>=0), data date not null, novo_vencimento date, texto text, estorna_id uuid unique references cr_movimentos, created_at timestamptz default now())`

- [ ] Teste que falha:
```js
for (const t of ['cr_parcelas','cr_movimentos']) {
  const r = GENERIC_TABLES[t];
  assert.deepEqual(Object.keys(r).sort(), ['GET','POST']);
  for (const m of ['GET','POST']) {
    assert.equal(r[m]({ user: 'admin' }), true);
    for (const u of ['vagner','fabiano','diretoria','BR1','BR2'])
      assert.equal(r[m]({ user: u, isAdmin: u === 'vagner' }), false);
  }
}
```
- [ ] `node --test tests/receber-authz.test.js` → FAIL
- [ ] Adicionar as duas entradas com `isAdminLiteral`; escrever o SQL com `enable row level security`
- [ ] Rodar → PASS

### Task 2: Cálculo das remessas e parcelas
**Files:** Create `receber-calc.js`, `tests/receber-calc.test.js`.

**Produces** (objeto `CR`; `module.exports=CR` no Node, `window.CR` no navegador):
- `cent(v): int`, `dataSP(iso): string`, `somarDias(data, n): string`
- `faturadoCentavos(pedido): int` — soma `qty_faturada × packs_por_caixa × valor_pacote`; distribuidora (`origem` diferente de vazio/`Fábrica`) sem nada em `qty_faturada` usa `qty_caixas`
- `remessas(pedido): {ok:true, remessas:[{chave, dataEntrega, valorCentavos}]} | {ok:false, motivo:'distribuidora'|'sem_data'|'historico_nao_bate'}`
- `parcelar(pedido, remessa): parcela[]` — campos de `cr_parcelas` sem `id`/`created_at`. Dias = `parcela_1..3_dias` não nulos se `prazo_tipo='parcelado'`, senão `[0]`; divisão igual, sobra na última
- `remessaManual(pedido, dataEntrega, parcelas, movimentos): remessa` — valor = faturado − soma de `valor_original` das parcelas não canceladas do pedido; chave `manual:<data>:<lançadoCentavos>`
- `sincronizar(pedidos, parcelas, movimentos): {criar: parcela[], conferir: [{pedido, motivo}]}`

Algoritmo de `remessas`:
1. Com `faturamento_historico` (h): para cada k, antes = `h[k].itens`, depois = `h[k+1].itens` ou `qty_faturada` atual. Delta por `id`. Chave = `h[k].ts`, data = `dataSP(h[k].ts)`, delta zero é ignorado.
2. `historico_nao_bate` se um id do histórico não existir nos itens atuais ou algum delta for negativo. `sem_data` se `h[0]` já tiver quantidade faturada.
3. Sem histórico e com faturamento: uma remessa com chave e data de `faturado_at`; sem `faturado_at`, `distribuidora` ou `sem_data`.
4. Nada faturado (e não distribuidora): `ok` com lista vazia.

Regras de `sincronizar`: ignora `tipo≠off` e excluídos; não repete (`pedido_id`,`remessa_chave`,`num`) existente; pedido com parcela `manual:` nunca gera automático e volta a `conferir` (`saldo_novo`) se faturado > lançado + 1 centavo; pedido com `ok:false` só vai para `conferir` se faturado > lançado + 1 centavo.

- [ ] Testes que falham, com fábrica `ped(over)` (1 item `id:'a'`, 3 caixas, 50 pacotes, qty_faturada 3):
  - `dataSP('2026-11-30T01:00:00Z') === '2026-11-29'`; `somarDias('2026-12-20',28) === '2027-01-17'`
  - 28/35/42 sobre 10000 centavos → valores `33.33, 33.33, 33.34`; vencimentos = entrega +28, +35, +42
  - à vista → 1 parcela vencendo na data da entrega
  - duas etapas no histórico (0→1, 1→3 caixas) → 2 remessas com valores na proporção 1:2 e chaves iguais aos `ts`
  - sem histórico com `faturado_at` → 1 remessa; sem os dois → `sem_data`; distribuidora sem data → `distribuidora`
  - id trocado → `historico_nao_bate`; com parcelas somando o faturado → fora de `conferir`
  - sincronizar duas vezes (devolvendo `criar` como existentes) → segunda com `criar.length === 0`
  - parcela `manual:` + novo faturamento com histórico → `criar` vazio, `conferir[0].motivo === 'saldo_novo'`
  - `tipo:'in'` e `deleted_at` preenchido → nada
- [ ] `node --test tests/receber-calc.test.js` → FAIL
- [ ] Implementar → PASS

### Task 3: Situação, resumo e alertas
**Files:** Modify `receber-calc.js`, `tests/receber-calc.test.js`.

**Produces:**
- `situacao(parcela, movimentos, hoje): {saldo, pago, vencimento, status:'atrasada'|'hoje'|'a_vencer'|'paga'|'perdida'|'cancelada', parcial:boolean, dias:int}` — valores em centavos; `dias` = vencimento − hoje. Movimentos estornados são ignorados. Saldo = original + juros − desconto − pagamento − perda; cancelamento zera. Saldo ≤ 0: `perdida` se houver perda, senão `paga`
- `resumo(linhas): {vencido, hoje, proximos7, aberto}` — `linhas` = `{parcela, sit}`; `proximos7` = `dias` de 1 a 7
- `alertas(pedidos, parcelas, movimentos): [{parcela_id, motivo:'excluido'|'revertido'|'valor'|'prazo'}]` — `excluido`: pedido ausente ou com `deleted_at`; `revertido`: remessa automática cuja chave sumiu (ou faturado zerado); `valor`: soma das parcelas não canceladas > faturado + 1 centavo, ou valor da remessa diferente da soma das suas parcelas; `prazo`: quantidade ou vencimentos originais diferentes do prazo atual. Ignora canceladas e as que têm anotação `ALERTA MANTIDO: <motivo>`

- [ ] Testes que falham: pagamento parcial (`parcial`, saldo certo); três pagamentos 33.33/33.33/33.34 → saldo 0; estorno devolve o saldo; `nova_data` muda status de `atrasada` para `a_vencer`, estornada volta; juros e desconto; perda → `perdida`; cancelamento → `cancelada`; `resumo` com dias −1, 0, 7, 8; um teste por motivo de alerta e um para alerta mantido
- [ ] Rodar → FAIL; implementar; rodar → PASS

### Task 4: Tela, carga e lista
**Files:** Modify `index.html` (script `receber-calc.js`, `s-receber`, `side-receber`, `show`, `navTo`, `renderNav`, `updateSideNav`, visibilidade junto de `side-gestao`, logout); Create `tests/receber-ui.test.js`.

**Produces:** `irReceber()`, `crCarregar()`, `crListar(tabela, query): Promise<array>` (lança erro se `!r.ok`; pagina de 1000 em 1000 — não usar `sb(...,{ret:true})`, que devolve `[]` no erro), `crRender()`, estado `crDados={pedidos,parcelas,movimentos,conferir,alertas}`.

- Pedidos: todos os OFF, inclusive excluídos, com `pedidos_vendas_itens(*)`, sem filtro de mês.
- Carga: listar tudo → `CR.sincronizar` → `POST` em lote → relistar parcelas. Conflito 409: relistar, sem repetir o POST.
- Layout do spec: 4 totais; filtros de situação (padrão "em aberto"), cliente e período; total do cliente filtrado; atrasadas primeiro, da mais antiga; botões `Conferir (n)` e `Alertas (n)`. Reaproveitar classes existentes (`page-pad`, `section-head`, `client-filter`, `vd-btn`, `modal-bg`); tabela com rolagem horizontal no celular.

- [ ] Testes que falham (leitura de `index.html`, como em `tests/push-frontend.test.js`): existe `id="s-receber"` e `s-receber` na lista de `show`; `navTo` bloqueia `receber` quando `user!=='admin'`; `side-receber` nasce com `display:none`; corpo de `crListar` contém `throw`; `crCarregar` tem `catch` que mostra erro
- [ ] Rodar → FAIL; implementar; `node --test` sem falhas novas

### Task 5: Ações, histórico, conferência e alertas
**Files:** Modify `index.html`, `tests/receber-ui.test.js`.

**Produces:** `crAbrirAcao(parcelaId, tipo)`, `crSalvarMovimento()`, `crAbrirHistorico(parcelaId)`, `crEstornar(movId)`, `crBaixaLote()`, `crConferir(pedidoId, dataEntrega)`, `crResolverAlerta(parcelaId, motivo, 'cancelar'|'manter')`.

- Receber: valor sugerido = saldo, data = hoje; recusar valor ≤ 0 ou maior que o saldo. Parse com `vdParseValor`.
- Obrigatórios: nova data (data), anotação (texto), cancelamento e perda (motivo). Perda sugere o saldo.
- Estorno: um por movimento; estorno não é estornável.
- Baixa em lote: pagamento do saldo de cada selecionada, com data = vencimento atual (editável para uma data única), com confirmação mostrando quantidade e total.
- Conferir: informar data (não futura) → `CR.remessaManual` + `CR.parcelar` → `POST`.
- Toda gravação: botão desabilitado e flag `crSalvando`; falha mostra erro e mantém o formulário.

- [ ] Testes que falham: existem as sete funções; `crSalvarMovimento` retorna cedo se `crSalvando`; nenhum `method:'PATCH'` ou `'DELETE'` em `cr_`
- [ ] Rodar → FAIL; implementar; `node --test` sem falhas novas

### Task 6: Verificação e publicação
- [ ] Abrir a tela localmente com respostas de API simuladas e conferir: gerar, receber parcial, nova data, estorno, lote, conferir, alerta, largura de celular
- [ ] Rodar `CR.sincronizar` sobre os pedidos reais (somente leitura) e informar quantas parcelas e quantos itens em "Conferir" serão criados
- [ ] **Pedir OK do Leandro**; aplicar `supabase-contas-a-receber.sql`; confirmar RLS ligado e sem policy
- [ ] **Pedir OK do Leandro**; merge em `main`; conferir o deploy e o primeiro uso
