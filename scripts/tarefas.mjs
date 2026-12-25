/* O relógio da Secretária. O Coolify corre isto de hora a hora dentro do
   contentor da gestão: chama a própria aplicação com um pedido assinado, que
   só vale um minuto. */
import { createHmac } from 'node:crypto';

const chave = Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY || '', 'hex');
if (chave.length !== 32) { console.error('INTEGRATION_ENCRYPTION_KEY em falta.'); process.exit(1); }
const corpo = Buffer.from(JSON.stringify({ ate: Date.now() + 60_000 })).toString('base64url');
const uso = createHmac('sha256', chave).update('rr:tarefas').digest();
const bilhete = `${corpo}.${createHmac('sha256', uso).update(corpo).digest('base64url')}`;
const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/secretaria/tarefas`, { method: 'POST', headers: { 'x-rr-tarefas': bilhete }, signal: AbortSignal.timeout(55_000) });
console.log(r.status, await r.text());
process.exit(r.ok ? 0 : 1);
