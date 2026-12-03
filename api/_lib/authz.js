const { COORD_KEYS } = require('./senhas');
const { sbJson } = require('./supabase');

// Espelha 1:1 as funções cosméticas que já existiam no client (index.html).
const isFabiano = (s) => s.user === 'fabiano';
const isVagner = (s) => s.user === 'vagner';
const isDiretoria = (s) => !!s.isDiretoria;
const isCoordenador = (s) => COORD_KEYS.includes(s.user);
const isAdminLiteral = (s) => s.user === 'admin';

// vdPodeEditar() no client = admin ou vagner. Continua controlando excluir/reverter-faturamento/origem.
const podeEditarPedidoVenda = (s) => isAdminLiteral(s) || isVagner(s);
// Editar pedido (ação "salvar" com id): admin sempre; Vagner ou coordenador só
// enquanto nada foi faturado (mesma condição que trava o botão "Editar" no client:
// faturadoCx===0). Vagner não é dono de coordenador, então pode editar qualquer um;
// coordenador só o próprio.
async function podeEditarPedidoVendaProprio(session, pedidoId) {
  if (podeEditarPedidoVenda(session)) return true;
  if (!isVagner(session) && !isCoordenador(session)) return false;
  const r = await sbJson(
    `/rest/v1/pedidos_vendas?id=eq.${encodeURIComponent(pedidoId)}&select=coordenador,pedidos_vendas_itens(qty_faturada)`,
    { method: 'GET', headers: { 'Content-Type': 'application/json' } }
  );
  if (!r.ok || !Array.isArray(r.json) || !r.json[0]) return false;
  const row = r.json[0];
  if (!isVagner(session) && row.coordenador !== session.user) return false;
  const itens = Array.isArray(row.pedidos_vendas_itens) ? row.pedidos_vendas_itens : [];
  return itens.every((i) => Number(i.qty_faturada || 0) === 0);
}
// vdPodeFaturar() = admin ou fabiano
const podeFaturar = (s) => isAdminLiteral(s) || isFabiano(s);
// vdPodeGerenciarGnre() = admin ou fabiano
const podeGerenciarGnre = (s) => isAdminLiteral(s) || isFabiano(s);
// vdPodeAnexarGnre() = qualquer um exceto diretoria e vagner
const podeAnexarGnre = (s) => !isDiretoria(s) && !isVagner(s);
// vdPodeComentarPedido() = vagner ou fabiano
const podeComentarPedido = (s) => isVagner(s) || isFabiano(s);
// forecastPodeEditar() = todos exceto diretoria, fabiano e vagner
const forecastPodeEditar = (s) => !isDiretoria(s) && !isFabiano(s) && !isVagner(s);
// pedSomenteLeitura() = fabiano ou diretoria (vagner já tem edição liberada aqui)
const pedSomenteLeitura = (s) => isFabiano(s) || isDiretoria(s);
// Quem cria um pedido novo em Vendas: admin, Vagner e os 4 coordenadores.
const podeCriarPedidoVenda = (s) => isAdminLiteral(s) || isVagner(s) || isCoordenador(s);

// Papéis que enxergam todos os coordenadores (não ficam restritos ao próprio nome)
const vePrivilegiado = (s) => isAdminLiteral(s) || isVagner(s) || isDiretoria(s) || isFabiano(s);

// podeAnexarGnre() inclui os 4 coordenadores, que NÃO são privilegiados — sem essa
// checagem, um coordenador poderia anexar/ler GNRE de um pedido de outro coordenador
// só adivinhando/enumerando o id (IDOR). Toda ação de GNRE sobre um pedido específico
// precisa confirmar que o pedido é do próprio coordenador (ou que a sessão é privilegiada).
async function pedidoPertenceASessao(session, pedidoId) {
  if (vePrivilegiado(session)) return true;
  if (!pedidoId) return false;
  const r = await sbJson(`/rest/v1/pedidos_vendas?id=eq.${encodeURIComponent(pedidoId)}&select=coordenador`, {
    method: 'GET', headers: { 'Content-Type': 'application/json' },
  });
  if (!r.ok || !Array.isArray(r.json) || !r.json[0]) return false;
  return r.json[0].coordenador === session.user;
}

// Quem pode aprovar/rejeitar uma solicitação de prazo maior: admin, Vagner ou diretoria.
const podeDecidirPrazo = (s) => isAdminLiteral(s) || isVagner(s) || isDiretoria(s);

// Bloqueia faturar/GNRE enquanto o pedido tem uma solicitação de prazo maior
// aguardando decisão do Renan (login diretoria) — evita que o Fabiano avance
// o fluxo com um prazo ainda não autorizado.
async function prazoLiberado(pedidoId) {
  if (!pedidoId) return true;
  const r = await sbJson(`/rest/v1/pedidos_vendas?id=eq.${encodeURIComponent(pedidoId)}&select=prazo_status`, {
    method: 'GET', headers: { 'Content-Type': 'application/json' },
  });
  if (!r.ok || !Array.isArray(r.json) || !r.json[0]) return true;
  return r.json[0].prazo_status !== 'pendente';
}

// Tabelas de acesso simples (uma única regra por método), servidas pelo proxy genérico
// api/db/[table].js. pedidos_vendas fica aqui só para leitura — toda escrita passa
// pelos endpoints dedicados em api/pedidos-vendas/[acao].js por ter regras por-ação.
const GENERIC_TABLES = {
  clientes: {
    GET: () => true,
    POST: isAdminLiteral,
    PATCH: isAdminLiteral,
    DELETE: isAdminLiteral,
  },
  pedidos: {
    GET: () => true,
    POST: (s) => !pedSomenteLeitura(s),
    PATCH: (s) => !pedSomenteLeitura(s),
    DELETE: (s) => !pedSomenteLeitura(s),
  },
  metas_mensais: {
    GET: () => true,
    POST: isAdminLiteral,
    PATCH: isAdminLiteral,
  },
  // Metas da campanha "Pote de Ouro": admin e Vagner ajustam, todo mundo vê
  // (coordenador só enxerga as suas — ver SCOPED_TABLES abaixo).
  campanha_metas: {
    GET: () => true,
    POST: (s) => isAdminLiteral(s) || isVagner(s),
    PATCH: (s) => isAdminLiteral(s) || isVagner(s),
    DELETE: (s) => isAdminLiteral(s) || isVagner(s),
  },
  // Config e elegibilidade (gatilho da fábrica, mediação vencida) da campanha —
  // dados globais da campanha, não por coordenador, então não entram em SCOPED_TABLES.
  campanha_config: {
    GET: () => true,
    PATCH: (s) => isAdminLiteral(s) || isVagner(s),
  },
  campanha_participantes: {
    GET: () => true,
    PATCH: (s) => isAdminLiteral(s) || isVagner(s),
  },
  // Contas a receber dos pedidos OFF: uso exclusivo do admin. Sem PATCH/DELETE de
  // propósito — o histórico só cresce; erro se corrige com um movimento de estorno.
  cr_parcelas: {
    GET: isAdminLiteral,
    POST: isAdminLiteral,
  },
  cr_movimentos: {
    GET: isAdminLiteral,
    POST: isAdminLiteral,
  },
  pedidos_vendas: {
    GET: () => true,
  },
  // Fechamento mensal do Evolutivo (meta × realizado congelados): admin e Vagner gravam; diretoria só lê.
  evolutivo_fechamentos: {
    GET: (s) => isAdminLiteral(s) || isVagner(s) || isDiretoria(s),
    POST: (s) => isAdminLiteral(s) || isVagner(s),
  },
  forecast_pedidos: {
    GET: () => true,
    POST: forecastPodeEditar,
    PATCH: forecastPodeEditar,
    DELETE: forecastPodeEditar,
  },
  forecast_pedidos_itens: {
    GET: () => true,
    POST: forecastPodeEditar,
    PATCH: forecastPodeEditar,
    DELETE: forecastPodeEditar,
  },
  // Estoque disponível por SKU na unidade ES, informado pelo Fabiano — usado só
  // pra calcular quanto falta mover no card totalizador da tela de Vendas.
  estoque_es: {
    GET: () => true,
    POST: (s) => isAdminLiteral(s) || isFabiano(s),
    PATCH: (s) => isAdminLiteral(s) || isFabiano(s),
  },
  // Agenda semanal: cada coordenador vê/edita a própria; admin, vagner e diretoria
  // veem todos (vePrivilegiado via scopeQuery), mas diretoria não escreve (só leitura,
  // mesmo padrão de pedSomenteLeitura). Fabiano não acessa esta tela (bloqueado no navTo).
  agenda_semanal: {
    GET: () => true,
    POST: (s) => !isDiretoria(s) && !isFabiano(s),
    PATCH: (s) => !isDiretoria(s) && !isFabiano(s),
    DELETE: (s) => !isDiretoria(s) && !isFabiano(s),
  },
};

// Tabelas cujas linhas pertencem a um coordenador e devem ser restritas para quem
// não é "privilegiado" (só vê/edita o próprio coordenador).
const SCOPED_TABLES = new Set(['pedidos', 'pedidos_vendas', 'forecast_pedidos', 'agenda_semanal', 'campanha_metas']);

function scopeQuery(table, session, params) {
  if (!SCOPED_TABLES.has(table) || vePrivilegiado(session)) return params;
  params.delete('coordenador');
  params.set('coordenador', `eq.${session.user}`);
  return params;
}

function enforceBodyOwnership(table, session, body) {
  if (!SCOPED_TABLES.has(table) || vePrivilegiado(session)) return body;
  const stamp = (row) => (row && typeof row === 'object' ? { ...row, coordenador: session.user } : row);
  return Array.isArray(body) ? body.map(stamp) : stamp(body);
}

const ALLOWED_PREFER = new Set([
  'return=minimal',
  'return=representation',
  'resolution=merge-duplicates,return=minimal',
  'resolution=merge-duplicates,return=representation',
]);

module.exports = {
  isFabiano,
  isVagner,
  isDiretoria,
  isCoordenador,
  isAdminLiteral,
  podeEditarPedidoVenda,
  podeEditarPedidoVendaProprio,
  podeFaturar,
  podeGerenciarGnre,
  podeAnexarGnre,
  podeComentarPedido,
  forecastPodeEditar,
  pedSomenteLeitura,
  podeCriarPedidoVenda,
  vePrivilegiado,
  pedidoPertenceASessao,
  prazoLiberado,
  podeDecidirPrazo,
  GENERIC_TABLES,
  SCOPED_TABLES,
  scopeQuery,
  enforceBodyOwnership,
  ALLOWED_PREFER,
};
