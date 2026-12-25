import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { clienteDaSessao } from './bd';
import { frascoDaPagina } from './sessao-cookie';

export { configuration } from './public-config';

/** A base de dados com a sessão de quem está a pedir. Uma por pedido: a sessão
    lê-se uma vez. O que cada pessoa vê é decidido pelas regras da base. */
export const baseDeDados = cache(async function baseDeDados() {
  return clienteDaSessao(frascoDaPagina(await cookies(), await headers()));
});

/** O endereço público desta aplicação, ou null se não estiver configurado. */
export function siteUrl() {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SITE_URL || '');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null;
    return url.origin;
  } catch { return null; }
}
