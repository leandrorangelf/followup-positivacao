# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Existente: SPA vanilla em um único index.html (HTML, CSS e JS), sem build, servida pela Vercel. Funções em api/ (Node). Banco no Supabase.

## Users

Equipe comercial da Clean Tobacco: gestor (Leandro), gerente (Vagner), faturamento (Fabiano), diretoria (somente leitura) e coordenadores de vendas. Usam no escritório, em monitor grande, o dia todo, para consultar e lançar dados. Existe também um painel de TV sem login, para o escritório.

## Product Purpose

Acompanhar vendas, positivação de clientes, metas por coordenador, faturamento e contas a receber. Sucesso é saber em segundos como o mês está contra a meta, quais clientes estão sem venda e o que exige atenção hoje.

## Positioning

Ferramenta interna feita para o fluxo real da Clean Tobacco (fábrica e distribuidora, caixas, carteira de clientes por coordenador), não um BI genérico.

## Operating Context

Tela prioritária: Dashboard (visão do mês: meta, faturado, pendente, positivação, clientes sem venda, atenção hoje, evolução de vendas). Outras telas: A Receber, Vendas, Pedidos, Metas, Premiação, Forecast, Agenda, Relatórios, Clientes. Moeda em reais, volumes em caixas (cx). Interface em português do Brasil.

## Capabilities and Constraints

Frontend sem build: todo CSS fica em um bloco style no index.html. Não reintroduzir chave do Supabase no cliente. Não havia PRODUCT.md anterior: este arquivo foi escrito a partir do CLAUDE.md do projeto e das respostas do usuário na sessão de redesign.

## Brand Commitments

Nome: Clean Tobacco. Logo existente carregado após o login (preto com letras brancas). Nenhuma paleta ou fonte foi confirmada como obrigatória; o tema atual foi rejeitado pelo usuário (claro demais, sem contraste, "feio").

## Evidence on Hand

Dados reais só existem atrás do login; nenhum dado de produção deve ser copiado para mockups. Mockups usam números sintéticos.

## Product Principles

1. Leitura rápida: o estado do mês aparece no primeiro olhar.
2. Densidade com ordem: muitos números, hierarquia clara.
3. Cor só para estado (meta, atraso, atenção), nunca decoração.
4. Consistência entre telas: um sistema só.
