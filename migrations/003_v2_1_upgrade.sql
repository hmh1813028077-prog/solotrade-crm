-- SoloTrade CRM v2.0 -> v2.1 增量升级脚本（系统也会自动幂等执行，通常无需手动运行）

ALTER TABLE customers ADD COLUMN next_follow_up_at TEXT;
ALTER TABLE inquiries ADD COLUMN landing_url TEXT;

CREATE INDEX IF NOT EXISTS idx_customers_follow_up ON customers(next_follow_up_at);

INSERT OR IGNORE INTO settings (key, value) VALUES
('feature_follow_up_reminder', '1'),
('feature_quick_templates', '1');
