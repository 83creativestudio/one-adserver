ALTER TABLE properties ADD COLUMN adsense_client TEXT NOT NULL DEFAULT '';
ALTER TABLE placements ADD COLUMN source_mode TEXT NOT NULL DEFAULT 'banner' CHECK(source_mode IN ('banner','adsense','rotate'));
ALTER TABLE placements ADD COLUMN adsense_slot TEXT NOT NULL DEFAULT '';
ALTER TABLE placements ADD COLUMN adsense_share INTEGER NOT NULL DEFAULT 50 CHECK(adsense_share BETWEEN 0 AND 100);
