<?php
/**
 * Plugin Name: SoloTrade CRM Connector
 * Plugin URI:  https://github.com/solotrade-crm
 * Description: 监听 Fluent Forms Pro 表单及自定义插件（如 Catalog / 多语种广告落地页表单），自动捕获 UTM / gclid / fbclid / msclkid 广告来源与精确落地页 URL，同时提供安全邮件中继接口供 CRM 直接转发询盘给业务员并抄送 CC。
 * Version:     1.4.2
 * Author:      SoloTrade CRM
 * Requires PHP: 8.0
 * License:     MIT
 */

declare(strict_types=1);

if (!defined('ABSPATH')) {
    exit;
}

const SOLOTRADE_OPT_API_URL          = 'solotrade_crm_api_url';
const SOLOTRADE_OPT_API_SECRET       = 'solotrade_crm_api_secret';
const SOLOTRADE_OPT_CAPTURE_MAIL     = 'solotrade_crm_capture_mail_enabled';
const SOLOTRADE_OPT_CAPTURE_KEYWORDS = 'solotrade_crm_capture_keywords';
const SOLOTRADE_OPT_LOGS             = 'solotrade_crm_push_logs';
const SOLOTRADE_COOKIE_UTM           = 'solotrade_utm_attribution';
const SOLOTRADE_MAX_LOGS             = 20;

/**
 * 识别常见广告自动标记点击 ID（gclid / gbraid / wbraid / fbclid / msclkid / ttclid）
 *
 * @param array<string, mixed> $params
 * @return array{utm_source: string, utm_medium: string}
 */
function solotrade_detect_click_id(array $params): array
{
    $lower = [];
    foreach ($params as $k => $v) {
        if (is_string($k) && (is_string($v) || is_numeric($v)) && trim((string) $v) !== '') {
            $lower[strtolower($k)] = trim((string) $v);
        }
    }

    if (isset($lower['gclid']) || isset($lower['gbraid']) || isset($lower['wbraid'])) {
        return ['utm_source' => 'google_ads', 'utm_medium' => 'cpc'];
    }
    if (isset($lower['fbclid'])) {
        return ['utm_source' => 'facebook_ads', 'utm_medium' => 'paid_social'];
    }
    if (isset($lower['msclkid'])) {
        return ['utm_source' => 'bing_ads', 'utm_medium' => 'cpc'];
    }
    if (isset($lower['ttclid'])) {
        return ['utm_source' => 'tiktok_ads', 'utm_medium' => 'paid_social'];
    }

    return ['utm_source' => '', 'utm_medium' => ''];
}

/**
 * 0. 落地页 UTM & 广告点击 ID（gclid/fbclid/msclkid/ttclid）自动留存（7 天有效）
 * 同时通过 PHP init 与前端轻量 JS 写入 Cookie，兼容 WP Rocket / LiteSpeed / Cloudflare 整页缓存
 */
add_action('init', 'solotrade_capture_utm_cookie', 5);
add_action('wp_footer', 'solotrade_print_utm_capture_script', 99);

function solotrade_capture_utm_cookie(): void
{
    if (is_admin() || headers_sent()) {
        return;
    }

    $getParams = is_array($_GET) ? wp_unslash($_GET) : [];
    $source    = isset($getParams['utm_source']) ? sanitize_text_field((string) $getParams['utm_source']) : '';
    $medium    = isset($getParams['utm_medium']) ? sanitize_text_field((string) $getParams['utm_medium']) : '';
    $campaign  = isset($getParams['utm_campaign']) ? sanitize_text_field((string) $getParams['utm_campaign']) : '';

    if ($source === '') {
        $clickId = solotrade_detect_click_id($getParams);
        if ($clickId['utm_source'] !== '') {
            $source = $clickId['utm_source'];
            if ($medium === '') {
                $medium = $clickId['utm_medium'];
            }
        }
    }

    if ($source === '' && $medium === '' && $campaign === '') {
        return;
    }

    $reqUri     = isset($_SERVER['REQUEST_URI']) ? (string) wp_unslash($_SERVER['REQUEST_URI']) : '/';
    $cleanPath  = (string) strtok($reqUri, '?');
    $landingUrl = esc_url_raw(home_url($cleanPath ?: '/'));

    $cookieVal = wp_json_encode([
        'utm_source'   => $source,
        'utm_medium'   => $medium,
        'utm_campaign' => $campaign,
        'landing_url'  => $landingUrl,
    ]);

    if (is_string($cookieVal)) {
        setcookie(
            SOLOTRADE_COOKIE_UTM,
            $cookieVal,
            [
                'expires'  => time() + 7 * DAY_IN_SECONDS,
                'path'     => '/',
                'secure'   => is_ssl(),
                'httponly' => false,
                'samesite' => 'Lax',
            ]
        );
    }
}

function solotrade_print_utm_capture_script(): void
{
    if (is_admin()) {
        return;
    }
    ?>
    <script>
    (function(){
      try {
        var p = new URLSearchParams(window.location.search);
        var s = p.get('utm_source') || '';
        var m = p.get('utm_medium') || '';
        var c = p.get('utm_campaign') || '';
        if (!s) {
          if (p.get('gclid') || p.get('gbraid') || p.get('wbraid')) { s = 'google_ads'; if (!m) m = 'cpc'; }
          else if (p.get('fbclid')) { s = 'facebook_ads'; if (!m) m = 'paid_social'; }
          else if (p.get('msclkid')) { s = 'bing_ads'; if (!m) m = 'cpc'; }
          else if (p.get('ttclid')) { s = 'tiktok_ads'; if (!m) m = 'paid_social'; }
        }
        if (s || m || c) {
          var landing = window.location.origin + window.location.pathname;
          var val = encodeURIComponent(JSON.stringify({ utm_source: s, utm_medium: m, utm_campaign: c, landing_url: landing }));
          var sec = window.location.protocol === 'https:' ? '; Secure' : '';
          document.cookie = '<?php echo esc_js(SOLOTRADE_COOKIE_UTM); ?>=' + val + '; Max-Age=604800; Path=/; SameSite=Lax' + sec;
        }
      } catch (e) {}
    })();
    </script>
    <?php
}

/**
 * 解析当前访客的 UTM / 点击 ID 与首次广告落地页归因（优先顺序：表单字段 -> 来源 URL 参数 -> 落地页 Cookie）
 *
 * @param array<string, mixed> $formData
 * @param string               $sourceUrl
 * @return array{utm_source: string, utm_medium: string, utm_campaign: string, landing_url: string}
 */
function solotrade_resolve_utm(array $formData, string $sourceUrl): array
{
    $utm = [
        'utm_source'   => '',
        'utm_medium'   => '',
        'utm_campaign' => '',
        'landing_url'  => '',
    ];

    // 1. Cookie 兜底（兼容 URL 编码与原始 JSON，保留最初进入的广告落地页 landing_url）
    if (!empty($_COOKIE[SOLOTRADE_COOKIE_UTM]) && is_string($_COOKIE[SOLOTRADE_COOKIE_UTM])) {
        $rawCookie = (string) wp_unslash($_COOKIE[SOLOTRADE_COOKIE_UTM]);
        $decoded   = json_decode($rawCookie, true);
        if (!is_array($decoded)) {
            $decoded = json_decode(urldecode($rawCookie), true);
        }
        if (is_array($decoded)) {
            foreach (['utm_source', 'utm_medium', 'utm_campaign'] as $k) {
                if (!empty($decoded[$k]) && is_string($decoded[$k])) {
                    $utm[$k] = sanitize_text_field($decoded[$k]);
                }
            }
            if (!empty($decoded['landing_url']) && is_string($decoded['landing_url'])) {
                $utm['landing_url'] = esc_url_raw($decoded['landing_url']);
            }
        }
    }

    // 2. 来源 URL query 参数覆盖（支持标准 utm_* 与 gclid/fbclid/msclkid/ttclid）
    $queryStr = (string) parse_url($sourceUrl, PHP_URL_QUERY);
    if ($queryStr !== '') {
        $queryParams = [];
        parse_str($queryStr, $queryParams);
        $urlHasAdParam = false;
        foreach (['utm_source', 'utm_medium', 'utm_campaign'] as $k) {
            if (!empty($queryParams[$k]) && is_string($queryParams[$k])) {
                $utm[$k]       = sanitize_text_field($queryParams[$k]);
                $urlHasAdParam = true;
            }
        }
        if ($utm['utm_source'] === '') {
            $clickId = solotrade_detect_click_id($queryParams);
            if ($clickId['utm_source'] !== '') {
                $utm['utm_source'] = $clickId['utm_source'];
                if ($utm['utm_medium'] === '') {
                    $utm['utm_medium'] = $clickId['utm_medium'];
                }
                $urlHasAdParam = true;
            }
        }
        // 若当前提交页 URL 本身带有广告参数，则以当前页面作为精确落地页
        if ($urlHasAdParam) {
            $cleanLanding = (string) strtok($sourceUrl, '?');
            if ($cleanLanding !== '') {
                $utm['landing_url'] = esc_url_raw($cleanLanding);
            }
        }
    }

    // 3. 表单显式隐藏字段覆盖
    foreach (['utm_source', 'utm_medium', 'utm_campaign'] as $k) {
        if (!empty($formData[$k]) && is_string($formData[$k])) {
            $utm[$k] = sanitize_text_field($formData[$k]);
        }
    }
    if (!empty($formData['landing_url']) && is_string($formData['landing_url'])) {
        $utm['landing_url'] = esc_url_raw($formData['landing_url']);
    }
    if ($utm['utm_source'] === '') {
        $clickId = solotrade_detect_click_id($formData);
        if ($clickId['utm_source'] !== '') {
            $utm['utm_source'] = $clickId['utm_source'];
            if ($utm['utm_medium'] === '') {
                $utm['utm_medium'] = $clickId['utm_medium'];
            }
        }
    }

    if ($utm['landing_url'] === '' && $utm['utm_source'] !== '' && $sourceUrl !== '') {
        $utm['landing_url'] = esc_url_raw((string) strtok($sourceUrl, '?'));
    }

    return $utm;
}

/**
 * 1. 监听 Fluent Forms Pro 表单提交钩子
 *
 * @param int|string $entryId
 * @param array      $formData
 * @param object     $form
 */
add_action('fluentform/submission_inserted', 'solotrade_push_lead_to_crm', 10, 3);

function solotrade_push_lead_to_crm($entryId, $formData, $form): void
{
    $api_url    = trim((string) get_option(SOLOTRADE_OPT_API_URL, ''));
    $api_secret = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));

    if ($api_url === '' || $api_secret === '') {
        return;
    }

    if (!is_array($formData)) {
        $formData = [];
    }

    $GLOBALS['solotrade_pushed_in_request'] = true;
    $payload = solotrade_build_lead_payload($formData, $form, $entryId);
    solotrade_dispatch_payload($api_url, $api_secret, $payload, false);
}

/**
 * 2. 对外暴露的标准自定义钩子（供第三方/自研插件一行代码精准接入）
 * 用法：do_action('solotrade_crm_push_lead', ['name' => ..., 'email' => ..., 'phone' => ..., 'company' => ..., 'form_name' => 'Catalog 目录下载', 'content' => ...]);
 *
 * @param array<string, mixed> $data
 */
add_action('solotrade_crm_push_lead', 'solotrade_handle_custom_action', 10, 1);

function solotrade_handle_custom_action($data): void
{
    $api_url    = trim((string) get_option(SOLOTRADE_OPT_API_URL, ''));
    $api_secret = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));

    if ($api_url === '' || $api_secret === '' || !is_array($data)) {
        return;
    }

    $GLOBALS['solotrade_pushed_in_request'] = true;

    $formObj = (object) [
        'title' => !empty($data['form_name']) ? (string) $data['form_name'] : '自定义插件表单',
    ];
    $payload = solotrade_build_lead_payload($data, $formObj, 0);

    if (!empty($data['source_url']) && is_string($data['source_url'])) {
        $payload['source_url'] = esc_url_raw($data['source_url']);
    }
    if (!empty($data['content']) && is_string($data['content'])) {
        $payload['content'] = trim($data['content']);
    }

    solotrade_dispatch_payload($api_url, $api_secret, $payload, false);
}

/**
 * 3. 零改代码自动捕获自定义插件（如 Catalog 页面填表发送目录邮件）
 * 监听 wp_mail 过滤器，仅旁路读取不修改任何邮件参数，绝不影响原邮件发送
 *
 * @param array<string, mixed> $args
 * @return array<string, mixed>
 */
add_filter('wp_mail', 'solotrade_capture_custom_mail_lead', 999);

function solotrade_capture_custom_mail_lead($args)
{
    if (!is_array($args)) {
        return $args;
    }

    // 同一请求已被 Fluent Forms 或自定义钩子推送过，避免重复推送
    if (!empty($GLOBALS['solotrade_pushed_in_request'])) {
        return $args;
    }

    // 仅在启用自动捕获且已配置 API 时执行
    if ((string) get_option(SOLOTRADE_OPT_CAPTURE_MAIL, '1') !== '1') {
        return $args;
    }

    $api_url    = trim((string) get_option(SOLOTRADE_OPT_API_URL, ''));
    $api_secret = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));
    if ($api_url === '' || $api_secret === '') {
        return $args;
    }

    // 忽略纯 WP 后台常规操作触发的系统邮件（放行前台 AJAX 与 REST 请求）
    if (is_admin() && !wp_doing_ajax()) {
        return $args;
    }

    // 读取触发关键词（默认匹配 catalog / catalogo / brochure / catalogue）
    $keywordsRaw = (string) get_option(SOLOTRADE_OPT_CAPTURE_KEYWORDS, 'catalog,catalogo,brochure,catalogue');
    $keywords    = array_values(
        array_filter(
            array_map(static fn(string $k): string => strtolower(trim($k)), explode(',', $keywordsRaw)),
            static fn(string $k): bool => $k !== ''
        )
    );

    $referer    = isset($_SERVER['HTTP_REFERER']) ? (string) wp_unslash($_SERVER['HTTP_REFERER']) : '';
    $requestUri = isset($_SERVER['REQUEST_URI']) ? (string) wp_unslash($_SERVER['REQUEST_URI']) : '';
    $subject    = isset($args['subject']) ? (string) $args['subject'] : '';
    $haystack   = strtolower($referer . ' ' . $requestUri . ' ' . $subject);

    // 过滤明显的 WordPress 系统邮件（找回密码、新用户注册、评论通知）
    if (
        str_contains(strtolower($subject), 'password reset') ||
        str_contains(strtolower($subject), 'new user registration') ||
        str_contains(strtolower($subject), 'login details')
    ) {
        return $args;
    }

    $matchedKeyword = '';
    foreach ($keywords as $kw) {
        if (str_contains($haystack, $kw)) {
            $matchedKeyword = $kw;
            break;
        }
    }

    // 若未命中目录关键词，但访客来自付费广告（带 UTM / gclid / fbclid / msclkid Cookie 或参数）且有前台表单提交，也自动捕获！
    $requestFields = solotrade_collect_request_fields();
    $resolvedUrl   = solotrade_resolve_source_url($requestFields);
    $resolvedUtm   = solotrade_resolve_utm($requestFields, $resolvedUrl);

    if ($matchedKeyword === '' && $resolvedUtm['utm_source'] !== '' && !empty($requestFields)) {
        $matchedKeyword = 'ads:' . $resolvedUtm['utm_source'];
    }

    if ($matchedKeyword === '') {
        return $args;
    }

    $formObj = (object) [
        'title' => str_starts_with($matchedKeyword, 'ads:')
            ? '广告落地页自定义表单 (自动捕获)'
            : 'Catalog 目录表单 (自动捕获)',
    ];
    $payload = solotrade_build_lead_payload($requestFields, $formObj, 0);

    // 解析收件人邮箱作为兜底（跳过站点管理员自身邮箱）
    $adminEmail = strtolower(trim((string) get_option('admin_email', '')));
    $toEmails   = solotrade_extract_emails_from_to($args['to'] ?? '');
    $visitorTo  = '';
    foreach ($toEmails as $addr) {
        if ($addr !== '' && $addr !== $adminEmail) {
            $visitorTo = $addr;
            break;
        }
    }

    if ($payload['email'] === '' && $visitorTo !== '') {
        $payload['email'] = $visitorTo;
    }

    // 若本次调用是先发给站点管理员的提醒邮件，且 POST 中暂未识别出访客邮箱，先尝试从正文提取；若仍为空则等待紧随其后的访客邮件
    if ($payload['email'] === '' && $payload['phone'] === '') {
        $msgEmail = solotrade_extract_first_email_from_text((string) ($args['message'] ?? ''), $adminEmail);
        if ($msgEmail !== '') {
            $payload['email'] = $msgEmail;
        } else {
            return $args;
        }
    }

    // 补充来源邮件主题与摘要，方便 CRM 识别这是目录下载询盘
    $contentParts = [];
    if ($subject !== '') {
        $contentParts[] = '触发邮件主题: ' . $subject;
    }
    if ($payload['content'] !== '') {
        $contentParts[] = $payload['content'];
    } elseif (!empty($args['message']) && is_string($args['message'])) {
        $plain = trim(preg_replace('/\s+/', ' ', wp_strip_all_tags($args['message'])) ?? '');
        if ($plain !== '') {
            $contentParts[] = '邮件摘要: ' . mb_substr($plain, 0, 300);
        }
    }

    $payload['content']      = implode("\n", $contentParts);
    $payload['capture_mode'] = 'wp_mail_auto:' . $matchedKeyword;

    $GLOBALS['solotrade_pushed_in_request'] = true;
    solotrade_dispatch_payload($api_url, $api_secret, $payload, false);

    return $args;
}

/**
 * 收集当前 POST / AJAX / JSON 请求中的表单字段
 *
 * @return array<string, mixed>
 */
function solotrade_collect_request_fields(): array
{
    $fields = [];

    if (!empty($_POST) && is_array($_POST)) {
        $postData = wp_unslash($_POST);
        foreach ($postData as $k => $v) {
            // 兼容 jQuery serialize() 打包在单个字段里的情况（如 data / form_data）
            if (is_string($v) && str_contains($v, '=') && str_contains($v, '&')) {
                $parsed = [];
                parse_str($v, $parsed);
                if (!empty($parsed) && is_array($parsed)) {
                    foreach ($parsed as $pk => $pv) {
                        $fields[(string) $pk] = $pv;
                    }
                    continue;
                }
            }
            $fields[(string) $k] = $v;
        }
    }

    $rawBody = @file_get_contents('php://input');
    if (is_string($rawBody) && trim($rawBody) !== '') {
        $trimmed = trim($rawBody);
        if (str_starts_with($trimmed, '{')) {
            $decoded = json_decode($trimmed, true);
            if (is_array($decoded)) {
                foreach ($decoded as $k => $v) {
                    if (!isset($fields[(string) $k])) {
                        $fields[(string) $k] = $v;
                    }
                }
            }
        }
    }

    // 展平一层常见包裹字段（如 data / form / fields）
    foreach (['data', 'form', 'fields', 'payload'] as $wrapper) {
        if (isset($fields[$wrapper]) && is_array($fields[$wrapper])) {
            foreach ($fields[$wrapper] as $wk => $wv) {
                if (!isset($fields[(string) $wk])) {
                    $fields[(string) $wk] = $wv;
                }
            }
            unset($fields[$wrapper]);
        }
    }

    return $fields;
}

/**
 * 从 wp_mail 的 $to 参数中提取所有标准邮箱地址
 *
 * @param mixed $to
 * @return array<int, string>
 */
function solotrade_extract_emails_from_to($to): array
{
    $rawList = [];
    if (is_string($to)) {
        $rawList = explode(',', $to);
    } elseif (is_array($to)) {
        foreach ($to as $item) {
            if (is_string($item)) {
                $rawList = array_merge($rawList, explode(',', $item));
            }
        }
    }

    $emails = [];
    foreach ($rawList as $entry) {
        $entry = trim($entry);
        if (preg_match('/<([^>]+)>/', $entry, $m)) {
            $entry = trim($m[1]);
        }
        if ($entry !== '' && is_email($entry)) {
            $emails[] = strtolower($entry);
        }
    }

    return array_values(array_unique($emails));
}

/**
 * 从纯文本/HTML 邮件正文中提取首个非管理员邮箱
 */
function solotrade_extract_first_email_from_text(string $text, string $excludeEmail = ''): string
{
    if ($text === '') {
        return '';
    }
    if (preg_match_all('/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/', $text, $matches)) {
        foreach ($matches[0] as $candidate) {
            $low = strtolower(trim($candidate));
            if ($low !== '' && $low !== $excludeEmail) {
                return $low;
            }
        }
    }
    return '';
}

/**
 * 递归提取 Fluent Forms 表单中每个字段的原始可读标签（如 "Delivery City / Port in Australia"）
 *
 * @param object|null $form
 * @return array<string, string>
 */
function solotrade_extract_fluent_labels($form): array
{
    if (!is_object($form) || empty($form->form_fields)) {
        return [];
    }

    $decoded = is_string($form->form_fields)
        ? json_decode($form->form_fields, true)
        : (is_array($form->form_fields) ? $form->form_fields : null);

    if (!is_array($decoded) || empty($decoded['fields']) || !is_array($decoded['fields'])) {
        return [];
    }

    $labels = [];
    $walk   = static function (array $fields) use (&$walk, &$labels): void {
        foreach ($fields as $field) {
            if (!is_array($field)) {
                continue;
            }
            if (!empty($field['columns']) && is_array($field['columns'])) {
                foreach ($field['columns'] as $col) {
                    if (is_array($col) && !empty($col['fields']) && is_array($col['fields'])) {
                        $walk($col['fields']);
                    }
                }
            }
            if (!empty($field['fields']) && is_array($field['fields'])) {
                $walk($field['fields']);
            }

            $attrName = '';
            if (!empty($field['attributes']['name']) && is_string($field['attributes']['name'])) {
                $attrName = trim($field['attributes']['name']);
            }
            if ($attrName === '') {
                continue;
            }

            $label = '';
            if (!empty($field['settings']['label']) && is_string($field['settings']['label'])) {
                $label = trim(wp_strip_all_tags($field['settings']['label']));
            } elseif (!empty($field['settings']['admin_field_label']) && is_string($field['settings']['admin_field_label'])) {
                $label = trim(wp_strip_all_tags($field['settings']['admin_field_label']));
            }

            if ($label !== '') {
                $labels[$attrName]             = $label;
                $labels[strtolower($attrName)] = $label;
            }
        }
    };

    $walk($decoded['fields']);
    return $labels;
}

/**
 * 智能模糊提取表单字段
 *
 * @param array       $formData
 * @param object|null $form
 * @param int|string  $entryId
 * @return array<string, mixed>
 */
function solotrade_build_lead_payload(array $formData, $form = null, $entryId = 0): array
{
    $email       = '';
    $phone       = '';
    $name        = '';
    $company     = '';
    $country     = '';
    $lines       = [];
    $formFields  = [];
    $fieldLabels = solotrade_extract_fluent_labels($form);

    $ignored_keys = [
        '_fluentform_1_fluentformnonce',
        '_wp_http_referer',
        '__fluent_form_embded_post_id',
        'g-recaptcha-response',
        'h-captcha-response',
        'cf-turnstile-response',
        'action',
        'security',
        'nonce',
        'form_name',
        'source_url',
        'landing_url',
        'source_channel',
        'utm_source',
        'utm_medium',
        'utm_campaign',
    ];

    foreach ($formData as $rawKey => $value) {
        $keyStr = (string) $rawKey;
        $keyLow = strtolower($keyStr);

        if (
            in_array($keyLow, $ignored_keys, true) ||
            str_starts_with($keyLow, '_') ||
            str_contains($keyLow, 'nonce')
        ) {
            continue;
        }

        $formatted = solotrade_flatten_value($value);
        if ($formatted === '') {
            continue;
        }

        $prettyLabel  = $fieldLabels[$keyStr] ?? $fieldLabels[$keyLow] ?? ucwords(str_replace(['_', '-'], ' ', $keyStr));
        $formFields[] = [
            'label' => $prettyLabel,
            'value' => $formatted,
        ];

        if (
            $email === '' &&
            (str_contains($keyLow, 'email') || str_contains($keyLow, 'mail') || str_contains($keyLow, 'correo'))
        ) {
            $email = $formatted;
            continue;
        }

        if (
            $phone === '' &&
            (str_contains($keyLow, 'phone') ||
                str_contains($keyLow, 'whatsapp') ||
                str_contains($keyLow, 'tel') ||
                str_contains($keyLow, 'mobile') ||
                str_contains($keyLow, 'movil') ||
                str_contains($keyLow, 'celular'))
        ) {
            $phone = $formatted;
            continue;
        }

        if (
            $name === '' &&
            (str_contains($keyLow, 'name') || str_contains($keyLow, 'nombre') || $keyLow === 'nom')
        ) {
            if (is_array($value)) {
                $parts = array_filter(
                    array_map(static fn($v): string => trim((string) $v), $value),
                    static fn(string $v): bool => $v !== ''
                );
                $name = implode(' ', $parts);
            } else {
                $name = $formatted;
            }
            continue;
        }

        if (
            $company === '' &&
            (str_contains($keyLow, 'company') ||
                str_contains($keyLow, 'organization') ||
                str_contains($keyLow, 'empresa') ||
                str_contains($keyLow, 'societe'))
        ) {
            $company = $formatted;
            continue;
        }

        if (
            $country === '' &&
            (str_contains($keyLow, 'country') || str_contains($keyLow, 'pais') || str_contains($keyLow, 'pays'))
        ) {
            $country = $formatted;
            continue;
        }

        $lines[] = $prettyLabel . ': ' . $formatted;
    }

    $source_url = solotrade_resolve_source_url($formData);
    $form_name  = (is_object($form) && !empty($form->title)) ? (string) $form->title : 'Fluent Form';
    $utm        = solotrade_resolve_utm($formData, $source_url);

    return [
        'name'           => $name,
        'email'          => $email,
        'phone'          => $phone,
        'company'        => $company,
        'country'        => $country,
        'source_channel' => 'WP_FORM',
        'source_url'     => $source_url,
        'landing_url'    => $utm['landing_url'],
        'form_name'      => $form_name,
        'utm_source'     => $utm['utm_source'],
        'utm_medium'     => $utm['utm_medium'],
        'utm_campaign'   => $utm['utm_campaign'],
        'content'        => implode("\n", $lines),
        'form_fields'    => $formFields,
        'wp_entry_id'    => $entryId,
        'raw_form_data'  => $formData,
    ];
}

/**
 * 扁平化数组或标量字段值
 *
 * @param mixed $value
 */
function solotrade_flatten_value($value): string
{
    if (is_string($value) || is_numeric($value)) {
        return trim((string) $value);
    }

    if (is_array($value)) {
        $parts = [];
        foreach ($value as $item) {
            $flat = solotrade_flatten_value($item);
            if ($flat !== '') {
                $parts[] = $flat;
            }
        }
        return implode(' ', $parts);
    }

    return '';
}

/**
 * 提取询盘来源页面完整 URL
 *
 * @param array<string, mixed> $formData
 */
function solotrade_resolve_source_url(array $formData): string
{
    if (!empty($_SERVER['HTTP_REFERER'])) {
        return esc_url_raw((string) wp_unslash($_SERVER['HTTP_REFERER']));
    }

    if (!empty($formData['_wp_http_referer']) && is_string($formData['_wp_http_referer'])) {
        $ref = trim($formData['_wp_http_referer']);
        if (str_starts_with($ref, 'http://') || str_starts_with($ref, 'https://')) {
            return esc_url_raw($ref);
        }
        return esc_url_raw(home_url($ref));
    }

    return home_url('/');
}

/**
 * 发送请求至 SoloTrade CRM 并记录推送日志
 *
 * @param string               $api_url
 * @param string               $api_secret
 * @param array<string, mixed> $payload
 * @param bool                 $blocking     表单提交默认 false（异步非阻塞）；测试/重推为 true
 * @param string|null          $replaceLogId 重推时替换原日志 ID
 * @return array{ok: bool, status: string, message: string}
 */
function solotrade_dispatch_payload(
    string $api_url,
    string $api_secret,
    array $payload,
    bool $blocking = false,
    ?string $replaceLogId = null
): array {
    $args = [
        'blocking' => $blocking,
        'timeout'  => $blocking ? 10 : 5,
        'headers'  => [
            'Content-Type' => 'application/json; charset=utf-8',
            'X-API-Secret' => $api_secret,
        ],
        'body'     => wp_json_encode($payload, JSON_UNESCAPED_UNICODE),
    ];

    $response = wp_remote_post($api_url, $args);

    if (is_wp_error($response)) {
        $status  = 'failed';
        $message = $response->get_error_message();
        $ok      = false;
    } elseif (!$blocking) {
        $status  = 'sent_async';
        $message = '已异步非阻塞触发推送（如需校验回执可点击重推）';
        $ok      = true;
    } else {
        $code = (int) wp_remote_retrieve_response_code($response);
        $body = (string) wp_remote_retrieve_body($response);
        $json = json_decode($body, true);

        if ($code >= 200 && $code < 300 && (!is_array($json) || !isset($json['ok']) || $json['ok'] === true)) {
            $status  = 'success';
            $dupText = (is_array($json) && !empty($json['is_duplicate'])) ? '（命中老客户/撞单）' : '（新客户入库）';
            $message = 'HTTP ' . $code . ' 推送成功' . $dupText;
            $ok      = true;
        } else {
            $status  = 'failed';
            $errHint = is_array($json) && !empty($json['error']) ? (string) $json['error'] : substr($body, 0, 160);
            $message = 'HTTP ' . $code . ' 失败: ' . $errHint;
            $ok      = false;
        }
    }

    solotrade_record_log(
        [
            'id'         => $replaceLogId ?: uniqid('st_', true),
            'time'       => current_time('mysql'),
            'status'     => $status,
            'message'    => $message,
            'form_name'  => (string) ($payload['form_name'] ?? ''),
            'customer'   => trim(((string) ($payload['name'] ?? '')) . ' ' . ((string) ($payload['email'] ?? '')) . ' ' . ((string) ($payload['phone'] ?? ''))),
            'source_url' => (string) ($payload['source_url'] ?? ''),
            'payload'    => $payload,
        ],
        $replaceLogId
    );

    return [
        'ok'      => $ok,
        'status'  => $status,
        'message' => $message,
    ];
}

/**
 * 持久化最近 20 条推送日志
 *
 * @param array<string, mixed> $entry
 */
function solotrade_record_log(array $entry, ?string $replaceLogId = null): void
{
    $logs = get_option(SOLOTRADE_OPT_LOGS, []);
    if (!is_array($logs)) {
        $logs = [];
    }

    if ($replaceLogId !== null) {
        $replaced = false;
        foreach ($logs as $idx => $item) {
            if (is_array($item) && ($item['id'] ?? '') === $replaceLogId) {
                $logs[$idx] = $entry;
                $replaced   = true;
                break;
            }
        }
        if (!$replaced) {
            array_unshift($logs, $entry);
        }
    } else {
        array_unshift($logs, $entry);
    }

    if (count($logs) > SOLOTRADE_MAX_LOGS) {
        $logs = array_slice($logs, 0, SOLOTRADE_MAX_LOGS);
    }

    update_option(SOLOTRADE_OPT_LOGS, $logs, false);
}

/**
 * 注册 WP 后台设置菜单：设置 -> SoloTrade CRM
 */
add_action('admin_menu', 'solotrade_register_admin_menu');

function solotrade_register_admin_menu(): void
{
    add_options_page(
        'SoloTrade CRM 设置',
        'SoloTrade CRM',
        'manage_options',
        'solotrade-crm',
        'solotrade_render_settings_page'
    );
}

/**
 * 渲染后台配置页、Catalog 自动捕获开关、测试推送与失败重推日志表
 */
function solotrade_render_settings_page(): void
{
    if (!current_user_can('manage_options')) {
        return;
    }

    $notice      = '';
    $notice_type = 'success';

    if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['solotrade_action'])) {
        check_admin_referer('solotrade_crm_settings_nonce');
        $action = sanitize_text_field((string) wp_unslash($_POST['solotrade_action']));

        if ($action === 'save_settings') {
            $url             = esc_url_raw(trim((string) wp_unslash($_POST['crm_api_url'] ?? '')));
            $secret          = sanitize_text_field(trim((string) wp_unslash($_POST['crm_api_secret'] ?? '')));
            $captureMail     = !empty($_POST['capture_mail_enabled']) ? '1' : '0';
            $captureKeywords = sanitize_text_field(trim((string) wp_unslash($_POST['capture_keywords'] ?? 'catalog,brochure,catalogue')));

            update_option(SOLOTRADE_OPT_API_URL, $url, false);
            update_option(SOLOTRADE_OPT_API_SECRET, $secret, false);
            update_option(SOLOTRADE_OPT_CAPTURE_MAIL, $captureMail, false);
            update_option(SOLOTRADE_OPT_CAPTURE_KEYWORDS, $captureKeywords, false);
            $notice = '设置已保存。';
        } elseif ($action === 'test_push') {
            $url    = trim((string) get_option(SOLOTRADE_OPT_API_URL, ''));
            $secret = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));

            if ($url === '' || $secret === '') {
                $notice      = '请先保存 CRM 接口 URL 和 API Secret 密钥后再测试推送。';
                $notice_type = 'error';
            } else {
                $testPayload = [
                    'name'           => 'WP Plugin Test Lead',
                    'email'          => 'test-lead@solotrade-demo.com',
                    'phone'          => '+1 555-0199-8888',
                    'company'        => 'Demo Trading Co.',
                    'source_channel' => 'WP_FORM',
                    'source_url'     => home_url('/product-sample/'),
                    'form_name'      => 'SoloTrade 连通性测试表单',
                    'content'        => '这是一条来自 WordPress 插件后台的连通性测试询盘数据。',
                ];
                $res         = solotrade_dispatch_payload($url, $secret, $testPayload, true);
                $notice      = $res['ok'] ? '测试数据发送成功：' . $res['message'] : '测试发送失败：' . $res['message'];
                $notice_type = $res['ok'] ? 'success' : 'error';
            }
        } elseif ($action === 'retry_log' && !empty($_POST['log_id'])) {
            $logId  = sanitize_text_field((string) wp_unslash($_POST['log_id']));
            $url    = trim((string) get_option(SOLOTRADE_OPT_API_URL, ''));
            $secret = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));
            $logs   = get_option(SOLOTRADE_OPT_LOGS, []);
            $found  = null;

            if (is_array($logs)) {
                foreach ($logs as $item) {
                    if (is_array($item) && ($item['id'] ?? '') === $logId) {
                        $found = $item;
                        break;
                    }
                }
            }

            if (!$found || empty($found['payload']) || !is_array($found['payload'])) {
                $notice      = '未找到对应推送记录或原始数据已丢失。';
                $notice_type = 'error';
            } elseif ($url === '' || $secret === '') {
                $notice      = 'CRM 接口 URL 或密钥未配置，无法重推。';
                $notice_type = 'error';
            } else {
                $res         = solotrade_dispatch_payload($url, $secret, $found['payload'], true, $logId);
                $notice      = $res['ok'] ? '手动重推成功：' . $res['message'] : '手动重推失败：' . $res['message'];
                $notice_type = $res['ok'] ? 'success' : 'error';
            }
        } elseif ($action === 'clear_logs') {
            update_option(SOLOTRADE_OPT_LOGS, [], false);
            $notice = '推送日志已清空。';
        }
    }

    $api_url          = (string) get_option(SOLOTRADE_OPT_API_URL, '');
    $api_secret       = (string) get_option(SOLOTRADE_OPT_API_SECRET, '');
    $capture_mail     = (string) get_option(SOLOTRADE_OPT_CAPTURE_MAIL, '1');
    $capture_keywords = (string) get_option(SOLOTRADE_OPT_CAPTURE_KEYWORDS, 'catalog,catalogo,brochure,catalogue');
    $logs             = get_option(SOLOTRADE_OPT_LOGS, []);
    if (!is_array($logs)) {
        $logs = [];
    }
    ?>
    <div class="wrap">
        <h1>SoloTrade CRM 独立站连接器 (v1.4.2)</h1>
        <p class="description">自动监听 <code>Fluent Forms Pro</code> 及自研/多语种页面插件（如 <code>/catalog</code>、广告落地页），自动留存 7 天 UTM / 点击 ID 与精确落地页 URL；同时内置安全自定义 SMTP 发信接口 <code>/wp-json/solotrade/v1/send-mail</code>，支持腾讯企业邮 / 阿里企业邮 / 飞书 / Lark 等任意企业邮箱直发转发并抄送 CC。</p>

        <?php if ($notice !== '') : ?>
            <div class="notice notice-<?php echo esc_attr($notice_type); ?> is-dismissible">
                <p><?php echo esc_html($notice); ?></p>
            </div>
        <?php endif; ?>

        <form method="post" action="" style="max-width: 820px; background: #fff; border: 1px solid #dcdcde; padding: 20px; border-radius: 8px; margin-top: 16px;">
            <?php wp_nonce_field('solotrade_crm_settings_nonce'); ?>
            <input type="hidden" name="solotrade_action" value="save_settings" />

            <table class="form-table" role="presentation">
                <tbody>
                    <tr>
                        <th scope="row"><label for="crm_api_url">CRM 接口 URL</label></th>
                        <td>
                            <input
                                name="crm_api_url"
                                id="crm_api_url"
                                type="url"
                                class="regular-text code"
                                style="width: 100%;"
                                value="<?php echo esc_attr($api_url); ?>"
                                placeholder="https://crm.yourdomain.com/api/webhook/lead"
                                required
                            />
                            <p class="description">从 SoloTrade CRM「系统设置」页复制 Webhook 接收地址。</p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="crm_api_secret">API Secret 密钥</label></th>
                        <td>
                            <input
                                name="crm_api_secret"
                                id="crm_api_secret"
                                type="text"
                                class="regular-text code"
                                style="width: 100%;"
                                value="<?php echo esc_attr($api_secret); ?>"
                                placeholder="与 CRM 后台 X-API-Secret 保持一致"
                                required
                            />
                            <p class="description">通过 HTTP Header <code>X-API-Secret</code> 鉴权发送。</p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row">自定义插件自动捕获<br /><small style="font-weight: normal; color: #646970;">（如 Catalog 目录表单）</small></th>
                        <td>
                            <label for="capture_mail_enabled">
                                <input
                                    name="capture_mail_enabled"
                                    id="capture_mail_enabled"
                                    type="checkbox"
                                    value="1"
                                    <?php checked($capture_mail, '1'); ?>
                                />
                                <strong>启用 wp_mail 旁路自动捕获（无需修改建站自研插件代码）</strong>
                            </label>
                            <p class="description" style="margin-top: 6px;">
                                当访客在自定义页面（例如 <code>/catalog</code>）填写信息并由插件调用 <code>wp_mail()</code> 发送目录邮件时，自动抓取表单字段与收件人邮箱推送至 CRM。
                            </p>
                        </td>
                    </tr>
                    <tr>
                        <th scope="row"><label for="capture_keywords">自动捕获匹配关键词</label></th>
                        <td>
                            <input
                                name="capture_keywords"
                                id="capture_keywords"
                                type="text"
                                class="regular-text code"
                                style="width: 100%;"
                                value="<?php echo esc_attr($capture_keywords); ?>"
                                placeholder="catalog,brochure,catalogue"
                            />
                            <p class="description">英文逗号分隔（不区分大小写）。来源页面 URL、请求路径或邮件标题包含任一关键词即触发捕获。</p>
                        </td>
                    </tr>
                </tbody>
            </table>

            <p class="submit" style="display: flex; gap: 10px; align-items: center; margin-bottom: 0;">
                <button type="submit" class="button button-primary">保存配置</button>
            </p>
        </form>

        <form method="post" action="" style="margin-top: 12px; display: inline-block;">
            <?php wp_nonce_field('solotrade_crm_settings_nonce'); ?>
            <input type="hidden" name="solotrade_action" value="test_push" />
            <button type="submit" class="button button-secondary">发送测试数据</button>
        </form>

        <details style="max-width: 820px; margin-top: 16px; background: #f6f7f7; border: 1px solid #dcdcde; border-radius: 6px; padding: 12px 16px;">
            <summary style="cursor: pointer; font-weight: 600;">开发者可选：自研插件 1 行代码精准接入方式（如不使用自动捕获）</summary>
            <p style="margin: 8px 0 6px; color: #50575e;">如果建站人员方便在自研 Catalog 插件发邮件处加一行代码，可直接调用以下标准钩子：</p>
            <pre style="background: #1d2327; color: #f0f0f1; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 12px;">do_action('solotrade_crm_push_lead', [
    'name'      => $name,
    'email'     => $email,
    'phone'     => $phone,
    'company'   => $company,
    'form_name' => 'Catalog 目录下载',
    'content'   => '访客申请发送产品目录至邮箱',
]);</pre>
        </details>

        <hr style="margin: 28px 0 20px;" />

        <div style="display: flex; align-items: center; justify-content: space-between; max-width: 1080px;">
            <h2 style="margin: 0;">最近 <?php echo (int) SOLOTRADE_MAX_LOGS; ?> 条推送记录</h2>
            <?php if (!empty($logs)) : ?>
                <form method="post" action="" onsubmit="return confirm('确定清空推送记录吗？');">
                    <?php wp_nonce_field('solotrade_crm_settings_nonce'); ?>
                    <input type="hidden" name="solotrade_action" value="clear_logs" />
                    <button type="submit" class="button button-link-delete">清空记录</button>
                </form>
            <?php endif; ?>
        </div>

        <table class="widefat striped" style="margin-top: 12px; max-width: 1080px;">
            <thead>
                <tr>
                    <th style="width: 150px;">时间</th>
                    <th style="width: 170px;">表单来源</th>
                    <th>客户摘要</th>
                    <th style="width: 110px;">状态</th>
                    <th>说明</th>
                    <th style="width: 100px;">操作</th>
                </tr>
            </thead>
            <tbody>
                <?php if (empty($logs)) : ?>
                    <tr>
                        <td colspan="6" style="text-align: center; color: #646970; padding: 20px;">
                            暂无推送记录。提交一次 Fluent Form、Catalog 表单或点击上方「发送测试数据」即可在此查看状态。
                        </td>
                    </tr>
                <?php else : ?>
                    <?php foreach ($logs as $log) :
                        $status = (string) ($log['status'] ?? 'unknown');
                        $badgeColor = match ($status) {
                            'success'    => '#00a32a',
                            'sent_async' => '#2271b1',
                            'failed'     => '#d63638',
                            default      => '#646970',
                        };
                        $statusLabel = match ($status) {
                            'success'    => '推送成功',
                            'sent_async' => '已异步发送',
                            'failed'     => '推送失败',
                            default      => $status,
                        };
                    ?>
                        <tr>
                            <td><code><?php echo esc_html((string) ($log['time'] ?? '')); ?></code></td>
                            <td><?php echo esc_html((string) ($log['form_name'] ?? '')); ?></td>
                            <td>
                                <strong><?php echo esc_html((string) ($log['customer'] ?: '未留联系方式')); ?></strong>
                                <?php if (!empty($log['source_url'])) : ?>
                                    <div style="font-size: 11px; color: #646970; word-break: break-all;">
                                        <?php echo esc_html((string) $log['source_url']); ?>
                                    </div>
                                <?php endif; ?>
                            </td>
                            <td>
                                <span style="display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #fff; background: <?php echo esc_attr($badgeColor); ?>;">
                                    <?php echo esc_html($statusLabel); ?>
                                </span>
                            </td>
                            <td><?php echo esc_html((string) ($log['message'] ?? '')); ?></td>
                            <td>
                                <form method="post" action="">
                                    <?php wp_nonce_field('solotrade_crm_settings_nonce'); ?>
                                    <input type="hidden" name="solotrade_action" value="retry_log" />
                                    <input type="hidden" name="log_id" value="<?php echo esc_attr((string) ($log['id'] ?? '')); ?>" />
                                    <button type="submit" class="button button-small">
                                        <?php echo $status === 'failed' ? '手动重推' : '重推校验'; ?>
                                    </button>
                                </form>
                            </td>
                        </tr>
                    <?php endforeach; ?>
                <?php endif; ?>
            </tbody>
        </table>
    </div>
    <?php
}


/**
 * 4. 安全发信中继接口：POST /wp-json/solotrade/v1/send-mail
 * 供 SoloTrade CRM 后台复用 WordPress 现有 SMTP / 邮箱配置直接转发询盘给业务员并抄送 CC
 */
add_action('rest_api_init', 'solotrade_register_mail_relay_route');

function solotrade_register_mail_relay_route(): void
{
    register_rest_route(
        'solotrade/v1',
        '/send-mail',
        [
            'methods'             => 'POST',
            'callback'            => 'solotrade_handle_mail_relay_request',
            'permission_callback' => 'solotrade_verify_mail_relay_secret',
        ]
    );
}

/**
 * 严格校验 X-API-Secret，防止未授权滥用发信
 *
 * @param WP_REST_Request $request
 * @return bool|WP_Error
 */
function solotrade_verify_mail_relay_secret($request)
{
    $savedSecret  = trim((string) get_option(SOLOTRADE_OPT_API_SECRET, ''));
    $headerSecret = trim((string) $request->get_header('x-api-secret'));

    if ($savedSecret === '' || $headerSecret === '' || !hash_equals($savedSecret, $headerSecret)) {
        return new WP_Error('solotrade_unauthorized', 'Invalid X-API-Secret', ['status' => 401]);
    }
    return true;
}

/**
 * 清理邮件头字符串防止 CRLF 注入
 */
function solotrade_clean_mail_header(string $value): string
{
    return trim(str_replace(["\r", "\n"], '', $value));
}

/**
 * 执行 wp_mail 发信并返回 JSON 回执
 *
 * @param WP_REST_Request $request
 * @return WP_REST_Response
 */
function solotrade_handle_mail_relay_request($request)
{
    // 标记本请求为 CRM 自身发信，避免触发 wp_mail 旁路自动捕获形成回环
    $GLOBALS['solotrade_pushed_in_request'] = true;

    $params = $request->get_json_params();
    if (!is_array($params)) {
        return new WP_REST_Response(['ok' => false, 'error' => 'Invalid JSON body'], 400);
    }

    $rawTo = $params['to'] ?? [];
    if (is_string($rawTo)) {
        $rawTo = explode(',', $rawTo);
    }
    $toEmails = [];
    if (is_array($rawTo)) {
        foreach ($rawTo as $addr) {
            $clean = solotrade_clean_mail_header((string) $addr);
            if ($clean !== '' && is_email($clean)) {
                $toEmails[] = $clean;
            }
        }
    }
    $toEmails = array_values(array_unique($toEmails));

    if (empty($toEmails)) {
        return new WP_REST_Response(['ok' => false, 'error' => '缺少有效的收件人邮箱 (to)'], 400);
    }

    $rawCc = $params['cc'] ?? [];
    if (is_string($rawCc)) {
        $rawCc = explode(',', $rawCc);
    }
    $ccEmails = [];
    if (is_array($rawCc)) {
        foreach ($rawCc as $addr) {
            $clean = solotrade_clean_mail_header((string) $addr);
            if ($clean !== '' && is_email($clean) && !in_array($clean, $toEmails, true)) {
                $ccEmails[] = $clean;
            }
        }
    }
    $ccEmails = array_values(array_unique($ccEmails));

    $subject  = solotrade_clean_mail_header((string) ($params['subject'] ?? '转发: New Form Submission'));
    $htmlBody = (string) ($params['html'] ?? '');
    $textBody = (string) ($params['text'] ?? '');
    $body     = $htmlBody !== '' ? $htmlBody : nl2br(esc_html($textBody));

    $fromEmail = solotrade_clean_mail_header((string) ($params['from'] ?? ''));
    $fromName  = solotrade_clean_mail_header((string) ($params['from_name'] ?? ''));
    $replyTo   = solotrade_clean_mail_header((string) ($params['reply_to'] ?? ''));

    // 优先使用 CRM 后台配置的自定义企业邮箱 SMTP（腾讯 / 阿里 / 飞书 / Lark / 任意 SMTP）
    $smtpCfg = isset($params['smtp']) && is_array($params['smtp']) ? $params['smtp'] : null;
    if ($smtpCfg !== null && !empty($smtpCfg['host'])) {
        $smtpHost   = solotrade_clean_mail_header((string) $smtpCfg['host']);
        $smtpPort   = max(1, (int) ($smtpCfg['port'] ?? 465));
        $smtpSecure = strtolower(trim((string) ($smtpCfg['secure'] ?? 'ssl')));
        $smtpUser   = solotrade_clean_mail_header((string) ($smtpCfg['user'] ?? ''));
        $smtpPass   = (string) ($smtpCfg['pass'] ?? '');

        if (!class_exists('PHPMailer\\PHPMailer\\PHPMailer')) {
            require_once ABSPATH . WPINC . '/PHPMailer/PHPMailer.php';
            require_once ABSPATH . WPINC . '/PHPMailer/SMTP.php';
            require_once ABSPATH . WPINC . '/PHPMailer/Exception.php';
        }

        try {
            $mailer = new \PHPMailer\PHPMailer\PHPMailer(true);
            $mailer->isSMTP();
            $mailer->Host     = $smtpHost;
            $mailer->Port     = $smtpPort;
            $mailer->CharSet  = 'UTF-8';
            $mailer->Encoding = 'base64';
            $mailer->Timeout  = 10;

            if ($smtpSecure === 'ssl') {
                $mailer->SMTPSecure = \PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_SMTPS;
            } elseif ($smtpSecure === 'tls') {
                $mailer->SMTPSecure = \PHPMailer\PHPMailer\PHPMailer::ENCRYPTION_STARTTLS;
            } else {
                $mailer->SMTPSecure = '';
                $mailer->SMTPAutoTLS = false;
            }

            if ($smtpUser !== '' || $smtpPass !== '') {
                $mailer->SMTPAuth = true;
                $mailer->Username = $smtpUser;
                $mailer->Password = $smtpPass;
            }

            $senderAddr = ($fromEmail !== '' && is_email($fromEmail)) ? $fromEmail : $smtpUser;
            if ($senderAddr === '' || !is_email($senderAddr)) {
                return new WP_REST_Response(['ok' => false, 'error' => '缺少有效的发件人邮箱 (From)'], 400);
            }
            $mailer->setFrom($senderAddr, $fromName);

            foreach ($toEmails as $addr) {
                $mailer->addAddress($addr);
            }
            foreach ($ccEmails as $cc) {
                $mailer->addCC($cc);
            }
            if ($replyTo !== '' && is_email($replyTo)) {
                $mailer->addReplyTo($replyTo);
            }

            $mailer->isHTML(true);
            $mailer->Subject = $subject;
            $mailer->Body    = $body;
            $mailer->AltBody = $textBody !== '' ? $textBody : wp_strip_all_tags($body);

            $mailer->send();

            return new WP_REST_Response(
                [
                    'ok'   => true,
                    'mode' => 'custom_smtp',
                    'host' => $smtpHost,
                    'to'   => $toEmails,
                    'cc'   => $ccEmails,
                ],
                200
            );
        } catch (\Throwable $e) {
            return new WP_REST_Response(
                [
                    'ok'    => false,
                    'error' => '企业邮箱 SMTP 发送失败 (' . $smtpHost . ':' . $smtpPort . '): ' . $e->getMessage(),
                ],
                500
            );
        }
    }

    // 兜底：若未填自定义 SMTP 服务器，则自动复用 WordPress 站内已配置的 wp_mail / SMTP 插件
    $headers = ['Content-Type: text/html; charset=UTF-8'];
    if ($fromEmail !== '' && is_email($fromEmail)) {
        $headers[] = 'From: ' . ($fromName !== '' ? $fromName . ' <' . $fromEmail . '>' : $fromEmail);
    }
    if ($replyTo !== '' && is_email($replyTo)) {
        $headers[] = 'Reply-To: ' . $replyTo;
    }
    foreach ($ccEmails as $cc) {
        $headers[] = 'Cc: ' . $cc;
    }

    $lastMailError = '';
    $errorListener = static function ($wpError) use (&$lastMailError): void {
        if ($wpError instanceof WP_Error) {
            $lastMailError = $wpError->get_error_message();
        }
    };
    add_action('wp_mail_failed', $errorListener);

    $sent = wp_mail($toEmails, $subject, $body, $headers);

    remove_action('wp_mail_failed', $errorListener);

    if (!$sent) {
        return new WP_REST_Response(
            [
                'ok'    => false,
                'error' => $lastMailError !== '' ? $lastMailError : 'WordPress wp_mail 发送失败，请检查站点 SMTP 配置',
            ],
            500
        );
    }

    return new WP_REST_Response(
        [
            'ok'   => true,
            'mode' => 'wp_mail',
            'to'   => $toEmails,
            'cc'   => $ccEmails,
        ],
        200
    );
}
