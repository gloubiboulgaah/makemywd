import { setNonce } from 'get-nonce'

// CSP stricte (ADR-043) : l'API remplace le nonce de `<meta property="csp-nonce">` à chaque page.
// Les balises <style> créées à l'exécution (Select Radix, verrou de défilement) le reprennent.
// Navigateur : l'attribut `nonce` est masqué, la propriété `.nonce` le donne.
export const cspNonce =
  document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce || undefined

if (cspNonce) setNonce(cspNonce)
