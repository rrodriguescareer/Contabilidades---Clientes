import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/* Tudo o que se cifra ou assina aqui sai de uma só chave, a mesma nas três
   aplicações: INTEGRATION_ENCRYPTION_KEY (64 algarismos hexadecimais). */

function chave(uso: string) {
  const raiz = process.env.INTEGRATION_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(raiz)) throw new Error('INTEGRATION_ENCRYPTION_KEY em falta.');
  return createHmac('sha256', Buffer.from(raiz, 'hex')).update(`rr:${uso}`).digest();
}

export const resumo = (t: string) => createHash('sha256').update(t).digest();
export const codigoNovo = () => randomBytes(32).toString('base64url');

export function cifrar(texto: string, dono: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chave('contas'), iv).setAAD(Buffer.from(dono));
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64url')).join('.');
}
export function decifrar(cifrado: string, dono: string) {
  const [iv, marca, dados] = cifrado.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', chave('contas'), iv).setAAD(Buffer.from(dono));
  d.setAuthTag(marca);
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
}

/** Um bilhete assinado: diz o que se pode fazer, e até quando. */
export function assinar(uso: string, dados: object) {
  const corpo = Buffer.from(JSON.stringify(dados)).toString('base64url');
  return `${corpo}.${createHmac('sha256', chave(uso)).update(corpo).digest('base64url')}`;
}
export function conferir<T extends { ate: number }>(uso: string, bilhete: string): T | null {
  const [corpo, marca] = String(bilhete).split('.');
  if (!corpo || !marca) return null;
  const certa = createHmac('sha256', chave(uso)).update(corpo).digest();
  const dada = Buffer.from(marca, 'base64url');
  if (certa.length !== dada.length || !timingSafeEqual(certa, dada)) return null;
  try {
    const d = JSON.parse(Buffer.from(corpo, 'base64url').toString()) as T;
    return typeof d.ate === 'number' && d.ate > Date.now() ? d : null;
  } catch { return null; }
}
