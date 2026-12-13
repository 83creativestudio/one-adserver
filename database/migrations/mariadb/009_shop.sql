CREATE TABLE IF NOT EXISTS shop_lock (id INTEGER PRIMARY KEY);
INSERT INTO shop_lock(id) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_lock WHERE id=1);
CREATE TABLE IF NOT EXISTS shop_receipts (
  token VARCHAR(64) PRIMARY KEY, digest VARCHAR(64) NOT NULL, result TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS shop_holds (
  id CHAR(36) PRIMARY KEY, inventory TEXT NOT NULL, expires VARCHAR(24) NOT NULL, claimed INTEGER NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS shop_orders (
  id CHAR(36) PRIMARY KEY, item_key VARCHAR(64) UNIQUE NOT NULL, payload TEXT NOT NULL,
  conflict INTEGER NOT NULL, review_request TEXT, created_at VARCHAR(24) NOT NULL,
  campaign_id CHAR(36) UNIQUE, cancelled INTEGER NOT NULL DEFAULT 0, paused_on VARCHAR(10),
  snapshot TEXT, snapshot_day VARCHAR(10), operator_id VARCHAR(64),
  FOREIGN KEY(campaign_id) REFERENCES campaigns(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS shop_slots (
  hold_id CHAR(36) NOT NULL, placement_id CHAR(36) NOT NULL,
  starts VARCHAR(10) NOT NULL, ends VARCHAR(10) NOT NULL,
  PRIMARY KEY(placement_id,hold_id),
  FOREIGN KEY(hold_id) REFERENCES shop_holds(id),
  FOREIGN KEY(placement_id) REFERENCES placements(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS shop_files (
  id CHAR(36) PRIMARY KEY, asset_key VARCHAR(64) UNIQUE NOT NULL,
  order_id CHAR(36) NOT NULL, size VARCHAR(16) NOT NULL, mime VARCHAR(32) NOT NULL,
  image MEDIUMTEXT NOT NULL, UNIQUE(order_id,size),
  FOREIGN KEY(order_id) REFERENCES shop_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS shop_events (
  id CHAR(36) PRIMARY KEY, order_id CHAR(36) NOT NULL, body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at VARCHAR(24) NOT NULL,
  seq INTEGER NOT NULL, UNIQUE(order_id,seq),
  FOREIGN KEY(order_id) REFERENCES shop_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX IF NOT EXISTS shop_due ON shop_events(next_at);
