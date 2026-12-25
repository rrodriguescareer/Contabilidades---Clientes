/* Temporário: traz os dados do Supabase para a base própria, uma única vez.
 * Tudo numa transação: se uma tabela não ficar igual, nada fica gravado. */
import { createHash } from 'node:crypto';
import pg from 'pg';

export async function importar(c, pacote) {
  const id = (n) => n.split('.').map((p) => `"${p.replaceAll('"', '""')}"`).join('.');
  await c.query('begin');
  try {
    await c.query("set local timezone = 'UTC'");
    if ((await c.query("select 1 from migracoes.aplicadas where nome = 'dados-do-supabase'")).rows.length) { await c.query('rollback'); return { feito: 'já estava importado' }; }
    await c.query('set local session_replication_role = replica');
    const nossas = (await c.query("select schemaname || '.' || tablename t from pg_tables where schemaname = 'public' order by 1")).rows.map((r) => r.t);
    const delas = pacote.tabelas.map((t) => t.nome).filter((n) => n.startsWith('public.')).sort();
    if (JSON.stringify([...nossas].sort()) !== JSON.stringify(delas)) throw new Error(`Tabelas diferentes: ${JSON.stringify([nossas.filter((x) => !delas.includes(x)), delas.filter((x) => !nossas.includes(x))])}`);
    await c.query(`truncate ${pacote.tabelas.map((t) => id(t.nome)).join(', ')} cascade`);
    const resumo = {}; const diferentes = [];
    for (const t of pacote.tabelas) {
      const cols = (await c.query('select attname n, attgenerated g from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attnum', [id(t.nome)])).rows;
      const lista = cols.filter((x) => !x.g && t.colunas.includes(x.n)).map((x) => id(x.n)).join(', ');
      const falta = t.colunas.filter((n) => !cols.some((x) => x.n === n));
      if (falta.length) throw new Error(`${t.nome}: faltam as colunas ${falta}`);
      await c.query(`insert into ${id(t.nome)} (${lista}) overriding system value select ${lista} from json_populate_recordset(null::${id(t.nome)}, $1::json)`, [t.linhas]);
      const [m] = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(h, '' order by h collate "C"), '')) md5 from (select md5((select jsonb_object_agg(key, value) from jsonb_each(to_jsonb(t)) where key = any($1))::text) h from ${id(t.nome)} t) x`, [t.colunas])).rows;
      if (m.n) resumo[t.nome] = m.n;
      if (m.n !== t.n || m.md5 !== t.md5) diferentes.push(`${t.nome} (${t.n} → ${m.n})`);
    }
    if (diferentes.length) throw new Error(`Não ficaram iguais: ${diferentes.join('; ')}`);
    for (const s of pacote.sequencias) await c.query('select setval($1::regclass, $2::bigint, true)', [id(s.nome), s.valor]);
    let ficheiros = 0;
    for (const f of pacote.ficheiros) {
      const bytes = Buffer.from(f.base64, 'base64');
      if (createHash('sha256').update(bytes).digest('hex') !== f.sha256) throw new Error('Ficheiro danificado na viagem.');
      ficheiros += (await c.query('insert into storage.contents (object_id, bytes) select id, $2 from storage.objects where id = $1', [f.id, bytes])).rowCount;
    }
    const semConteudo = (await c.query('select count(*)::int n from storage.objects o where not exists (select 1 from storage.contents where object_id = o.id)')).rows[0].n;
    if (semConteudo) throw new Error(`${semConteudo} ficheiros sem conteúdo.`);
    // As chaves estrangeiras não são conferidas em modo de réplica: confere-se aqui.
    const fks = (await c.query("select conname, conrelid::regclass::text t, pg_get_constraintdef(oid) d from pg_constraint where contype = 'f' and connamespace in ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)")).rows;
    const orfaos = [];
    for (const f of fks) {
      const [, de, para, em] = f.d.match(/^FOREIGN KEY \(([^)]+)\) REFERENCES ([^(]+)\(([^)]+)\)/);
      const a = de.split(', '); const b = em.split(', ');
      const n = (await c.query(`select count(*)::int n from ${f.t} x where ${a.map((k) => `x.${k} is not null`).join(' and ')} and not exists (select 1 from ${para} y where ${a.map((k, i) => `y.${b[i]} = x.${k}`).join(' and ')})`)).rows[0].n;
      if (n) orfaos.push(`${f.t}.${f.conname}: ${n}`);
    }
    if (orfaos.length) throw new Error(`Referências perdidas: ${orfaos.join('; ')}`);
    const antigos = pacote.tabelas.filter((t) => t.linhas.includes('supabase.co')).map((t) => t.nome);
    await c.query("insert into migracoes.aplicadas (nome) values ('dados-do-supabase')");
    await c.query('commit');
    return { feito: 'importado', tabelas: pacote.tabelas.length, iguais: true, ficheiros, referencias: fks.length, sequencias: pacote.sequencias.length, enderecosAntigos: antigos, resumo };
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
}

if (process.argv[1]?.endsWith('importar.mjs')) {
  const r = await fetch(process.env.IMPORTAR_DE, { method: 'POST', headers: { 'x-senha': process.env.IMPORTAR_SENHA } });
  if (!r.ok) { console.log('Origem respondeu', r.status, (await r.text()).slice(0, 200)); process.exit(1); }
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_DONO });
  await c.connect();
  try { console.log(JSON.stringify(await importar(c, await r.json()))); }
  catch (e) { console.log('ERRO', e.message); process.exitCode = 1; }
  finally { await c.end(); }
}
