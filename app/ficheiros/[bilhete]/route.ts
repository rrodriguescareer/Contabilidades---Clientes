import { abrirFicheiro, receberFicheiro } from '@/lib/bd';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/* Os ficheiros entram e saem por aqui, com um endereço assinado que só serve
   para um ficheiro e por pouco tempo (lib/bd/armazem.ts). */
type Contexto = { params: Promise<{ bilhete: string }> };
export async function GET(_: Request, { params }: Contexto) { return abrirFicheiro((await params).bilhete); }
export async function PUT(pedido: Request, { params }: Contexto) { return receberFicheiro((await params).bilhete, pedido); }
