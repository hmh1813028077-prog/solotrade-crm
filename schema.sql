-- SoloTrade CRM v2.1 Cloudflare D1 (SQLite) Schema (全量初始化脚本，适用于全新部署)

-- 1. 业务员表 (Sales Reps)
CREATE TABLE IF NOT EXISTS sales_reps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,                     -- 业务员姓名 (如: 张三)
    email TEXT,                             -- 业务员邮箱 (用于邮件转发询盘)
    wecom_userid TEXT,                      -- 可选：企微ID用于@提醒
    feishu_openid TEXT,                     -- 可选：飞书ID用于@提醒
    is_active INTEGER DEFAULT 1,            -- 是否在职可分配 (1=是, 0=否)
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2. 客户主档案表 (Customers - 唯一性核心)
CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,                              -- 客户姓名
    email TEXT,                             -- 原始邮箱 (小写)
    email_domain TEXT,                      -- 提取的企业邮箱后缀 (已自动排除全球公共个人邮箱)
    phone_raw TEXT,                         -- 原始电话/WhatsApp号码
    phone_clean TEXT,                       -- 清洗后的纯数字号码 (去除 +, 空格, -, 括号)
    phone_last8 TEXT,                       -- 纯数字后8位索引 (防区号差异漏查)
    company TEXT,                           -- 公司名称
    company_norm TEXT,                      -- 标准化公司名 (去除常见法律后缀与符号，用于弱查重)
    country TEXT,                           -- 国家/地区 (未填时自动按国际区号识别)
    stage TEXT DEFAULT 'NEW',               -- 跟进阶段: NEW | FOLLOWING | QUOTED | SAMPLE | WON | LOST
    grade TEXT,                             -- 线索分级: NULL(未分级) | A(重点) | B(普通) | C(潜客/目录)
    notes TEXT,                             -- 管理员内部备注
    next_follow_up_at TEXT,                 -- 下次跟进日期 (YYYY-MM-DD)
    assigned_rep_id INTEGER,                -- 归属业务员 ID (NULL 表示待分配)
    assigned_at DATETIME,                   -- 首次分配时间
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (assigned_rep_id) REFERENCES sales_reps(id)
);

-- 为查重与筛选字段建立高频索引
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
CREATE INDEX IF NOT EXISTS idx_customers_email_domain ON customers(email_domain);
CREATE INDEX IF NOT EXISTS idx_customers_phone_clean ON customers(phone_clean);
CREATE INDEX IF NOT EXISTS idx_customers_phone_last8 ON customers(phone_last8);
CREATE INDEX IF NOT EXISTS idx_customers_company_norm ON customers(company_norm);
CREATE INDEX IF NOT EXISTS idx_customers_assigned_rep_id ON customers(assigned_rep_id);
CREATE INDEX IF NOT EXISTS idx_customers_stage ON customers(stage);
CREATE INDEX IF NOT EXISTS idx_customers_grade ON customers(grade);
CREATE INDEX IF NOT EXISTS idx_customers_follow_up ON customers(next_follow_up_at);

-- 3. 询盘记录与沟通时间轴表 (Inquiries)
CREATE TABLE IF NOT EXISTS inquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,           -- 关联客户主表 ID
    source_channel TEXT NOT NULL,           -- 来源渠道: 'WP_FORM' | 'WHATSAPP' | 'EMAIL'
    source_url TEXT,                        -- 提交表单所在页面 URL
    landing_url TEXT,                       -- 首次进入的广告落地页 URL (如西班牙 Ads 页面)
    form_name TEXT,                         -- 表单名称
    content TEXT,                           -- 询盘核心内容/需求描述
    raw_payload TEXT,                       -- 原始 JSON 数据备份
    is_duplicate INTEGER DEFAULT 0,         -- 是否为重复/撞单询盘 (0=首次, 1=重复)
    match_reason TEXT,                      -- 撞单命中原因
    is_spam INTEGER DEFAULT 0,              -- 是否命中垃圾过滤 (0=正常, 1=垃圾)
    utm_source TEXT,                        -- 广告来源 (google_ads / facebook_ads / utm_source)
    utm_medium TEXT,                        -- 广告媒介 (cpc / paid_social 等)
    utm_campaign TEXT,                      -- 广告系列名称
    content_hash TEXT,                      -- 短时幂等防连点哈希
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE INDEX IF NOT EXISTS idx_inquiries_customer_id ON inquiries(customer_id);
CREATE INDEX IF NOT EXISTS idx_inquiries_is_spam ON inquiries(is_spam);
CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries(created_at);
CREATE INDEX IF NOT EXISTS idx_inquiries_content_hash ON inquiries(content_hash);

-- 4. 系统全局配置与功能选配开关表 (Settings - 键值存储)
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 5. 登录防爆破限流表 (Login Attempts)
CREATE TABLE IF NOT EXISTS login_attempts (
    ip TEXT PRIMARY KEY,
    fail_count INTEGER DEFAULT 0,
    locked_until INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 初始化默认配置与功能选配开关
INSERT OR IGNORE INTO settings (key, value) VALUES
('admin_password', 'admin123456'),
('wp_api_secret', 'change_this_secret_token_2026'),
('feishu_webhook', ''),
('wecom_webhook', ''),
('spam_keywords', 'SEO service,backlinks,domain renewal,guest post,web traffic,crypto'),
('public_email_domains', 'gmail.com,googlemail.com,yahoo.*,hotmail.*,outlook.*,live.*,msn.*,icloud.com,me.com,aol.com,proton.me,protonmail.com,gmx.*,yandex.*,mail.ru,orange.fr,wanadoo.fr,free.fr,sfr.fr,laposte.net,bbox.fr,web.de,t-online.de,libero.it,virgilio.it,qq.com,foxmail.com,163.com,126.com,sina.com,naver.com'),
('feature_notify_on_assign', '0'),
('feature_mention_rep', '0'),
('feature_auto_copy_on_assign', '1'),
('feature_company_weak_match', '1'),
('feature_dedup_60s_guard', '1'),
('feature_utm_tracking', '1'),
('feature_sla_alert', '1'),
('feature_follow_up_reminder', '1'),
('feature_quick_templates', '1'),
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
