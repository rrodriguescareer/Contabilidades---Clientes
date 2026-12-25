import type { NextRequest, NextResponse } from 'next/server';
import { DIAS_DE_SESSAO, type Frasco } from './bd';
import { origemDoPedido } from './bd/origem';

/* A sessão da gestão é só da gestão.
 *
 * O IRS e o portal Empresas partilham uma sessão (um cookie do domínio
 * .rr-contabilidade.com). A gestão fica de fora, com um cookie próprio e só
 * deste endereço: o contabilista pode estar na gestão com a sua conta e, no
 * mesmo browser, abrir o portal do cliente com outra. Leva um código aleatório
 * que nenhum script consegue ler. */

const PRODUCAO = process.env.NODE_ENV === 'production';
export const COOKIE = PRODUCAO ? '__Host-rr_gestao' : 'rr_gestao';
const VALIDADE = DIAS_DE_SESSAO * 86_400;

export function opcoesDoCookie(_host: string | null | undefined, segundos = VALIDADE) {
  return { path: '/', sameSite: 'lax' as const, httpOnly: true, secure: PRODUCAO, maxAge: segundos };
}

type Cabecalhos = { get(nome: string): string | null };
type Loja = { get(nome: string): { value: string } | undefined; set(nome: string, valor: string, opcoes: object): unknown };

/** O cookie visto pelas páginas e ações do servidor. */
export function frascoDaPagina(loja: Loja, cabecalhos: Cabecalhos): Frasco {
  return {
    ler: () => loja.get(COOKIE)?.value,
    gravar: (codigo, segundos) => {
      try { loja.set(COOKIE, codigo, opcoesDoCookie(cabecalhos.get('host'), segundos)); }
      catch { /* a desenhar uma página não se escrevem cookies: trata o proxy */ }
    },
    ip: () => origemDoPedido(cabecalhos),
  };
}

/** No proxy: prolonga o cookie e apaga os do servidor antigo (sb-…). */
export function acertarCookies(pedido: NextRequest, resposta: NextResponse, prolongar: string | null) {
  if (prolongar) resposta.cookies.set(COOKIE, prolongar, opcoesDoCookie(pedido.headers.get('host')));
  for (const { name } of pedido.cookies.getAll()) {
    if (!name.startsWith('sb-')) continue;
    resposta.headers.append('Set-Cookie', `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`);
    resposta.headers.append('Set-Cookie', `${name}=; Path=/; Domain=.rr-contabilidade.com; Max-Age=0; Secure; SameSite=Lax`);
  }
  return resposta;
}
