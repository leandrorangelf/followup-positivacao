# Contas a receber dos pedidos OFF — desenho

Data: 2026-12-03 · Status: aprovado em 2026-12-03

## Intenção
Ferramenta de uso exclusivo do Leandro (login `admin`) para cobrar os pedidos OFF: depois que o Fabiano confirma a saída, saber quem deve, quanto e em que dia, e registrar tudo o que acontecer com cada parcela. As parcelas costumam ser certas, mas "tudo pode acontecer" e o controle precisa ser fiel.

## Objetivos
- Gerar sozinho as parcelas de cada entrega confirmada de pedido OFF.
- Mostrar o que está vencido, o que vence hoje e o que vem a seguir.
- Registrar pagamento total, parcial ou antecipado, juros, desconto, nova data, anotação de cobrança, perda e estorno.
- Manter histórico completo: nada é apagado ou sobrescrito.

## Fora do escopo
Pedidos IN; acesso de outros perfis; boleto, Pix ou integração bancária; envio de mensagem ao cliente; lembrete por notificação; exportação para Excel.

## Seria um fracasso se
Uma parcela sumir sem registro; outro perfil conseguir ver os dados; um saldo não puder ser explicado pelo histórico; a ferramenta atrapalhar o faturamento do Fabiano.

## Caminhos considerados
1. **Parcela paga ou em aberto, calculada na hora.** Rápido, mas sem pagamento parcial, nova data ou desconto.
2. **Contas a receber próprias, gravadas, com histórico.** Controle completo; exige tabelas novas. **Escolhido pelo Leandro.**
3. **Exportar para Excel.** Quase não mexe no sistema, mas desatualiza a cada faturamento.

## Dados
Duas tabelas novas, com RLS ligado e sem policy (só `service_role`), criadas por um arquivo SQL aplicado manualmente.

- `cr_parcelas`: `id`, `pedido_id`, `remessa_chave`, `num`, `qtd`, `cliente_nome`, `coordenador`, `data_entrega`, `vencimento_original`, `valor_original`, `created_at`. Única por (`pedido_id`, `remessa_chave`, `num`), o que impede duplicar. Não é editada depois de criada.
- `cr_movimentos`: `id`, `parcela_id`, `tipo` (`pagamento`, `juros`, `desconto`, `nova_data`, `anotacao`, `perda`, `cancelamento`, `estorno`), `valor`, `data`, `novo_vencimento`, `texto`, `estorna_id`, `created_at`. Só inclusão: um erro se corrige com estorno.

Calculados a partir disso:
- **Saldo** = valor original + juros − desconto − pagamentos − perdas (cancelamento zera).
- **Vencimento atual** = última `nova_data` não estornada, ou o original.
- **Situação:** atrasada, vence hoje, a vencer, paga, perdida ou cancelada. "Parcial" é um selo quando há pagamento e ainda há saldo.

## Geração das parcelas
Ao abrir a tela, o sistema lê os pedidos OFF não excluídos e cria o que faltar. Nada muda no fluxo do Fabiano.

- Cada confirmação dele é uma **remessa**. Em `faturamento_historico`, cada registro guarda o horário da ação e o estado anterior a ela; a quantidade da remessa é a diferença para o estado seguinte.
- Valor = caixas da remessa × pacotes por caixa × valor do pacote.
- Prazo = o do pedido (`parcela_1..3_dias`); à vista = uma parcela na data da entrega.
- Datas no fuso de São Paulo. O valor se divide igualmente; a sobra de centavos vai para a última parcela.

### Sem data confiável
Pedidos sem histórico e sem `faturado_at`, pedidos OFF de distribuidora (não passam pelo Fabiano) e pedidos editados cujo histórico não bate com os itens atuais vão para a lista **"Conferir"**. Lá o Leandro informa a data da entrega e as parcelas são criadas.

### Divergências
Se um faturamento for revertido, o pedido excluído, ou valor/prazo alterados depois de geradas as parcelas, elas ganham um **alerta**. O sistema nunca altera nem apaga sozinho: o Leandro decide cancelar (com motivo) ou manter.

## Tela "A Receber"
Item de menu visível só para `admin`.

```
A RECEBER    Vencido R$ ·  Hoje R$ ·  Próx. 7 dias R$ ·  Em aberto R$
Filtros: situação · cliente · período          [Conferir (n)] [Alertas (n)]

Vencimento  Cliente  Parcela  Valor  Pago  Saldo  Situação
                    [Receber] [Nova data] [Anotar] [Histórico]
```
- Ordem padrão: atrasadas primeiro, da mais antiga.
- Ao filtrar um cliente, aparece o total que ele deve.
- Em **Histórico** ficam todos os movimentos, com juros, desconto, perda, cancelamento e estorno.
- **Baixa em lote:** selecionar várias parcelas e marcar como pagas, para limpar os pedidos antigos já recebidos no primeiro uso.

## Segurança
As duas tabelas entram em `GENERIC_TABLES` (`api/_lib/authz.js`) liberadas apenas para `isAdminLiteral`: `GET` e `POST`, sem `PATCH` nem `DELETE`. Assim nenhuma função nova é criada na Vercel. Esconder o menu não conta como proteção; o bloqueio é no servidor.

## Restrições
- Sem build; frontend em `index.html`.
- O hook do repositório faz `git add -A`, commit e push a cada `Write`/`Edit`; por isso a implementação é feita numa branch. (Verificado em 2026-12-03: a migração BR1/BR2 já está publicada e aplicada no banco; a cópia local só estava desatualizada.)

## Testes
`node --test`: divisão em parcelas, datas, remessas parciais, reversão, saldo com estorno, geração sem duplicar e bloqueio dos perfis não `admin`.

## Decisões minhas (corrija se discordar)
- "OFF ou OUT" = pedidos com `tipo = off`.
- O prazo conta da data da confirmação do Fabiano.
- Vencimento em fim de semana ou feriado não é movido.
- Distribuidora OFF entra pela lista "Conferir".

## A cargo de quem implementar
Organização do código de cálculo, detalhes visuais (seguindo o sistema atual) e paginação das consultas.

## Revisão 2 — carteira por cliente (layout aprovado em 2026-12-03)
Onde conflitar com o texto acima, vale esta revisão.

- **Prazo conta do recebimento.** Cada remessa faturada entra em "A caminho" sem parcelas. Ao informar o dia em que o cliente recebeu (entre o faturamento e hoje), as parcelas são criadas. `cr_parcelas.data_faturamento` guarda o faturamento; `data_entrega` é o recebimento.
- **Corrigir a data de recebimento** não edita nada: cancela as parcelas da entrega (motivo `RECEBIMENTO CORRIGIDO`) e a remessa volta para "A caminho" com chave `<original>#<versão>`. Só é permitido sem pagamento, juros, desconto ou perda válidos.
- **Tela única com filtro de cliente.** Sem cliente: Devedores, Vencimentos e A caminho; filtros de coordenador, situação, atraso e período; os totais do rodapé seguem os filtros. Com cliente: só os dados dele, acumulados: totais, lançar pagamento (abate a parcela mais antiga primeiro), anotar cobrança, a caminho, parcelas, histórico com saldo devedor e saldo anterior, extrato em PDF pela impressão do navegador.
- **Anotação do cliente:** `cr_movimentos.parcela_id` passa a ser opcional para `anotacao`, que então exige `cliente_nome`.
- **Valores digitados** só são aceitos como `1500`, `1.500`, `1.500,50`; qualquer outra forma é recusada.
- Continuam: juros, desconto, perda, cancelamento, estorno, baixa em lote, Conferir e Alertas. Cancelar parcela com pagamento válido exige estornar o pagamento antes.
