-- Pedidos lançados como Diretoria passam a compor a carteira do estado.
begin;

create or replace function public.br_por_uf(uf text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when upper(btrim(uf)) in ('ES','MG','RJ','SP','PR','SC','RS') then 'BR1'
    when upper(btrim(uf)) in ('AC','AL','AM','AP','BA','CE','DF','GO','MA','MS',
      'MT','PA','PB','PE','PI','RN','RO','RR','SE','TO') then 'BR2'
    else null end
$$;

create or replace function public.pedido_diretoria_br_por_uf() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare estado text; carteira text;
begin
  if new.coordenador = 'Diretoria' then
    estado := nullif(upper(btrim(new.cliente_uf)), '');
    if public.br_por_uf(estado) is null and new.cliente_id is not null then
      select upper(btrim(c.uf)) into estado from public.clientes c where c.id = new.cliente_id;
    end if;
    carteira := public.br_por_uf(estado);
    if carteira is null then
      raise exception 'Informe uma UF válida para atribuir o pedido da Diretoria ao BR1 ou BR2'
        using errcode = '23514';
    end if;
    new.coordenador := carteira;
    new.cliente_uf := estado;
  end if;
  return new;
end $$;

lock table public.pedidos_vendas in share row exclusive mode;
insert into public.responsaveis_br_backup(tabela,registro_id,registro)
select 'pedidos_diretoria_uf',id::text,to_jsonb(p)
from public.pedidos_vendas p where coordenador='Diretoria'
on conflict do nothing;

create temp table diretoria_br_conferencia on commit drop as
select (select count(*) from public.pedidos_vendas) pedidos,
       (select md5(string_agg(to_jsonb(i)::text,'|' order by id)) from public.pedidos_vendas_itens i) itens;

-- UF confirmada pelo usuário para o pedido excluído de julho/2026.
update public.pedidos_vendas set cliente_uf='SP'
where cliente_nome='Tabone' and ano=2026 and mes=6
  and cliente_id is null and cliente_uf is null and deleted_at is not null
  and coordenador='Diretoria';

drop trigger if exists trg_pedido_diretoria_br_por_uf on public.pedidos_vendas;
create trigger trg_pedido_diretoria_br_por_uf
before insert or update on public.pedidos_vendas
for each row execute function public.pedido_diretoria_br_por_uf();

-- A mesma regra do trigger redistribui o histórico, inclusive pedidos excluídos.
update public.pedidos_vendas set coordenador='Diretoria' where coordenador='Diretoria';

do $$
declare antes record;
begin
  select * into antes from diretoria_br_conferencia;
  if antes.pedidos <> (select count(*) from public.pedidos_vendas)
     or antes.itens is distinct from (select md5(string_agg(to_jsonb(i)::text,'|' order by id)) from public.pedidos_vendas_itens i)
     or exists(select 1 from public.pedidos_vendas where coordenador='Diretoria')
  then raise exception 'Conferência dos pedidos da Diretoria falhou'; end if;
end $$;

commit;
