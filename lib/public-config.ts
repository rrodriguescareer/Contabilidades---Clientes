import { baseConfigurada } from './bd';

/** Se a aplicação tem base de dados. Sem ela, as páginas dizem que o serviço
    está indisponível em vez de rebentarem. */
export const configuration = () => baseConfigurada();
