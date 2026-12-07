// Usage : pnpm auth:hash   → saisir le mot de passe, copier le hash dans .env (AUTH_PASSWORD_HASH)
import { createInterface } from 'node:readline/promises'
import { hash } from '@node-rs/argon2'

const rl = createInterface({ input: process.stdin, output: process.stderr })
const password = await rl.question('Mot de passe : ')
rl.close()
if (password.length < 12) {
  console.error('12 caractères minimum.')
  process.exit(1)
}
// argon2id (algorithme par défaut de @node-rs/argon2), paramètres OWASP
console.log(await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 }))
