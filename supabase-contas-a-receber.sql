-- Contas a receber dos pedidos OFF. Executar no SQL Editor do Supabase.
begin;

create table if not exists public.cr_parcelas (
  id uuid primary key default gen_random_uuid(),
  -- Sem FK para pedidos_vendas de propósito: não interfere no fluxo de vendas/faturamento.
  pedido_id uuid not null,
  remessa_chave text not null,
  num int not null,
  qtd int not null,
  cliente_nome text not null,
  coordenador text,
  data_faturamento date,
  -- Dia em que o cliente recebeu: é daqui que o prazo conta.
  data_entrega date not null,
  vencimento_original date not null,
  valor_original numeric(14,2) not null check (valor_original > 0),
  created_at timestamptz not null default now(),
  unique (pedido_id, remessa_chave, num)
);

create table if not exists public.cr_movimentos (
  id uuid primary key default gen_random_uuid(),
  -- Vazio só em anotação de cobrança do cliente (aí vale cliente_nome).
  parcela_id uuid references public.cr_parcelas(id),
  cliente_nome text,
  tipo text not null check (tipo in ('pagamento','juros','desconto','nova_data','anotacao','perda','cancelamento','estorno')),
  valor numeric(14,2) not null default 0 check (valor >= 0),
  data date not null,
  novo_vencimento date,
  texto text,
  estorna_id uuid unique references public.cr_movimentos(id),
  created_at timestamptz not null default now(),
  check (parcela_id is not null or (tipo = 'anotacao' and cliente_nome is not null))
);

create index if not exists cr_movimentos_parcela_idx on public.cr_movimentos (parcela_id);

-- RLS ligado e sem policy: só a service_role (api/) acessa.
alter table public.cr_parcelas enable row level security;
alter table public.cr_movimentos enable row level security;

commit;
