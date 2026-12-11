import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { NONCE, type SecureHeadersVariables, secureHeaders } from 'hono/secure-headers'

// Durcissement HTTP (ADR-043) : en-têtes, CSP, écritures same-origin, taille des corps JSON,
// service du front construit (une seule origine : la CSP s'applique à la page elle-même).

/** Corps JSON (filtres, palette, réglages) : rien de légitime n'approche cette taille. */
export const JSON_BODY_MAX = 64 * 1024

/**
 * CSP stricte : aucun script inline ni tiers ; seul le fond OpenFreeMap sort de l'origine (ADR-002).
 * - `worker-src blob:` : MapLibre peut créer son worker depuis un blob (ADR-022).
 * - `img-src data: blob:` : images internes de MapLibre et d'ECharts.
 * - `style-src` : feuilles de l'origine et balises `<style>` portant le nonce de la page (Select
 *   Radix, verrou de défilement), jamais `'unsafe-inline'`.
 * - `style-src-attr 'unsafe-inline'` : attributs `style` des infobulles ECharts (HTML généré).
 */
export function cspDirectives(basemapUrl: string) {
  const basemap = new URL(basemapUrl).origin
  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", NONCE],
    styleSrcAttr: ["'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    fontSrc: ["'self'"],
    connectSrc: ["'self'", basemap],
    workerSrc: ["'self'", 'blob:'],
    childSrc: ["'self'", 'blob:'],
    manifestSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  }
}

export function securityHeaders(basemapUrl: string) {
  return secureHeaders({
    contentSecurityPolicy: cspDirectives(basemapUrl),
    crossOriginResourcePolicy: 'same-origin',
    crossOriginOpenerPolicy: 'same-origin',
    referrerPolicy: 'no-referrer',
    xFrameOptions: 'DENY',
    permissionsPolicy: {
      camera: false,
      microphone: false,
      geolocation: false,
      usb: false,
      bluetooth: false,
      payment: false,
      serial: false,
      hid: false,
    },
  })
}

/**
 * Écritures (POST, PUT, PATCH, DELETE) refusées si le navigateur les déclare cross-site
 * (`Sec-Fetch-Site`). Complète le cookie SameSite=Strict, y compris pour la connexion.
 * Les clients sans cet en-tête (curl, scripts locaux) passent : ils ne portent pas le cookie d'autrui.
 */
export const sameOriginWrites = createMiddleware(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const site = c.req.header('Sec-Fetch-Site')
    if (site && site !== 'same-origin' && site !== 'none') {
      return c.json({ error: 'Requête d’une autre origine refusée' }, 403)
    }
  }
  await next()
})

const jsonLimit = bodyLimit({
  maxSize: JSON_BODY_MAX,
  onError: (c) => c.json({ error: 'Corps de requête trop gros' }, 413),
})

/** Limite de corps sur toute l'API, sauf l'envoi de fichiers (borné à part, UPLOAD_MAX_MB). */
export const limitJsonBodies = createMiddleware(async (c, next) =>
  c.req.path.startsWith('/api/uploads') ? next() : jsonLimit(c, next),
)

const isAppPath = (path: string) =>
  !path.startsWith('/api/') && !path.startsWith('/tiles/') && path !== '/robots.txt'

/** Texte remplacé par le nonce de la page dans `index.html` (`html.cspNonce` de Vite). */
export const NONCE_PLACEHOLDER = 'MWD_CSP_NONCE'

/**
 * Front construit (`apps/web/dist`) : fichiers à empreinte (`/assets/`) mis en cache un an,
 * le reste revalidé ; toute autre route renvoie `index.html` (routes côté client), avec le nonce
 * CSP de la requête. Les fichiers du front ne contiennent aucune donnée : publics, comme la page
 * de connexion.
 */
export function webApp(root: string) {
  // Relu à chaque page (petit fichier, chargé une fois par visite) : jamais en retard d'un build.
  const indexPath = join(root, 'index.html')
  const files = serveStatic({ root })
  // `next()` renvoie le contexte, pas une réponse : seule une Response trouvée reçoit l'en-tête.
  const cache = (res: unknown, value: string) => {
    if (!(res instanceof Response)) return undefined
    res.headers.set('Cache-Control', value)
    return res
  }
  return createMiddleware<{ Variables: SecureHeadersVariables }>(async (c, next) => {
    const path = c.req.path
    if (!isAppPath(path)) return next()
    // Un fichier d'assets absent reste un 404 (pas de page HTML servie à la place d'un script).
    if (path.startsWith('/assets/')) {
      return cache(await files(c, next), 'public, max-age=31536000, immutable')
    }
    if (path !== '/' && path !== '/index.html') {
      const found = cache(await files(c, async () => {}), 'no-cache')
      if (found) return found
    }
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next()
    c.header('Cache-Control', 'no-store')
    const html = await readFile(indexPath, 'utf8')
    return c.html(html.replaceAll(NONCE_PLACEHOLDER, c.get('secureHeadersNonce') ?? ''))
  })
}
