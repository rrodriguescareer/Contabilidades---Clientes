/* Os emails da própria conta: confirmar, recuperar, convidar e mudar de
   endereço. Saem pelo Resend, como os outros, com o mesmo desenho de antes. */

export type TipoDeLigacao = 'signup' | 'recovery' | 'invite' | 'email_change';

const REMETENTE = process.env.MAIL_CONTAS || 'RR Contabilidade <irs@rr-contabilidade.com>';
const CONTACTO = 'contabilidade.rubenrodrigues@gmail.com';

const TEXTOS: Record<TipoDeLigacao, { assunto: string; entrada: string; sobre: string; titulo: string; texto: string[]; botao: string; nota: string }> = {
  signup: {
    assunto: 'Confirme o seu email', entrada: 'Falta um passo para ativar a sua conta.', sobre: 'Criar conta', titulo: 'Falta um passo para começar.',
    texto: ['Recebemos o seu registo nas plataformas RR. Confirme o email para ativar a conta.',
      'A seguir pode preencher os dados pessoais, criar o agregado e enviar os documentos ao seu ritmo: não precisa de esperar por aprovação.'],
    botao: 'Confirmar o meu email', nota: 'A ligação é válida durante 24 horas. Se não criou esta conta, ignore esta mensagem: sem a confirmação, nada é ativado.',
  },
  recovery: {
    assunto: 'Recuperar o acesso', entrada: 'Defina uma nova palavra-passe.', sobre: 'Recuperar acesso', titulo: 'Vamos repor a sua palavra-passe.',
    texto: ['Recebemos um pedido para alterar a palavra-passe da sua conta. Use o botão abaixo para definir uma nova.', 'A ligação é válida durante uma hora e só pode ser usada uma vez.'],
    botao: 'Definir nova palavra-passe', nota: 'Se não fez este pedido, ignore esta mensagem: a sua palavra-passe mantém-se tal como está.',
  },
  invite: {
    assunto: 'O seu acesso está pronto', entrada: 'Defina a palavra-passe e entre.', sobre: 'Convite de acesso', titulo: 'O seu acesso está à sua espera.',
    texto: ['Foi-lhe dado acesso às plataformas RR. Confirme o email e defina a sua palavra-passe para entrar.',
      'As áreas que vai encontrar dependem dos acessos que lhe foram atribuídos. Se faltar alguma, contacte o contabilista.'],
    botao: 'Ativar o meu acesso', nota: 'A ligação é válida durante sete dias. Não a partilhe: dá acesso à sua conta. Se não estava à espera deste convite, ignore a mensagem.',
  },
  email_change: {
    assunto: 'Confirmar o novo email', entrada: 'Confirme a alteração do endereço da conta.', sobre: 'Alterar email', titulo: 'Confirme o seu novo endereço.',
    texto: ['Foi pedida a alteração do email associado à sua conta. Confirme para que a mudança passe a valer.', 'Até confirmar, o endereço antigo continua a ser o da conta.'],
    botao: 'Confirmar o novo email', nota: `A ligação é válida durante 24 horas. Se não pediu esta alteração, não a abra e avise ${CONTACTO}.`,
  },
};

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LETRA = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function htmlDaConta(tipo: TipoDeLigacao, ligacao: string) {
  const t = TEXTOS[tipo];
  const url = esc(ligacao);
  const p = (x: string) => `<p style="margin:0 0 14px">${esc(x)}</p>`;
  return `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.assunto)}</title></head>
<body style="margin:0;padding:0;background:#F3F7FD">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(t.entrada)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F3F7FD"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#FFFFFF;border-radius:18px;overflow:hidden">
<tr><td style="background:#0A2344;padding:26px 32px"><img src="${(process.env.NEXT_PUBLIC_IRS_URL || 'https://irs.rr-contabilidade.com').replace(/\/$/, '')}/email-rr.png" height="36" alt="RR." style="display:block;height:36px;border:0"></td></tr>
<tr><td style="padding:36px 32px 8px;${LETRA}"><p style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:1.2px;color:#2867F8;text-transform:uppercase">${esc(t.sobre)}</p>
<h1 style="margin:0;font-size:25px;line-height:1.22;font-weight:800;letter-spacing:-.5px;color:#0A2344">${esc(t.titulo)}</h1></td></tr>
<tr><td style="padding:14px 32px 0;${LETRA};font-size:15px;line-height:1.62;color:#11223C">${t.texto.map(p).join('')}</td></tr>
<tr><td style="padding:20px 32px 4px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#2867F8;border-radius:10px"><a href="${url}" style="display:inline-block;padding:15px 28px;${LETRA};font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none">${esc(t.botao)}</a></td></tr></table></td></tr>
<tr><td style="padding:22px 32px 0;${LETRA};font-size:12.5px;line-height:1.6;color:#52647D"><p style="margin:0">Se o botão não funcionar, copie esta ligação para o browser:<br><span style="word-break:break-all">${url}</span></p></td></tr>
<tr><td style="padding:24px 32px 32px;${LETRA};font-size:12.5px;line-height:1.65;color:#52647D"><p style="margin:0 0 12px;padding-top:18px;border-top:1px solid #E4EBF6">${esc(t.nota)}</p>
<p style="margin:0;color:#11223C;font-weight:700">Rúben Miguel da Silva Duarte Meirinho Rodrigues</p><p style="margin:2px 0 0">Contabilista Certificado n.º 106297 · Maia, Porto<br><a href="mailto:${CONTACTO}" style="color:#52647D">${CONTACTO}</a></p></td></tr>
</table></td></tr></table></body></html>`;
}

/** Envia e diz se saiu. Nunca regista a ligação: quem a tiver entra na conta. */
export async function enviarEmailDaConta(tipo: TipoDeLigacao, para: string, ligacao: string): Promise<boolean> {
  const chave = process.env.RESEND_API_KEY || '';
  if (!/^re_/.test(chave)) { console.error(JSON.stringify({ event: 'rr_email_conta_falhou', tipo, erro: 'RESEND_API_KEY em falta' })); return false; }
  const t = TEXTOS[tipo];
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: REMETENTE, to: [para], reply_to: CONTACTO, subject: t.assunto, html: htmlDaConta(tipo, ligacao),
        text: [t.titulo, '', ...t.texto, '', `${t.botao}: ${ligacao}`, '', t.nota, '', '—', 'Rúben Meirinho Rodrigues · Contabilista Certificado n.º 106297'].join('\n') }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    if (r.ok) return true;
    console.error(JSON.stringify({ event: 'rr_email_conta_falhou', tipo, estado: r.status, erro: (await r.text()).slice(0, 300) }));
  } catch (e) {
    console.error(JSON.stringify({ event: 'rr_email_conta_falhou', tipo, erro: String((e as Error)?.message || e) }));
  }
  return false;
}
