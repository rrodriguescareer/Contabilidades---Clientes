/* Prepara a base de dados e aplica as migrações que faltam.
 *
 * Corre sempre que a gestão arranca, antes da aplicação: uma publicação nunca
 * fica à frente do esquema de que precisa. Entra com o dono da base
 * (DATABASE_URL_DONO); as três aplicações entram depois com o utilizador sem
 * privilégios da DATABASE_URL, que é criado aqui com a palavra-passe que lá
 * estiver. */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PASTA = path.join(process.cwd(), 'db');

/** Aplica o que faltar. Recebe a ligação para os testes usarem a mesma. */
export async function migrar(correr, dizer = console.log, pasta = PASTA) {
  await correr('create schema if not exists migracoes');
  await correr('create table if not exists migracoes.aplicadas (nome text primary key, em timestamptz not null default now())');
  const feitas = new Set((await correr('select nome from migracoes.aplicadas')).rows.map((r) => r.nome));
  const ficheiros = ['base.sql', ...(await readdir(path.join(pasta, 'migrations'))).filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f)).sort().map((f) => `migrations/${f}`)];
  for (const f of ficheiros) {
    if (feitas.has(f)) continue;
    const sql = await readFile(path.join(pasta, f), 'utf8');
    // Cada ficheiro traz o seu begin/commit; o registo entra na mesma transação.
    const partes = sql.split(/^commit;\s*$/im);
    if (partes.length !== 2) throw new Error(`Transação mal delimitada em ${f}`);
    try { await correr(`${partes[0]}\ninsert into migracoes.aplicadas (nome) values ('${f}');\ncommit;`); }
    catch (e) { await correr('rollback').catch(() => {}); throw new Error(`${f}: ${e.message}`); }
    dizer(`Migração aplicada: ${f}`);
  }
  dizer('Base de dados em dia.');
}

/** O utilizador com que as aplicações entram: sem privilégios próprios, só
    pode vestir os três papéis. */
export async function criarUtilizador(correr, url, escapar) {
  const { username, password, pathname } = new URL(url);
  const nome = decodeURIComponent(username);
  if (!/^[a-z_][a-z0-9_]*$/.test(nome) || !password) throw new Error('DATABASE_URL precisa de utilizador e palavra-passe.');
  const existe = (await correr(`select 1 from pg_roles where rolname = '${nome}'`)).rows.length;
  await correr(`${existe ? 'alter' : 'create'} role ${nome} login noinherit nosuperuser nocreatedb nocreaterole password ${escapar(decodeURIComponent(password))}`);
  await correr(`grant anon, authenticated, service_role to ${nome}`);
  await correr(`grant connect on database "${decodeURIComponent(pathname.slice(1))}" to ${nome}`);
}

async function principal() {
  const { default: pg } = await import('pg');
  const { DATABASE_URL_DONO: dono, DATABASE_URL: url } = process.env;
  if (!dono || !url) { console.error('Faltam DATABASE_URL_DONO e DATABASE_URL.'); process.exit(1); }
  let c;
  for (let t = 1; ; t++) {
    c = new pg.Client({ connectionString: dono, connectionTimeoutMillis: 5000 });
    try { await c.connect(); break; } catch (e) {
      await c.end().catch(() => {});
      if (t >= 20) throw e;
      console.log(`Base de dados indisponível (${e.code ?? 'erro'}), tentativa ${t}…`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  try {
    // Evita que dois contentores migrem ao mesmo tempo numa publicação.
    await c.query('select pg_advisory_lock(727002)');
    await migrar((q) => c.query(q));
    await criarUtilizador((q) => c.query(q), url, (t) => c.escapeLiteral(t));
  } finally { await c.end(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await principal();
