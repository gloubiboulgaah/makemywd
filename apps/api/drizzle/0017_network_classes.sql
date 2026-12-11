-- Réseaux masqués, chiffrements détaillés, classement des réseaux, recherche par motifs, chiffrements
-- et classes filtrables, imports masquables sur la carte (ADR-037 à ADR-040).

-- ——— SSID masqués (ADR-040) ———
-- GhostESP écrit « <hidden> » quand la balise annonce un SSID vide : ce n'est pas un nom. Le SSID
-- devient NULL (comme un SSID vide) ; l'estimation reprend alors le dernier vrai nom observé, s'il y
-- en a un (réponse de sonde d'un client qui s'y connecte).
CREATE FUNCTION is_hidden_ssid_marker(s text) RETURNS boolean AS $$
  SELECT s IS NOT NULL AND (btrim(s) = '' OR lower(btrim(s)) IN ('<hidden>', '<hidden ssid>', '[hidden]', '(hidden)'))
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
UPDATE observation SET ssid = NULL WHERE is_hidden_ssid_marker(ssid);
--> statement-breakpoint
UPDATE network n SET ssid = (
  SELECT o.ssid FROM observation o WHERE o.bssid = n.bssid AND o.ssid IS NOT NULL ORDER BY o.seen_at DESC LIMIT 1)
WHERE is_hidden_ssid_marker(n.ssid);
--> statement-breakpoint
UPDATE network SET is_commercial = is_commercial_ssid(ssid) WHERE is_commercial IS DISTINCT FROM is_commercial_ssid(ssid);
--> statement-breakpoint
-- Le bit « administré localement » ne veut rien dire en BLE (adresses publiques, aléatoires
-- statiques ou résolubles ne suivent pas cette règle) : type d'adresse inconnu.
CREATE OR REPLACE FUNCTION mac_kind(bssid text, t net_type) RETURNS text AS $$
  SELECT CASE
    WHEN t IN ('gsm', 'lte', 'wcdma', 'cdma', 'nr', 'ble') OR bssid !~* '^[0-9a-f]{2}[:-]' THEN NULL
    WHEN (('x' || substr(bssid, 1, 2))::bit(8)::int & 2) = 2 THEN 'local'
    ELSE 'universal'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
UPDATE network SET mac_kind = NULL WHERE net_type = 'ble' AND mac_kind IS NOT NULL;
--> statement-breakpoint

-- ——— Chiffrements (ADR-039) : les 6 niveaux de la carte, plus « inconnu » ———
CREATE OR REPLACE FUNCTION encryption_category(level smallint) RETURNS text AS $$
  SELECT CASE level WHEN 5 THEN 'wpa3' WHEN 4 THEN 'wpa2-ent' WHEN 3 THEN 'wpa2-psk' WHEN 2 THEN 'wpa'
                    WHEN 1 THEN 'wep' WHEN 0 THEN 'open' ELSE 'unknown' END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint

-- ——— Classement des réseaux (ADR-038) ———
ALTER TABLE network
  ADD COLUMN device_class text,
  ADD COLUMN operator text,
  ADD COLUMN operator_src text CHECK (operator_src IN ('ssid', 'sibling', 'vendor')),
  ADD COLUMN vendor_guess text,
  ADD COLUMN vendor_guess_src text CHECK (vendor_guess_src IN ('sibling', 'cleared')),
  ADD COLUMN parent_bssid text,
  ADD COLUMN map_hidden boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE source_file ADD COLUMN map_visible boolean NOT NULL DEFAULT true;
--> statement-breakpoint
-- Même appareil : les BSSID virtuels d'une box partagent les octets 2 à 5 ; le 1er octet (bit local,
-- index de l'interface) et le dernier (± 16) varient.
CREATE FUNCTION mac_device_key(b text) RETURNS text AS $$
  SELECT CASE WHEN b ~ '^[0-9a-f]{2}(:[0-9a-f]{2}){5}$' THEN substr(b, 4, 11) END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION mac_last_octet(b text) RETURNS integer AS $$
  SELECT ('x' || right(b, 2))::bit(8)::integer
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Adresse avec le bit local effacé : beaucoup de box dérivent leurs BSSID virtuels de leur adresse
-- universelle en posant ce bit (Freebox : 3A:… pour 38:…, FREEBOX SAS).
CREATE FUNCTION mac_clear_local(b text) RETURNS text AS $$
  SELECT lpad(to_hex(('x' || left(b, 2))::bit(8)::integer & 253), 2, '0') || substr(b, 3)
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Deux BSSID du même appareil : mêmes octets 2 à 5, dernier octet à ± 16 et, sauf adresse locale
-- (virtuelle), même premier octet : deux adresses universelles d'OUI différents sont deux appareils.
CREATE FUNCTION mac_same_device(a text, b text) RETURNS boolean AS $$
  SELECT a <> b AND mac_device_key(a) = mac_device_key(b)
     AND abs(mac_last_octet(a) - mac_last_octet(b)) <= 16
     AND (left(a, 2) = left(b, 2)
          OR (('x' || left(a, 2))::bit(8)::integer & 2) = 2
          OR (('x' || left(b, 2))::bit(8)::integer & 2) = 2)
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE INDEX network_device_key_idx ON network (mac_device_key(bssid)) WHERE net_type = 'wifi';
--> statement-breakpoint
CREATE FUNCTION operator_from_ssid(s text) RETURNS text AS $$
  SELECT CASE
    WHEN s ~* '^(livebox|orange|sosh)([-_ ]|$)' THEN 'orange'
    WHEN s ~* '^(freebox|freewifi|freepro|free[-_ ]wifi)' THEN 'free'
    WHEN s ~* '^(sfr|neuf[-_ ]|numericable|red[-_ ]by[-_ ]sfr)' THEN 'sfr'
    WHEN s ~* '^(bbox|bouygues)' THEN 'bouygues'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Constructeurs propres à un opérateur en France (Sagemcom, Arcadyan… équipent plusieurs opérateurs :
-- non retenus).
CREATE FUNCTION operator_from_vendor(v text) RETURNS text AS $$
  SELECT CASE
    WHEN v ~* '^freebox' THEN 'free'
    WHEN v ~* '^(sfr$|altice labs|shenzhen sdmc|ubee interactive)' THEN 'sfr'
    WHEN v ~* '^(ingram micro services|anov france|sercomm france)' THEN 'orange'
    WHEN v ~* '^airties' THEN 'bouygues'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Nature de l'appareil d'après son nom (SSID Wi-Fi ou nom BLE annoncé).
CREATE FUNCTION class_from_name(s text) RETURNS text AS $$
  SELECT CASE
    WHEN s IS NULL THEN NULL
    WHEN s ~* '^(my ?vw|audi|bmw|mbux|direct-[0-9a-z]{2}-?(mbux|bmw)|share_renault|my ?renault|renault|tesla|peugeot|my ?peugeot|citro[eë]n|my ?citroen|ds[-_ ]auto|opel|toyota|lexus|ford|volvo|skoda|seat[-_ ]|cupra|porsche|mercedes|hyundai|kia[-_ ]|nissan|dacia|fiat|jeep|mazda|volkswagen|vw[-_ ])'
      OR s ~* '(carplay|android ?auto)' THEN 'vehicle'
    WHEN s ~* '^direct-[0-9a-z]{2}-?(hp|epson|canon|brother|xerox|kyocera|lexmark|ricoh|samsung m|pantum)'
      OR s ~* '^(hp-print|hp-setup|epson|canon[-_ ]|brother|xerox)' OR s ~* '(laserjet|officejet|deskjet|pixma|ecotank)' THEN 'printer'
    WHEN s ~* '(\[tv\]|\[lg\]|bravia|chromecast|fire ?tv|\yroku\y|android ?tv|google ?tv|smart ?tv|webos|\ysonos\y|\ybose\y|denon|freebox[ _-]?player|apple ?tv|nvidia ?shield|tv[-_ ]?box|airpods|\ybuds\y|\yjbl\y|marshall|\ybeats\y|soundcore|headphone|casque)'
      OR s ~* '^direct-[0-9a-z]{2}-?(lg|sony|philips|tcl|hisense|xbox|sm-)' THEN 'media'
    WHEN s ~* '\y(cam|ipcam|ipc|dashcam|webcam)\y'
      OR s ~* '(ezviz|hikvision|dahua|reolink|wyze|\yarlo\y|\yblink\y|\yimou\y|foscam|gopro|insta360|\ydji\y|tapo_?c[0-9]|yi[-_ ]?(home|dome|cam)|camera|caméra)' THEN 'camera'
    WHEN s ~* '(roborock|dreame|ecovacs|deebot|roomba|irobot|tineco|\yshelly|tasmota|^esp[-_]|^esp32|^esp8266|smart ?life|\ytuya|\ymidea|daikin|\ynest\y|netatmo|philips[-_ ]?hue|^hue[-_]|\ywled|tydom|somfy|yeelight|\ykasa\y|meross|sonoff|broadlink|aqara|ewelink|switchbot|\ynuki|withings|^mi[-_ ]?home|thermostat|vacuum|fitbit|amazfit|mi ?band|galaxy ?watch|apple ?watch|garmin)'
      OR s ~* '([-_]setup$|^setup[-_])' THEN 'iot'
    WHEN s ~* '(iphone|\yipad|galaxy|androidap|android[-_ ]?ap|redmi|\ypoco\y|\ypixel ?[0-9]|oneplus|huawei ?(p|mate|nova)|\yhonor\y|\yoppo|realme|motorola|\ymoto ?[ge][0-9]|nokia ?[0-9]|\ywiko|xperia|\ysm-[a-z][0-9]|partage de connexion|mobile ?hotspot|hotspot ?mobile)' THEN 'phone'
    WHEN s ~* '([-_ ]ext$|[-_ ]ext[-_ ]|_rpt|repeat|r[ée]p[ée]teur|extender|\ydeco\y|\ymesh\y|booster|powerline|devolo)' THEN 'repeater'
    WHEN s ~* '(guest|invit[ée]|visiteur|visitor|\ygast\y)' THEN 'guest'
    WHEN s ~* '^(freewifi|sfr[ _]wifi|bouygues ?telecom ?wi-?fi|orange([ _-]?(wifi|hotspot))?$|fon[-_ ]|_?sncf|tgv|wifi[-_ ]?(gare|public|region))'
      OR s ~* '(public[-_ ]?wi-?fi|wi-?fi[-_ ]?public|hotspot)' THEN 'hotspot'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Nature de l'appareil d'après son constructeur (OUI, ou déduit pour une adresse locale).
CREATE FUNCTION class_from_vendor(v text) RETURNS text AS $$
  SELECT CASE
    WHEN v IS NULL THEN NULL
    WHEN v ~* '(hikvision|dahua|ezviz|reolink|wyze|arlo|axis communications|foscam|amcrest|uniview|vivotek|hanwha|mobotix|gopro)' THEN 'camera'
    WHEN v ~* '(espressif|tuya|shelly|allterco|roborock|dreame|ecovacs|irobot|netatmo|somfy|signify|philips lighting|broadlink|lumi united|itead|amazon technologies|smart innovation)' THEN 'iot'
    WHEN v ~* '(sonos|roku|bose|sony video)' THEN 'media'
    WHEN v ~* '(^cisco|meraki|aruba|hewlett packard enterprise|ruckus|commscope|extreme networks|fortinet|juniper|mist systems|aerohive|cambium|ruijie|alcatel-lucent enterprise|lancom|sophos|watchguard|h3c)' THEN 'enterprise'
    WHEN v ~* '(airties|devolo)' THEN 'repeater'
    WHEN v ~* '(sagemcom|arcadyan|freebox|^sfr$|shenzhen sdmc|ubee interactive|sercomm|anov france|ingram micro services|vantiva|technicolor|altice labs|askey|nokia solutions)' THEN 'box'
    WHEN v ~* '(tp-link|netgear|asustek|linksys|d-link|tenda|netis|mercusys|keenetic|cudy|mikrotik|routerboard|ubiquiti|\yavm\y|zyxel|edimax|belkin|buffalo|gl technologies)' THEN 'router'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Classe d'un réseau Wi-Fi nommé : nom, hotspot commercial, 802.1X, opérateur, constructeur, SSID
-- d'usine de routeur ; l'ordre donne la priorité.
CREATE FUNCTION network_base_class(ssid text, auth text, vendor text, commercial boolean, op text)
RETURNS text AS $$
  SELECT coalesce(
    class_from_name(ssid),
    CASE WHEN commercial THEN 'hotspot' END,
    CASE WHEN auth ~* 'EAP' THEN 'enterprise' END,
    CASE WHEN op IS NOT NULL THEN 'box' END,
    class_from_vendor(vendor),
    CASE WHEN is_default_ssid(ssid) THEN 'router' END,
    'unknown')
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Réseau masqué rattaché à un réseau nommé du même appareil : un appareil précis garde sa classe,
-- sinon c'est un réseau de service de la box ou du routeur.
CREATE FUNCTION hidden_class(parent_class text) RETURNS text AS $$
  SELECT CASE WHEN parent_class IN ('enterprise', 'camera', 'iot', 'printer', 'media', 'vehicle', 'phone')
              THEN parent_class ELSE 'box_service' END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Classe, opérateur, constructeur déduit et réseau parent des réseaux donnés (NULL = tous) et des
-- réseaux Wi-Fi du même appareil (un nouveau nom voisin change leur classement).
CREATE FUNCTION classify_networks(bssids text[]) RETURNS integer AS $$
DECLARE
  todo text[];
  k integer;
BEGIN
  IF bssids IS NOT NULL THEN
    todo := ARRAY(
      SELECT bssid FROM network WHERE bssid = ANY (bssids)
      UNION
      SELECT s.bssid FROM network t
      JOIN network s ON s.net_type = 'wifi' AND mac_device_key(s.bssid) = mac_device_key(t.bssid)
      WHERE t.bssid = ANY (bssids) AND t.net_type = 'wifi');
  END IF;
  WITH t AS (
    SELECT n.bssid, n.net_type, n.ssid, n.auth_mode, n.oui_vendor, n.mac_kind, n.is_commercial, n.geom,
           mac_device_key(n.bssid) AS dkey, mac_last_octet(n.bssid) AS last
    FROM network n
    WHERE (bssids IS NULL OR n.bssid = ANY (todo)) AND n.net_type IN ('wifi', 'ble', 'bt')
  ), s AS (
    SELECT t.*,
      CASE WHEN t.net_type = 'wifi' AND t.mac_kind = 'local' AND t.oui_vendor IS NULL THEN (
        SELECT x.oui_vendor FROM network x
        WHERE x.net_type = 'wifi' AND mac_device_key(x.bssid) = t.dkey AND mac_same_device(x.bssid, t.bssid)
          AND x.mac_kind = 'universal' AND x.oui_vendor IS NOT NULL
          AND ST_DWithin(x.geom, t.geom, 600)
        ORDER BY abs(mac_last_octet(x.bssid) - t.last), x.obs_count DESC, x.bssid LIMIT 1) END AS sib_vendor,
      CASE WHEN t.net_type = 'wifi' AND t.ssid IS NULL THEN (
        SELECT x.bssid FROM network x
        WHERE x.net_type = 'wifi' AND mac_device_key(x.bssid) = t.dkey AND mac_same_device(x.bssid, t.bssid)
          AND x.ssid IS NOT NULL
          AND ST_DWithin(x.geom, t.geom, 600)
        ORDER BY (x.mac_kind = 'universal') DESC, abs(mac_last_octet(x.bssid) - t.last), x.obs_count DESC, x.bssid
        LIMIT 1) END AS parent,
      CASE WHEN t.net_type = 'wifi' AND operator_from_ssid(t.ssid) IS NULL THEN (
        SELECT operator_from_ssid(x.ssid) FROM network x
        WHERE x.net_type = 'wifi' AND mac_device_key(x.bssid) = t.dkey AND mac_same_device(x.bssid, t.bssid)
          AND operator_from_ssid(x.ssid) IS NOT NULL
          AND ST_DWithin(x.geom, t.geom, 600)
        ORDER BY abs(mac_last_octet(x.bssid) - t.last), x.bssid LIMIT 1) END AS sib_op
    FROM t
  ), v AS (
    SELECT s.*,
      CASE WHEN s.sib_vendor IS NOT NULL THEN s.sib_vendor
           WHEN s.net_type = 'wifi' AND s.mac_kind = 'local' AND s.oui_vendor IS NULL
             THEN oui_vendor(mac_clear_local(s.bssid), 'wifi') END AS guess
    FROM s
  ), o AS (
    SELECT v.*,
      CASE WHEN v.sib_vendor IS NOT NULL THEN 'sibling' WHEN v.guess IS NOT NULL THEN 'cleared' END AS guess_src,
      coalesce(v.oui_vendor, v.guess) AS vendor,
      CASE WHEN v.net_type = 'wifi' THEN operator_from_ssid(v.ssid) END AS op_ssid,
      CASE WHEN v.net_type = 'wifi' THEN operator_from_vendor(coalesce(v.oui_vendor, v.guess)) END AS op_vendor
    FROM v
  ), r AS (
    SELECT o.bssid, o.parent, o.guess, o.guess_src,
      coalesce(o.op_ssid, o.sib_op, o.op_vendor) AS op,
      CASE WHEN o.op_ssid IS NOT NULL THEN 'ssid' WHEN o.sib_op IS NOT NULL THEN 'sibling'
           WHEN o.op_vendor IS NOT NULL THEN 'vendor' END AS op_src,
      CASE
        WHEN o.net_type IN ('ble', 'bt') THEN coalesce(class_from_name(o.ssid), class_from_vendor(o.oui_vendor), 'unknown')
        WHEN o.ssid IS NOT NULL
          THEN network_base_class(o.ssid, o.auth_mode, o.vendor, o.is_commercial, coalesce(o.op_ssid, o.sib_op, o.op_vendor))
        WHEN o.parent IS NOT NULL THEN (
          SELECT hidden_class(network_base_class(p.ssid, p.auth_mode, coalesce(p.oui_vendor, p.vendor_guess),
                                                 p.is_commercial, operator_from_ssid(p.ssid)))
          FROM network p WHERE p.bssid = o.parent)
        ELSE coalesce(
          CASE class_from_vendor(o.vendor) WHEN 'box' THEN 'box_service' ELSE class_from_vendor(o.vendor) END,
          CASE WHEN o.auth_mode ~* 'EAP' THEN 'enterprise' END,
          'unknown')
      END AS cls
    FROM o
  )
  UPDATE network n SET device_class = r.cls, operator = r.op, operator_src = r.op_src,
         vendor_guess = r.guess, vendor_guess_src = r.guess_src, parent_bssid = r.parent
  FROM r
  WHERE n.bssid = r.bssid
    AND (n.device_class, n.operator, n.operator_src, n.vendor_guess, n.vendor_guess_src, n.parent_bssid)
        IS DISTINCT FROM (r.cls, r.op, r.op_src, r.guess, r.guess_src, r.parent);
  GET DIAGNOSTICS k = ROW_COUNT;
  RETURN k;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- ——— Imports masquables sur la carte (ADR-040) ———
-- Un réseau est masqué quand aucune de ses observations ne vient d'un fichier visible.
CREATE FUNCTION refresh_map_hidden(bssids text[]) RETURNS integer AS $$
  WITH h AS (
    SELECT b AS bssid, NOT EXISTS (
      SELECT 1 FROM observation o JOIN source_file f ON f.id = ANY (o.file_ids)
      WHERE o.bssid = b AND f.map_visible) AS hidden
    FROM unnest(bssids) AS b
  ), u AS (
    UPDATE network n SET map_hidden = h.hidden FROM h
    WHERE n.bssid = h.bssid AND n.map_hidden IS DISTINCT FROM h.hidden RETURNING 1
  )
  SELECT count(*)::integer FROM u
$$ LANGUAGE sql;
--> statement-breakpoint
CREATE FUNCTION set_file_visibility(fid integer, visible boolean) RETURNS integer AS $$
DECLARE
  b text[];
  gxs integer[];
  gys integer[];
  k integer;
BEGIN
  UPDATE source_file SET map_visible = visible WHERE id = fid;
  b := ARRAY(SELECT DISTINCT bssid FROM observation WHERE file_ids @> ARRAY[fid]);
  k := refresh_map_hidden(b);
  IF k > 0 THEN
    SELECT array_agg(gx), array_agg(gy) INTO gxs, gys FROM network WHERE bssid = ANY (b);
    PERFORM refresh_grid_cells(coalesce(gxs, '{}'), coalesce(gys, '{}'));
    PERFORM bump_data_version();
  END IF;
  RETURN k;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Cellules agrégées précalculées : sans les réseaux masqués.
CREATE OR REPLACE FUNCTION grid_level_rows(lvl integer, cxs integer[], cys integer[])
RETURNS SETOF grid_cell AS $$
  SELECT lvl::smallint, c.cx, c.cy, net_group(n.net_type), count(*)::integer, sum(n.qos)::integer,
         mode() WITHIN GROUP (ORDER BY channel_code(n.channel, n.frequency)) FILTER (WHERE n.channel IS NOT NULL),
         min(n.robustness), coalesce(sum(n.robustness), 0)::integer, count(n.robustness)::integer,
         sum(n.obs_count)::integer, sum(n.best_rssi)::integer
  FROM (SELECT DISTINCT * FROM unnest(cxs, cys) AS t(cx, cy)) c
  JOIN network n
    ON n.gx BETWEEN c.cx << (13 - lvl) AND ((c.cx + 1) << (13 - lvl)) - 1
   AND n.gy BETWEEN c.cy << (13 - lvl) AND ((c.cy + 1) << (13 - lvl)) - 1
  WHERE NOT n.map_hidden
  GROUP BY c.cx, c.cy, net_group(n.net_type)
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rebuild_grid() RETURNS integer AS $$
DECLARE k integer;
BEGIN
  TRUNCATE grid_cell;
  INSERT INTO grid_cell
  SELECT lvl::smallint, gx >> (13 - lvl), gy >> (13 - lvl), net_group(net_type), count(*), sum(qos),
         mode() WITHIN GROUP (ORDER BY channel_code(channel, frequency)) FILTER (WHERE channel IS NOT NULL),
         min(robustness), coalesce(sum(robustness), 0), count(robustness), sum(obs_count), sum(best_rssi)
  FROM network, unnest(ARRAY[13, 10, 7]) AS lvl
  WHERE NOT map_hidden
  GROUP BY 1, 2, 3, 4;
  GET DIAGNOSTICS k = ROW_COUNT;
  PERFORM bump_data_version();
  RETURN k;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  old_gx integer[];
  old_gy integer[];
  new_gx integer[];
  new_gy integer[];
BEGIN
  bssids := colocated_bssids(bssids);
  SELECT array_agg(gx), array_agg(gy) INTO old_gx, old_gy FROM network WHERE bssid = ANY (bssids);
  RETURN QUERY SELECT * FROM estimate_networks(bssids);
  PERFORM refine_positions(bssids);
  UPDATE network SET is_commercial = is_commercial_ssid(ssid)
  WHERE bssid = ANY (bssids) AND is_commercial IS DISTINCT FROM is_commercial_ssid(ssid);
  PERFORM classify_networks(bssids);
  IF EXISTS (SELECT 1 FROM source_file WHERE NOT map_visible)
     OR EXISTS (SELECT 1 FROM network WHERE bssid = ANY (bssids) AND map_hidden) THEN
    PERFORM refresh_map_hidden(bssids);
  END IF;
  SELECT array_agg(gx), array_agg(gy) INTO new_gx, new_gy FROM network WHERE bssid = ANY (bssids);
  PERFORM refresh_grid_cells(coalesce(old_gx, '{}') || coalesce(new_gx, '{}'),
                             coalesce(old_gy, '{}') || coalesce(new_gy, '{}'));
  PERFORM bump_data_version();
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Base OUI rechargée (pnpm data:oui) : constructeurs, puis classement.
CREATE OR REPLACE FUNCTION refresh_network_lookups() RETURNS integer AS $$
DECLARE n integer;
BEGIN
  UPDATE network SET
    mac_kind = mac_kind(bssid, net_type),
    oui_vendor = oui_vendor(bssid, net_type),
    is_commercial = is_commercial_ssid(ssid),
    country_code = admin_code(geom, 'country'),
    region_code = admin_code(geom, 'region'),
    department_code = admin_code(geom, 'department'),
    commune_code = admin_code(geom, 'commune');
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM classify_networks(NULL);
  RETURN n;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- ——— Filtres de la carte (ADR-037) ———
-- SSID et BSSID : listes de motifs d'expression régulière (inclus : l'un d'eux ; exclus : aucun),
-- insensibles à la casse ; chiffrements Wi-Fi et classes filtrables ; réseaux masqués exclus.
DROP TYPE map_filter CASCADE;
--> statement-breakpoint
CREATE TYPE map_filter AS (
  d_from timestamptz,
  d_to timestamptz,
  ssid_in text[],
  ssid_out text[],
  bssid_in text[],
  bssid_out text[],
  types net_type[],
  freenet boolean,
  commercial boolean,
  secs smallint[],
  classes text[]
);
--> statement-breakpoint
-- Motifs séparés par « \n » → tableau des motifs valides (un motif invalide est ignoré, jamais une
-- erreur de tuile) ; NULL si aucun.
CREATE FUNCTION regex_list(s text) RETURNS text[] AS $$
DECLARE
  out text[] := '{}';
  p text;
BEGIN
  IF s IS NULL OR btrim(s) = '' THEN RETURN NULL; END IF;
  FOREACH p IN ARRAY string_to_array(s, E'\n') LOOP
    CONTINUE WHEN p = '';
    BEGIN
      PERFORM '' ~* p;
      out := out || p;
    EXCEPTION WHEN invalid_regular_expression THEN
      NULL;
    END;
  END LOOP;
  RETURN CASE WHEN cardinality(out) = 0 THEN NULL ELSE out END;
END
$$ LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION parse_map_filter(q json) RETURNS map_filter AS $$
  SELECT ROW(
    CASE WHEN q ->> 'from' ~ '^\d{4}-\d{2}-\d{2}$' THEN (q ->> 'from')::date::timestamp AT TIME ZONE 'UTC' END,
    CASE WHEN q ->> 'to' ~ '^\d{4}-\d{2}-\d{2}$' THEN ((q ->> 'to')::date + 1)::timestamp AT TIME ZONE 'UTC' END,
    regex_list(q ->> 'ssid'),
    regex_list(q ->> 'xssid'),
    regex_list(q ->> 'bssid'),
    regex_list(q ->> 'xbssid'),
    (SELECT array_agg(DISTINCT t::net_type)
     FROM unnest(string_to_array(q ->> 'types', ',')) AS g,
          unnest(CASE g WHEN 'wifi' THEN '{wifi}'::text[] WHEN 'ble' THEN '{ble,bt}'::text[]
                        WHEN 'cell' THEN '{gsm,lte,wcdma,cdma,nr}'::text[] ELSE '{}'::text[] END) AS t),
    coalesce(q ->> 'freenet' IN ('1', 'true'), false),
    coalesce(q ->> 'commercial' IN ('1', 'true'), false),
    CASE WHEN q ->> 'sec' IS NOT NULL THEN ARRAY(
      SELECT CASE WHEN x = 'u' THEN -1 ELSE x::smallint END
      FROM unnest(string_to_array(q ->> 'sec', ',')) AS x WHERE x ~ '^([0-5]|u)$')::smallint[] END,
    CASE WHEN q ->> 'cls' IS NOT NULL THEN ARRAY(
      SELECT x FROM unnest(string_to_array(q ->> 'cls', ',')) AS x WHERE x <> 'none') END
  )::map_filter
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION map_filter_grid_ok(f map_filter) RETURNS boolean AS $$
  SELECT f.d_from IS NULL AND f.d_to IS NULL AND f.ssid_in IS NULL AND f.ssid_out IS NULL
     AND f.bssid_in IS NULL AND f.bssid_out IS NULL AND f.secs IS NULL AND f.classes IS NULL
     AND NOT f.freenet AND NOT f.commercial
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION map_filter_match(f map_filter, n network) RETURNS boolean AS $$
  SELECT NOT n.map_hidden
     AND (f.d_from IS NULL OR n.last_seen >= f.d_from)
     AND (f.d_to IS NULL OR n.first_seen < f.d_to)
     AND (f.ssid_in IS NULL OR n.ssid ~* ANY (f.ssid_in))
     AND (f.ssid_out IS NULL OR NOT coalesce(n.ssid, '') ~* ANY (f.ssid_out))
     AND (f.bssid_in IS NULL OR n.bssid ~* ANY (f.bssid_in))
     AND (f.bssid_out IS NULL OR NOT n.bssid ~* ANY (f.bssid_out))
     AND (f.types IS NULL OR n.net_type = ANY (f.types))
     AND (f.secs IS NULL OR n.net_type <> 'wifi' OR coalesce(n.security_level, -1) = ANY (f.secs))
     AND (f.classes IS NULL OR n.device_class IS NULL OR n.device_class = ANY (f.classes))
     AND (NOT (f.freenet OR f.commercial)
          OR (f.freenet AND n.security_level = 0 AND NOT n.is_commercial)
          OR (f.commercial AND n.is_commercial))
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Tuiles : même dessin (ADR-035), nouveau filtre.
CREATE OR REPLACE FUNCTION networks_tile(z integer, x integer, y integer, query json)
RETURNS bytea AS $$
DECLARE
  world constant double precision := 40075016.68557849;
  h constant double precision := 20037508.342789244;
  per_tile constant integer := 256;
  g integer := least(z + 1, 16); -- niveau des cellules, plafonné au niveau source
  lvl integer;
  rows_lvl integer;
  env geometry := ST_TileEnvelope(z, x, y);
  c double precision := world / 2 ^ g / 128;
  f map_filter := parse_map_filter(query);
  ind_zoom integer := coalesce((SELECT value::text::integer FROM app_setting WHERE key = 'individual_zoom'), 16);
  k integer;
  tile bytea;
  points bytea;
  -- Cases de la grille des carrés par tuile : 128 au zoom 16 (4 px, la taille des cellules de niveau
  -- 16 qu'elles remplacent), 64 au-delà (8 px, deux fois plus fines à chaque zoom).
  per integer := CASE WHEN z = 16 THEN 128 ELSE 64 END;
  slot double precision := world / 2 ^ z / per;
  ox integer := x * per; -- première case de la tuile (grille mondiale, lignes comptées depuis le sud)
  oy integer := ((2 ^ z)::integer - 1 - y) * per;
BEGIN
  -- Zoom ≥ 16 : un carré par réseau sur une grille de per × per cases par tuile (ADR-034, 035).
  -- Placement propre à la tuile (un réseau déplacé reste dans sa tuile) : les tuiles voisines ne se
  -- chevauchent jamais. Priorité à sa propre case : la meilleure QoS, puis le plus observé, puis le BSSID.
  IF z >= 16 THEN
    WITH net AS (
      SELECT n.*, (ST_X(n.geom) + h) / slot - ox AS fx, (ST_Y(n.geom) + h) / slot - oy AS fy
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n)
    ), inside AS (
      -- Coordonnées sur la grille mondiale, bords semi-ouverts : un réseau sur la limite n'appartient
      -- qu'à une tuile.
      SELECT net.*, count(*) OVER (PARTITION BY floor(fx), floor(fy)) AS same
      FROM net WHERE fx >= 0 AND fx < per AND fy >= 0 AND fy < per
    ), grid AS (
      SELECT array_agg(bssid ORDER BY qos DESC, obs_count DESC, bssid) AS ids,
             place_squares(array_agg(fx ORDER BY qos DESC, obs_count DESC, bssid),
                           array_agg(fy ORDER BY qos DESC, obs_count DESC, bssid), per) AS cells
      FROM inside
    ), placed AS (
      SELECT inside.*, (ox + u.cell % per) * slot - h AS x0, (oy + u.cell / per) * slot - h AS y0
      FROM grid, unnest(grid.ids, grid.cells) AS u(bssid, cell)
      JOIN inside ON inside.bssid = u.bssid
      WHERE u.cell IS NOT NULL
    )
    SELECT coalesce((
             SELECT ST_AsMVT(mvt, 'squares', 4096, 'geom') FROM (
               -- Le carré remplit sa case : des réseaux voisins forment un bloc continu.
               SELECT ST_AsMVTGeom(ST_MakeEnvelope(x0, y0, x0 + slot, y0 + slot, 3857),
                                   env, 4096, 0, true) AS geom,
                      bssid, obs_count AS o, scan_density(obs_count, 16) AS d, network_density(same, 13) AS dn,
                      best_rssi::real AS r, qos::real AS q, channel_code(channel, frequency) AS ch,
                      robustness AS smin, robustness::real AS savg
               FROM placed
             ) mvt WHERE geom IS NOT NULL), ''::bytea)
        || coalesce((
             SELECT ST_AsMVT(mvt, 'networks', 4096, 'geom') FROM (
               SELECT ST_AsMVTGeom(ST_Point(x0 + slot / 2, y0 + slot / 2, 3857), env, 4096, 0, true) AS geom,
                      bssid, coalesce(ssid, '') AS ssid, net_group(net_type) AS t, qos AS q,
                      channel_code(channel, frequency) AS ch, security_level AS sec, obs_count AS o
               FROM placed ORDER BY last_seen
             ) mvt WHERE geom IS NOT NULL), ''::bytea)
    INTO tile;
    RETURN tile;
  END IF;

  IF g <= 13 AND map_filter_grid_ok(f) THEN
    lvl := CASE WHEN g <= 7 THEN 7 WHEN g <= 10 THEN 10 ELSE 13 END;
    k := 2 ^ (lvl - g);
    rows_lvl := (2 ^ lvl)::integer * 128;
    SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                          env, 4096, 0, true) AS geom,
             sum(n)::integer AS n,
             sum(obs)::integer AS o,
             scan_density(sum(obs)::bigint, g) AS d,
             network_density(sum(n)::bigint, g) AS dn,
             round(sum(rsum)::numeric / sum(n), 1)::real AS r,
             round(sum(qs)::numeric / sum(n), 1)::real AS q,
             (array_agg(ch ORDER BY n DESC, ch) FILTER (WHERE ch IS NOT NULL))[1] AS ch,
             min(smin) AS smin,
             round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
      FROM (
        SELECT g2.cx / k AS cx, g2.cy / k AS cy, g2.n, g2.obs, g2.rsum, g2.qos_sum AS qs, g2.ch,
               g2.smin, g2.ssum, g2.sn
        FROM grid_cell g2
        WHERE g2.z = lvl
          AND g2.cx >= x * per_tile * k AND g2.cx < (x + 1) * per_tile * k
          AND g2.cy >= rows_lvl - (y + 1) * per_tile * k AND g2.cy < rows_lvl - y * per_tile * k
          AND (f.types IS NULL OR g2.grp IN (SELECT DISTINCT net_group(t) FROM unnest(f.types) t))
      ) src
      GROUP BY cx, cy
    ) mvt WHERE geom IS NOT NULL;
  ELSE
    WITH src AS (
      SELECT floor((ST_X(n.geom) + h) / c)::integer AS cx, floor((ST_Y(n.geom) + h) / c)::integer AS cy,
             channel_code(n.channel, n.frequency) AS channel, count(*) AS n, sum(n.obs_count) AS obs,
             sum(n.best_rssi) AS rsum, sum(n.qos) AS qs, min(n.robustness) AS smin,
             sum(n.robustness) AS ssum, count(n.robustness) AS sn
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n)
      GROUP BY 1, 2, 3
    )
    SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                          env, 4096, 0, true) AS geom,
             sum(n)::integer AS n,
             sum(obs)::integer AS o,
             scan_density(sum(obs)::bigint, g) AS d,
             network_density(sum(n)::bigint, g) AS dn,
             round(sum(rsum)::numeric / sum(n), 1)::real AS r,
             round(sum(qs)::numeric / sum(n), 1)::real AS q,
             (array_agg(channel ORDER BY n DESC, channel) FILTER (WHERE channel IS NOT NULL))[1] AS ch,
             min(smin) AS smin,
             round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
      FROM src GROUP BY cx, cy
    ) mvt WHERE geom IS NOT NULL;
  END IF;

  IF z >= ind_zoom THEN
    SELECT ST_AsMVT(mvt, 'networks', 4096, 'geom') INTO points FROM (
      SELECT ST_AsMVTGeom(n.geom, env, 4096, 0, true) AS geom,
             n.bssid, coalesce(n.ssid, '') AS ssid, net_group(n.net_type) AS t, n.qos AS q,
             channel_code(n.channel, n.frequency) AS ch, n.security_level AS sec, n.obs_count AS o
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n)
      ORDER BY n.last_seen
    ) mvt WHERE geom IS NOT NULL;
    -- Deux couches MVT se concatènent.
    tile := coalesce(tile, ''::bytea) || coalesce(points, ''::bytea);
  END IF;
  RETURN tile;
END
$$ LANGUAGE plpgsql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Classement de l'existant, puis nouvelle version des données (tuiles en cache abandonnées).
SELECT classify_networks(NULL);
--> statement-breakpoint
SELECT bump_data_version();
