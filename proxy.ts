import { NextResponse, type NextRequest } from 'next/server';
import { renovarSessao, sessaoDoCodigo } from './lib/bd';
import { configuration } from './lib/public-config';
import { COOKIE, acertarCookies } from './lib/sessao-cookie';

/** A sessão do cookie, conferida na base. Se a base não responder, deixa-se
    seguir: a página trata do erro, em vez de se mandar a pessoa entrar de novo. */
async function lerSessao(pedido: NextRequest) {
  const codigo = pedido.cookies.get(COOKIE)?.value;
  if (!codigo) return { sessao: null, prolongar: null };
  try {
    const sessao = await sessaoDoCodigo(codigo);
    if (sessao?.renovar) await renovarSessao(sessao.id);
    return { sessao, prolongar: sessao?.renovar ? codigo : null };
  } catch (e) {
    console.error(JSON.stringify({ event: 'rr_proxy_sessao', erro: String((e as Error)?.message || e) }));
    return { sessao: undefined, prolongar: null };
  }
}

export async function proxy(request: NextRequest) {
  if (!configuration()) return NextResponse.next({ request });
  // Quem autoriza mesmo é identity(), com as regras da base de dados. Aqui só
  // se corta quem não tem sessão, antes de a página começar a ser enviada.
  const { sessao, prolongar } = await lerSessao(request);

  if (sessao === null) {
    const entrada = request.nextUrl.clone();
    const destino = request.nextUrl.pathname + request.nextUrl.search;
    entrada.pathname = '/entrar';
    entrada.search = '';
    if (destino && destino !== '/entrar') entrada.searchParams.set('destino', destino);
    const saida = NextResponse.redirect(entrada);
    saida.headers.set('Cache-Control', 'private, no-store');
    return acertarCookies(request, saida, null);
  }

  const response = NextResponse.next({ request });
  response.headers.set('Cache-Control', 'private, no-store');
  return acertarCookies(request, response, prolongar);
}
export const config = { matcher: ['/app/:path*','/irs','/irs/:path*','/relatorio/:path*','/nova-password','/utilizadores','/empresas','/empresas/:path*','/descontos','/pagamentos','/configuracao','/faturacao','/precos','/avisos','/secretaria','/secretaria/:path*'] };
