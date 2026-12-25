import type { NextConfig } from 'next';
/* Banda larga: as imagens de /public ficam uma semana no browser (antes eram
   pedidas de novo em cada página), e uma página já aberta é reutilizada durante
   30 segundos ao voltar a ela, em vez de se pedir outra vez ao servidor. */
/* Política de segurança de conteúdo.
 *
 * Diz ao browser de onde esta aplicação pode carregar código, imagens e
 * molduras, e para onde pode enviar dados: só dela própria.
 * Se alguma vez entrasse no ecrã conteúdo que não é nosso, não conseguia ir
 * buscar código a outro sítio nem mandar dados para fora.
 *
 * Os scripts embutidos ficam permitidos ('unsafe-inline'): o Next precisa
 * deles para arrancar cada página, e a alternativa (um código por pedido)
 * obrigava a gerar todas as páginas no servidor, incluindo as estáticas.
 *
 * Os documentos (/ficheiros/…) levam uma política própria: não correm nada. */
const DEV = process.env.NODE_ENV !== 'production';
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${DEV ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.rr-contabilidade.com",
  "font-src 'self' data:",
  `connect-src 'self'${DEV ? ' ws://localhost:* http://localhost:*' : ''}`,
  "frame-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://*.rr-contabilidade.com",
  "frame-ancestors 'none'"
].join('; ');
const config: NextConfig={output:'standalone',poweredByHeader:false,experimental:{useTypeScriptCli:false,serverActions:{bodySizeLimit:"12mb"},staleTimes:{dynamic:30,static:300}}, async redirects(){return [{source:'/demonstracao',destination:'/entrar',permanent:true},{source:'/teste',destination:'/entrar',permanent:true}]}, async headers(){return [{source:'/((?!ficheiros/).*)',headers:[{key:'X-Content-Type-Options',value:'nosniff'},{key:'X-Frame-Options',value:'DENY'},{key:'Strict-Transport-Security',value:'max-age=63072000'},{key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},{key:'X-Robots-Tag',value:'noindex, nofollow'},{key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")'},{key:'Content-Security-Policy',value:CSP}]},{source:'/ficheiros/:path*',headers:[{key:'Content-Security-Policy',value:"default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'none'"},{key:'X-Frame-Options',value:'DENY'},{key:'Strict-Transport-Security',value:'max-age=63072000'}]},{source:'/:ficheiro*(svg|png|webp|jpg|jpeg|ico)',headers:[{key:'Cache-Control',value:'public, max-age=604800, stale-while-revalidate=2592000'}]}]}};
export default config;
