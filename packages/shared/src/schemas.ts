import { z } from 'zod'

export const loginSchema = z.object({
  password: z.string().min(1).max(256),
})
export type LoginInput = z.infer<typeof loginSchema>

export const meSchema = z.object({ authenticated: z.boolean() })
export type Me = z.infer<typeof meSchema>
