import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'

/** Sessions d'authentification (compte unique). `id` = SHA-256 du jeton envoyé en cookie. */
export const session = pgTable('session', {
  id: text('id').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
