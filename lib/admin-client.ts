import 'server-only';
import { baseConfigurada, clienteDoServidor } from './bd';

export const adminConfigured = () => baseConfigurada();

/** O servidor a agir por si, sem as regras de acesso de uma pessoa. Só depois
    de confirmar quem pede. */
export function adminClient() {
  if (!baseConfigurada()) throw new Error('Serviço administrativo indisponível.');
  return clienteDoServidor();
}
