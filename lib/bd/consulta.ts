import { escapeIdentifier as id, type PoolClient } from 'pg';
import { como, erroBd, type ErroBd, type Quem } from './ligacao';

/* As consultas às tabelas, escritas como sempre estiveram nas páginas:
 *
 *   client.from('companies').select('id,name,contactos:people(email)').eq('id', x)
 *
 * Os nomes entram no SQL sempre entre aspas e os valores sempre como
 * parâmetros. As linhas saem da base já em JSON, com o mesmo formato de datas
 * e números de antes. O que cada pessoa vê é decidido pela base. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Linha = Record<string, any>;
/** Uma linha lida: os tipos são os que a página lhe der. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Lida = any;
export type Resultado<T> = { data: T; error: null; count: number | null } | { data: null; error: ErroBd; count: null };

type Coluna = { tipo: 'coluna'; nome: string } | { tipo: 'tudo' } | { tipo: 'relacao'; alias: string; tabela: string; colunas: Coluna[] };

const NOME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const nome = (n: string) => {
  if (!NOME.test(n)) throw Object.assign(new Error(`Nome inválido: ${n}`), { code: '42601' });
  return id(n);
};

/** «id,nome,empresa:companies(name)» em colunas e relações. */
export function lerColunas(texto: string): Coluna[] {
  const partes: string[] = [];
  let nivel = 0;
  let atual = '';
  for (const c of texto) {
    if (c === '(') nivel++;
    if (c === ')') nivel--;
    if (c === ',' && nivel === 0) { partes.push(atual); atual = ''; } else atual += c;
  }
  partes.push(atual);
  return partes.map((p) => p.trim()).filter(Boolean).map((p): Coluna => {
    if (p === '*') return { tipo: 'tudo' };
    const r = /^(?:(\w+)\s*:\s*)?(\w+)\s*\(([\s\S]*)\)$/.exec(p);
    if (r) return { tipo: 'relacao', alias: r[1] || r[2], tabela: r[2], colunas: lerColunas(r[3]) };
    nome(p);
    return { tipo: 'coluna', nome: p };
  });
}

type Relacao = { de: string; para: string; colunas: [string, string][] };
type Esquema = { relacoes: Relacao[]; chaves: Map<string, string[]> };
let esquema: Promise<Esquema> | null = null;

/** As chaves estrangeiras e primárias, lidas uma vez à própria base. */
async function lerEsquema(c: PoolClient): Promise<Esquema> {
  esquema ??= (async () => {
    const { rows } = await c.query(`
      select r.relname as de, f.relname as para, k.contype::text as tipo,
             (select json_agg(json_build_array(a.attname, b.attname) order by u.o)
                from unnest(k.conkey) with ordinality u(n, o)
                join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n
                left join pg_attribute b on b.attrelid = k.confrelid and b.attnum = k.confkey[u.o]) as colunas
        from pg_constraint k join pg_class r on r.oid = k.conrelid left join pg_class f on f.oid = k.confrelid
       where r.relnamespace = 'public'::regnamespace and k.contype in ('f', 'p')`);
    return {
      relacoes: rows.filter((x) => x.tipo === 'f').map((x) => ({ de: x.de, para: x.para, colunas: x.colunas })),
      chaves: new Map(rows.filter((x) => x.tipo === 'p').map((x) => [x.de as string, (x.colunas as [string][]).map((y) => y[0])])),
    };
  })().catch((e) => { esquema = null; throw e; });
  return esquema;
}

const temRelacao = (cs: Coluna[]): boolean => cs.some((c) => c.tipo === 'relacao');
let contador = 0;

/** A expressão JSON de uma linha da tabela `t`, com as relações pedidas. */
function linhaJson(cs: Coluna[], tabela: string, t: string, e: Esquema | null): string {
  const pecas: string[] = [];
  let pares: string[] = [];
  const fechar = () => { if (pares.length) { pecas.push(`jsonb_build_object(${pares.join(', ')})`); pares = []; } };
  for (const c of cs) {
    if (c.tipo === 'tudo') { fechar(); pecas.push(`to_jsonb(${t})`); continue; }
    if (c.tipo === 'coluna') pares.push(`'${c.nome}', ${t}.${id(c.nome)}`);
    else {
      const a = `r${(contador = (contador + 1) % 1e6)}`;
      const umPara = e!.relacoes.filter((r) => r.de === tabela && r.para === c.tabela);
      const muitos = e!.relacoes.filter((r) => r.de === c.tabela && r.para === tabela);
      // Com várias chaves entre as duas tabelas, a mais simples: a de uma coluna só.
      const r = [...umPara, ...muitos].sort((x, y) => x.colunas.length - y.colunas.length)[0];
      if (!r) throw Object.assign(new Error(`Sem relação entre ${tabela} e ${c.tabela}`), { code: 'PGRST200' });
      const dentro = linhaJson(c.colunas, c.tabela, a, e);
      const um = umPara.includes(r);
      const onde = r.colunas.map(([x, y]) => (um ? `${a}.${id(y)} = ${t}.${id(x)}` : `${a}.${id(x)} = ${t}.${id(y)}`)).join(' and ');
      pares.push(`'${c.alias}', (select ${um ? dentro : `coalesce(jsonb_agg(${dentro}), '[]'::jsonb)`} from public.${nome(c.tabela)} ${a} where ${onde}${um ? ' limit 1' : ''})`);
    }
    if (pares.length >= 40) fechar(); // uma função não aceita mais de 100 argumentos
  }
  fechar();
  return pecas.join(' || ') || `'{}'::jsonb`;
}

/** Os operadores de um filtro escrito em texto: «company_id.is.null,name.ilike."%a, b%"». */
export function lerOu(texto: string): { coluna: string; op: string; valor: string }[] {
  const fora: { coluna: string; op: string; valor: string }[] = [];
  let i = 0;
  while (i < texto.length) {
    const m = /^(\w+)\.(eq|neq|gt|gte|lt|lte|like|ilike|is)\./.exec(texto.slice(i));
    if (!m) throw Object.assign(new Error(`Filtro mal escrito: ${texto}`), { code: 'PGRST100' });
    i += m[0].length;
    let valor = '';
    if (texto[i] === '"') {
      for (i++; i < texto.length && texto[i] !== '"'; i++) { if (texto[i] === '\\') i++; valor += texto[i]; }
      i++;
    } else while (i < texto.length && texto[i] !== ',') valor += texto[i++];
    if (i < texto.length && texto[i] !== ',') throw Object.assign(new Error(`Filtro mal escrito: ${texto}`), { code: 'PGRST100' });
    i++;
    fora.push({ coluna: m[1], op: m[2], valor });
  }
  return fora;
}

const SIMBOLO: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };
const constante = (v: unknown) => {
  const t = String(v);
  if (!['null', 'true', 'false'].includes(t)) throw Object.assign(new Error(`Valor inválido: ${t}`), { code: 'PGRST100' });
  return t;
};
/** Um objeto comparado com uma coluna vai em JSON; o resto como está. */
const parametro = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) ? JSON.stringify(v) : v);

type Filtro = (p: (v: unknown) => string) => string;
type Operacao = 'select' | 'insert' | 'update' | 'upsert' | 'delete';

export class Consulta<T = Lida[]> implements PromiseLike<Resultado<T>> {
  private op: Operacao = 'select';
  private colunas: string | null = null;
  private filtros: Filtro[] = [];
  private ordens: string[] = [];
  private maximo: number | null = null;
  private salto = 0;
  private uma: 'uma' | 'talvez' | null = null;
  private contar = false;
  private soContar = false;
  private valores: Linha[] = [];
  private conflito: string | null = null;
  private ignorar = false;

  private quem: () => Promise<Quem>;
  private tabela: string;
  constructor(quem: () => Promise<Quem>, tabela: string) { nome(tabela); this.quem = quem; this.tabela = tabela; }

  select(colunas = '*', opcoes: { count?: 'exact'; head?: boolean } = {}): Consulta<Lida[]> {
    this.colunas = colunas;
    this.contar = opcoes.count === 'exact';
    this.soContar = Boolean(opcoes.head);
    return this as unknown as Consulta<Lida[]>;
  }
  insert(valores: Linha | Linha[]): Consulta<null> { return this.escrever('insert', valores); }
  update(valores: Linha): Consulta<null> { return this.escrever('update', valores); }
  upsert(valores: Linha | Linha[], opcoes: { onConflict?: string; ignoreDuplicates?: boolean } = {}): Consulta<null> {
    this.conflito = opcoes.onConflict ?? null;
    this.ignorar = Boolean(opcoes.ignoreDuplicates);
    return this.escrever('upsert', valores);
  }
  delete(): Consulta<null> { return this.escrever('delete', []); }

  private escrever(op: Operacao, valores: Linha | Linha[]) {
    this.op = op;
    // Como numa resposta JSON: os `undefined` desaparecem, as datas viram texto.
    this.valores = JSON.parse(JSON.stringify(Array.isArray(valores) ? valores : [valores]));
    return this as unknown as Consulta<null>;
  }

  private comparar(coluna: string, op: string, valor: unknown) {
    this.filtros.push((p) => `t.${nome(coluna)} ${SIMBOLO[op]} ${p(parametro(valor))}`);
    return this;
  }
  eq(c: string, v: unknown) { return this.comparar(c, 'eq', v); }
  neq(c: string, v: unknown) { return this.comparar(c, 'neq', v); }
  gt(c: string, v: unknown) { return this.comparar(c, 'gt', v); }
  gte(c: string, v: unknown) { return this.comparar(c, 'gte', v); }
  lt(c: string, v: unknown) { return this.comparar(c, 'lt', v); }
  lte(c: string, v: unknown) { return this.comparar(c, 'lte', v); }
  like(c: string, v: string) { return this.comparar(c, 'like', v); }
  ilike(c: string, v: string) { return this.comparar(c, 'ilike', v); }
  in(c: string, v: readonly unknown[]) {
    this.filtros.push((p) => (v.length ? `t.${nome(c)} = any(${p([...v])})` : 'false'));
    return this;
  }
  is(c: string, v: null | boolean) { this.filtros.push(() => `t.${nome(c)} is ${constante(v)}`); return this; }
  not(c: string, op: string, v: unknown) {
    this.filtros.push((p) => (op === 'is' ? `t.${nome(c)} is not ${constante(v)}` : `not (t.${nome(c)} ${SIMBOLO[op] ?? '='} ${p(parametro(v))})`));
    return this;
  }
  or(texto: string) {
    const partes = lerOu(texto);
    this.filtros.push((p) => `(${partes.map((x) => (x.op === 'is' ? `t.${nome(x.coluna)} is ${constante(x.valor)}` : `t.${nome(x.coluna)} ${SIMBOLO[x.op]} ${p(x.valor)}`)).join(' or ')})`);
    return this;
  }
  order(c: string, o: { ascending?: boolean; nullsFirst?: boolean } = {}) {
    this.ordens.push(`t.${nome(c)} ${o.ascending === false ? 'desc' : 'asc'}${o.nullsFirst === undefined ? '' : o.nullsFirst ? ' nulls first' : ' nulls last'}`);
    return this;
  }
  limit(n: number) { this.maximo = Math.max(0, Math.trunc(n)); return this; }
  range(de: number, ate: number) { this.salto = Math.max(0, Math.trunc(de)); this.maximo = Math.max(0, Math.trunc(ate) - this.salto + 1); return this; }
  single(): Consulta<Lida> { this.uma = 'uma'; return this as never; }
  maybeSingle(): Consulta<Lida> { this.uma = 'talvez'; return this as never; }

  private async correr(c: PoolClient): Promise<{ data: unknown; count: number | null }> {
    const params: unknown[] = [];
    const p = (v: unknown) => `$${params.push(v)}`;
    const t = `public.${id(this.tabela)}`;
    const colunas = this.colunas === null ? null : lerColunas(this.colunas);
    const precisaEsquema = (colunas && temRelacao(colunas)) || (this.op === 'upsert' && !this.conflito);
    const e = precisaEsquema ? await lerEsquema(c) : null;
    const onde = () => (this.filtros.length ? ` where ${this.filtros.map((f) => f(p)).join(' and ')}` : '');

    if (this.op === 'select') {
      let total: number | null = null;
      if (this.contar) {
        total = Number((await c.query(`select count(*) as n from ${t} t${onde()}`, params)).rows[0].n);
        if (this.soContar) return { data: null, count: total };
        params.length = 0;
      }
      const sql = `select ${linhaJson(colunas!, this.tabela, 't', e)} as j from ${t} t${onde()}`
        + (this.ordens.length ? ` order by ${this.ordens.join(', ')}` : '')
        + (this.maximo !== null ? ` limit ${this.maximo}` : '') + (this.salto ? ` offset ${this.salto}` : '');
      return { data: this.escolher((await c.query(sql, params)).rows), count: total };
    }

    if (colunas && temRelacao(colunas)) throw Object.assign(new Error('Relações só em leituras.'), { code: 'PGRST100' });
    const devolver = colunas ? ` returning ${linhaJson(colunas, this.tabela, 't', null)} as j` : '';
    let sql: string;
    if (this.op === 'delete') sql = `delete from ${t} t${onde()}${devolver}`;
    else {
      const campos = [...new Set(this.valores.flatMap((v) => Object.keys(v)))];
      const lista = campos.map(nome).join(', ');
      if (this.op === 'update') {
        if (!campos.length) return { data: colunas ? this.escolher([]) : null, count: null };
        const x = p(JSON.stringify(this.valores[0]));
        sql = `update ${t} t set ${campos.map((k) => `${id(k)} = x.${id(k)}`).join(', ')} from jsonb_populate_record(null::${t}, ${x}::jsonb) x${onde()}${devolver}`;
      } else {
        if (!this.valores.length) return { data: colunas ? this.escolher([]) : null, count: null };
        const x = p(JSON.stringify(this.valores));
        sql = campos.length
          ? `insert into ${t} as t (${lista}) select ${campos.map((k) => `x.${id(k)}`).join(', ')} from jsonb_populate_recordset(null::${t}, ${x}::jsonb) x`
          : `insert into ${t} as t default values`;
        if (this.op === 'upsert') {
          const chave = this.conflito ? this.conflito.split(',').map((k) => k.trim()) : e!.chaves.get(this.tabela) ?? [];
          sql += ` on conflict (${chave.map(nome).join(', ')}) do ${this.ignorar ? 'nothing' : `update set ${campos.map((k) => `${id(k)} = excluded.${id(k)}`).join(', ')}`}`;
        }
        sql += devolver;
      }
    }
    const r = await c.query(sql, params);
    return { data: colunas ? this.escolher(r.rows) : null, count: null };
  }

  private escolher(rows: { j: Linha }[]): unknown {
    const linhas = rows.map((r) => r.j);
    if (!this.uma) return linhas;
    if (linhas.length === 1) return linhas[0];
    if (linhas.length === 0 && this.uma === 'talvez') return null;
    throw Object.assign(new Error('Esperava-se uma linha.'), { code: 'PGRST116', detail: `${linhas.length} linhas` });
  }

  then<A = Resultado<T>, B = never>(ok?: ((v: Resultado<T>) => A | PromiseLike<A>) | null, falha?: ((e: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    const pedido = (async (): Promise<Resultado<T>> => {
      try {
        const { data, count } = await como(await this.quem(), (c) => this.correr(c));
        return { data: data as T, error: null, count };
      } catch (e) {
        return { data: null, error: erroBd(e), count: null };
      }
    })();
    return pedido.then(ok, falha);
  }
}

/* ------------------------------------------------------------ funções */

type Funcao = { nomes: string[]; tipos: string[]; opcionais: number; conjunto: boolean; vazia: boolean };
let funcoes: Promise<Map<string, Funcao[]>> | null = null;

function lerFuncoes(c: PoolClient) {
  funcoes ??= (async () => {
    const { rows } = await c.query(`
      select p.proname as nome, p.pronargdefaults as opcionais, p.proretset as conjunto, p.prorettype = 'void'::regtype as vazia,
             coalesce((select json_agg(coalesce(p.proargnames[u.o], '') order by u.o) from unnest(p.proargtypes) with ordinality u(t, o)), '[]') as nomes,
             coalesce((select json_agg(format_type(u.t, null) order by u.o) from unnest(p.proargtypes) with ordinality u(t, o)), '[]') as tipos
        from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'`);
    const m = new Map<string, Funcao[]>();
    for (const r of rows) m.set(r.nome, [...(m.get(r.nome) ?? []), r]);
    return m;
  })().catch((e) => { funcoes = null; throw e; });
  return funcoes;
}

async function escolherFuncao(c: PoolClient, f: string, dados: string[]) {
  const serve = (x: Funcao) => dados.every((k) => x.nomes.includes(k))
    && x.nomes.slice(0, x.nomes.length - x.opcionais).every((k) => dados.includes(k));
  let achada = (await lerFuncoes(c)).get(f)?.find(serve);
  if (!achada) { funcoes = null; achada = (await lerFuncoes(c)).get(f)?.find(serve); } // uma migração acabada de aplicar
  if (!achada) throw Object.assign(new Error(`A função ${f}(${dados.join(', ')}) não existe.`), { code: 'PGRST202' });
  return achada;
}

/** Chama uma função da base pelo nome, com os argumentos pelo nome. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function chamar(quem: () => Promise<Quem>, f: string, args: Linha = {}): Promise<Resultado<any>> {
  try {
    const data = await como(await quem(), async (c) => {
      const corpo = JSON.stringify(args);
      const dados = Object.keys(JSON.parse(corpo));
      const alvo = await escolherFuncao(c, f, dados);
      const origem = dados.length
        ? ` from jsonb_to_record($1::jsonb) as x(${dados.map((k) => `${id(k)} ${alvo.tipos[alvo.nomes.indexOf(k)]}`).join(', ')})` : '';
      const chamada = `public.${id(f)}(${dados.map((k) => `${id(k)} => x.${id(k)}`).join(', ')})`;
      const params = dados.length ? [corpo] : [];
      if (alvo.vazia) { await c.query(`select ${chamada}${origem}`, params); return null; }
      if (alvo.conjunto) return (await c.query(`select to_jsonb(y) as j${origem ? `${origem}, lateral` : ' from'} ${chamada} y`, params)).rows.map((r) => r.j);
      return (await c.query(`select to_jsonb(${chamada}) as j${origem}`, params)).rows[0]?.j ?? null;
    });
    return { data, error: null, count: null };
  } catch (e) {
    return { data: null, error: erroBd(e), count: null };
  }
}
