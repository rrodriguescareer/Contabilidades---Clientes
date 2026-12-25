import { NextResponse } from 'next/server';

/** Um reencaminhamento dentro desta aplicação, com o caminho e mais nada.
    Atrás do Traefik, o endereço que o servidor vê não é o público; com um
    caminho relativo é o browser que completa o endereço certo. */
export function irPara(caminho: string, estado = 307, cabecalhos: Record<string, string> = {}) {
  return new NextResponse(null, { status: estado, headers: { ...cabecalhos, Location: caminho } });
}
