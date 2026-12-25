import { pool } from '@/lib/bd';

export const dynamic = 'force-dynamic';

/** O Coolify só manda pessoas para esta aplicação se ela chegar à base. */
export async function GET() {
  try {
    await pool().query('select 1');
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
