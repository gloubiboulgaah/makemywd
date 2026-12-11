// Commandes utiles du projet : `pnpm mwd` (aide) ou `pnpm mwd <commande>`.
// Ne lit jamais .env lui-même : Node le charge (--env-file-if-exists) et la base est jointe via le conteneur.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const [cmd = 'help', ...rest] = process.argv.slice(2)
const yes = rest.includes('--yes') || rest.includes('-y')
const args = rest.filter((a) => a !== '--yes' && a !== '-y')

const PSQL = `psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "\${POSTGRES_DB:-makemywd}"`
const IMPORT_TABLES = 'source_file, observation, network, network_cluster, grid_cell, import_reject'

const run = (command, argv, opts = {}) =>
  spawnSync(command, argv, { cwd: root, stdio: 'inherit', ...opts }).status ?? 1

const compose = (...a) => run('docker', ['compose', ...a])
const psql = (sql) =>
  run('docker', ['compose', 'exec', '-T', 'db', 'sh', '-c', PSQL], {
    input: sql,
    stdio: ['pipe', 'inherit', 'inherit'],
  })

/** Dossier des envois : UPLOAD_DIR (relatif à apps/api, comme l'API) ou ./uploads. */
const uploadDir = resolve(join(root, 'apps/api'), process.env.UPLOAD_DIR ?? './uploads')
const syntheticDir = join(root, 'data/synthetic')

async function confirm(message) {
  if (yes) return true
  if (!process.stdin.isTTY) {
    console.error('Confirmation impossible hors terminal : ajoute --yes.')
    return false
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await rl.question(`${message} [o/N] `)
  rl.close()
  return /^(o|oui|y|yes)$/i.test(answer.trim())
}

/** Vide un dossier sans le supprimer, en refusant les emplacements dangereux. */
function emptyDir(dir) {
  const safe = dir.length > 12 && dir !== homedir() && dir !== root && !root.startsWith(`${dir}/`)
  if (!safe) return console.error(`Dossier refusé par sécurité : ${dir}`)
  if (!existsSync(dir)) return console.log(`  (absent) ${dir}`)
  const entries = readdirSync(dir).filter((f) => f !== '.gitkeep')
  for (const f of entries) rmSync(join(dir, f), { recursive: true, force: true })
  console.log(`  ${entries.length} élément(s) supprimé(s) dans ${dir}`)
}

/** Arrête les serveurs de dev (API :3000, web :5173) qui tourneraient encore. */
function stopDev() {
  for (const port of [3000, 5173]) {
    const out = spawnSync('lsof', [`-tiTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout
    for (const pid of out.split('\n').filter(Boolean)) {
      process.kill(Number(pid))
      console.log(`  port ${port} : processus ${pid} arrêté`)
    }
  }
}

const COMMANDS = {
  help: ['Affiche cette aide', () => help()],
  start: [
    'Démarre la base + Martin puis le serveur de dev (http://localhost:5173)',
    () => {
      if (compose('up', '-d', '--wait') !== 0) return 1
      return run('pnpm', ['dev'])
    },
  ],
  up: ['Démarre la base et Martin (Docker)', () => compose('up', '-d', '--wait')],
  down: ['Arrête la base et Martin (données conservées)', () => compose('stop')],
  stop: [
    'Arrête les serveurs de dev encore actifs (ports 3000 et 5173)',
    () => {
      stopDev()
      return 0
    },
  ],
  status: [
    'État des conteneurs et des ports de dev',
    () => {
      compose('ps')
      const busy = [3000, 5173].map((p) => {
        const r = spawnSync('lsof', [`-tiTCP:${p}`, '-sTCP:LISTEN'], {
          encoding: 'utf8',
        }).stdout.trim()
        return `  port ${p} : ${r ? `occupé (pid ${r.split('\n').join(', ')})` : 'libre'}`
      })
      console.log(busy.join('\n'))
      return 0
    },
  ],
  logs: [
    'Journaux Docker (base, Martin) en continu',
    () => compose('logs', '-f', '--tail', '100', ...args),
  ],
  psql: [
    'Ouvre un shell SQL sur la base de dev',
    () => run('docker', ['compose', 'exec', 'db', 'sh', '-c', PSQL]),
  ],
  counts: [
    'Compte les lignes des tables principales',
    () =>
      psql(`SELECT 'fichiers' AS table, count(*) FROM source_file UNION ALL
          SELECT 'observations', count(*) FROM observation UNION ALL
          SELECT 'réseaux', count(*) FROM network UNION ALL
          SELECT 'cellules de grille', count(*) FROM grid_cell UNION ALL
          SELECT 'bâtiments', count(*) FROM building UNION ALL
          SELECT 'rejets', count(*) FROM import_reject;`),
  ],
  clean: [
    'Efface les imports : fichiers, observations, réseaux, grille, rejets, + dossier d’envois (garde réglages, OUI, limites)',
    async () => {
      console.log(`Va vider : tables d’import et ${uploadDir}`)
      if (!(await confirm('Irréversible. Continuer ?'))) return 1
      stopDev()
      if (psql(`TRUNCATE ${IMPORT_TABLES} RESTART IDENTITY CASCADE;`) !== 0) return 1
      emptyDir(uploadDir)
      console.log('Imports effacés.')
      return 0
    },
  ],
  'clean:files': [
    'Vide seulement le dossier d’envois et data/synthetic (CSV de démo)',
    async () => {
      if (!(await confirm(`Supprimer le contenu de ${uploadDir} et ${syntheticDir} ?`))) return 1
      emptyDir(uploadDir)
      emptyDir(syntheticDir)
      return 0
    },
  ],
  'clean:all': [
    'Repart de zéro : supprime la base (volume Docker) et les fichiers ; refaire data:oui et data:admin ensuite',
    async () => {
      if (
        !(await confirm(
          'Supprime TOUTE la base (réglages, OUI, limites inclus) et les fichiers. Continuer ?',
        ))
      )
        return 1
      stopDev()
      if (compose('down', '-v') !== 0) return 1
      emptyDir(uploadDir)
      emptyDir(syntheticDir)
      console.log(
        'Base supprimée. Relance : pnpm mwd start, puis pnpm data:oui et pnpm data:admin.',
      )
      return 0
    },
  ],
  recalc: [
    'Réestime la position de tous les réseaux (après une mise à jour de l’algorithme), par lots de 5 000',
    () =>
      psql(`DO $$
DECLARE ids text[]; total integer := 0;
BEGIN
  LOOP
    SELECT array_agg(bssid) INTO ids FROM (
      SELECT bssid FROM network WHERE bssid > coalesce((SELECT current_setting('mwd.last', true)), '')
      ORDER BY bssid LIMIT 5000) t;
    EXIT WHEN ids IS NULL;
    PERFORM recalc_networks(ids);
    PERFORM set_config('mwd.last', ids[array_length(ids, 1)], false);
    total := total + array_length(ids, 1);
    RAISE NOTICE '% réseaux recalculés', total;
  END LOOP;
END $$;`),
  ],
  buildings: [
    'Lit les bâtiments (tuiles OpenFreeMap) autour des réseaux puis recalcule leur position',
    () => run('pnpm', ['data:buildings']),
  ],
  seed: [
    'Génère et importe 3 fichiers de démo synthétiques (--files, --networks, --steps)',
    () => run('pnpm', ['db:seed:synthetic', '--', '--import', ...args]),
  ],
  verify: [
    'Lint + typecheck + tests + build',
    () => {
      for (const s of ['lint', 'typecheck', 'test', 'build']) {
        const code = run('pnpm', [s])
        if (code !== 0) return code
      }
      return 0
    },
  ],
  e2e: [
    'Tests navigateur (Playwright) ; E2E_PASSWORD dans l’environnement',
    () => run('pnpm', ['test:e2e']),
  ],
}

function help() {
  const w = Math.max(...Object.keys(COMMANDS).map((k) => k.length))
  console.log('MakemyWD — commandes (pnpm mwd <commande>)\n')
  for (const [name, [desc]] of Object.entries(COMMANDS))
    console.log(`  ${name.padEnd(w + 2)}${desc}`)
  console.log(`
Options : --yes (-y) saute la confirmation des commandes clean.
Raccourcis : pnpm start · pnpm clean · pnpm mwd

Autres commandes pnpm :
  pnpm dev                 serveur de dev seul (API :3000, web :5173)
  pnpm auth:hash           hash argon2id du mot de passe (AUTH_PASSWORD_HASH dans .env)
  pnpm data:oui            charge les constructeurs (OUI)
  pnpm data:admin          charge les limites administratives
  pnpm db:migrate          applique les migrations (aussi fait au démarrage de l'API)
  pnpm db:generate         génère une migration depuis schema.ts
  pnpm lint | format | typecheck | test | build`)
  return 0
}

const entry = COMMANDS[cmd] ?? (cmd === '--help' || cmd === '-h' ? COMMANDS.help : undefined)
if (!entry) {
  console.error(`Commande inconnue : ${cmd}\n`)
  help()
  process.exit(1)
}
process.exitCode = await entry[1]()
