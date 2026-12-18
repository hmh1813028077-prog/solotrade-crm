# SoloTrade CRM · 外贸独立站防撞单轻量级 CRM（100% 零服务器免费部署）

> 专为外贸独立站（WordPress + Fluent Forms Pro + 自研表单插件）与 WhatsApp 多渠道询盘场景打造的极简工作台。  
> 基于 **Cloudflare Pages + Cloudflare Pages Functions (Hono) + Cloudflare D1 + Vue 3 + Tailwind CSS** 全边缘云原生架构：**零服务器费用、永不休眠、毫秒级响应、开箱即用、免费额度长期够用。**

---

## 一、它可以解决哪些真实痛点？

外贸独立站跑起来之后，最头疼的往往不是没有系统，而是传统 CRM 太重、太贵、业务员不爱填，最后大家还是靠表格和聊天记录硬扛。SoloTrade CRM 专门针对外贸团队最高频的 **7 大痛点** 逐个击破：

| 外贸团队真实痛点 | SoloTrade CRM 的解决方式 |
| --- | --- |
| **1. 独立站 + WhatsApp 并行导致“撞单”**<br>同一个老客户（或同公司另一个采购员）今天在网站留邮箱、明天换号加 WhatsApp，不小心分给两个业务员互相压价 | **四维自动防撞单引擎**：邮箱精确匹配 + 清洗纯数字号码精确匹配 + **号码后 8 位匹配**（无视国际区号写法差异）+ **企业邮箱域名关联**（自动排除 Gmail/Outlook/QQ 等公共邮箱）+ **同公司名弱匹配**（选配，自动去 `Co., Ltd./LLC/Inc./GmbH` 后缀）。顶部常驻 WhatsApp 300ms 秒级查重框，先查再分零撞单 |
| **2. 询盘进邮箱容易漏看、响应慢、转发麻烦**<br>客户半夜填表，第二天早上才看到；发现撞单还得手动整理客户信息发给原业务员 | **飞书 & 企业微信双端并发秒推**：新询盘实时推送并附带直达分配链接；撞单预警自动生成**可直接一键复制发送给归属业务员的纯文本话术块**；在后台点击业务员分配时自动复制首分配话术 |
| **3. 建站外包写的自研表单（如 `/catalog` 目录发邮件插件）抓不到线索**<br>市面上的同步工具只认固定表单插件，自研页面填表发目录的潜客全部漏掉 | **WP 插件 v1.2.1 零改代码自动捕获**：除原生监听 Fluent Forms Pro 外，内置 `wp_mail` 旁路自动捕获（匹配 `catalog/brochure/catalogue` 等可配关键词），无需修改原插件代码即可抓取，同时提供 1 行代码标准钩子 |
| **4. 投了 Google Ads / Meta 广告，不知道哪条询盘是付费广告带来的**<br>广告开了自动标记（`gclid`）没手动拼 UTM，或者访客从首页点进内页填表后参数丢了 | **7 天第一方 Cookie + 点击 ID 双保险归因**：自动识别标准 `utm_source / utm_medium / utm_campaign`，并自动将 `gclid/gbraid/wbraid → google_ads`、`fbclid → facebook_ads`、`msclkid → bing_ads`、`ttclid → tiktok_ads` 写入标签（兼容 WP Rocket / LiteSpeed / Cloudflare 整页缓存） |
| **5. SEO/外链推销垃圾询盘刷屏，访客双击提交误报撞单**<br>每天收到一堆推销 SEO/Backlinks 的垃圾表单，吵得业务群麻木 | **联合垃圾拦截 + 60 秒防连点保护**：联合扫描姓名、邮箱、公司、正文关键词，命中自动进垃圾箱不推群（支持一键恢复/一键拉黑新域名）；同一访客 60 秒内重复双击提交自动幂等忽略，绝不误报撞单 |
| **6. 分配不均、无用测试单一直挂着提醒、月底没法复盘**<br>凭记忆分配容易厚此薄彼；想核对本月各业务员转化和国家分布只能一条条抄 | **公平轮询计数 + 全链路管理 + 导出 CSV**：待分配按钮旁直接显示业务员近 7 天已分配条数（如 `张三 (3)`）；支持随时删除无效/测试询盘、编辑资料、标记跟进阶段与 A/B/C 分级、合并重复档案、按筛选条件一键导出 **UTF-8 BOM CSV**（Excel 双击中文不乱码） |
| **7. 买 VPS / 商业 CRM 每年花几千块、还要维护服务器与 SSL 证书** | **100% 免费云原生架构**：代码托管在 GitHub，网站、后端 API 和 SQLite 数据库全跑在 Cloudflare 免费套餐上，绑定二级域名自动签发免费 HTTPS，无需运维服务器 |

---

## 二、完整功能一览（v2.2）

### 1. 顶部数据概览 & WhatsApp 秒级查重工作台
- **极简 4 格统计条**：实时展示「今日有效询盘 / 当前待分配 / 近 7 天有效询盘 / 近 7 天撞单拦截」。
- **常驻置顶查重框（300ms 防抖）**：粘贴手机号（哪怕只输后 8 位）、邮箱、公司域名或姓名：
  - **命中老客户**：立即弹出红色/黄色预警卡片，高亮显示归属业务员与命中原因、历史询盘摘要，支持一键 **「追加本次新记录并复制转发话术」**。
  - **未命中新客户**：直接展开轻量建档表单（默认 `WHATSAPP` 渠道，自动识别输入内容回填号码/邮箱/姓名），选好业务员一键 **「保存并分配」**。

### 2. 待分配询盘（下拉极速分发，清爽不占空间）
- 卡片直接展示 **国家国旗、来源渠道、精确广告来源与落地页路径、表单名称、手动定级标签、等待时长超时预警**。
- 邮箱点击直接发起 **`mailto:`**，电话旁一键跳转 **WhatsApp 网页/App (`wa.me`)**。
- 右侧收拢为紧凑的 **「选择业务员一键分配 ▾」下拉框**（下拉项附带该业务员近 7 天已分配数，如 `Vicky (本周2)`），业务员再多也清爽防误点，选中即完成分配（可自动复制转发话术、可选同步群通知）。
- 支持单条/批量 **分配、标为垃圾、永久删除**，清理测试或无效询盘后待分配徽标即时归零。

### 3. 全部客户档案 & 右侧时间轴抽屉
- **多维组合筛选 + 分页**：支持关键词搜索（含广告落地页路径搜索）、按业务员、渠道、跟进阶段、线索分级（**新询盘默认未分级**，完全由管理员手动定级 `A/B/C`）、时间范围及「仅看到期跟进」组合筛选。
- **右侧抽屉全新布局**：
  - 顶部头像 + 国际区号自动识别国家国旗 + **客户当地实时时间**（提示是否处于工作时段，防止半夜打扰老外）。
  - 独立 **来源归因栏**：清晰展示广告渠道（如 `Google Ads`）与精确落地页路径（如 `/landing-page/`）。
  - 整齐的一行 3 列下拉控件：**跟进阶段 | 线索分级（手动） | 归属业务员**。
  - 支持编辑资料（自动重算防撞单索引，排除 `hotmail.* / yahoo.* / outlook.* / orange.fr` 等全球 50+ 公共免费邮箱）、下次跟进日期提醒、快捷英文/西语初次回盘话术模板、合并重复客户、标为垃圾并拉黑、完整时间轴与单条删除。

### 4. 数据复盘与全量备份中心（周报 / 月报）
- 一键切换 **本周（近 7 天）/ 本月（近 30 天）/ 全部 / 自定义日期区间**。
- 4 大直观复盘排行：**业务员分配与询盘排行**（一眼看出谁分到最多、报价/成交多少）、**广告与渠道来源分布**、**热门广告落地页/产品页排行**、**客户国家分布**。
- **三大一键导出与备份**：
  - **导出询盘明细 (CSV / Excel)**：含每条询盘的广告渠道、精确广告落地页、提交页、归属业务员与正文（带 UTF-8 BOM，Excel 双击不乱码）。
  - **导出客户汇总 (CSV / Excel)**：按筛选条件导出客户主档案。
  - **整库数据备份 (JSON)**：一键下载 `sales_reps + customers + inquiries + settings`（脱敏密码）完整快照文件本地存档。
- **老客户 CSV 批量导入**：提供标准模板，一键将历史老客户导入防撞单底库。

### 5. 9 项「功能选配开关」（在「系统设置」随时开启 / 关闭）
系统把所有偏好型与进阶功能做成了独立开关，团队可根据自己的管理风格自由组合：

| 功能选配开关 | 默认状态 | 功能说明 |
| --- | :---: | --- |
| **分配客户后自动推送群通知** | 默认关闭 | 开启后，选择业务员分配客户时自动往飞书/企微群发「已分配给 XXX」确认卡片 |
| **推送消息自动 `@` 对应业务员** | 默认关闭 | 开启后，撞单预警和分配通知按企微 UserID / 飞书 OpenID 自动 `@` 本人；关闭则不打扰群成员 |
| **一键分配后自动复制转发话术** | 默认开启 | 分配完成后自动将标准转发话术（含广告落地页）复制到剪贴板 |
| **同公司名称弱查重** | 默认开启 | 去除 `Co., Ltd. / LLC / Inc. / GmbH / 有限公司` 等后缀后命中同名公司触发关联预警 |
| **60 秒表单防连点去重保护** | 默认开启 | 同一访客 60 秒内重复提交完全相同表单内容时自动幂等忽略，避免误报撞单 |
| **展示广告来源与落地页归因标签** | 默认开启 | 在列表卡片、客户抽屉与时间轴展示 Google Ads / Meta 等广告来源及精确落地页路径 |
| **待分配超时预警高亮** | 默认开启 | 待分配超过 30 分钟标琥珀色、超过 2 小时标红色提醒 |
| **客户下次跟进日期提醒** | 默认开启 | 抽屉支持设置明天/3天后/下周提醒，到期后顶部与列表高亮提醒防丢单 |
| **外贸快捷回盘英文/西语话术模板** | 默认开启 | 抽屉内置带客户姓名的英文 RFQ、Catalog 跟进、西班牙语破冰、WhatsApp 破冰模板一键复制 |
| **分配业务员时自动发送转发邮件（并抄送 CC）** | 默认关闭 | 选定业务员分配时自动用公司域名邮箱直发给业务员并抄送自定义 CC（支持腾讯企业邮 / 阿里企业邮 / 飞书 / Lark / 任意自定义 SMTP，零第三方发信平台） |
| **撞单二次询盘时自动邮件提醒归属业务员** | 默认关闭 | 老客户再次来询盘时自动发邮件提醒原归属业务员并抄送 CC 邮箱 |

### 6. WordPress 独立站连接器插件（v1.4.1）
- 单文件原生 PHP 8.x 插件，已打包好 [`wp-plugin/solotrade-crm-connector.zip`](./wp-plugin/solotrade-crm-connector.zip)，上传即用。
- **内置自定义企业邮箱 SMTP 安全发信接口（`/wp-json/solotrade/v1/send-mail`）**：通过 `X-API-Secret` 严格鉴权，内置 PHPMailer 支持 CRM 后台自由配置腾讯企业邮、阿里企业邮、飞书邮箱、Lark Mail、网易企业邮、Google Workspace、Office 365 或任意自定义 SMTP（不填服务器地址时自动复用 WordPress 站内现有 SMTP），无需任何第三方发信账号。
- **异步非阻塞推送**（`blocking => false`），绝不影响访客提交表单速度。
- **多语种智能模糊字段识别**：支持英/西/法文常见字段名（`name/nombre/nom`、`email/correo`、`phone/whatsapp/telefono`、`company/empresa`、`country/pais`）。
- **Fluent Forms Pro + 自研插件 + 广告落地页全覆盖**：原生监听 `fluentform/submission_inserted`，同时通过 `wp_mail` 旁路自动捕获 `/catalog` 及所有带广告来源 Cookie 的自研表单插件，另提供 `do_action('solotrade_crm_push_lead', [...])` 1 行代码标准接入。
- **精确广告落地页 + 7 天 Cookie 追踪**：PHP + 轻量前端脚本双写 Cookie（兼容 WP Rocket / LiteSpeed / Cloudflare 整页缓存），同时保存 `utm_*`、`gclid/gbraid/wbraid/fbclid/msclkid/ttclid` 以及**首次进入的精确广告落地页 `landing_url`**，哪怕访客跨页填表也能准确归因到原广告页。
- **容错与排障**：WP 后台 `设置 -> SoloTrade CRM` 内置「发送测试数据」按钮与最近 20 条推送记录表，支持失败手动重推。

### 6. 安全与零维护保障
- **PBKDF2-SHA256 加盐密码哈希**：管理员密码不以明文存储（老版本明文首次登录自动平滑加密升级）。
- **登录防爆破限流**：同一 IP 连续输错密码 5 次自动锁定 5 分钟，返回 `429`。
- **30 天免登录 Token + PWA 主屏幕支持**：手机浏览器添加到主屏幕后像原生 App 一样全屏秒开。
- **自动无损数据库迁移**：内置 [`migrate.ts`](./functions/api/services/migrate.ts)，后续版本升级时自动检测并补齐缺失列与索引，避免手动执行 SQL 遗漏报错。

---

## 三、系统架构与目录结构

```text
[ WordPress 独立站 (Fluent Forms Pro / 自研 Catalog 插件) ]
         │  HTTPS POST + X-API-Secret（异步非阻塞 + UTM/gclid 归因透传）
         ▼
[ Cloudflare Pages Functions (/api/webhook/lead) ]
         ├──> 1. 60 秒防连点幂等保护 + 联合垃圾黑名单过滤
         ├──> 2. 四维防撞单查重引擎 (查询 Cloudflare D1)
         │       ├── 未命中（新客户） -> 建档(待分配) -> 双端推送【独立站新询盘】
         │       └── 已命中（老客户） -> 挂载时间轴补全资料 -> 双端推送【撞单预警 + 复制话术】
         └──> 3. Promise.allSettled 并发推送 飞书 Webhook & 企业微信 Webhook（4.5s 超时保护）
```

```text
solotrade-crm/
├── functions/api/                    # Cloudflare Pages Functions (Hono 后端 API)
│   ├── [[route]].ts                  # 统一 RESTful API 路由入口
│   ├── types.ts                      # 后端 TypeScript 类型定义
│   └── services/
│       ├── auth.ts                   # PBKDF2 密码哈希、登录限流、30 天 JWT
│       ├── dedup.ts                  # 数据清洗、四维防撞单、60s 防连点、URL 归因兜底
│       ├── migrate.ts                # 自动幂等增量表结构迁移
│       ├── notify.ts                 # 飞书 & 企业微信并发推送封装
│       └── settings.ts               # 系统配置与 7 项选配开关管理
├── src/                              # Vue 3 + Tailwind CSS 响应式前端
│   ├── api/client.ts                 # 鉴权请求封装与全部 API 调用
│   ├── components/
│   │   ├── LoginView.vue             # 管理员登录页
│   │   ├── QuickCheckBox.vue         # 顶部 WhatsApp 实时查重与快速建档
│   │   ├── CustomerDrawer.vue        # 客户资料编辑、合并、拉黑与时间轴抽屉
│   │   ├── RepsPanel.vue             # 业务员增删改与启停管理
│   │   └── SettingsPanel.vue         # 7 项选配开关、Webhook、密钥与测试推送
│   ├── types/crm.ts
│   ├── utils/format.ts
│   ├── App.vue
│   └── main.ts
├── public/manifest.json              # 手机端 PWA 添加主屏幕配置
├── wp-plugin/
│   ├── solotrade-crm-connector.php   # WordPress 单文件插件源码 (v1.2.1)
│   └── solotrade-crm-connector.zip   # 可直接在 WP 后台上传的安装包
├── schema.sql                        # 全新部署 D1 初始化建表脚本（纯空表无任何业务数据）
├── migrations/
│   └── 002_v2_upgrade.sql            # v1.x 老库升级 v2.0 增量 SQL 参考脚本
├── tests/backend.test.ts             # 14 项基于真实 SQLite 的单元与端到端测试
├── wrangler.toml                     # Cloudflare Pages & D1 绑定模板
└── package.json
```

---

## 四、保姆级零成本部署步骤（全程约 15 分钟）

### 准备清单
1. **GitHub 账号**（免费，用于存放你自己的代码副本）
2. **Cloudflare 账号**（免费版即可）
3. **一个二级域名**（如 `crm.yourdomain.com`，托管在 Cloudflare DNS 下可自动配置免费 HTTPS）
4. **WordPress 独立站管理员权限**
5. **飞书群** 或 **企业微信群**（至少准备一个用于接收提醒）

---

### 第 1 步：Fork 本仓库或上传到你自己的 GitHub
- **推荐方式**：直接点击本页面右上角 **`Fork`** 到你自己的 GitHub 账号下（如需私有仓库，可下载代码后新建一个 `Private` 仓库推送）：
  ```bash
  git init
  git add .
  git commit -m "init: SoloTrade CRM"
  git branch -M main
  git remote add origin <你的仓库地址>
  git push -u origin main
  ```

---

### 第 2 步：在 Cloudflare 创建并初始化 D1 数据库
1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)。
2. 左侧菜单点击 **`存储和数据库 (Storage & Databases)` -> `D1 SQL 数据库`**（旧版界面在 `Workers 和 Pages -> D1 SQL 数据库`）。
3. 点击 **`创建数据库 (Create)`**：
   - 名称填写：`solotrade_db`
   - 位置保持自动或选择离你最近的区域，点击 **创建**。
4. 进入 `solotrade_db` -> 顶部切换到 **`控制台 (Console)`** 标签。
5. 复制本项目 [`schema.sql`](./schema.sql) 里的全部内容粘贴进去，点击 **`执行 (Execute)`**。
6. 切换到 **`表 (Tables)`** 标签，确认已生成 5 张空表：`sales_reps`、`customers`、`inquiries`、`settings`、`login_attempts`。

> **提示**：如果你是从 v1.x 老版本升级，系统已内置自动无损迁移机制，直接部署新代码并刷新页面即可自动补齐新字段；也可手动执行 [`migrations/002_v2_upgrade.sql`](./migrations/002_v2_upgrade.sql)。

---

### 第 3 步：在 Cloudflare Pages 部署前后端并绑定数据库
1. Cloudflare 左侧菜单点击 **`Workers 和 Pages`** -> **`创建 (Create)`** -> 切换到顶部 **`Pages`** 标签 -> **`连接到 Git`**。
2. 授权并选择你的 `solotrade-crm` 仓库，填写构建参数：
   - **生产分支**：`main`
   - **框架预设**：`无 (None)`
   - **构建命令 (Build command)**：`npm run build`
   - **构建输出目录 (Build output directory)**：`dist`
3. 点击 **`保存并部署`**，等待约 1～2 分钟首次构建完成。
4. **绑定 D1 数据库（最关键的一步！）**：
   - 进入刚创建的 Pages 项目 -> **`设置 (Settings)` -> `绑定 (Bindings)`**（旧版叫 `函数 -> D1 数据库绑定`）。
   - 点击 **`添加 (Add)` -> `D1 数据库`**：
     - **变量名称 (Variable name)**：必须严格填全大写 **`DB`**
     - **D1 数据库**：选择 **`solotrade_db`**
     - 建议同时给「生产」和「预览」环境都绑定，点击保存。
5. **触发重新部署使绑定生效**：
   - 切到顶部的 **`部署 (Deployments)`** -> 最新一条部署右侧点击 **`...`** -> 点击 **`重试部署 (Retry deployment)`**，等待 1 分钟完成。

---

### 第 4 步：绑定专属二级域名
1. 在 Pages 项目顶部点击 **`自定义域 (Custom domains)` -> `设置自定义域`**。
2. 输入你的二级域名（例如 `crm.yourdomain.com`）：
   - 域名托管在 Cloudflare：直接确认激活，1～3 分钟自动签发免费 SSL 证书。
   - 域名在阿里云 / GoDaddy / Namecheap 等：按页面提示添加一条 `CNAME` 解析记录指向 `你的项目.pages.dev`。
3. 访问 `https://crm.yourdomain.com`，看到 **SoloTrade CRM 登录页** 即部署成功！

---

### 第 5 步：CRM 后台安全初始化与机器人配置
1. **首次登录**：输入默认初始密码 **`admin123456`** 登录（登录后密码会自动升级为 PBKDF2 加盐哈希）。
2. **立刻修改密码与密钥**：
   - 进入顶部 **`系统设置`** 标签。
   - 在最下方 **修改管理员登录密码** 处设置你自己的强密码（至少 6 位）。
   - 在 **API Secret 密钥** 右侧点击 **`随机生成`** 替换默认密钥。
3. **配置飞书 & 企业微信自定义机器人**：
   - **飞书**：飞书群 -> 右上角 `...` -> `群机器人` -> `添加自定义机器人` -> 复制 Webhook 地址。  
     > ⚠️ **飞书避坑**：请**不要**勾选“签名校验”；如果勾选了“自定义关键词”，请添加 **`询盘`** 和 **`SoloTrade`**（确保新询盘、撞单预警和测试推送都能发出）。
   - **企业微信**：企微群 -> 右上角 `...` -> `群机器人` -> `新创建一个机器人` -> 复制 Webhook 地址。
   - 将 Webhook 填入「系统设置」-> 点底部 **`保存全部配置`** -> 点右上角绿色 **`发送测试推送`**，确认群内收到测试成功卡片。
4. **按需调整「功能选配开关」**：在「系统设置」最上方根据需要开启或关闭 7 项选配功能（如分配自动群通知、自动 `@` 业务员等）。
5. **添加业务员**：切换到 **`业务员管理`** 标签录入团队业务员姓名（如果开启了自动 `@` 提醒，可同步填写企微 UserID / 飞书 OpenID）。

---

### 第 6 步：安装 WordPress 插件并全链路验收
1. 登录 WordPress 独立站后台 -> **`插件 -> 安装插件 -> 上传插件`**。
2. 选择本项目中的 [`wp-plugin/solotrade-crm-connector.zip`](./wp-plugin/solotrade-crm-connector.zip) 安装并启用。
3. 进入 WP 后台 **`设置 -> SoloTrade CRM`**，从 CRM 后台「系统设置」复制填入：
   - **CRM 接口 URL**：`https://crm.yourdomain.com/api/webhook/lead`
   - **API Secret 密钥**：你在第 5 步生成并保存的密钥
   - 如站点有自研表单页面（如 `/catalog`、`/brochure` 等），保持勾选 **「启用 wp_mail 旁路自动捕获」** 并按需调整匹配关键词。
4. 点击 **`保存配置`** -> 点击 **`发送测试数据`** 进行 3 步验收：
   - **第 1 次点击**：验证 WP 显示 `HTTP 200 推送成功（新客户入库）`，飞书/企微收到绿色新询盘卡片，CRM「待分配询盘」出现测试客户 → 点右侧业务员一键分配。
   - **第 2 次点击**：验证 WP 显示 `HTTP 200 推送成功（命中老客户/撞单）`，飞书/企微收到橙色撞单预警及可直接复制的纯文本话术块。
   - **清理测试数据**：直接在 CRM 卡片点「删除」即可彻底清除测试记录。
5. （可选）如果自研表单插件没有走 WordPress 默认 `wp_mail()`，可在插件发信代码处加一行标准钩子：
   ```php
   do_action('solotrade_crm_push_lead', [
       'name'      => $name,
       'email'     => $email,
       'phone'     => $phone,
       'company'   => $company,
       'form_name' => 'Catalog 目录下载',
       'content'   => '访客申请发送产品目录至邮箱',
   ]);
   ```

---

### 第 7 步：手机端添加到主屏幕（强烈推荐）
登录一次保持 **30 天免登录**，随时随地单手查 WhatsApp 客户是否撞单：
- **iPhone (Safari)**：打开 `https://crm.yourdomain.com` -> 底部“分享”图标 -> **`添加到主屏幕`**。
- **Android (Chrome / Edge)**：打开网址 -> 右上角菜单 -> **`添加到主屏幕`** 或 **`安装应用`**。

---

## 五、外贸团队日常使用流程（SOP）

1. **早上打开工作台**：扫一眼顶部 4 个数字（今日询盘 / 待分配 / 近 7 天有效 / 近 7 天撞单拦截），优先处理标红/标黄的超时待分配询盘。
2. **分配独立站新询盘**：看卡片上的表单来源（区分 RFQ 询价与 Catalog 领目录）和广告来源标签，参考业务员按钮旁本周已分配数，点一下业务员名字 1 秒分配并自动复制话术发给业务员；测试单或无效单直接点「垃圾」或「删除」。
3. **WhatsApp 来新消息时**：先把对方号码/邮箱/公司名粘贴到顶部大号查重框：
   - 命中老客户 → 填一句备注点「追加本次新记录并复制转发话术」，直接粘贴给原归属业务员跟进。
   - 未命中新客户 → 下方直接选渠道与业务员点「保存并分配」建档。
4. **每周/每月复盘**：在「全部客户档案」按时间（近 7 天 / 近 30 天）、业务员、跟进阶段或 A/B/C 分级筛选，点击 **「导出 CSV」** 即可用 Excel 做转化复盘与广告 ROI 统计。

---

## 六、本地开发、测试与接口速查

本地环境要求 Node.js 20+：

```bash
# 安装依赖
npm install

# 前后端双 tsconfig 类型检查
npm run typecheck

# 运行全套 14 项单元与端到端测试（基于真实 SQLite 跑通 schema.sql 与全链路 API）
npm test

# 构建生产前端产物到 dist/
npm run build

# 本地初始化模拟 D1 并启动 Cloudflare Pages 本地预览
npm run db:init:local
npm run dev:cf
```

<details>
<summary>核心 RESTful API 接口清单（点击展开）</summary>

- `POST /api/auth/login` — 管理员密码登录（PBKDF2 校验 + 限流 + 签发 30 天 JWT）
- `POST /api/webhook/lead` — 接收 WordPress 独立站询盘（`X-API-Secret` 鉴权）
- `GET  /api/admin/stats` — 顶部今日/本周数据概览与业务员负载统计
- `GET  /api/admin/search?q=xxx` — WhatsApp 实时防撞单查重
- `GET  /api/admin/leads` — 多维筛选与分页查询客户/询盘/垃圾箱
- `GET  /api/admin/export` — 导出当前筛选条件为 UTF-8 BOM CSV
- `GET / PUT / DELETE /api/admin/customers/:id` — 客户详情时间轴 / 编辑资料重算索引 / 永久删除
- `POST /api/admin/customers/manual` — 手动建档或追加时间轴记录
- `POST /api/admin/customers/:id/assign` — 一键分配/改派业务员（返回话术 + 按开关推群）
- `POST /api/admin/customers/merge` — 合并两个重复客户档案
- `POST /api/admin/customers/:id/mark-spam` — 一键标为垃圾并可选加黑名单
- `POST /api/admin/customers/batch` — 批量分配 / 批量标垃圾 / 批量删除
- `DELETE /api/admin/inquiries/:id` & `POST /api/admin/inquiries/:id/restore` — 删除单条询盘 / 移出垃圾箱
- `DELETE /api/admin/spam` — 一键清空垃圾箱
- `GET / POST / PUT / DELETE /api/admin/reps` — 业务员管理
- `GET / POST /api/admin/settings` & `POST /api/admin/settings/test-push` — 系统配置、7 项选配开关与双端推送测试

</details>

---

## 七、常见问题排查（FAQ）

| 问题现象 | 排查与解决方法 |
| --- | --- |
| 登录或加载列表报错 `500` / 提示 `DB` 未定义 | 检查 Cloudflare Pages `设置 -> 绑定` 中 D1 变量名是否为全大写 **`DB`**，且绑定完成后在 `部署` 页面点击过一次 **`重试部署`**。 |
| WP 插件测试推送报错 `401 Invalid X-API-Secret` | 核对 WP 插件页填写的密钥与 CRM「系统设置」里的 `API Secret` 是否完全一致（注意不要多复制空格），并确认两边均已点击保存。 |
| 飞书收不到推送或测试报错 | 打开飞书机器人设置：关闭“签名校验”；若启用了“自定义关键词”，请添加 `SoloTrade` 和 `询盘`。 |
| 独立站提交表单后 CRM「待分配」看不到 | ① 检查 CRM `全部客户档案 -> 垃圾箱` 是否命中垃圾黑名单（可点“恢复”）；② 查看 WP 后台 `设置 -> SoloTrade CRM` 底部最近 20 条日志，若推送失败可点 **手动重推**。 |
| 忘记管理员密码怎么重置？ | 进入 Cloudflare D1 `solotrade_db` -> `控制台 (Console)` 执行：<br>`UPDATE settings SET value = 'NewPass123456' WHERE key = 'admin_password';`<br>然后用新密码登录（系统会自动将其重新加密为 PBKDF2 哈希）。 |
| 登录连续输错 5 次被锁定 5 分钟如何立刻解锁？ | 在 Cloudflare D1 控制台执行：`DELETE FROM login_attempts;` 即可立刻解除锁定。 |

---

## 八、开源协议

本项目采用 [MIT License](./LICENSE) 开源，欢迎自由部署、商用与二次定制。
