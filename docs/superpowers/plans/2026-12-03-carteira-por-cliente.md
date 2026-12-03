# Carteira por cliente — plano

Spec: docs/superpowers/specs/2026-12-03-contas-a-receber-off-design.md (Revisão 2). Execução nativa, sem publicar.

1. `receber-calc.js` (TDD em `tests/receber-calc.test.js`): `sincronizar` devolve `{caminho, conferir}`; `receberEntrega`, `corrigirRecebimento`, `lerValor`, `distribuir`, `faixa`, `filtrar`, `devedores`, `carteira`, `historico`, `periodo`, `podeEstornar`, `movimento`.
2. SQL: `data_faturamento`, `cliente_nome` e `parcela_id` opcional só para anotação.
3. Tela em `index.html` conforme o modelo aprovado (TDD em `tests/receber-ui.test.js`).
4. Navegador com API simulada: fluxo completo, totais, impressão.
5. Revisão final do branch por um revisor novo.
