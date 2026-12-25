/**
 * /admin's calendar and day view (dayStats.ts has the figures and the rules).
 *
 *   GET /api/admin/days?from=YYYY-MM-DD&to=YYYY-MM-DD   a row per day, the last 30 days if not said
 *   GET /api/admin/day?day=YYYY-MM-DD                   one day in full
 *
 * Both behind the same gate as every other admin read, and never cached.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { parseDay, parseRange, type DayStats } from './dayStats';

export function registerDayRoutes(app: FastifyInstance, deps: { adminAccess: (req: FastifyRequest) => Promise<boolean>; stats: DayStats }): void {
  const allowed = async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    reply.header('cache-control', 'no-store');
    if (await deps.adminAccess(req)) return true;
    await reply.code(403).send({ error: 'admin access required' });
    return false;
  };

  app.get('/api/admin/days', async (req, reply) => {
    if (!(await allowed(req, reply))) return reply;
    const range = parseRange(req.query as { from?: unknown; to?: unknown });
    if ('error' in range) return reply.code(400).send(range);
    return reply.send(await deps.stats.days(range.from, range.to));
  });

  app.get('/api/admin/day', async (req, reply) => {
    if (!(await allowed(req, reply))) return reply;
    const asked = parseDay((req.query as { day?: unknown }).day);
    if ('error' in asked) return reply.code(400).send(asked);
    return reply.send(await deps.stats.day(asked.day));
  });
}
