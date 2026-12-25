import './apoio/ts.mjs';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

/* O acesso à base (lib/bd): consultas, contas, sessões, dois fatores e
   ficheiros.
   A segunda metade precisa de um PostgreSQL a sério. Dá-se o endereço do dono
   em RR_TESTE_BD (por exemplo postgres://rr:dono@localhost:5432/postgres); cria
   uma base à parte e apaga-a no fim. Sem ele, esses testes são saltados. */

process.env.INTEGRATION_ENCRYPTION_KEY = 'a1'.repeat(32);
process.env.RESEND_API_KEY = 're_teste';
const bd = await import('../lib/bd/index.ts');
const { lerColunas, lerOu } = await import('../lib/bd/consulta.ts');
const { assinar, cifrar, conferir, decifrar } = await import('../lib/bd/cifra.ts');
const { codigoDoPasso, passoDoCodigo } = await import('../lib/bd/totp.ts');
const { origemDoPedido } = await import('../lib/bd/origem.ts');

test('lib/bd é igual nas três aplicações', async (t) => {
  const raiz = fileURLToPath(new URL('../..', import.meta.url));
  const resumoDe = async (app) => {
    const pasta = join(raiz, app, 'lib/bd'); const h = createHash('sha256');
    for (const f of (await readdir(pasta)).sort()) h.update(f).update(await readFile(join(pasta, f)));
    return h.digest('hex');
  };
  for (const a of ['irs-2026', 'empresas']) {
    if (!(await access(join(raiz, a)).then(() => true, () => false))) { t.skip(`sem a pasta ${a} ao lado`); return; }
    assert.equal(await resumoDe(a), await resumoDe('gestao-clientes'), a);
  }
});
test('o texto das colunas e dos filtros é lido por inteiro, e o que não é nome é recusado', () => {
  assert.deepEqual(lerColunas('id, empresa:companies(name,nif)'), [{ tipo: 'coluna', nome: 'id' }, { tipo: 'relacao', alias: 'empresa', tabela: 'companies', colunas: [{ tipo: 'coluna', nome: 'name' }, { tipo: 'coluna', nome: 'nif' }] }]);
  assert.throws(() => lerColunas("id; drop table x"));
  assert.deepEqual(lerOu('company_id.is.null,name.ilike."%a, \\"b%"'), [{ coluna: 'company_id', op: 'is', valor: 'null' }, { coluna: 'name', op: 'ilike', valor: '%a, "b%' }]);
  assert.throws(() => lerOu('1=1'));
});
test('um bilhete só serve para o que foi passado, sem alterações e dentro do prazo', () => {
  const b = assinar('ler', { n: 'x', ate: Date.now() + 1000 });
  assert.equal(conferir('ler', b).n, 'x');
  assert.equal(conferir('enviar', b), null);
  assert.equal(conferir('ler', b.replace(/^./, 'Z')), null);
  assert.equal(conferir('ler', assinar('ler', { ate: Date.now() - 1 })), null);
  assert.equal(decifrar(cifrar('segredo', 'a'), 'a'), 'segredo');
  assert.throws(() => decifrar(cifrar('segredo', 'a'), 'b'));
});
test('os códigos de 6 algarismos seguem a RFC 6238 e servem uma só vez', () => {
  const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(codigoDoPasso(s, Math.floor(59 / 30)), '287082');
  assert.equal(codigoDoPasso(s, Math.floor(1111111109 / 30)), '081804');
  const p = Math.floor(1111111109 / 30);
  assert.equal(passoDoCodigo(s, '081804', 0, 1111111109_000), p);
  assert.equal(passoDoCodigo(s, '081804', p, 1111111109_000), null);
});
test('o endereço de quem pede não se deixa inventar', () => {
  const h = (o) => ({ get: (n) => o[n] ?? null });
  assert.equal(origemDoPedido(h({ 'x-forwarded-for': '1.1.1.1, 172.68.1.2', 'cf-connecting-ip': '85.1.2.3' })), '85.1.2.3');
  assert.equal(origemDoPedido(h({ 'x-forwarded-for': '1.1.1.1, 85.9.9.9', 'cf-connecting-ip': '7.7.7.7' })), '85.9.9.9');
});

/* ------------------------------------------------ com um PostgreSQL a sério */

const DONO = process.env.RR_TESTE_BD;
const real = { skip: DONO ? false : 'sem RR_TESTE_BD' };
const nome = `rr_teste_${process.pid}`;
let raizBd, dono, emails = [];
const pedir = globalThis.fetch;
const fala = async (sql, p) => (await dono.query(sql, p)).rows;

/** Um browser: guarda o seu cookie entre pedidos. */
function browser(ip = '10.0.0.1') {
  const b = { cookie: undefined };
  b.cliente = () => bd.clienteDaSessao({ ler: () => b.cookie, gravar: (c, s) => { b.cookie = s ? c : undefined; }, ip: () => ip });
  return b;
}
const ligacaoDoEmail = (para) => {
  const e = emails.findLast((x) => x.to[0] === para);
  const u = new URL(/https:\S+token_hash=\S+/.exec(e.text)[0]);
  return { token_hash: u.searchParams.get('token_hash'), type: u.searchParams.get('type') };
};
const IDA = { redirectTo: 'https://irs.exemplo.pt/auth/callback?next=/nova-password' };
const registar = (b, email, password) => b.cliente().auth.signUp({ email, password, options: { emailRedirectTo: 'https://irs.exemplo.pt/auth/callback', data: { terms_accepted: true, terms_version: '2026-10-28.1', privacy_version: '2026-10-28.1' } } });

before(async () => {
  if (!DONO) return;
  const { default: pg } = await import('pg');
  const { migrar, criarUtilizador } = await import('../scripts/migrar.mjs');
  raizBd = new pg.Client(DONO); await raizBd.connect();
  await raizBd.query(`create database ${nome} template template0 encoding 'UTF8'`);
  const u = new URL(DONO); u.pathname = `/${nome}`;
  dono = new pg.Client(u.href); await dono.connect();
  const pasta = fileURLToPath(new URL('../db', import.meta.url));
  await migrar((q) => dono.query(q), () => {}, pasta);
  await migrar((q) => dono.query(q), () => {}, pasta); // repetir não faz nada
  const app = new URL(u.href); app.username = `${nome}_app`; app.password = 'app-de-teste';
  await criarUtilizador((q) => dono.query(q), app.href, (t) => dono.escapeLiteral(t));
  process.env.DATABASE_URL = app.href;
  globalThis.fetch = async (url, o) => {
    if (String(url) !== 'https://api.resend.com/emails') return pedir(url, o);
    emails.push(JSON.parse(o.body)); return Response.json({ id: 'x' });
  };
});
after(async () => {
  globalThis.fetch = pedir;
  if (!DONO) return;
  await bd.pool().end(); await dono.end();
  await raizBd.query(`drop database ${nome} with (force)`);
  await raizBd.query(`drop role if exists ${nome}_app`); await raizBd.end();
});

test('o utilizador da aplicação não tem privilégios seus', real, async () => {
  const c = await bd.pool().connect();
  try {
    await assert.rejects(c.query('select * from public.profiles'), /permission denied/);
    await assert.rejects(c.query('select * from auth.users'), /permission denied/);
    await assert.rejects(c.query('create table public.x(a int)'), /permission denied/);
  } finally { c.release(); }
});

test('registo, confirmação, entrada, saída e recuperação', real, async () => {
  const b = browser('10.0.1.1');
  assert.equal((await registar(b, 'Ana@Exemplo.pt', 'primeira-palavra-1')).error, null);
  assert.equal((await b.cliente().auth.signInWithPassword({ email: 'ana@exemplo.pt', password: 'primeira-palavra-1' })).error.code, 'email_not_confirmed');
  const l = ligacaoDoEmail('ana@exemplo.pt');
  assert.equal(l.type, 'signup');
  assert.ok((await b.cliente().auth.verifyOtp({ ...l, type: 'recovery' })).error, 'uma ligação de registo não serve para recuperar');
  assert.equal((await b.cliente().auth.verifyOtp(l)).error, null);
  assert.ok(b.cookie);
  assert.ok((await browser().cliente().auth.verifyOtp(l)).error, 'a ligação serve uma vez');
  const { data } = await b.cliente().auth.getUser();
  assert.equal(data.user.email, 'ana@exemplo.pt');
  // Na base não está o código do cookie, só o resumo.
  assert.equal((await fala('select count(*)::int n from auth.sessions where token_hash = $1', [createHash('sha256').update(b.cookie).digest()]))[0].n, 1);
  const c = await b.cliente().rpc('get_portal_context');
  assert.equal(c.error, null); assert.equal(c.data.id, data.user.id); assert.equal(c.data.is_staff, false);

  // Outro browser da mesma pessoa; recuperar a palavra-passe tira-o de dentro.
  const outro = browser('10.0.1.2');
  assert.equal((await outro.cliente().auth.signInWithPassword({ email: 'ANA@exemplo.pt', password: 'primeira-palavra-1' })).error, null);
  const antes = emails.length;
  await b.cliente().auth.resetPasswordForEmail('ana@exemplo.pt', IDA);
  await b.cliente().auth.resetPasswordForEmail('ninguem@exemplo.pt', IDA);
  for (let i = 0; i < 50 && emails.length === antes; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(emails.length, antes + 1);
  const terceiro = browser('10.0.1.3');
  assert.equal((await terceiro.cliente().auth.verifyOtp(ligacaoDoEmail('ana@exemplo.pt'))).error, null);
  assert.equal((await terceiro.cliente().auth.updateUser({ password: 'segunda-palavra-2' })).error, null);
  assert.equal((await outro.cliente().auth.getUser()).data.user, null);
  assert.equal((await outro.cliente().auth.signInWithPassword({ email: 'ana@exemplo.pt', password: 'primeira-palavra-1' })).error.code, 'invalid_credentials');
  await terceiro.cliente().auth.signOut();
  assert.equal(terceiro.cookie, undefined);
  assert.equal((await terceiro.cliente().from('profiles').select('id')).error?.code, '42501', 'sem sessão não se lê nada');
});

test('quem se regista com o email de outra pessoa não fica com a conta dela', real, async () => {
  assert.equal((await registar(browser('10.0.2.1'), 'rita@exemplo.pt', 'palavra-do-intruso-1')).error, null);
  await fala(`update auth.one_time_tokens set created_at = now() - interval '5 minutes'`);
  assert.equal((await registar(browser('10.0.2.2'), 'rita@exemplo.pt', 'palavra-da-rita-1')).error, null);
  assert.equal((await browser('10.0.2.2').cliente().auth.verifyOtp(ligacaoDoEmail('rita@exemplo.pt'))).error, null);
  assert.equal((await browser('10.0.2.3').cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-do-intruso-1' })).error.code, 'invalid_credentials');
  assert.equal((await browser('10.0.2.4').cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' })).error, null);
  assert.equal((await fala(`select count(*)::int n from auth.one_time_tokens t join auth.users u on u.id = t.user_id where u.email = 'rita@exemplo.pt' and t.used_at is null`))[0].n, 0);
});

test('tentativas a mais ficam travadas, por origem', real, async () => {
  const b = browser('10.0.3.1');
  for (let i = 0; i < 12; i++) assert.equal((await b.cliente().auth.signInWithPassword({ email: `x${i}@exemplo.pt`, password: 'errada' })).error.code, 'invalid_credentials');
  assert.equal((await b.cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' })).error.code, 'over_request_rate_limit');
  assert.equal((await browser('10.0.3.2').cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' })).error, null);
  const e = browser('10.0.3.3'); let ultimo;
  for (let i = 0; i < 11; i++) ultimo = await registar(e, `cheio${i}@exemplo.pt`, 'qualquer-coisa-1');
  assert.equal(ultimo.error.code, 'over_request_rate_limit');
});

test('dois fatores: ativar, pedir na entrada seguinte, e desativar só com eles', real, async () => {
  const b = browser('10.0.4.1');
  await b.cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' });
  const { data } = await b.cliente().auth.mfa.enroll({ factorType: 'totp', issuer: 'RR', friendlyName: 'telemóvel' });
  assert.match(data.totp.qr_code, /^data:image\/svg\+xml;base64,/);
  assert.ok(!(await fala('select secret from auth.mfa_factors where id = $1', [data.id]))[0].secret.includes(data.totp.secret), 'o segredo fica cifrado');
  const passo = Math.floor(Date.now() / 30_000);
  assert.ok((await b.cliente().auth.mfa.challengeAndVerify({ factorId: data.id, code: '000000' })).error);
  const codigo = codigoDoPasso(data.totp.secret, passo);
  assert.equal((await b.cliente().auth.mfa.challengeAndVerify({ factorId: data.id, code: codigo })).error, null);
  assert.equal((await b.cliente().auth.mfa.getAuthenticatorAssuranceLevel()).data.currentLevel, 'aal2');

  const n = browser('10.0.4.2');
  await n.cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' });
  assert.deepEqual((await n.cliente().auth.mfa.getAuthenticatorAssuranceLevel()).data, { currentLevel: 'aal1', nextLevel: 'aal2' });
  assert.equal((await n.cliente().rpc('aal_suficiente')).data, false);
  assert.equal((await n.cliente().auth.updateUser({ password: 'nova-sem-codigo-1' })).error.code, 'insufficient_aal');
  await n.cliente().auth.mfa.unenroll({ factorId: data.id });
  assert.equal((await n.cliente().auth.mfa.listFactors()).data.totp.length, 1, 'sem o código não se tira');
  assert.ok((await n.cliente().auth.mfa.challengeAndVerify({ factorId: data.id, code: codigo })).error, 'o mesmo código não serve outra vez');
  assert.equal((await n.cliente().auth.mfa.challengeAndVerify({ factorId: data.id, code: codigoDoPasso(data.totp.secret, passo + 1) })).error, null);
  assert.equal((await n.cliente().rpc('aal_suficiente')).data, true);
  await n.cliente().auth.mfa.unenroll({ factorId: data.id });
  assert.equal((await n.cliente().auth.mfa.listFactors()).data.totp.length, 0);
});

test('mudar de email só vale depois de confirmado no endereço novo', real, async () => {
  const b = browser('10.0.5.1');
  await b.cliente().auth.signInWithPassword({ email: 'rita@exemplo.pt', password: 'palavra-da-rita-1' });
  assert.equal((await b.cliente().auth.updateUser({ email: 'ana@exemplo.pt' })).error.code, 'email_exists');
  assert.equal((await b.cliente().auth.updateUser({ email: 'rita.nova@exemplo.pt' }, { emailRedirectTo: 'https://irs.exemplo.pt/auth/callback' })).error, null);
  assert.equal((await b.cliente().auth.getUser()).data.user.email, 'rita@exemplo.pt');
  assert.equal((await b.cliente().auth.verifyOtp(ligacaoDoEmail('rita.nova@exemplo.pt'))).error, null);
  assert.equal((await b.cliente().auth.getUser()).data.user.email, 'rita.nova@exemplo.pt');
  assert.equal((await fala(`select email from public.profiles where email like 'rita%'`))[0].email, 'rita.nova@exemplo.pt');
});

test('consultas: relações, contagens, uma linha, inserir, alterar, juntar e apagar', real, async () => {
  const s = bd.clienteDoServidor();
  const [ana] = await fala(`select id from auth.users where email = 'ana@exemplo.pt'`);
  const [rita] = await fala(`select id from auth.users where email = 'rita.nova@exemplo.pt'`);
  const nova = await s.from('companies').insert({ name: "D'Ávila, Lda", nif: '500000000' }).select('id,name').single();
  assert.equal(nova.error, null); assert.equal(nova.data.name, "D'Ávila, Lda");
  await s.from('companies').insert([{ name: 'Órbita', nif: '501442600' }, { name: 'Zebra 100%', nif: '503504564' }]);
  const u = await s.from('company_users').insert({ company_id: nova.data.id, user_id: ana.id });
  assert.equal(u.error, null); assert.equal(u.data, null);

  const juntas = await s.from('company_users').select('user_id,empresa:companies(name,nif)').eq('user_id', ana.id).single();
  assert.deepEqual(juntas.data, { user_id: ana.id, empresa: { name: "D'Ávila, Lda", nif: '500000000' } });
  const muitas = await s.from('companies').select('name,company_users(user_id)').order('name');
  assert.equal(muitas.data.find((x) => x.name === 'Órbita').company_users.length, 0);
  assert.equal(muitas.data.find((x) => x.name.startsWith('D')).company_users[0].user_id, ana.id);

  assert.deepEqual(await s.from('companies').select('id', { count: 'exact', head: true }), { data: null, error: null, count: 3 });
  assert.equal((await s.from('companies').select('id', { count: 'exact' }).order('name').range(1, 1)).data.length, 1);
  assert.equal((await s.from('companies').select('name').or('name.ilike."%100\\\\%%",nif.eq.500000000')).data.length, 2);
  assert.equal((await s.from('companies').select('name').in('nif', [])).data.length, 0);
  assert.equal((await s.from('companies').select('name').in('nif', ['500000000', '501442600'])).data.length, 2);
  assert.equal((await s.from('companies').select('name').not('nif', 'is', null)).data.length, 3);
  assert.equal((await s.from('companies').select('name').eq('nif', '999999990').maybeSingle()).data, null);
  assert.equal((await s.from('companies').select('name').eq('nif', '999999990').single()).error.code, 'PGRST116');
  assert.equal((await s.from('companies').update({ name: 'Mudada' }).eq('id', nova.data.id).select('name').single()).data.name, 'Mudada');
  assert.equal((await s.from('companies').insert({ name: 'Outra', nif: '500000000' })).error.code, '23505');
  assert.equal((await s.from('companies').select('nao_existe')).error.code, '42703');
  assert.ok((await s.from('companies').select('id').eq("id' or '1'='1", 1).then((r) => r.error, (e) => e)));

  // As regras de acesso: a Ana vê a sua empresa, a Rita nenhuma, sem sessão nada.
  const a = browser('10.0.6.1'); await a.cliente().auth.signInWithPassword({ email: 'ana@exemplo.pt', password: 'segunda-palavra-2' });
  const r = browser('10.0.6.2'); await r.cliente().auth.signInWithPassword({ email: 'rita.nova@exemplo.pt', password: 'palavra-da-rita-1' });
  assert.deepEqual((await a.cliente().from('companies').select('name')).data, [{ name: 'Mudada' }]);
  assert.deepEqual((await r.cliente().from('companies').select('name')).data, []);
  assert.ok((await a.cliente().from('companies').update({ name: 'X' }).eq('id', nova.data.id)).error || (await s.from('companies').select('name').eq('id', nova.data.id).single()).data.name === 'Mudada');
  assert.equal((await bd.clientePublico().from('companies').select('name')).error.code, '42501');
  assert.equal((await bd.clientePublico().from('avisos').select('id')).error, null);
  assert.equal((await a.cliente().rpc('gestao_empresas')).error.code, '42501');
  assert.equal((await a.cliente().rpc('nao_existe')).error.code, 'PGRST202');
  // Estar associada à empresa não chega: falta o acesso ao portal Empresas.
  assert.equal((await a.cliente().rpc('pode_aceder_empresa', { empresa: nova.data.id })).data, false);

  await s.from('ultimas_vistas').upsert({ user_id: rita.id, chave: 'x' }, { onConflict: 'user_id,chave' });
  assert.equal((await s.from('company_users').delete().eq('user_id', ana.id)).error, null);
  assert.equal((await s.from('company_users').select('user_id')).data.length, 0);
});

test('ficheiros: só quem pode envia e abre, e o conteúdo volta igual', real, async () => {
  const s = bd.clienteDoServidor(); const caminho = 'pasta/a/doc.pdf';
  const [balde] = await fala(`select id, allowed_mime_types m from storage.buckets where 'application/pdf' = any(allowed_mime_types) order by id limit 1`);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256))]);
  const envio = await s.storage.from(balde.id).createSignedUploadUrl(caminho);
  assert.match(envio.data.signedUrl, /^\/ficheiros\//);
  const bilhete = envio.data.signedUrl.slice('/ficheiros/'.length);
  const por = (corpo, tipo, b = bilhete) => bd.receberFicheiro(b, new Request('https://x/ficheiros/y', { method: 'PUT', body: corpo, headers: { 'Content-Type': tipo } }));
  assert.equal((await por('<script>', 'text/html')).status, 400);
  assert.equal((await por(pdf, 'application/pdf', bilhete.slice(0, -2) + 'aa')).status, 403);
  assert.equal((await por(pdf, 'application/pdf')).status, 200);
  assert.equal((await por(pdf, 'application/pdf')).status, 409, 'não se escreve por cima');
  assert.deepEqual([...(await s.storage.from(balde.id).primeirosBytes(caminho, 5))], [...Buffer.from('%PDF-')]);

  const { data } = await s.storage.from(balde.id).createSignedUrl(caminho, 60, { download: 'Declaração "x".pdf' });
  const r = await bd.abrirFicheiro(data.signedUrl.slice('/ficheiros/'.length));
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="Declara__o x\.pdf"|^attachment; filename="Declara/);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdf));
  assert.ok(Buffer.from(await (await s.storage.from(balde.id).download(caminho)).data.arrayBuffer()).equals(pdf));
  assert.deepEqual((await s.storage.from(balde.id).list('pasta')).data, [{ name: 'a' }]);

  const a = browser('10.0.7.1'); await a.cliente().auth.signInWithPassword({ email: 'ana@exemplo.pt', password: 'segunda-palavra-2' });
  assert.ok((await a.cliente().storage.from(balde.id).createSignedUrl(caminho, 60)).error, 'quem não pode ver não recebe endereço');
  assert.ok((await a.cliente().storage.from(balde.id).createSignedUploadUrl('pasta/a/outro.pdf')).error, 'nem envia para onde não pode');
  assert.equal((await s.storage.from(balde.id).copy(caminho, 'pasta/b/doc.pdf')).error, null);
  await s.storage.from(balde.id).remove([caminho, 'pasta/b/doc.pdf']);
  assert.equal((await fala('select count(*)::int n from storage.contents'))[0].n, 0);
});

test('terminar o registo guarda a residência fiscal e a senha das Finanças', real, async () => {
  const b = browser('10.0.9.1');
  await b.cliente().auth.signInWithPassword({ email: 'ana@exemplo.pt', password: 'segunda-palavra-2' });
  const c = b.cliente();
  assert.equal((await c.rpc('save_personal_profile', { person_name: 'Ana Teste', birth: '1980-01-01', tax_id: '123456789', telephone: '912345678', address_street: 'Rua A, 1', address_postal: '4470-147', address_locality: 'Maia', two_factor: false })).error, null);
  const residencia = (o) => c.rpc('guardar_residencia_fiscal', { residencia: 'continente', rep_nome: null, rep_contribuinte: null, rep_email: null, rep_telefone: null, ...o });
  assert.equal((await residencia({})).error, null);
  assert.ok((await residencia({ residencia: 'fora_ue' })).error, 'fora da UE falta o representante');
  assert.equal((await residencia({ residencia: 'fora_ue', rep_nome: 'Rui', rep_contribuinte: '500000000', rep_email: 'rui@exemplo.pt' })).error, null);
  assert.deepEqual((await c.from('profiles').select('tax_residence,rep_name,rep_email').single()).data, { tax_residence: 'fora_ue', rep_name: 'Rui', rep_email: 'rui@exemplo.pt' });
  const eu = (await c.rpc('meu_titular')).data;
  assert.equal((await c.rpc('guardar_senha_financas', { processo: eu.processo, p_pessoa: eu.pessoa, p_cifrada: 'v1.x.y.z-cifrada-para-teste' })).error, null);
  assert.ok((await c.rpc('senha_guardada_em', { [(await fala(`select proargnames[1] n from pg_proc where proname = 'senha_guardada_em'`))[0].n]: eu.pessoa })).data);
});

test('convite, eliminação de conta e fim das sessões', real, async () => {
  const s = bd.clienteDoServidor();
  const c = await s.auth.admin.inviteUserByEmail('novo@exemplo.pt', IDA);
  assert.equal(c.error, null);
  assert.equal((await s.auth.admin.inviteUserByEmail('novo@exemplo.pt', IDA)).error.code, 'email_exists');
  const b = browser('10.0.8.1');
  assert.equal((await b.cliente().auth.verifyOtp(ligacaoDoEmail('novo@exemplo.pt'))).error, null);
  assert.equal((await b.cliente().auth.updateUser({ password: 'palavra-do-novo-1' })).error, null);
  await fala(`update auth.sessions set expires_at = now() - interval '1 second' where user_id = $1`, [c.data.user.id]);
  assert.equal((await b.cliente().auth.getUser()).data.user, null, 'a sessão tem fim');
});
