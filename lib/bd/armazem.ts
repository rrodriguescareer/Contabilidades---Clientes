import { assinar, conferir } from './cifra';
import { SERVIDOR, como, erroBd, vestir, type ErroBd, type Quem } from './ligacao';

/* Os ficheiros dos clientes, guardados na base (esquema storage).
 *
 * Quem pode ler, enviar ou apagar é decidido pelas regras de acesso da base,
 * com o papel de quem pede. Para o browser ver ou enviar um ficheiro recebe um
 * endereço assinado desta aplicação (/ficheiros/…), que serve só para aquele
 * ficheiro e por pouco tempo. */

type Leitura = { b: string; n: string; d?: string; ate: number };
type Envio = { b: string; n: string; dono: string | null; ate: number };
type R<T> = Promise<{ data: T; error: null } | { data: null; error: ErroBd }>;

const naoHa = (): { data: null; error: ErroBd } => ({ data: null, error: { code: '404', message: 'Object not found', details: null, hint: null } });
const caminhoValido = (n: string) => n.length > 0 && n.length <= 1024 && !n.startsWith('/') && !n.split('/').includes('..');
const DUAS_HORAS = 2 * 60 * 60 * 1000;

export class Balde {
  private quem: () => Promise<Quem>;
  private balde: string;
  constructor(quem: () => Promise<Quem>, balde: string) { this.quem = quem; this.balde = balde; }

  private async existe(caminho: string) {
    return como(await this.quem(), async (c) => Boolean((await c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [this.balde, caminho])).rowCount));
  }

  /** Um endereço para abrir o ficheiro durante `segundos`. */
  async createSignedUrl(caminho: string, segundos: number, opcoes?: { download?: string }): R<{ signedUrl: string }> {
    try {
      if (!(await this.existe(caminho))) return naoHa();
      const bilhete = assinar('ler', { b: this.balde, n: caminho, d: opcoes?.download, ate: Date.now() + segundos * 1000 } satisfies Leitura);
      return { data: { signedUrl: `/ficheiros/${bilhete}` }, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  /** Um endereço para o browser enviar o ficheiro. A base diz se quem pede o
      pode criar: experimenta-se e desfaz-se. */
  async createSignedUploadUrl(caminho: string): R<{ signedUrl: string; path: string }> {
    try {
      if (!caminhoValido(caminho)) return naoHa();
      const quem = await this.quem();
      await como(quem, async (c) => {
        await c.query('savepoint ensaio');
        await c.query('insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)', [this.balde, caminho, quem.sub ?? null]);
        await c.query('rollback to savepoint ensaio');
      });
      const bilhete = assinar('enviar', { b: this.balde, n: caminho, dono: quem.sub ?? null, ate: Date.now() + DUAS_HORAS } satisfies Envio);
      return { data: { signedUrl: `/ficheiros/${bilhete}`, path: caminho }, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  async upload(caminho: string, conteudo: Uint8Array | ArrayBuffer | Blob, { contentType }: { contentType: string; upsert?: boolean }): R<{ path: string }> {
    try {
      const bytes = Buffer.from(new Uint8Array(conteudo instanceof Blob ? await conteudo.arrayBuffer() : conteudo));
      await guardar(await this.quem(), this.balde, caminho, contentType, bytes);
      return { data: { path: caminho }, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  async download(caminho: string): R<Blob> {
    try {
      if (!(await this.existe(caminho))) return naoHa();
      const f = await ler(this.balde, caminho);
      return f ? { data: new Blob([new Uint8Array(f.bytes)], { type: f.mime }), error: null } : naoHa();
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  /** O princípio do ficheiro, para confirmar de que tipo é mesmo. */
  async primeirosBytes(caminho: string, quantos = 16): Promise<Uint8Array | null> {
    try {
      if (!(await this.existe(caminho))) return null;
      const { rows } = await como(SERVIDOR, (c) => c.query(
        'select substring(k.bytes from 1 for $3) as b from storage.objects o join storage.contents k on k.object_id = o.id where o.bucket_id = $1 and o.name = $2', [this.balde, caminho, quantos]));
      return rows[0] ? new Uint8Array(rows[0].b) : null;
    } catch { return null; }
  }

  async remove(caminhos: string[]): R<{ name: string }[]> {
    try {
      const { rows } = await como(await this.quem(), (c) => c.query('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [this.balde, caminhos]));
      return { data: rows, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  async copy(de: string, para: string): R<{ path: string }> {
    try {
      const f = (await this.existe(de)) ? await ler(this.balde, de) : null;
      if (!f) return naoHa();
      await guardar(await this.quem(), this.balde, para, f.mime, f.bytes);
      return { data: { path: para }, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }

  /** O que há dentro de uma pasta: os nomes do nível a seguir. */
  async list(pasta: string, { limit = 100 }: { limit?: number } = {}): R<{ name: string }[]> {
    try {
      const inicio = pasta ? `${pasta.replace(/\/$/, '')}/` : '';
      const { rows } = await como(await this.quem(), (c) => c.query(
        `select distinct split_part(substring(name from $3::int), '/', 1) as name from storage.objects where bucket_id = $1 and starts_with(name, $2) order by 1 limit $4`,
        [this.balde, inicio, inicio.length + 1, limit]));
      return { data: rows, error: null };
    } catch (e) { return { data: null, error: erroBd(e) }; }
  }
}

/** Guarda o ficheiro com as permissões de `quem`; o conteúdo fica do lado do
    servidor, na mesma transação. */
async function guardar(quem: Quem, balde: string, caminho: string, mime: string, bytes: Buffer, dono = quem.sub ?? null) {
  if (!caminhoValido(caminho)) throw Object.assign(new Error('Caminho inválido.'), { code: '22023' });
  await como(quem, async (c) => {
    const id = crypto.randomUUID();
    await c.query('insert into storage.objects (id, bucket_id, name, owner, metadata) values ($1, $2, $3, $4, $5)',
      [id, balde, caminho, dono, JSON.stringify({ size: bytes.length, mimetype: mime })]);
    await c.query(vestir(SERVIDOR));
    const { rows } = await c.query('select file_size_limit, allowed_mime_types from storage.buckets where id = $1', [balde]);
    const b = rows[0] as { file_size_limit: number | null; allowed_mime_types: string[] | null } | undefined;
    if (!b || !bytes.length || (b.file_size_limit && bytes.length > b.file_size_limit)) throw Object.assign(new Error('Tamanho não permitido.'), { code: '22023' });
    if (b.allowed_mime_types && !b.allowed_mime_types.includes(mime)) throw Object.assign(new Error('Tipo não permitido.'), { code: '22023' });
    await c.query('insert into storage.contents (object_id, bytes) values ($1, $2)', [id, bytes]);
  });
}

async function ler(balde: string, caminho: string) {
  const { rows } = await como(SERVIDOR, (c) => c.query(
    `select k.bytes, coalesce(o.metadata->>'mimetype', 'application/octet-stream') as mime from storage.objects o join storage.contents k on k.object_id = o.id where o.bucket_id = $1 and o.name = $2`, [balde, caminho]));
  return rows[0] as { bytes: Buffer; mime: string } | undefined;
}

/* ------------------------------------------------------------ a porta /ficheiros */

const NADA = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const recusar = (estado: number, texto: string) => new Response(texto, { status: estado, headers: { ...NADA, 'Content-Type': 'text/plain; charset=utf-8' } });

export async function abrirFicheiro(bilhete: string): Promise<Response> {
  const p = conferir<Leitura>('ler', bilhete);
  if (!p) return recusar(403, 'Esta ligação expirou. Volte à página e abra o documento de novo.');
  const f = await ler(p.b, p.n);
  if (!f) return recusar(404, 'Documento indisponível.');
  const nome = (p.d || p.n.split('/').pop() || 'documento').replace(/[\r\n"\\]/g, '');
  return new Response(new Uint8Array(f.bytes), {
    headers: {
      ...NADA, 'Content-Type': f.mime, 'Content-Length': String(f.bytes.length),
      'Content-Disposition': `${p.d ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
    },
  });
}

const MAXIMO = 12 * 1024 * 1024;
export async function receberFicheiro(bilhete: string, pedido: Request): Promise<Response> {
  const p = conferir<Envio>('enviar', bilhete);
  if (!p) return recusar(403, 'O envio expirou. Tente de novo.');
  if (Number(pedido.headers.get('content-length') ?? 0) > MAXIMO) return recusar(413, 'Ficheiro demasiado grande.');
  const bytes = Buffer.from(await pedido.arrayBuffer());
  if (!bytes.length || bytes.length > MAXIMO) return recusar(413, 'Ficheiro demasiado grande.');
  try {
    // A permissão foi conferida quando o endereço foi passado; aqui guarda-se.
    await guardar(SERVIDOR, p.b, p.n, (pedido.headers.get('content-type') || '').split(';')[0].trim(), bytes, p.dono);
    return Response.json({ ok: true }, { headers: NADA });
  } catch (e) {
    const { code, message } = erroBd(e);
    if (code === '23505') return recusar(409, 'Este ficheiro já tinha sido enviado.');
    if (code === '22023') return recusar(400, message);
    console.error(JSON.stringify({ event: 'rr_ficheiro_por_guardar', codigo: code, erro: message }));
    return recusar(500, 'Não foi possível guardar o ficheiro.');
  }
}
