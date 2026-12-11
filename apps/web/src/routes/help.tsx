import {
  DEVICE_CLASS_INFO,
  DEVICE_CLASSES,
  ENCRYPTION_LABELS,
  type ENCRYPTIONS,
  encryptionColors,
  regexError,
  termPattern,
} from '@makemywd/shared'
import { useId, useState } from 'react'
import { usePalette } from '../settings/palette.ts'

// Aide (ADR-042) : chiffrements, attaques connues, robustesse, classement, constructeurs, bandes,
// BLE et mini-documentation des expressions régulières de la recherche.

const SECTIONS = [
  { id: 'chiffrements', label: 'Chiffrements' },
  { id: 'attaques', label: 'Attaques connues' },
  { id: 'robustesse', label: 'Robustesse' },
  { id: 'masques', label: 'SSID masqués' },
  { id: 'defaut', label: 'SSID par défaut' },
  { id: 'classement', label: 'Nature probable' },
  { id: 'operateurs', label: 'Opérateurs' },
  { id: 'constructeurs', label: 'Constructeurs et adresses' },
  { id: 'bandes', label: 'Bandes et canaux' },
  { id: 'ble', label: 'Bluetooth (BLE)' },
  { id: 'regex', label: 'Recherche et expressions régulières' },
] as const

function Section({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: React.ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-t`} className="scroll-mt-3 border-b border-line py-4">
      <h2 id={`${id}-t`} className="mb-2 text-lg font-medium">
        {title}
      </h2>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-fg">{children}</div>
    </section>
  )
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-line-strong text-left text-xs text-fg-dim">
            {head.map((h) => (
              <th key={h} className="py-1 pr-3 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: tableau statique.
            <tr key={i} className="border-b border-line align-top">
              {r.map((c, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: tableau statique.
                <td key={j} className="py-1.5 pr-3">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="num border border-line bg-bg px-1 text-xs">{children}</code>
)

/** Essai d'un terme de recherche sur un texte, comme sur la carte. */
function RegexTester() {
  const id = useId()
  const [term, setTerm] = useState('^(Livebox|Orange)-[0-9A-F]{4}$')
  const [regex, setRegex] = useState(true)
  const [sample, setSample] = useState('Livebox-A1B2\nOrange-12ab\nMa Livebox\nSFR_5G')
  const pattern = termPattern(term, { kind: 'ssid', regex })
  const error = term.trim() ? regexError(pattern) : null
  const re = !error && term.trim() ? new RegExp(pattern, 'i') : null
  return (
    <div className="flex flex-col gap-2 border border-line bg-panel p-3">
      <h3 className="text-sm font-medium">Essayer un terme (SSID)</h3>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-t`} className="text-sm">
          Terme
        </label>
        <input
          id={`${id}-t`}
          className={`field num h-7 min-w-64 flex-1 text-sm ${error ? 'border-danger' : ''}`}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={regex}
            onChange={(e) => setRegex(e.target.checked)}
            className="size-3.5 appearance-none border border-line-strong bg-bg checked:border-accent checked:bg-accent"
          />
          expression régulière
        </label>
      </div>
      <p className="text-xs text-fg-dim">
        Motif envoyé : <Code>{pattern || '—'}</Code>
        {error && <span className="text-danger"> — invalide : {error}</span>}
      </p>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-fg-dim">
          SSID à tester (un par ligne)
          <textarea
            className="field num min-h-28 p-1.5 text-sm text-fg"
            value={sample}
            onChange={(e) => setSample(e.target.value)}
          />
        </label>
        <ul aria-label="Résultat" className="flex flex-col text-sm">
          {sample
            .split('\n')
            .filter((l) => l !== '')
            .map((l, i) => {
              const ok = re?.test(l) ?? false
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: lignes saisies, doublons possibles.
                <li key={i} className="num flex gap-2">
                  <span className={ok ? 'text-ok' : 'text-fg-faint'}>{ok ? '✓' : '·'}</span>
                  <span className={ok ? '' : 'text-fg-dim'}>{l}</span>
                </li>
              )
            })}
        </ul>
      </div>
    </div>
  )
}

type Enc = (typeof ENCRYPTIONS)[number]
function Swatch({ e, colors }: { e: Enc; colors: Record<Enc, string> }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="size-2.5 shrink-0" style={{ background: colors[e] }} />
      {ENCRYPTION_LABELS[e]}
    </span>
  )
}

export function HelpPage() {
  const p = usePalette()
  const enc = encryptionColors(p.security, p.unknown)
  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="Sommaire de l’aide"
        className="hidden w-56 shrink-0 overflow-y-auto border-r border-line bg-panel py-2 md:block"
      >
        <ul className="text-sm">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="block px-3 py-1 text-fg-dim hover:bg-raise hover:text-fg"
              >
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="min-w-0 flex-1 overflow-y-auto px-4 pb-8">
        <h1 className="pt-4 text-xl font-medium">Aide</h1>
        <p className="text-sm text-fg-dim">
          Repères pour lire la carte et les statistiques. Les attaques sont décrites pour évaluer un
          risque : ne les tester que sur ses propres réseaux (en France, l’accès ou l’entrave à un
          système d’autrui est réprimé par les articles 323-1 et suivants du Code pénal).
        </p>

        <Section id="chiffrements" title="Chiffrements Wi-Fi">
          <p>
            Six niveaux, du plus fragile au plus sûr, plus « inconnu ». Ce sont les couleurs de la
            coloration Robustesse et des graphiques de chiffrement. Le maillon le plus faible
            annoncé l’emporte : un réseau mixte WPA/WPA2 vaut WPA.
          </p>
          <p className="text-fg-dim">
            GhostESP (v2.2) ne distingue pas WPA2-Enterprise : il écrit <Code>[WPA2-PSK]</Code> même
            pour eduroam, toujours en 802.1X. Ses réseaux d’entreprise sont donc comptés en WPA2-PSK
            ; la nature probable « Entreprise » (SSID, matériel Cisco, Aruba, Ruckus…) les repère
            malgré tout.
          </p>
          <Table
            head={['Niveau', 'Protocole', 'Ce qu’il protège', 'Faiblesses']}
            rows={[
              [
                <Swatch key="o" e="open" colors={enc} />,
                'Aucun (ESS)',
                'Rien : tout le trafic est lisible à portée radio.',
                'Écoute, faux point d’accès, détournement de session. OWE (Enhanced Open) chiffre sans mot de passe : classé avec WPA3.',
              ],
              [
                <Swatch key="w" e="wep" colors={enc} />,
                'WEP (1999)',
                'RC4 avec vecteur d’initialisation de 24 bits.',
                'Cassé : FMS (2001), KoreK, PTW (2007) retrouvent la clé en quelques minutes à partir du trafic capturé.',
              ],
              [
                <Swatch key="t" e="wpa" colors={enc} />,
                'WPA / TKIP (2003)',
                'Rustine de WEP : clé par paquet, contrôle Michael.',
                'Beck-Tews (2008), Ohigashi-Morii (2009) : déchiffrement et injection de petits paquets. Déprécié par la Wi-Fi Alliance.',
              ],
              [
                <Swatch key="p" e="wpa2-psk" colors={enc} />,
                'WPA2-PSK (2004)',
                'AES-CCMP, clé dérivée d’un mot de passe partagé.',
                'Attaque hors ligne par dictionnaire sur la poignée de main à 4 voies ou le PMKID (2018) : la sécurité vaut celle du mot de passe. KRACK (2017) : réinstallation de clé, corrigée par mise à jour.',
              ],
              [
                <Swatch key="e" e="wpa2-ent" colors={enc} />,
                'WPA2-Enterprise (802.1X) ou transition WPA2/WPA3',
                'Identifiants par utilisateur (EAP) vérifiés par un serveur RADIUS.',
                'Faux point d’accès si les clients ne vérifient pas le certificat du serveur (PEAP-MSCHAPv2 : empreinte cassable). Le mode transition accepte encore WPA2 : rétrogradation possible.',
              ],
              [
                <Swatch key="3" e="wpa3" colors={enc} />,
                'WPA3-SAE, OWE, WPA3-Enterprise (2018)',
                'Échange SAE (Dragonfly) : pas d’attaque hors ligne par dictionnaire, confidentialité persistante, trames de gestion protégées (PMF) obligatoires.',
                'Dragonblood (2019) : canaux auxiliaires et rétrogradation en mode transition, corrigés depuis. Reste le mot de passe deviné en ligne, lent.',
              ],
              [
                <Swatch key="u" e="unknown" colors={enc} />,
                'Inconnu',
                'Champ AuthMode absent ou illisible.',
                '—',
              ],
            ]}
          />
        </Section>

        <Section id="attaques" title="Attaques qui touchent tous les réseaux">
          <Table
            head={['Attaque', 'Principe', 'Parade']}
            rows={[
              [
                'WPS (PIN)',
                'Le PIN à 8 chiffres est vérifié en deux moitiés : environ 11 000 essais suffisent (Viehböck, 2011). Pixie Dust (2014) le retrouve hors ligne sur certaines puces.',
                'Désactiver WPS. La robustesse d’un réseau qui l’annonce est abaissée.',
              ],
              [
                'Désauthentification',
                'Sans PMF, les trames de gestion ne sont pas authentifiées : n’importe qui peut déconnecter un client, par exemple pour capturer sa reconnexion.',
                'PMF (802.11w), obligatoire en WPA3.',
              ],
              [
                'Faux point d’accès (evil twin, Karma)',
                'Un point d’accès au même SSID attire les appareils qui se reconnectent automatiquement aux réseaux connus, surtout ouverts.',
                'Oublier les réseaux ouverts, vérifier les certificats en 802.1X.',
              ],
              [
                'FragAttacks (2021)',
                'Défauts de fragmentation et d’agrégation présents depuis WEP, tous protocoles.',
                'Mises à jour des points d’accès et des clients.',
              ],
              [
                'Requêtes de sonde',
                'Un appareil qui cherche ses réseaux connus peut annoncer leurs SSID en clair.',
                'Systèmes récents : sondes sans SSID, adresse aléatoire.',
              ],
            ]}
          />
        </Section>

        <Section id="robustesse" title="Robustesse">
          <p>
            La robustesse part du niveau de chiffrement et le baisse d’un cran pour chaque faille
            annoncée dans la chaîne AuthMode : <Code>WPS</Code>, <Code>TKIP</Code>. Un WPA2-PSK avec
            WPS vaut donc WPA/TKIP. C’est elle que colore la carte (moyenne par carré) ; les
            statistiques donnent le chiffrement et la robustesse.
          </p>
        </Section>

        <Section id="masques" title="SSID masqués">
          <p>
            Un réseau peut ne pas diffuser son nom : sa balise annonce un SSID vide. GhostESP écrit
            alors <Code>&lt;hidden&gt;</Code> ; ce n’est pas un nom, il est lu comme « SSID masqué
            ». Si un appareil s’y connecte pendant un scan, son nom circule en clair et apparaît :
            le dernier vrai nom observé l’emporte.
          </p>
          <p>
            La plupart sont émis par une box ou un routeur nommé : même BSSID aux octets 2 à 5,
            dernier octet proche. Ce sont des réseaux de service de l’opérateur (décodeur TV,
            partage) ou des liaisons mesh entre répéteurs. La fiche indique le réseau nommé du même
            appareil ; l’onglet Classement des statistiques donne leur répartition.
          </p>
        </Section>

        <Section id="defaut" title="SSID par défaut">
          <p>
            Nom d’usine jamais changé : <Code>Livebox-A1B2</Code>, <Code>freebox_XXXX</Code>,{' '}
            <Code>SFR_XXXX</Code>, <Code>Bbox-…</Code>, <Code>TP-Link_XXXX</Code>,{' '}
            <Code>NETGEAR42</Code>, <Code>DIRECT-xx</Code> (Wi-Fi Direct). Un SSID d’usine laisse
            souvent penser que le mot de passe imprimé sous la box n’a pas changé non plus.
          </p>
        </Section>

        <Section id="classement" title="Nature probable d’un réseau">
          <p>
            Déduite, dans l’ordre : du nom (SSID ou nom BLE), d’un hotspot commercial connu, de
            l’authentification 802.1X, de l’opérateur, du constructeur, puis d’un SSID d’usine de
            routeur. Un réseau masqué rattaché à un réseau nommé du même appareil prend la nature de
            celui-ci (un réseau caché de box devient « Réseau caché de box »). C’est une
            probabilité, pas une certitude : un SSID se renomme librement.
          </p>
          <Table
            head={['Nature', 'Indices']}
            rows={DEVICE_CLASSES.map((c) => [
              DEVICE_CLASS_INFO[c].label,
              DEVICE_CLASS_INFO[c].description,
            ])}
          />
        </Section>

        <Section id="operateurs" title="Opérateurs">
          <p>Trois indices, du plus sûr au moins sûr :</p>
          <ol className="list-decimal pl-5">
            <li>
              SSID d’usine : <Code>Livebox</Code>, <Code>Orange</Code> → Orange ;{' '}
              <Code>Freebox</Code>, <Code>FreeWifi</Code> → Free ; <Code>SFR</Code>,{' '}
              <Code>NEUF</Code>, <Code>Numericable</Code> → SFR ; <Code>Bbox</Code>,{' '}
              <Code>Bouygues</Code> → Bouygues Telecom.
            </li>
            <li>SSID d’usine d’un réseau voisin du même appareil (réseau renommé ou masqué).</li>
            <li>
              Constructeur propre à un opérateur en France : FREEBOX SAS → Free ; SFR, Altice Labs,
              SDMC, Ubee → SFR ; Ingram Micro Services, ANOV, Sercomm France → Orange ; AirTies
              (répéteurs Bbox) → Bouygues. Sagemcom, Arcadyan, Vantiva équipent plusieurs opérateurs
              : ils ne suffisent pas.
            </li>
          </ol>
        </Section>

        <Section id="constructeurs" title="Constructeurs et adresses MAC">
          <p>
            Les 3 premiers octets d’une adresse universelle (OUI) identifient le constructeur
            (registre IEEE, <Code>pnpm data:oui</Code>). Le bit <Code>0x02</Code> du premier octet
            marque une adresse locale : soit un BSSID virtuel d’une box (un par réseau émis), soit
            une adresse aléatoire (téléphone en partage de connexion, objets récents).
          </p>
          <p>
            Pour une adresse locale, le constructeur est déduit d’un réseau voisin du même appareil
            à adresse universelle, sinon de l’adresse avec le bit local effacé (Freebox :{' '}
            <Code>3A:…</Code> → <Code>38:…</Code>, FREEBOX SAS). La fiche précise la méthode.
          </p>
        </Section>

        <Section id="bandes" title="Bandes et canaux">
          <Table
            head={['Bande', 'Canaux (France)', 'Caractère']}
            rows={[
              [
                '2,4 GHz',
                '1 à 13 ; seuls 1, 6 et 11 ne se chevauchent pas',
                'Longue portée, traverse les murs, encombrée (voisins, Bluetooth, micro-ondes).',
              ],
              [
                '5 GHz',
                '36 à 64, 100 à 140 (détection radar DFS), 149 et plus selon la réglementation',
                'Débit élevé, portée moyenne ; liaisons mesh entre répéteurs.',
              ],
              [
                '6 GHz',
                '1 à 233 (Wi-Fi 6E et 7)',
                'Portée courte, peu encombrée ; WPA3 ou OWE obligatoires.',
              ],
            ]}
          />
          <p>Sur la carte (coloration canal) : bleu 2,4 GHz, orange 5 GHz, rose 6 GHz.</p>
        </Section>

        <Section id="ble" title="Bluetooth Low Energy">
          <p>
            Un scan BLE ne voit que les annonces des appareils : une adresse, un nom facultatif, un
            type, un signal. Le chiffrement se négocie à l’appairage et ne se voit pas : sécurité et
            robustesse sont « sans objet ». La plupart des appareils utilisent une adresse aléatoire
            (privée résoluble, changée toutes les 15 minutes environ) : pas de constructeur, et un
            même appareil peut apparaître plusieurs fois. GhostESP annonce le type{' '}
            <Code>Misc [LE]</Code> pour tous.
          </p>
        </Section>

        <Section id="regex" title="Recherche et expressions régulières">
          <p>
            Champs SSID et BSSID de la carte : <strong>+</strong> (ou Entrée) ajoute un terme à
            afficher, <strong>−</strong> un terme à cacher. Un réseau s’affiche s’il correspond à
            l’un des termes à afficher (tous s’il n’y en a pas) et à aucun terme caché. Les termes
            se retirent avec ×. Recherche insensible à la casse.
          </p>
          <Table
            head={['Mode', 'Écriture', 'Exemples']}
            rows={[
              [
                'Texte (par défaut)',
                <>
                  <Code>*</Code> = n’importe quels caractères, <Code>?</Code> = un caractère. Avec
                  un joker, le terme couvre tout le SSID ; sans joker, SSID qui contient le texte,
                  BSSID qui commence par lui.
                </>,
                <>
                  <Code>SFR*</Code> commence par SFR ; <Code>FREEBOX?1</Code> ; <Code>*_5G</Code>{' '}
                  finit par _5G ; <Code>00:25:DF</Code>
                </>,
              ],
              [
                <>
                  Expressions régulières (bouton <Code>*</Code>)
                </>,
                'Syntaxe PostgreSQL (proche de JavaScript), non ancrée.',
                <Code key="ex">^(Livebox|Orange)-[0-9A-F]{'{4}'}$</Code>,
              ],
            ]}
          />
          <Table
            head={['Brique', 'Sens', 'Exemple']}
            rows={[
              [<Code key="1">.</Code>, 'un caractère quelconque', <Code key="1e">SFR.5G</Code>],
              [
                <Code key="2">*</Code>,
                'le précédent, 0 fois ou plus',
                <Code key="2e">^Free.*</Code>,
              ],
              [<Code key="3">+</Code>, '1 fois ou plus', <Code key="3e">[0-9]+$</Code>],
              [<Code key="4">?</Code>, '0 ou 1 fois', <Code key="4e">^Bbox-?</Code>],
              [
                <Code key="5">{'{n}'}</Code>,
                'exactement n fois ({n,m} : de n à m)',
                <Code key="5e">[0-9A-F]{'{4}'}</Code>,
              ],
              [<Code key="6">^ $</Code>, 'début, fin du texte', <Code key="6e">^iPhone</Code>],
              [
                <Code key="7">[abc] [0-9]</Code>,
                'un caractère parmi, ou dans l’intervalle',
                <Code key="7e">_[25]G$</Code>,
              ],
              [
                <Code key="8">[^…]</Code>,
                'un caractère hors de la liste',
                <Code key="8e">^[^_]+$</Code>,
              ],
              [<Code key="9">a|b</Code>, 'l’un ou l’autre', <Code key="9e">^(SFR|NEUF)_</Code>],
              [<Code key="10">( )</Code>, 'groupe', <Code key="10e">(_5G)?$</Code>],
              [
                <Code key="11">\d \w \s</Code>,
                'chiffre, lettre/chiffre/_, espace',
                <Code key="11e">^DIRECT-\w\w-</Code>,
              ],
              [
                <Code key="12">\.</Code>,
                'caractère spécial pris tel quel',
                <Code key="12e">\(invité\)</Code>,
              ],
            ]}
          />
          <p>
            BSSID en minuscules avec « : » : <Code>^00:25:df</Code> (constructeur),{' '}
            <Code>^.[26ae]:</Code> (adresses locales), <Code>:01$</Code> (dernier octet).
          </p>
          <RegexTester />
        </Section>
      </article>
    </div>
  )
}
