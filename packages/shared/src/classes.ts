// Classement des réseaux (ADR-038) : nature probable de l'appareil et opérateur, déduits en SQL
// (classify_networks) du SSID, du constructeur, du chiffrement et des réseaux voisins du même
// appareil. Ces listes portent les clés stockées, les libellés et les explications (aide, stats).

export const DEVICE_CLASSES = [
  'box',
  'box_service',
  'router',
  'repeater',
  'enterprise',
  'guest',
  'hotspot',
  'camera',
  'iot',
  'printer',
  'media',
  'vehicle',
  'phone',
  'unknown',
] as const
export type DeviceClass = (typeof DEVICE_CLASSES)[number]

export const DEVICE_CLASS_INFO: Record<DeviceClass, { label: string; description: string }> = {
  box: {
    label: 'Box opérateur',
    description:
      'SSID d’usine d’une box (Livebox, Freebox, SFR, Bbox…) ou constructeur de box (Sagemcom, Arcadyan, FREEBOX SAS…).',
  },
  box_service: {
    label: 'Réseau caché de box',
    description:
      'SSID masqué émis par le même appareil qu’une box ou un routeur nommé : service de l’opérateur (décodeur TV, partage), liaison mesh entre répéteurs.',
  },
  router: {
    label: 'Routeur / point d’accès',
    description:
      'Routeur ou borne grand public (TP-Link, Netgear, ASUS, Ubiquiti…) : constructeur ou SSID d’usine.',
  },
  repeater: {
    label: 'Répéteur / mesh',
    description: 'SSID en _EXT, Repeater, Deco, Mesh… ou constructeur de répéteurs (AirTies).',
  },
  enterprise: {
    label: 'Entreprise',
    description:
      'Authentification 802.1X (EAP) ou bornes professionnelles (Cisco, Aruba/HPE, Ruckus, Fortinet, Extreme…).',
  },
  guest: { label: 'Réseau invité', description: 'SSID en guest, invité, visiteurs…' },
  hotspot: {
    label: 'Hotspot public',
    description:
      'Hotspot d’opérateur (FreeWifi, SFR WiFi FON…) ou de commerce, transport, collectivité.',
  },
  camera: {
    label: 'Caméra',
    description:
      'Constructeur ou SSID de caméra (Hikvision, Dahua, EZVIZ, Reolink, GoPro, dashcam…).',
  },
  iot: {
    label: 'Objet connecté',
    description:
      'Puces et marques d’objets connectés (Espressif, Tuya, Shelly, aspirateurs robots, domotique…).',
  },
  printer: {
    label: 'Imprimante',
    description: 'Wi-Fi Direct d’imprimante (DIRECT-xx-HP…, EPSON, Canon, Brother).',
  },
  media: {
    label: 'TV / multimédia',
    description: 'Téléviseurs, enceintes et lecteurs (Samsung [TV], Chromecast, Sonos, Roku…).',
  },
  vehicle: {
    label: 'Véhicule',
    description: 'Point d’accès embarqué (My VW, Audi MMI, BMW, MBUX, Renault, Tesla…).',
  },
  phone: {
    label: 'Partage de connexion',
    description: 'Téléphone en point d’accès (iPhone, Galaxy, Redmi, AndroidAP…).',
  },
  unknown: { label: 'Indéterminé', description: 'Aucun indice suffisant.' },
}

export const OPERATORS = ['orange', 'free', 'sfr', 'bouygues'] as const
export type Operator = (typeof OPERATORS)[number]
export const OPERATOR_LABELS: Record<Operator, string> = {
  orange: 'Orange',
  free: 'Free',
  sfr: 'SFR',
  bouygues: 'Bouygues Telecom',
}
