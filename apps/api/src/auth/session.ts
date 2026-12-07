import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, lt } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { session } from '../db/schema.ts'

export const SESSION_COOKIE = 'mwd_session'

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Crée une session et renvoie le jeton brut (seul son hash est stocké). */
export async function createSession(
  db: Db,
  ttlDays: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000)
  await db.insert(session).values({ id: hashToken(token), expiresAt })
  await db.delete(session).where(lt(session.expiresAt, new Date()))
  return { token, expiresAt }
}

export async function isValidSession(db: Db, token: string | undefined): Promise<boolean> {
  if (!token) return false
  const rows = await db
    .select({ id: session.id })
    .from(session)
    .where(and(eq(session.id, hashToken(token)), gt(session.expiresAt, new Date())))
    .limit(1)
  return rows.length > 0
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.delete(session).where(eq(session.id, hashToken(token)))
}
