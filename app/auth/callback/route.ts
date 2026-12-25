import type { NextRequest } from 'next/server';
import { irPara } from '@/lib/ir-para';
import {cookies} from 'next/headers';
import { configuration, baseDeDados } from '@/lib/base-de-dados';

const TIPOS=['signup','invite','recovery','email_change'];

/* As ligações dos emails da conta abrem aqui. Não dependem do dispositivo: quem
   se regista no computador pode confirmar no telemóvel. */
export async function GET(request:NextRequest){
  if(!configuration())return falhar('Serviço temporariamente indisponível.');

  const p=request.nextUrl.searchParams;
  const hash=p.get('token_hash'),type=p.get('type');
  const wanted=p.get('next');
  const destino=wanted&&/^\/(?![\/\\])[^\\\s]*$/.test(wanted)?wanted:null;
  const next=destino==='/nova-password'||type==='recovery'?'/nova-password'
    :(await cookies()).get('rr_invite')?'/convites/aceitar':(destino||'/app');

  // A ligação foi recusada antes de nos chegar: diz-se o motivo em vez de o perder.
  const recusa=p.get('error_description')||p.get('error_code')||p.get('error');
  if(recusa&&!hash){
    console.info(JSON.stringify({event:'rr_auth_callback',causa:'recusa',recusa}));
    return falhar(/expired/i.test(recusa)
      ?'A ligação expirou. Peça uma nova.'
      :'Ligação inválida. Peça uma nova.');
  }

  if(hash&&type&&TIPOS.includes(type)){
    const client=await baseDeDados();
    const {error}=await client.auth.verifyOtp({token_hash:hash,type});
    if(!error)return irPara(next);
    console.info(JSON.stringify({event:'rr_auth_callback',causa:'verify_otp',erro:error.message}));
    return falhar(/expired|not found/i.test(error.message)
      ?'A ligação já foi usada ou expirou. Peça uma nova.'
      :'Ligação inválida. Peça uma nova.');
  }

  console.info(JSON.stringify({event:'rr_auth_callback',causa:'sem_credencial'}));
  return falhar('Ligação inválida ou expirada.');
}

function falhar(mensagem:string){
  return irPara(`/entrar?erro=${encodeURIComponent(mensagem)}`);
}
