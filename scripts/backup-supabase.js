// Backup do Supabase em JSON (uma pasta por dia, uma tabela por arquivo).
// Roda local (Agendador de Tarefas), NUNCA no GitHub: o repositório é público.
// Uso: node scripts/backup-supabase.js
// Config (env ou arquivo .env.backup na raiz do projeto, que está no .gitignore):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//   BACKUP_DIR  (padrão: ~/OneDrive/Documentos/Backups-Supabase — fora do repo, sincroniza na nuvem)
//   BACKUP_DIAS (padrão 30: backups mais antigos são apagados)
// Não cobre os arquivos do Storage (anexos GNRE), só as tabelas.
const fs = require('fs');
const os = require('os');
const path = require('path');

const envFile = path.join(__dirname, '..', '.env.backup');
if (fs.existsSync(envFile)) {
  for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const BASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!BASE || !KEY) { console.error('Faltam SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (veja .env.backup).'); process.exit(1); }
const DIR = process.env.BACKUP_DIR || path.join(os.homedir(), 'OneDrive', 'Documentos', 'Backups-Supabase');
const MANTER = Number(process.env.BACKUP_DIAS || 30);
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY };
const PAGINA = 1000;

async function get(p, extra = {}) {
  const r = await fetch(BASE + p, { headers: { ...H, ...extra } });
  if (!r.ok) throw new Error(`${p} -> HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r;
}

async function tabelas() {
  const spec = await (await get('/rest/v1/', { Accept: 'application/openapi+json' })).json();
  return Object.entries(spec.definitions || {}).map(([nome, def]) => {
    const cols = Object.keys(def.properties || {});
    const pk = cols.find((c) => /Primary Key/i.test(def.properties[c].description || ''));
    return { nome, ordem: pk || cols[0] };
  });
}

async function copiar(t) {
  const linhas = [];
  let total = null;
  for (let off = 0; ; off += PAGINA) {
    const r = await get(`/rest/v1/${t.nome}?select=*&order=${t.ordem}&limit=${PAGINA}&offset=${off}`, { Prefer: 'count=exact' });
    if (total === null) total = Number((r.headers.get('content-range') || '').split('/')[1]);
    const pag = await r.json();
    linhas.push(...pag);
    if (pag.length < PAGINA) break;
  }
  if (Number.isFinite(total) && linhas.length !== total) throw new Error(`${t.nome}: veio ${linhas.length} de ${total} linhas`);
  return linhas;
}

(async () => {
  const hoje = new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD local
  const final = path.join(DIR, hoje), tmp = final + '.tmp';
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const manifest = { gerado_em: new Date().toISOString(), tabelas: {} };
  for (const t of await tabelas()) {
    const linhas = await copiar(t);
    fs.writeFileSync(path.join(tmp, t.nome + '.json'), JSON.stringify(linhas));
    manifest.tabelas[t.nome] = linhas.length;
    console.log(t.nome.padEnd(28), linhas.length);
  }
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
  // só vira "AAAA-MM-DD" se TUDO deu certo — pasta parcial nunca parece backup válido
  fs.rmSync(final, { recursive: true, force: true });
  fs.renameSync(tmp, final);
  const limite = Date.now() - MANTER * 86400000;
  for (const d of fs.readdirSync(DIR)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d).getTime() < limite) fs.rmSync(path.join(DIR, d), { recursive: true, force: true });
  }
  console.log(`OK: ${Object.keys(manifest.tabelas).length} tabelas em ${final}`);
})().catch((e) => { console.error('BACKUP FALHOU:', e.message); process.exit(1); });
