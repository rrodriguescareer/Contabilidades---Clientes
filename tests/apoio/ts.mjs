/* Deixa os testes importarem os ficheiros .ts como a aplicação os importa:
   sem extensão, pela pasta ou por «@/». Usar com `await import(...)`. */
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const raiz = new URL('../../', import.meta.url);
registerHooks({
  resolve(nome, contexto, seguinte) {
    if (/^(\.{1,2}|@)\//.test(nome) && !/\.(ts|mjs|js|json)$/.test(nome)) {
      const base = nome.startsWith('@/') ? new URL(nome.slice(2), raiz) : new URL(nome, contexto.parentURL);
      for (const fim of ['.ts', '/index.ts']) if (existsSync(fileURLToPath(base.href + fim))) return seguinte(base.href + fim, contexto);
    }
    return seguinte(nome, contexto);
  },
});
