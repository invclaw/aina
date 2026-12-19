import { and, eq, inArray, desc, placeholder } from "drizzle-orm";
import {
  prepareCachedQuery,
  type DbQueryConnection,
  type DbTransaction,
} from "../connection.js";
import {
  antigravityUpgrades,
  threads,
  events,
  environments,
} from "../schema.js";

interface ProviderMigration {
  providerId: string;
  nativeProviderId: string;
}

export function listAntigravityThreads(db: DbTransaction, migration: ProviderMigration) {
  return db
    .select({
      threadId: threads.id,
      providerId: threads.providerId,
      hostId: environments.hostId,
    })
    .from(threads)
    .leftJoin(environments, eq(environments.id, threads.environmentId))
    .where(inArray(threads.providerId, [migration.providerId, migration.nativeProviderId]))
    .all();
}

export function getIdentityHost(db: DbTransaction, threadId: string) {
  return db
    .select({
      hostId: environments.hostId,
      providerThreadId: events.providerThreadId,
    })
    .from(events)
    .leftJoin(environments, eq(environments.id, events.environmentId))
    .where(
      and(eq(events.threadId, threadId), eq(events.type, "thread/identity")),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();
}

export function saveAntigravityUpgrades(
  db: DbTransaction,
  migration: ProviderMigration,
  rows: (typeof antigravityUpgrades.$inferInsert)[],
) {
  for (const row of rows) db.insert(antigravityUpgrades).values(row).run();
  db.update(threads)
    .set({ providerId: migration.providerId })
    .where(eq(threads.providerId, migration.nativeProviderId))
    .run();
}

function upgradeByThread(db: DbQueryConnection) {
  return db
    .select()
    .from(antigravityUpgrades)
    .where(eq(antigravityUpgrades.threadId, placeholder("threadId")))
    .prepare();
}

export function getAntigravityUpgrade(db: DbQueryConnection, threadId: string) {
  return prepareCachedQuery(db, upgradeByThread).get({ threadId });
}

export function setAntigravityAccess(
  db: DbQueryConnection,
  threadId: string,
  access: "full" | "read-only",
) {
  db.update(antigravityUpgrades)
    .set({ access })
    .where(eq(antigravityUpgrades.threadId, threadId))
    .run();
}
