-- Phase 4 : statistiques. Motifs de SSID « par défaut » (box opérateur, constructeur) modifiables
-- sans migration, et catégories de chiffrement façon WiGLE.
INSERT INTO app_setting (key, value) VALUES
  ('default_ssid_patterns', '["^Livebox-[0-9A-Fa-f]{4}$", "^freebox_[0-9A-Za-z]+$", "^Freebox-[0-9A-Fa-f]+$", "^SFR_[0-9A-Fa-f]{4}$", "^SFR-[0-9a-f]{4}$", "^Bbox-[0-9A-Fa-f]{6,8}$", "^TP-Link_[0-9A-Fa-f]{4}(_5G)?$", "^NETGEAR[0-9]{2}(-5G)?$", "^Orange-[0-9A-Fa-f]{4}$", "^ASUS(_[0-9A-Fa-f]{2})?(_5G)?$", "^Linksys[0-9]{5}$", "^DIRECT-[0-9A-Za-z]{2}"]')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION is_default_ssid(s text) RETURNS boolean AS $$
  SELECT s IS NOT NULL AND EXISTS (
    SELECT 1 FROM app_setting, jsonb_array_elements_text(value) p
    WHERE key = 'default_ssid_patterns' AND s ~ p)
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Catégorie de chiffrement (anneau et courbes WiGLE) à partir du niveau stocké (SPEC §3).
CREATE FUNCTION encryption_category(level smallint) RETURNS text AS $$
  SELECT CASE level WHEN 5 THEN 'wpa3' WHEN 4 THEN 'wpa2' WHEN 3 THEN 'wpa2' WHEN 2 THEN 'wpa'
                    WHEN 1 THEN 'wep' WHEN 0 THEN 'none' ELSE 'unknown' END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
