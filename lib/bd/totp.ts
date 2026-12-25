import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import qrcode from 'qrcode-generator';

/* Os códigos de 6 algarismos das aplicações de autenticação (RFC 6238). */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function segredoNovo() {
  let bits = '';
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{5}/g) ?? []).map((x) => BASE32[parseInt(x, 2)]).join('');
}

function bytes(segredo: string) {
  let bits = '';
  for (const l of segredo.toUpperCase().replace(/=+$/, '')) bits += BASE32.indexOf(l).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}

export function codigoDoPasso(segredo: string, passo: number) {
  const m = Buffer.alloc(8);
  m.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', bytes(segredo)).update(m).digest();
  const i = h[h.length - 1] & 15;
  return String((h.readUInt32BE(i) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** O passo a que o código corresponde (o atual, o anterior ou o seguinte), ou
    null. Um passo já usado não volta a servir. */
export function passoDoCodigo(segredo: string, codigo: string, ultimo: number, agora = Date.now()) {
  if (!/^\d{6}$/.test(codigo)) return null;
  const atual = Math.floor(agora / 30_000);
  for (const passo of [atual, atual - 1, atual + 1]) {
    if (passo > ultimo && timingSafeEqual(Buffer.from(codigoDoPasso(segredo, passo)), Buffer.from(codigo))) return passo;
  }
  return null;
}

export function enderecoTotp(segredo: string, emissor: string, conta: string) {
  return `otpauth://totp/${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}?${new URLSearchParams({ secret: segredo, issuer: emissor, algorithm: 'SHA1', digits: '6', period: '30' })}`;
}

/** O QR code, numa imagem que segue dentro da própria página. */
export function qrSvg(texto: string) {
  const q = qrcode(0, 'M');
  q.addData(texto);
  q.make();
  return `data:image/svg+xml;base64,${Buffer.from(q.createSvgTag({ cellSize: 4, margin: 8, scalable: true })).toString('base64')}`;
}
