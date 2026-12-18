import { isPublicEmailDomain } from './settings';
import { inferCountryFromPhone } from './country';

/**
 * 自动幂等增量迁移：
 * 1. 检测 v1.x / v2.0 老库缺失的字段/表/索引并自动补齐
 * 2. 自动清理历史被误标为“企业域名”的公共个人邮箱（如 hotmail.fr / yahoo.co.uk 等）
 * 3. 自动为历史缺失国家的带国际区号客户补齐国家信息
 */

let migratedForDb: WeakSet<D1Database> = new WeakSet();

async function getTableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const { results } = await db
    .prepare(`PRAGMA table_info(${table})`)
    .all<{ name: string }>();
  return new Set((results ?? []).map((r) => r.name));
}

export async function ensureSchemaUpToDate(db: D1Database): Promise<void> {
  if (migratedForDb.has(db)) {
    return;
  }

  try {
    const [repCols, customerCols, inquiryCols] = await Promise.all([
      getTableColumns(db, 'sales_reps'),
      getTableColumns(db, 'customers'),
      getTableColumns(db, 'inquiries'),
    ]);

    const alterStatements: D1PreparedStatement[] = [];

    if (repCols.size > 0) {
      if (!repCols.has('email')) {
        alterStatements.push(db.prepare('ALTER TABLE sales_reps ADD COLUMN email TEXT'));
      }
    }

    if (customerCols.size > 0) {
      if (!customerCols.has('company_norm')) {
        alterStatements.push(db.prepare('ALTER TABLE customers ADD COLUMN company_norm TEXT'));
      }
      if (!customerCols.has('stage')) {
        alterStatements.push(db.prepare("ALTER TABLE customers ADD COLUMN stage TEXT DEFAULT 'NEW'"));
      }
      if (!customerCols.has('grade')) {
        alterStatements.push(db.prepare('ALTER TABLE customers ADD COLUMN grade TEXT'));
      }
      if (!customerCols.has('notes')) {
        alterStatements.push(db.prepare('ALTER TABLE customers ADD COLUMN notes TEXT'));
      }
      if (!customerCols.has('next_follow_up_at')) {
        alterStatements.push(db.prepare('ALTER TABLE customers ADD COLUMN next_follow_up_at TEXT'));
      }
    }

    if (inquiryCols.size > 0) {
      if (!inquiryCols.has('utm_source')) {
        alterStatements.push(db.prepare('ALTER TABLE inquiries ADD COLUMN utm_source TEXT'));
      }
      if (!inquiryCols.has('utm_medium')) {
        alterStatements.push(db.prepare('ALTER TABLE inquiries ADD COLUMN utm_medium TEXT'));
      }
      if (!inquiryCols.has('utm_campaign')) {
        alterStatements.push(db.prepare('ALTER TABLE inquiries ADD COLUMN utm_campaign TEXT'));
      }
      if (!inquiryCols.has('content_hash')) {
        alterStatements.push(db.prepare('ALTER TABLE inquiries ADD COLUMN content_hash TEXT'));
      }
      if (!inquiryCols.has('landing_url')) {
        alterStatements.push(db.prepare('ALTER TABLE inquiries ADD COLUMN landing_url TEXT'));
      }
    }

    for (const stmt of alterStatements) {
      try {
        await stmt.run();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes('duplicate column')) {
          throw err;
        }
      }
    }

    // 幂等确保索引、限流表、新增选配开关存在
    if (customerCols.size > 0 && inquiryCols.size > 0) {
      await db.batch([
        db.prepare('CREATE INDEX IF NOT EXISTS idx_customers_company_norm ON customers(company_norm)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_customers_stage ON customers(stage)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_customers_grade ON customers(grade)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_customers_follow_up ON customers(next_follow_up_at)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_inquiries_created_at ON inquiries(created_at)'),
        db.prepare('CREATE INDEX IF NOT EXISTS idx_inquiries_content_hash ON inquiries(content_hash)'),
        db.prepare(
          `CREATE TABLE IF NOT EXISTS login_attempts (
            ip TEXT PRIMARY KEY,
            fail_count INTEGER DEFAULT 0,
            locked_until INTEGER DEFAULT 0,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          )`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO settings (key, value) VALUES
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
           ('email_smtp_pass', '')`
        ),
      ]);

      // 自动修复历史被误标为企业域名的公共邮箱（如 hotmail.fr / yahoo.co.uk / orange.fr）
      const domainRows = await db
        .prepare('SELECT id, email_domain FROM customers WHERE email_domain IS NOT NULL')
        .all<{ id: number; email_domain: string }>();

      const fixStatements: D1PreparedStatement[] = [];
      for (const row of domainRows.results ?? []) {
        if (isPublicEmailDomain(row.email_domain)) {
          fixStatements.push(
            db.prepare('UPDATE customers SET email_domain = NULL WHERE id = ?').bind(row.id)
          );
        }
      }

      // 自动为缺少国家但有国际区号的客户补齐国家
      const countryRows = await db
        .prepare("SELECT id, phone_raw FROM customers WHERE (country IS NULL OR TRIM(country) = '') AND phone_raw IS NOT NULL")
        .all<{ id: number; phone_raw: string }>();

      for (const row of countryRows.results ?? []) {
        const inferred = inferCountryFromPhone(row.phone_raw);
        if (inferred) {
          fixStatements.push(
            db.prepare('UPDATE customers SET country = ? WHERE id = ?').bind(inferred, row.id)
          );
        }
      }

      if (fixStatements.length > 0) {
        await db.batch(fixStatements);
      }
    }

    migratedForDb.add(db);
  } catch (err) {
    console.error('[SoloTrade Auto-Migration Warning]', err);
  }
}
