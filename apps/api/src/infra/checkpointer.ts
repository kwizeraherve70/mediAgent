import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import pg from 'pg';

/** LangGraph keeps its tables in their own schema, away from the Prisma-managed `public` one. */
export const CHECKPOINT_SCHEMA = 'langgraph';

/** Serialises `setup()` across API instances starting at the same time. */
const SETUP_LOCK_KEY = 'mediagent:langgraph-checkpointer-setup';

export interface Checkpointer {
  saver: PostgresSaver;
  close: () => Promise<void>;
}

/**
 * The store for the agent's working state, one thread per conversation (thread id =
 * `Conversation.id`). Creates or upgrades its tables on start; that is idempotent.
 */
export async function createCheckpointer(databaseUrl: string): Promise<Checkpointer> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
  const saver = new PostgresSaver(pool, undefined, { schema: CHECKPOINT_SCHEMA });

  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [SETUP_LOCK_KEY]);
    await saver.setup();
  } finally {
    await lock
      .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [SETUP_LOCK_KEY])
      .catch(() => undefined);
    lock.release();
  }

  return { saver, close: () => pool.end() };
}
