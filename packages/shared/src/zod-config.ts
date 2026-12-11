import { z } from 'zod'

// Premier module évalué du paquet (tête de index.ts) : avant tout schéma.
// Navigateur : pas de `new Function` dans Zod, la CSP du site interdit `eval` et la simple sonde
// serait signalée comme violation (ADR-043). Le serveur garde la compilation des schémas.
if ('document' in globalThis) z.config({ jitless: true })
