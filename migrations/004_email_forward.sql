-- SoloTrade CRM v2.2 增量升级脚本（业务员邮箱 + 企业邮箱自定义 SMTP 直发 + 自定义 CC 抄送）
-- 系统也会在首次请求时自动无损执行，通常无需手动运行

ALTER TABLE sales_reps ADD COLUMN email TEXT;

INSERT OR IGNORE INTO settings (key, value) VALUES
('feature_email_on_assign', '0'),
('feature_email_on_duplicate', '0'),
('email_provider', 'mailto'),
('email_from', ''),
('email_from_name', ''),
('email_cc', ''),
('email_wp_site_url', ''),
('email_smtp_host', ''),
('email_smtp_port', '465'),
('email_smtp_secure', 'ssl'),
('email_smtp_user', ''),
('email_smtp_pass', '');
