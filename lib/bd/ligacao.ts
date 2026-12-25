import { Pool, escapeLiteral, types, type PoolClient } from 'pg';

/* A ligação ao PostgreSQL. Só o servidor a usa.
 *
 * A aplicação entra na base com um utilizador sem privilégios (rr_app) e, em
 * cada pedido, veste o papel de quem o faz: `anon` sem sessão, `authenticated`
 * com sessão, `service_role` quando é o próprio servidor. É a base que decide
 * o que cada um vê e altera (as regras de acesso por linha), tal como antes.
 *
 * Esta pasta (lib/bd) é igual nas três aplicações. */

// Datas e números saem da base já em JSON; o que vier em bruto fica em texto.
types.setTypeParser(types.builtins.DATE, (v) => v);
types.setTypeParser(types.builtins.INT8, Number);
types.setTypeParser(types.builtins.NUMERIC, Number);

export type Papel = 'anon' | 'authenticated' | 'service_role';
/** Quem faz o pedido. As reivindicações são as que auth.uid() e aal_suficiente() leem. */
export type Quem = { papel: Papel; sub?: string; email?: string; aal?: 'aal1' | 'aal2'; sessao?: string };

export const SERVIDOR: Quem = { papel: 'service_role' };
export const ANONIMO: Quem = { papel: 'anon' };

const guardado = globalThis as unknown as { rrPool?: Pool };

export const baseConfigurada = () => /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL || '');

/** Criada no primeiro pedido, para a compilação não precisar de base de dados. */
export function pool(): Pool {
  if (!guardado.rrPool) {
    if (!baseConfigurada()) throw new Error('DATABASE_URL não está definida.');
    guardado.rrPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 20_000,
      options: '-c timezone=UTC',
    });
    // Sem isto, a base reiniciar deitava a aplicação abaixo.
    guardado.rrPool.on('error', (e) => console.error(JSON.stringify({ event: 'rr_bd_ligacao_perdida', erro: e.message })));
  }
  return guardado.rrPool;
}

/** O SQL que veste um papel até ao fim da transação. */
export function vestir(quem: Quem) {
  const claims = quem.papel === 'authenticated' && quem.sub
    ? { sub: quem.sub, role: 'authenticated', aal: quem.aal ?? 'aal1', email: quem.email, session_id: quem.sessao }
    : { role: quem.papel };
  return `set local role ${quem.papel}; `
    + `select set_config('request.jwt.claims', ${escapeLiteral(JSON.stringify(claims))}, true), `
    + `set_config('request.jwt.claim.sub', ${escapeLiteral(quem.papel === 'authenticated' ? quem.sub ?? '' : '')}, true)`;
}

/** Corre tudo o que estiver em `fn` numa só transação, com o papel de quem pede. */
export async function como<T>(quem: Quem, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  let estragada: Error | undefined;
  try {
    await c.query(`begin; ${vestir(quem)}`);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch((x: Error) => { estragada = x; });
    throw e;
  } finally {
    c.release(estragada);
  }
}

export type ErroBd = { code: string; message: string; details: string | null; hint: string | null };

/** Um erro da base no formato que as páginas já conhecem. */
export function erroBd(e: unknown): ErroBd {
  const x = e as { code?: string; message?: string; detail?: string; hint?: string };
  return { code: String(x?.code ?? ''), message: String(x?.message ?? e), details: x?.detail ?? null, hint: x?.hint ?? null };
}
