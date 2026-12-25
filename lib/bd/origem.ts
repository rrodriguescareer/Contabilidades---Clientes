/* De que endereço vem um pedido, para travar quem anda a adivinhar.
 *
 * À frente está o Traefik do servidor, que escreve no fim de X-Forwarded-For o
 * endereço de quem lhe ligou. Quando esse alguém é a Cloudflare, o verdadeiro
 * vem em CF-Connecting-IP; vindo de outro sítio, esse cabeçalho não se usa,
 * porque qualquer um o pode inventar. */

// https://www.cloudflare.com/ips-v4 e ips-v6
const V4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'];
const V6 = ['2400:cb00:', '2606:4700:', '2803:f800:', '2405:b500:', '2405:8100:', '2a06:98c', '2c0f:f248:'];
const numero = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);

export function daCloudflare(ip: string) {
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) {
    return V4.some((r) => { const [base, bits] = r.split('/'); const t = 2 ** (32 - Number(bits)); return Math.floor(numero(v4) / t) === Math.floor(numero(base) / t); });
  }
  return V6.some((p) => ip.toLowerCase().startsWith(p));
}

export function origemDoPedido(h: { get(nome: string): string | null }) {
  const ultimo = h.get('x-forwarded-for')?.split(',').pop()?.trim() || '';
  const real = h.get('cf-connecting-ip')?.trim();
  return (real && ultimo && daCloudflare(ultimo) ? real : ultimo) || 'local';
}
