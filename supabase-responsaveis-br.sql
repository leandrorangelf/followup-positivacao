-- Executar no SQL Editor do Supabase antes de publicar a nova versão.
-- Transação única; mantém IDs dos clientes, UFs, pedidos e itens.
begin;

create or replace function pg_temp.responsavel_br(nome text) returns text
language sql immutable as $$
  select case nome when 'Igor Cater' then 'BR1' when 'Rosana' then 'BR1'
    when 'Junior' then 'BR2' when 'Vitor Valle' then 'BR2' else nome end
$$;

-- Snapshot completo permite conferir inclusive linhas consolidadas por chave única.
create table if not exists public.responsaveis_br_backup (
  tabela text not null, registro_id text not null, registro jsonb not null, salvo_em timestamptz default now(),
  primary key (tabela, registro_id)
);
alter table public.responsaveis_br_backup enable row level security;

do $$
declare t text;
begin
  foreach t in array array['clientes','pedidos','pedidos_vendas','metas_mensais',
    'forecast_pedidos','agenda_semanal','campanha_metas','campanha_participantes','evolutivo_fechamentos'] loop
    if to_regclass('public.' || t) is not null then
      execute format('lock table public.%I in share row exclusive mode', t);
      execute format('insert into public.responsaveis_br_backup(tabela,registro_id,registro)
        select %L,md5(to_jsonb(r)::text),to_jsonb(r) from public.%I r
        where coordenador in (''Igor Cater'',''Rosana'',''Junior'',''Vitor Valle'')
        on conflict do nothing', t, t);
    end if;
  end loop;
end $$;

create temp table br_conferencia on commit drop as
select (select count(*) from public.clientes) clientes,
       (select md5(string_agg(id::text || coalesce(nome,'') || coalesce(uf,''),'|' order by id)) from public.clientes) cadastro_uf,
       (select count(*) from public.pedidos) pedidos,
       (select count(*) from public.pedidos_vendas) vendas,
       (select count(*) from public.forecast_pedidos) forecast,
       (select coalesce(sum(meta_cx),0) from public.metas_mensais) metas,
       (select md5(string_agg(to_jsonb(i)::text,'|' order by id)) from public.pedidos_vendas_itens i) itens;

-- Consolidar metas antes de renomear evita conflitos e soma os dois responsáveis.
create temp table br_metas on commit drop as
select (jsonb_agg(to_jsonb(m) order by coordenador))[0] ||
  jsonb_build_object('coordenador',pg_temp.responsavel_br(coordenador),'meta_cx',sum(meta_cx)) registro
from public.metas_mensais m
where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2')
group by pg_temp.responsavel_br(coordenador),ano,mes;
delete from public.metas_mensais where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2');
insert into public.metas_mensais select (jsonb_populate_record(null::public.metas_mensais,registro)).* from br_metas;

-- Tabelas opcionais com chaves únicas por responsável.
do $$
begin
  if to_regclass('public.campanha_participantes') is not null then
    create temp table br_participantes on commit drop as
    select (jsonb_agg(to_jsonb(p) order by coordenador))[0] ||
      jsonb_build_object('coordenador',pg_temp.responsavel_br(coordenador),'mediacao_vencida',bool_or(mediacao_vencida)) registro
    from public.campanha_participantes p
    where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2')
    group by campanha,pg_temp.responsavel_br(coordenador);
    delete from public.campanha_participantes where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2');
    insert into public.campanha_participantes select (jsonb_populate_record(null::public.campanha_participantes,registro)).* from br_participantes;
  end if;
  -- Agendas podem ter duas atividades no mesmo dia. Preservar ambas na observação.
  if to_regclass('public.agenda_semanal') is not null and exists (select 1 from public.agenda_semanal where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle')) then
    create temp table br_agenda on commit drop as
    select (jsonb_agg(to_jsonb(a) order by coordenador))[0] ||
      jsonb_build_object('coordenador',pg_temp.responsavel_br(coordenador),
        'observacao',string_agg(concat_ws(' | ',coordenador,tipo,cidade,estado,observacao),E'\n' order by coordenador)) registro
    from public.agenda_semanal a
    where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2')
    group by pg_temp.responsavel_br(coordenador),data;
    delete from public.agenda_semanal where coordenador in ('Igor Cater','Rosana','Junior','Vitor Valle','BR1','BR2');
    insert into public.agenda_semanal select (jsonb_populate_record(null::public.agenda_semanal,registro)).* from br_agenda;
  end if;
end $$;

-- Fechamentos com o mesmo cliente em duas carteiras exigem conferência prévia.
-- Uma eventual colisão de chave aborta a transação inteira, preservando os dados.
do $$
declare t text;
begin
  foreach t in array array['clientes','pedidos','pedidos_vendas','forecast_pedidos',
    'campanha_metas','evolutivo_fechamentos'] loop
    if to_regclass('public.' || t) is not null then
      execute format('update public.%I set coordenador=pg_temp.responsavel_br(coordenador)
        where coordenador in (''Igor Cater'',''Rosana'',''Junior'',''Vitor Valle'')', t);
    end if;
  end loop;
end $$;

-- Abortar tudo se IDs, estados, volumes ou itens tiverem sido alterados.
do $$
declare antes record;
begin
  select * into antes from br_conferencia;
  if antes.clientes <> (select count(*) from public.clientes)
     or antes.cadastro_uf is distinct from (select md5(string_agg(id::text || coalesce(nome,'') || coalesce(uf,''),'|' order by id)) from public.clientes)
     or antes.pedidos <> (select count(*) from public.pedidos)
     or antes.vendas <> (select count(*) from public.pedidos_vendas)
     or antes.forecast <> (select count(*) from public.forecast_pedidos)
     or antes.metas <> (select coalesce(sum(meta_cx),0) from public.metas_mensais)
     or antes.itens is distinct from (select md5(string_agg(to_jsonb(i)::text,'|' order by id)) from public.pedidos_vendas_itens i)
  then raise exception 'Conferência BR falhou: transação cancelada';
  end if;
end $$;

-- Objetivos aprovados para dezembro/2026; demais meses mantêm a soma histórica.
insert into public.metas_mensais(coordenador,ano,mes,meta_cx,updated_at)
values ('BR1',2026,11,1169,now()),('BR2',2026,11,486,now())
on conflict (coordenador,ano,mes) do update
set meta_cx=excluded.meta_cx,updated_at=excluded.updated_at;

commit;

-- Conferência por carteira e estado: clientes distintos continuam separados.
select coordenador,uf,count(*) clientes from public.clientes
group by coordenador,uf order by coordenador,uf;
