import bcrypt from 'bcryptjs';
import type { PoolClient } from 'pg';
import { cifrar, codigoNovo, decifrar, resumo } from './cifra';
import { enviarEmailDaConta, type TipoDeLigacao } from './emails-conta';
import { ANONIMO, SERVIDOR, como, type Quem } from './ligacao';
import { enderecoTotp, passoDoCodigo, qrSvg, segredoNovo } from './totp';

/* As contas, as sessões e os dois fatores, na própria base (esquema auth).
 *
 * No browser fica um código aleatório num cookie que nenhum script lê; na base
 * só o seu SHA-256. As palavras-passe são bcrypt, as mesmas de antes da
 * mudança de servidor. Os métodos têm os nomes e as respostas a que as páginas
 * já estavam habituadas. */

/** Onde vive o cookie da sessão, e de onde vem o pedido. */
export type Frasco = { ler(): string | undefined; gravar(codigo: string, segundos: number): void; ip(): string };
export const SEM_FRASCO: Frasco = { ler: () => undefined, gravar: () => {}, ip: () => 'servidor' };

export type Utilizador = { id: string; email: string; email_confirmed_at: string | null; last_sign_in_at: string | null };
type Sessao = { id: string; user_id: string; aal: 'aal1' | 'aal2'; email: string; email_confirmed_at: string | null; last_sign_in_at: string | null; renovar: boolean };
type Fator = { id: string; factor_type: 'totp'; status: 'verified' | 'unverified'; friendly_name: string | null; created_at: string };
export type ErroConta = { code: string; message: string };
type R<T> = Promise<{ data: T; error: null } | { data: T extends object ? { [K in keyof T]: null } : null; error: ErroConta }>;

export const DIAS_DE_SESSAO = 90;
const SEGUNDOS = DIAS_DE_SESSAO * 86_400;
const CUSTO = 12;
const erro = (code: string, message: string): ErroConta => ({ code, message });
const semConta = { user: null, session: null };
const LIGACAO_INVALIDA = erro('otp_expired', 'A ligação expirou ou já foi usada (expired).');
const VALIDADE: Record<TipoDeLigacao, string> = { signup: '24 hours', recovery: '1 hour', invite: '7 days', email_change: '24 hours' };

const no = <T>(fn: (c: PoolClient) => Promise<T>) => como(SERVIDOR, fn);
const uma = async <T>(c: PoolClient, sql: string, p: unknown[] = []) => ((await c.query(sql, p)).rows[0] as T) ?? null;

// Comparar sempre com alguma coisa: responder mais depressa a um email que não
// existe revelava quais existem.
let disfarce: Promise<string> | null = null;
async function palavraCerta(dada: string, guardada: string | null | undefined) {
  disfarce ??= bcrypt.hash('conta que não existe', CUSTO);
  const certa = await bcrypt.compare(dada, guardada || (await disfarce));
  return certa && Boolean(guardada);
}

/* ------------------------------------------------------------ travões */

/** Conta as falhas dos últimos 15 minutos por origem e, com mais folga, por
    conta, para um ataque espalhado por muitos endereços também esbarrar. */
async function travado(c: PoolClient, chaves: [string, number][]) {
  const { rows } = await c.query(
    `select key, count(*)::int as n from auth.failed_attempts where key = any($1) and at > now() - interval '15 minutes' group by key`, [chaves.map((x) => x[0])]);
  return chaves.some(([k, max]) => (rows.find((r) => r.key === k)?.n ?? 0) >= max);
}
async function anotarFalha(c: PoolClient, chaves: string[]) {
  await c.query('insert into auth.failed_attempts (key) select unnest($1::text[])', [chaves]);
  await c.query(`delete from auth.failed_attempts where at < now() - interval '1 day'`);
}

/* ------------------------------------------------------------ sessões */

/** A sessão de um código, se ainda valer. Serve o proxy e as páginas. */
export async function sessaoDoCodigo(codigo: string | undefined): Promise<Sessao | null> {
  if (!codigo || !/^[A-Za-z0-9_-]{43}$/.test(codigo)) return null;
  return no((c) => uma<Sessao>(c, `
    select s.id, s.user_id, s.aal, u.email, u.email_confirmed_at, u.last_sign_in_at, s.refreshed_at < now() - interval '1 day' as renovar
      from auth.sessions s join auth.users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now() and u.deleted_at is null`, [resumo(codigo)]));
}

/** Quem usa a plataforma não volta a ter de entrar: o prazo renova-se por dia. */
export async function renovarSessao(id: string) {
  await no((c) => c.query(`update auth.sessions set refreshed_at = now(), expires_at = now() + make_interval(days => $2) where id = $1`, [id, DIAS_DE_SESSAO]));
}

export class Contas {
  private lida: Promise<Sessao | null> | null = null;
  private frasco: Frasco;
  constructor(frasco: Frasco) { this.frasco = frasco; }

  private sessao() { return (this.lida ??= sessaoDoCodigo(this.frasco.ler())); }

  /** Quem está a pedir, para a base aplicar as regras de acesso. */
  async quem(): Promise<Quem> {
    const s = await this.sessao();
    return s ? { papel: 'authenticated', sub: s.user_id, email: s.email, aal: s.aal, sessao: s.id } : ANONIMO;
  }

  private async abrir(c: PoolClient, utilizador: string) {
    const codigo = codigoNovo();
    await c.query('delete from auth.sessions where expires_at < now()');
    await c.query('insert into auth.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))', [resumo(codigo), utilizador, DIAS_DE_SESSAO]);
    await c.query('update auth.users set last_sign_in_at = now() where id = $1', [utilizador]);
    return codigo;
  }
  private entrar(codigo: string) { this.frasco.gravar(codigo, SEGUNDOS); this.lida = sessaoDoCodigo(codigo); }

  async getSession() {
    const s = await this.sessao();
    return { data: { session: s ? { id: s.id, access_token: s.id, aal: s.aal } : null }, error: null };
  }
  async getUser(): Promise<{ data: { user: Utilizador | null }; error: ErroConta | null }> {
    const s = await this.sessao();
    return s ? { data: { user: { id: s.user_id, email: s.email, email_confirmed_at: s.email_confirmed_at, last_sign_in_at: s.last_sign_in_at } }, error: null }
      : { data: { user: null }, error: erro('session_not_found', 'Sem sessão.') };
  }

  /** Confirma uma palavra-passe, com o travão, sem mexer em sessão nenhuma. */
  async verificarPalavraPasse(email: string, password: string): Promise<{ user: Utilizador | null; error: ErroConta | null }> {
    const endereco = email.trim().toLowerCase();
    const chaves: [string, number][] = [[`entrar:ip:${this.frasco.ip()}`, 12], [`entrar:conta:${endereco.slice(0, 120)}`, 40]];
    const u = await no(async (c) => (await travado(c, chaves)) ? 'travado' as const
      : uma<Utilizador & { encrypted_password: string | null }>(c, 'select id, email, email_confirmed_at, last_sign_in_at, encrypted_password from auth.users where lower(email) = $1 and deleted_at is null', [endereco]));
    if (u === 'travado') return { user: null, error: erro('over_request_rate_limit', 'Demasiadas tentativas.') };
    if (!(await palavraCerta(password, u?.encrypted_password)) || !u) {
      await no((c) => anotarFalha(c, chaves.map((x) => x[0])));
      return { user: null, error: erro('invalid_credentials', 'Email ou palavra-passe incorretos.') };
    }
    await no((c) => c.query('delete from auth.failed_attempts where key = $1', [chaves[0][0]]));
    return { user: { id: u.id, email: u.email, email_confirmed_at: u.email_confirmed_at, last_sign_in_at: u.last_sign_in_at }, error: null };
  }

  async signInWithPassword({ email, password }: { email: string; password: string }): R<{ user: Utilizador; session: object }> {
    const { user, error } = await this.verificarPalavraPasse(email, password);
    if (error || !user) return { data: semConta, error: error ?? erro('invalid_credentials', 'Email ou palavra-passe incorretos.') };
    if (!user.email_confirmed_at) return { data: semConta, error: erro('email_not_confirmed', 'O email ainda não foi confirmado.') };
    const anterior = await this.sessao();
    const codigo = await no(async (c) => {
      // A sessão que estava neste browser acaba: não ficam duas em uso.
      if (anterior) await c.query('delete from auth.sessions where id = $1', [anterior.id]);
      return this.abrir(c, user.id);
    });
    this.entrar(codigo);
    return { data: { user, session: {} }, error: null };
  }

  /** Sai só deste browser. As outras sessões da pessoa continuam. */
  async signOut(_opcoes: { scope?: 'local' } = {}) {
    const s = await this.sessao();
    if (s) await no((c) => c.query('delete from auth.sessions where id = $1', [s.id]));
    this.frasco.gravar('', 0);
    this.lida = Promise.resolve(null);
    return { error: null };
  }

  /* ---------------------------------------------------- ligações por email */

  private async enviarLigacao(tipo: TipoDeLigacao, utilizador: string, para: string, destino: string, extra: { novoEmail?: string; hash?: string } = {}): Promise<ErroConta | null> {
    const codigo = codigoNovo();
    const cheio = await no(async (c) => {
      const r = await uma<{ n: number; ultimo: boolean }>(c, `
        select count(*)::int as n, coalesce(max(created_at) > now() - interval '1 minute', false) as ultimo
          from auth.one_time_tokens where user_id = $1 and type = $2 and created_at > now() - interval '1 hour'`, [utilizador, tipo]);
      if (r && (r.ultimo || r.n >= 6)) return true;
      await c.query(`delete from auth.one_time_tokens where expires_at < now() - interval '30 days'`);
      await c.query(`insert into auth.one_time_tokens (token_hash, user_id, type, new_email, encrypted_password, expires_at) values ($1, $2, $3, $4, $5, now() + $6::interval)`,
        [resumo(codigo), utilizador, tipo, extra.novoEmail ?? null, extra.hash ?? null, VALIDADE[tipo]]);
      return false;
    });
    if (cheio) return erro('over_email_send_rate_limit', 'Já foi enviado um email há instantes.');
    const url = new URL(destino);
    url.searchParams.set('token_hash', codigo);
    url.searchParams.set('type', tipo);
    return (await enviarEmailDaConta(tipo, para, url.href)) ? null : erro('email_send_failed', 'O email não saiu.');
  }

  /** No máximo dez pedidos de email por origem em cada quarto de hora: ninguém
      usa o registo ou a recuperação para encher caixas de correio. */
  private emailsAMais() {
    const chave = `email:ip:${this.frasco.ip()}`;
    return no(async (c) => {
      if (await travado(c, [[chave, 10]])) return true;
      await anotarFalha(c, [chave]);
      return false;
    });
  }

  async signUp({ email, password, options }: { email: string; password: string; options: { emailRedirectTo: string; data?: object } }): R<{ user: { id: string } }> {
    const endereco = email.trim().toLowerCase();
    if (await this.emailsAMais()) return { data: { user: null }, error: erro('over_request_rate_limit', 'Demasiados pedidos.') };
    const hash = await bcrypt.hash(password, CUSTO);
    const r = await no(async (c) => {
      const existente = await uma<{ id: string; email_confirmed_at: string | null }>(c, 'select id, email_confirmed_at from auth.users where lower(email) = $1 and deleted_at is null', [endereco]);
      if (existente) return { ...existente, novo: false };
      const u = await uma<{ id: string }>(c, 'insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id', [endereco, hash, JSON.stringify(options.data ?? {})]);
      return { id: u!.id, email_confirmed_at: null, novo: true };
    });
    // Uma conta já confirmada não recebe nada, e quem pede não fica a saber.
    if (r.email_confirmed_at) return { data: { user: { id: r.id } }, error: null };
    const falhou = await this.enviarLigacao('signup', r.id, endereco, options.emailRedirectTo, { hash });
    if (falhou && falhou.code !== 'over_email_send_rate_limit') {
      // Sem o email não há como ativar: a conta não fica a meio.
      if (r.novo) await no((c) => c.query('delete from auth.users where id = $1 and email_confirmed_at is null', [r.id])).catch(() => null);
      return { data: { user: null }, error: falhou };
    }
    return { data: { user: { id: r.id } }, error: null };
  }

  async resetPasswordForEmail(email: string, { redirectTo }: { redirectTo: string }) {
    if (await this.emailsAMais()) return { data: {}, error: null };
    const endereco = email.trim().toLowerCase();
    const u = await no((c) => uma<{ id: string; email: string }>(c, 'select id, email from auth.users where lower(email) = $1 and deleted_at is null', [endereco]));
    // Não se diz se a conta existe, nem pela demora: o email segue à parte.
    if (u) void this.enviarLigacao('recovery', u.id, u.email, redirectTo).catch((e) => console.error(JSON.stringify({ event: 'rr_recuperar_falhou', erro: String(e?.message || e) })));
    return { data: {}, error: null };
  }

  /** Abre a ligação de um email: serve uma vez, confirma o endereço e entra. */
  async verifyOtp({ token_hash: codigo, type }: { token_hash: string; type: string }): Promise<{ error: ErroConta | null }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(codigo)) return { error: LIGACAO_INVALIDA };
    const anterior = await this.sessao();
    const aberto = await no(async (c) => {
      const t = await uma<{ user_id: string; new_email: string | null; encrypted_password: string | null }>(c, `
        update auth.one_time_tokens set used_at = now()
         where token_hash = $1 and type = $2 and used_at is null and expires_at > now() returning user_id, new_email, encrypted_password`, [resumo(codigo), type]);
      if (!t) return null;
      if (type === 'email_change') {
        const ocupado = await uma(c, 'select 1 from auth.users where lower(email) = lower($1) and id <> $2 and deleted_at is null', [t.new_email, t.user_id]);
        if (ocupado) return null;
        await c.query('update auth.users set email = lower($1), email_confirmed_at = now(), updated_at = now() where id = $2', [t.new_email, t.user_id]);
      } else {
        // Vale a palavra-passe de quem abriu esta ligação, e não a de quem se
        // tenha registado antes com um email que não é seu.
        await c.query('update auth.users set encrypted_password = case when email_confirmed_at is null then coalesce($2, encrypted_password) else encrypted_password end, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = $1', [t.user_id, t.encrypted_password]);
        await c.query(`update auth.one_time_tokens set used_at = now() where user_id = $1 and type = 'signup' and used_at is null`, [t.user_id]);
      }
      // Quem muda de email já está dentro: a sessão (e o segundo fator) mantém-se.
      if (anterior?.user_id === t.user_id && type === 'email_change') return '';
      if (anterior) await c.query('delete from auth.sessions where id = $1', [anterior.id]);
      return this.abrir(c, t.user_id);
    });
    if (aberto === null) return { error: LIGACAO_INVALIDA };
    if (aberto) this.entrar(aberto); else this.lida = null;
    return { error: null };
  }

  /** Muda a palavra-passe (já) ou o email (depois de confirmado no endereço novo). */
  async updateUser(mudar: { password?: string; email?: string }, opcoes: { emailRedirectTo?: string } = {}): Promise<{ error: ErroConta | null }> {
    const s = await this.sessao();
    if (!s) return { error: erro('session_not_found', 'Sem sessão.') };
    if (s.aal !== 'aal2' && (await this.fatores(s.user_id)).some((f) => f.status === 'verified')) return { error: erro('insufficient_aal', 'Falta o segundo fator.') };
    if (mudar.password) {
      const hash = await bcrypt.hash(mudar.password, CUSTO);
      await no(async (c) => {
        await c.query('update auth.users set encrypted_password = $1, updated_at = now() where id = $2', [hash, s.user_id]);
        // Quem tivesse a palavra-passe antiga deixa de estar dentro.
        await c.query('delete from auth.sessions where user_id = $1 and id <> $2', [s.user_id, s.id]);
        await c.query('update auth.one_time_tokens set used_at = now() where user_id = $1 and type = $2 and used_at is null', [s.user_id, 'recovery']);
      });
    }
    if (mudar.email) {
      const novo = mudar.email.trim().toLowerCase();
      if (await no((c) => uma(c, 'select 1 from auth.users where lower(email) = $1 and deleted_at is null', [novo]))) return { error: erro('email_exists', 'Email já em uso.') };
      return { error: await this.enviarLigacao('email_change', s.user_id, novo, opcoes.emailRedirectTo!, { novoEmail: novo }) };
    }
    return { error: null };
  }

  /* ---------------------------------------------------- dois fatores */

  private fatores(utilizador: string) {
    return no(async (c) => (await c.query('select id, factor_type, status, friendly_name, created_at from auth.mfa_factors where user_id = $1 order by created_at', [utilizador])).rows as Fator[]);
  }

  mfa = {
    listFactors: async () => {
      const s = await this.sessao();
      const all = s ? await this.fatores(s.user_id) : [];
      return { data: { all, totp: all.filter((f) => f.status === 'verified') }, error: null };
    },
    getAuthenticatorAssuranceLevel: async () => {
      const s = await this.sessao();
      const com = s ? (await this.fatores(s.user_id)).some((f) => f.status === 'verified') : false;
      return { data: { currentLevel: s?.aal ?? null, nextLevel: s ? (com ? 'aal2' as const : 'aal1' as const) : null }, error: null };
    },
    enroll: async ({ issuer, friendlyName }: { factorType: 'totp'; issuer: string; friendlyName: string }) => {
      const s = await this.sessao();
      if (!s) return { data: null, error: erro('session_not_found', 'Sem sessão.') };
      const segredo = segredoNovo();
      const { rows } = await no((c) => c.query('insert into auth.mfa_factors (user_id, friendly_name, secret) values ($1, $2, $3) returning id', [s.user_id, friendlyName, cifrar(segredo, s.user_id)]));
      const uri = enderecoTotp(segredo, issuer, s.email);
      return { data: { id: rows[0].id as string, totp: { qr_code: qrSvg(uri), secret: segredo, uri } }, error: null };
    },
    /** Confirma um código: ativa o fator, se era novo, e sobe a sessão. */
    challengeAndVerify: async ({ factorId, code }: { factorId: string; code: string }): Promise<{ error: ErroConta | null }> => {
      const s = await this.sessao();
      if (!s || !/^[0-9a-f-]{36}$/i.test(factorId)) return { error: erro('session_not_found', 'Sem sessão.') };
      const chave = `2fa:${s.user_id}`;
      const certo = await no(async (c) => {
        if (await travado(c, [[chave, 6]])) return 'travado' as const;
        const f = await uma<{ secret: string; last_step: number }>(c, 'select secret, last_step from auth.mfa_factors where id = $1 and user_id = $2 for update', [factorId, s.user_id]);
        const passo = f && passoDoCodigo(decifrar(f.secret, s.user_id), code, Number(f.last_step));
        if (!passo) { await anotarFalha(c, [chave]); return false; }
        await c.query(`update auth.mfa_factors set status = 'verified', last_step = $2, updated_at = now() where id = $1`, [factorId, passo]);
        await c.query(`update auth.sessions set aal = 'aal2' where id = $1`, [s.id]);
        await c.query('delete from auth.failed_attempts where key = $1', [chave]);
        return true;
      });
      if (certo === 'travado') return { error: erro('over_request_rate_limit', 'Demasiadas tentativas.') };
      if (!certo) return { error: erro('mfa_verification_failed', 'Código errado.') };
      this.lida = Promise.resolve({ ...s, aal: 'aal2' });
      return { error: null };
    },
    /** Tira um fator. Um que já estava ativo só sai com o segundo fator passado. */
    unenroll: async ({ factorId }: { factorId: string }) => {
      const s = await this.sessao();
      if (!s) return { error: erro('session_not_found', 'Sem sessão.') };
      await no((c) => c.query(`delete from auth.mfa_factors where id = $1 and user_id = $2 and (status = 'unverified' or $3)`, [factorId, s.user_id, s.aal === 'aal2']));
      return { error: null };
    },
  };

  /* ---------------------------------------------------- só para o servidor */

  admin = {
    deleteUser: async (id: string): Promise<{ error: ErroConta | null }> => {
      try {
        const { rowCount } = await no((c) => c.query('delete from auth.users where id = $1', [id]));
        return { error: rowCount ? null : erro('user_not_found', 'User not found') };
      } catch (e) { return { error: erro('database_error', String((e as Error)?.message || e)) }; }
    },
    inviteUserByEmail: async (email: string, { redirectTo }: { redirectTo: string }): Promise<{ data: { user: { id: string } | null }; error: ErroConta | null }> => {
      const endereco = email.trim().toLowerCase();
      const id = await no(async (c) => {
        if (await uma(c, 'select 1 from auth.users where lower(email) = $1 and deleted_at is null', [endereco])) return null;
        return (await uma<{ id: string }>(c, 'insert into auth.users (email, invited_at) values ($1, now()) returning id', [endereco]))!.id;
      });
      if (!id) return { data: { user: null }, error: erro('email_exists', 'Já existe uma conta com este email.') };
      const falhou = await this.enviarLigacao('invite', id, endereco, redirectTo);
      if (falhou) { await no((c) => c.query('delete from auth.users where id = $1', [id])).catch(() => null); return { data: { user: null }, error: falhou }; }
      return { data: { user: { id } }, error: null };
    },
    mfa: {
      listFactors: async ({ userId }: { userId: string }) => ({ data: { factors: await this.fatores(userId) }, error: null }),
      deleteFactor: async ({ id, userId }: { id: string; userId: string }) => {
        await no(async (c) => {
          await c.query('delete from auth.mfa_factors where id = $1 and user_id = $2', [id, userId]);
          await c.query(`update auth.sessions set aal = 'aal1' where user_id = $1`, [userId]);
        });
        return { error: null };
      },
    },
  };
}
