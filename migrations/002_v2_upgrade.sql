-- SoloTrade CRM v1.x -> v2.0 增量升级脚本
-- 适用于已经部署过旧版 schema.sql 的 Cloudflare D1 数据库（保留全部历史数据）
-- 在 Cloudflare D1 控制台 (Console) 粘贴执行即可。

-- 1. customers 表新增字段（阶段、分级、备注、标准化公司名）
ALTER TABLE customers ADD COLUMN company_norm TEXT;
ALTER TABLE customers ADD COLUMN stage TEXT DEFAULT 'NEW';
ALTER TABLE customers ADD COLUMN grade TEXT DEFAULT 'B';
ALTER TABLE customers ADD COLUMN notes TEXT;

CREATE INDEX IF NOT EXISTS idx_customers_company_norm ON customers(company_norm);
CREATE INDEX IF NOT EXISTS idx_customers_stage ON customers(stage);
CREATE INDEX IF NOT EXISTS idx_customers_grade ON customers(grade);

-- 2. inquiries 表新增字段（UTM 广告归因与 60 秒防连点哈希）
ALTER TABLE inquiries ADD COLUMN utm_source TEXT;
ALTER TABLE inquiries ADD COLUMN utm_medium TEXT;
ALTER TABLE inquiries ADD COLUMN utm_campaign TEXT;
ALTER TABLE inquiries ADD COLUMN content_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries(created_at);
CREATE INDEX IF NOT EXISTS idx_inquiries_content_hash ON inquiries(content_hash);

-- 3. 新增登录防爆破限流表
CREATE TABLE IF NOT EXISTS login_attempts (
    ip TEXT PRIMARY KEY,
    fail_count INTEGER DEFAULT 0,
    locked_until INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 4. 初始化 v2.0 新增的功能选配开关默认值
INSERT OR IGNORE INTO settings (key, value) VALUES
('feature_notify_on_assign', '0'),
('feature_mention_rep', '0'),
('feature_auto_copy_on_assign', '1'),
('feature_company_weak_match', '1'),
('feature_dedup_60s_guard', '1'),
('feature_utm_tracking', '1'),
('feature_sla_alert', '1');
