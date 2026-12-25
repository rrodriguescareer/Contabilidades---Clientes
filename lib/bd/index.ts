import { Balde } from './armazem';
import { Consulta, chamar, type Linha } from './consulta';
import { Contas, SEM_FRASCO, type Frasco } from './contas';
import { ANONIMO, SERVIDOR, type Quem } from './ligacao';

/** A base de dados vista por uma pessoa (ou pelo servidor). */
export class Cliente {
  readonly storage: { from(balde: string): Balde };
  readonly auth: Contas;
  private quem: () => Promise<Quem>;
  constructor(quem: () => Promise<Quem>, auth: Contas) {
    this.quem = quem;
    this.auth = auth;
    this.storage = { from: (balde) => new Balde(this.quem, balde) };
  }
  from(tabela: string) { return new Consulta(this.quem, tabela); }
  rpc(funcao: string, args: Linha = {}) { return chamar(this.quem, funcao, args); }
}

/** Com a sessão que vier no cookie; sem ela, só vê o que é público. */
export function clienteDaSessao(frasco: Frasco) {
  const contas = new Contas(frasco);
  return new Cliente(() => contas.quem(), contas);
}
/** O próprio servidor: não passa pelas regras de acesso. Usar com cuidado. */
export const clienteDoServidor = () => new Cliente(async () => SERVIDOR, new Contas(SEM_FRASCO));
/** Sem sessão nenhuma. */
export const clientePublico = () => new Cliente(async () => ANONIMO, new Contas(SEM_FRASCO));

export { baseConfigurada, pool } from './ligacao';
export { DIAS_DE_SESSAO, renovarSessao, sessaoDoCodigo, type Frasco } from './contas';
export { abrirFicheiro, receberFicheiro } from './armazem';
export type { Linha } from './consulta';
