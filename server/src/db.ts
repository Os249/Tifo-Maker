import pg from 'pg';

/**
 * The server's Postgres pools.
 *
 * Two of them (performance plan P1.26):
 *
 *  - `app`, for requests: 20 connections; a request waits at most 5 s for one
 *    and a statement runs at most 10 s, as does a transaction left idle. The
 *    pool used to be pg's defaults: 10 connections, an unbounded wait and no
 *    statement limit, so a burst queued 100+ requests behind ten connections
 *    with no end, and one slow query could hold a connection for as long as
 *    it liked. Now the burst gets fast 503s and the slow query an error.
 *  - `maintenance`, for the work that is slow by nature and must never take
 *    the requests' connections: the schema at boot, purges and the Trash
 *    sweep, the admin dashboard's aggregates, account erasure. Two
 *    connections and a minute per statement. The admin page could otherwise
 *    take every connection the site has.
 *
 * Every error a timeout produces goes through the routes' error handler (no
 * driver message reaches a caller), and every check that reads the database
 * refuses when the read fails (audit round six, and the fail-closed review
 * that came with these limits).
 *
 * node-postgres emits 'error' when a connection dies: the database restarts,
 * Railway moves it, a network blip drops the socket. An EventEmitter 'error'
 * with no listener is thrown, so with no listener that one event killed the
 * whole process, every request in flight with it, followed by a 20-30 s reboot
 * (audit round six). Two listeners per pool, because there are two emitters.
 * The pool reports a client that dies while idle in it. A client that dies
 * while checked out (in the middle of a transaction) reports on itself, and
 * the pool does not listen to it then. With both, the query in flight fails
 * with an error, the dead client is dropped when it is released, and the next
 * query opens a new one.
 *
 * Only the message is logged: the error can carry connection details, and the
 * connection string carries the password.
 */
export type PoolRole = 'app' | 'maintenance';

export const POOL_SETTINGS: Record<PoolRole, pg.PoolConfig> = {
  app: {
    max: 20,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 60_000,
    keepAlive: true,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 10_000,
  },
  maintenance: {
    // Three, not two: on the first boot after a deploy the foreign-key index
    // build holds one for minutes, and erasure, the trash sweep and the admin
    // pages share the rest (found by the performance plan's security review).
    max: 3,
    connectionTimeoutMillis: 30_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    statement_timeout: 60_000,
    idle_in_transaction_session_timeout: 60_000,
  },
};

/** The database is known to be down (outage.ts): refused without trying. */
export class DatabaseDownError extends Error {
  readonly code = 'TIFO_DB_DOWN';
  constructor() {
    super('the database is down');
  }
}

/**
 * While `isDown` says so, the pool hands out no connection and answers at once.
 *
 * With the database gone, every query waited the pool's full 5 s before it
 * failed, so even the pages that can do without it took five seconds to open.
 *
 * Returns `cut`, called when it is found to be down: it closes every socket the
 * pool has. A frozen database (a disk that is gone, a stopped machine) leaves
 * them open and silent, its own statement_timeout is frozen with it, and a
 * query already sent would wait for ever, holding the visitor's page.
 */
export function gatePool(pool: pg.Pool, isDown: () => boolean): { cut: () => void } {
  const clients = new Set<pg.PoolClient>();
  pool.on('connect', (c) => clients.add(c));
  pool.on('remove', (c) => clients.delete(c));
  type Done = (err: Error | undefined, client?: pg.PoolClient, release?: (err?: Error | boolean) => void) => void;
  const open = pool.connect.bind(pool) as (cb?: Done) => Promise<pg.PoolClient> | void;
  // pool.query() goes through this.connect() too, so this one door is enough.
  (pool as { connect: unknown }).connect = (cb?: Done): Promise<pg.PoolClient> | void => {
    if (!isDown()) return open(cb);
    const err = new DatabaseDownError();
    if (!cb) return Promise.reject(err);
    process.nextTick(cb, err, undefined, () => {});
  };
  return {
    cut: () => {
      for (const c of clients) (c as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy();
    },
  };
}

/** An answer from the database that means it is there, whatever it thought of the query. */
const answered = (e: unknown): boolean => /^(22|23|28|3D|42)/.test(String((e as { code?: unknown } | null)?.code ?? ''));

/**
 * One real row from the database, for the outage monitor. Rejects when it
 * could not be had in time.
 *
 * On a connection of its own, kept between looks, so a busy pool is never
 * taken for a dead database. When that one fails, the requests' pool gets a
 * say: a site that is being served is not down.
 */
export function databaseProbe(connectionString: string, pool: pg.Pool, timeoutMs = 3_000): () => Promise<void> {
  // A row off a table, not SELECT 1: Postgres can accept a connection while its disk is gone.
  const SQL = 'SELECT id FROM users LIMIT 1';
  let own: pg.Client | null = null;
  const drop = (): void => {
    const c = own;
    own = null;
    c?.end().catch(() => {});
  };
  const viaOwn = async (): Promise<void> => {
    if (!own) {
      const c = new pg.Client({ connectionString, connectionTimeoutMillis: timeoutMs, query_timeout: timeoutMs, statement_timeout: timeoutMs, keepAlive: true });
      c.on('error', () => { if (own === c) own = null; });
      own = c;
      await c.connect();
    }
    await own.query(SQL);
  };
  return async () => {
    try {
      await viaOwn();
      return;
    } catch (e) {
      if (answered(e)) return;
      drop();
    }
    let timer: NodeJS.Timeout | undefined;
    const viaPool = pool.query(SQL).then(() => {}, (e) => { if (!answered(e)) throw e; });
    viaPool.catch(() => {});
    try {
      await Promise.race([viaPool, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), timeoutMs); })]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createPool(connectionString: string, role: PoolRole = 'app'): pg.Pool {
  const pool = new pg.Pool({ connectionString, ...POOL_SETTINGS[role] });
  pool.on('connect', (client) => {
    client.on('error', (err) => {
      console.error(`[tifo] database connection lost (${role} pool; it will reconnect):`, err.message);
    });
  });
  // The pool passes on what its idle client already reported to the listener
  // above, so this one only has to exist.
  pool.on('error', () => {});
  return pool;
}

/**
 * Is this the database being slow or unreachable, rather than a bug? Such an
 * error answers 503 "try again", never a guess at what the data said.
 *
 * Statement and idle-transaction timeouts, a pool with no free connection
 * within its wait, too many connections, the server shutting down or
 * restarting, a connection that broke, no server at the address, a disk that
 * is full or failing, and a database already known to be down.
 */
export function isDatabaseUnavailable(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown; syscall?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (['57014', '25P03', '53300', '57P01', '57P02', '57P03', '08000', '08001', '08003', '08004', '08006', '53100', '53200', '58030', 'TIFO_DB_DOWN'].includes(code)) return true;
  // Nothing listening at the address. Only a socket's own connect or name lookup carries a syscall.
  if ((e?.syscall === 'connect' || e?.syscall === 'getaddrinfo') && /^(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT)$/.test(code)) return true;
  const msg = typeof e?.message === 'string' ? e.message : '';
  return msg === 'timeout exceeded when trying to connect'
    || msg.startsWith('Connection terminated')
    || msg === 'Client has encountered a connection error and is not queryable'
    || msg === 'Client was closed and is not queryable';
}
