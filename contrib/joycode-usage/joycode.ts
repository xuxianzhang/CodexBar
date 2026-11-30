// JoyCode 用量插件，使用桌面端统计面板的 tokenUsage 接口。
// 插件不能读取本机文件，凭据通过 CodexBar 的安全设置提供：
// JOYCODE_PT_KEY 对应 ~/.joycode/auth.json 的 tokens.refresh_token；
// JOYCODE_SIGN_KEY 是本机 JoyCode 使用的网关签名密钥。

const JOYCODE_ORIGIN = "https://api-ai.jd.com";
const JOYCODE_APPID = "joycode_ide";
const JOYCODE_FUNCTION_ID = "tokenUsage";
const JOYCODE_MAX_DAYS = 90;
const JOYCODE_DEFAULT_DAYS = 30;
const JOYCODE_MONTHLY_QUOTA = 1_000_000_000;

// MARK: - SHA-256 / HMAC 签名，QuickJS 没有 crypto API

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
];

function utf8Bytes(value: string): number[] {
  const out: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    let code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        index += 1;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return out;
}

function sha256(bytes: number[]): number[] {
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const padded = bytes.slice();
  const bitLength = bytes.length * 8;
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  padded.push(0, 0, 0, 0);
  padded.push((bitLength >>> 24) & 0xff, (bitLength >>> 16) & 0xff, (bitLength >>> 8) & 0xff, bitLength & 0xff);

  const w = new Array<number>(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] =
        ((padded[offset + i * 4] << 24) |
          (padded[offset + i * 4 + 1] << 16) |
          (padded[offset + i * 4 + 2] << 8) |
          padded[offset + i * 4 + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out: number[] = [];
  for (const value of h) out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  return out;
}

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function hmacSha256Hex(secret: string, message: string): string {
  let key = utf8Bytes(secret);
  if (key.length > 64) key = sha256(key);
  while (key.length < 64) key.push(0);
  const inner: number[] = [];
  const outer: number[] = [];
  for (let i = 0; i < 64; i += 1) {
    inner.push(key[i] ^ 0x36);
    outer.push(key[i] ^ 0x5c);
  }
  const innerDigest = sha256(inner.concat(utf8Bytes(message)));
  const digest = sha256(outer.concat(innerDigest));
  let hex = "";
  for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

// MARK: - 日期和统计

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function ymd(date: Date): string {
  // 查询和展示统一按 UTC+8 切日，避免宿主时区改变统计范围。
  return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function int(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value) : 0;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }
  return 0;
}

/** 网关的 dt 可以是 yyyy-MM-dd，也可以是 [年, 月, 日]。 */
function normalizeDate(value: unknown): string | null {
  let date: string | null = null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) date = value.trim();
  else if (Array.isArray(value) && value.length >= 3) {
    const [year, month, day] = value;
    if ([year, month, day].every((part) => typeof part === "number" && Number.isInteger(part))) {
      date = `${year}-${pad2(month as number)}-${pad2(day as number)}`;
    }
  }
  if (!date) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(value);
}

interface JoyCodeTokens {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  cacheWriteTokens: number;
}

interface JoyCodeRow extends JoyCodeTokens {
  date: string;
  model: string;
  userErp: string;
}

function sumTokens(rows: JoyCodeTokens[]): JoyCodeTokens {
  const total = { totalTokens: 0, inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, cacheWriteTokens: 0 };
  for (const row of rows) {
    total.totalTokens += row.totalTokens;
    total.inputTokens += row.inputTokens;
    total.outputTokens += row.outputTokens;
    total.cacheHitTokens += row.cacheHitTokens;
    total.cacheWriteTokens += row.cacheWriteTokens;
  }
  return total;
}

function modelTotals(rows: JoyCodeRow[]): Array<[string, JoyCodeTokens]> {
  const models = new Map<string, JoyCodeTokens>();
  for (const row of rows) models.set(row.model, sumTokens([models.get(row.model) || sumTokens([]), row]));
  return Array.from(models.entries()).sort((a, b) => b[1].totalTokens - a[1].totalTokens);
}

function tokenRows(tokens: JoyCodeTokens, ctx: CodexBarPluginContext): CodexBarDetailRow[] {
  return [
    { label: "当日 Token", value: ctx.format.number(tokens.totalTokens) },
    { label: "输入", value: ctx.format.number(tokens.inputTokens) },
    { label: "输出", value: ctx.format.number(tokens.outputTokens) },
    { label: "缓存命中", value: ctx.format.number(tokens.cacheHitTokens) },
    { label: "缓存写入", value: ctx.format.number(tokens.cacheWriteTokens) },
  ];
}

function dayDetail(date: string, rows: JoyCodeRow[], ctx: CodexBarPluginContext): CodexBarDetailSection {
  if (!rows.length) {
    return { title: `${date} · UTC+8`, rows: [{ label: "当日用量", value: "无记录", secondaryValue: "图中按 0 占位" }] };
  }
  const total = sumTokens(rows);
  const models = modelTotals(rows);
  const shownModels = models.slice(0, 12);
  return {
    title: `${date} · UTC+8`,
    rows: [
      ...tokenRows(total, ctx),
      { label: "分时用量", value: "接口未提供分时数据", secondaryValue: "当前为按日、按模型的出账记录" },
      ...shownModels.map(([model, tokens]) => ({
        label: model,
        value: `${ctx.format.number(tokens.totalTokens)} Token`,
        secondaryValue: `${(tokens.totalTokens / Math.max(total.totalTokens, 1) * 100).toFixed(1)}% · 输入 ${compact(tokens.inputTokens)} · 输出 ${compact(tokens.outputTokens)}`,
      })),
      ...(models.length > shownModels.length ? [{
        label: "其他模型", value: `${models.length - shownModels.length} 个`,
        secondaryValue: `合计 ${ctx.format.number(sumTokens(models.slice(12).map(([, tokens]) => tokens)).totalTokens)} Token`,
      }] : []),
    ],
    chart: {
      kind: "bars", title: "当日模型 Token · 前 12 项", unit: "tokens",
      points: shownModels.map(([model, tokens]) => ({ label: model, value: tokens.totalTokens })),
    },
  };
}

defineProvider({
  id: "joycode",
  name: "JoyCode",
  icon: { monogram: "JC", tint: "#E1251B" },
  endpoints: [JOYCODE_ORIGIN],
  auth: { type: "header", header: "ptKey", secret: "JOYCODE_PT_KEY" },
  capabilities: ["http-status"],
  settings: [
    {
      key: "JOYCODE_PT_KEY",
      title: "ptKey",
      subtitle: "取自 ~/.joycode/auth.json 的 tokens.refresh_token。",
      type: "secure",
    },
    {
      key: "JOYCODE_SIGN_KEY",
      title: "网关签名密钥",
      subtitle: "本机 JoyCode 签名网关请求所用的 HMAC-SHA256 密钥。",
      type: "secure",
    },
    { key: "JOYCODE_LOGIN_TYPE", title: "登录类型", subtitle: "默认 ERP。", type: "plain" },
    { key: "JOYCODE_TENANT", title: "租户", subtitle: "默认 JD。", type: "plain" },
    { key: "JOYCODE_DAYS", title: "历史天数", subtitle: "1～90，默认 30；按 UTC+8 自然日统计。", type: "plain" },
  ],
  async fetchUsage(ctx) {
    const ptKey = ctx.settings.getSecret("JOYCODE_PT_KEY");
    if (!ptKey) throw ctx.fail.missingCredential("请在插件设置中填写 JoyCode ptKey。");

    const signKey = ctx.settings.getSecret("JOYCODE_SIGN_KEY");
    if (!signKey) {
      throw ctx.fail.missingCredential("请在插件设置中填写 JoyCode 网关签名密钥。");
    }

    const loginType = (ctx.settings.get("JOYCODE_LOGIN_TYPE") || "ERP").trim();
    const tenant = (ctx.settings.get("JOYCODE_TENANT") || "JD").trim();
    const configuredDays = Number(ctx.settings.get("JOYCODE_DAYS") || JOYCODE_DEFAULT_DAYS);
    const days = Number.isFinite(configuredDays)
      ? Math.min(JOYCODE_MAX_DAYS, Math.max(1, Math.round(configuredDays)))
      : JOYCODE_DEFAULT_DAYS;

    const now = ctx.date.now();
    const end = ymd(now);
    const start = ymd(new Date(now.getTime() - (days - 1) * 86400000));
    const monthStart = `${end.slice(0, 7)}-01`;
    // 月额度始终查完整自然月，历史天数只控制图表和区间合计。
    const queryStart = start < monthStart ? start : monthStart;
    const nextMonth = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 1, -8));

    const timestamp = String(now.getTime());
    // 签名按参数名排序，以 & 连接 appid、functionId、t 的值。
    const signature = hmacSha256Hex(signKey, [JOYCODE_APPID, JOYCODE_FUNCTION_ID, timestamp].join("&"));
    const url =
      `${JOYCODE_ORIGIN}/api?appid=${JOYCODE_APPID}&functionId=${JOYCODE_FUNCTION_ID}` +
      `&t=${timestamp}&sign=${signature}`;

    const response = await ctx.http.postJSON<Record<string, unknown>>(url, {
      headers: { accept: "application/json", loginType, tenant },
      body: { dtStart: queryStart, dtEnd: end },
      timeoutSeconds: 20,
    });

    const httpMessage = `JoyCode 用量网关返回 HTTP ${response.status}。`;
    if (response.status === 401 || response.status === 403) {
      throw ctx.fail.authenticationExpired("JoyCode ptKey 已失效，请重新登录 JoyCode 并更新插件设置。");
    }
    if (response.status === 429) throw ctx.fail.rateLimited(httpMessage);
    if (response.status >= 500) throw ctx.fail.providerUnavailable(httpMessage);
    if (response.status !== 200) throw ctx.fail.apiFailure(httpMessage);

    const body = record(response.json);
    if (!body) throw ctx.fail.parseFailure("JoyCode 用量响应不是 JSON 对象。");
    const code = int(body.code);
    if (code === 401 || code === 403) {
      throw ctx.fail.authenticationExpired("JoyCode ptKey 已失效，请重新登录 JoyCode 并更新插件设置。");
    }
    if (code !== 0) {
      const message = typeof body.msg === "string" && body.msg.trim() ? body.msg.trim() : `业务码 ${code}`;
      if (code === 429 || code >= 500) throw ctx.fail.providerUnavailable(`JoyCode 用量查询失败：${message}`);
      throw ctx.fail.apiFailure(`JoyCode 用量查询失败：${message}`);
    }
    if (!Array.isArray(body.data)) throw ctx.fail.parseFailure("JoyCode 用量响应缺少 data 数组。");

    const rows: JoyCodeRow[] = [];
    for (const item of body.data) {
      const entry = record(item);
      const date = normalizeDate(entry?.dt);
      if (!entry || !date || date < queryStart || date > end) continue;
      rows.push({
        date,
        model: typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : "未知模型",
        totalTokens: int(entry.totalTokens),
        inputTokens: int(entry.inputTokens),
        outputTokens: int(entry.outputTokens),
        cacheHitTokens: int(entry.cacheHitTokens),
        cacheWriteTokens: int(entry.cacheWriteTokens),
        userErp: typeof entry.userErp === "string" ? entry.userErp.trim() : "",
      });
    }

    const erp = rows.find((row) => row.userErp)?.userErp || "";
    const identity = erp ? { accountID: erp, loginMethod: loginType } : undefined;
    const byDate = new Map<string, JoyCodeRow[]>();
    for (const row of rows) {
      const day = byDate.get(row.date);
      if (day) day.push(row);
      else byDate.set(row.date, [row]);
    }

    const daily = Array.from({ length: days }, (_, index) => {
      const date = ymd(new Date(now.getTime() - (days - 1 - index) * 86400000));
      return { date, reported: byDate.has(date), ...sumTokens(byDate.get(date) || []) };
    });
    const latest = daily.filter((day) => day.reported).pop();
    // 今日未出账时不画零值柱；历史缺失日期保留位置，并在明细中标为无记录。
    const history = daily.filter((day) => day.date !== end || day.reported);
    const total = sumTokens(rows.filter((row) => row.date >= start));
    const monthRows = rows.filter((row) => row.date >= monthStart);
    const monthUsed = sumTokens(monthRows).totalTokens;
    const monthLatest = monthRows.map((row) => row.date).sort().pop();
    const models = modelTotals(latest ? byDate.get(latest.date) || [] : [])
      .map(([model, tokens]): [string, number] => [model, tokens.totalTokens]);
    const supportsDetails = (ctx.env as typeof ctx.env & { supportsChartPointDetails?: boolean })
      .supportsChartPointDetails === true;

    const summaryRows: CodexBarDetailRow[] = [];
    if (!byDate.has(end)) {
      summaryRows.push({ label: "今日", value: "待出账", secondaryValue: `${end} · T+1` });
    }
    if (latest) {
      summaryRows.push(...tokenRows(latest, ctx));
    } else {
      summaryRows.push({ label: "历史用量", value: "暂无记录" });
    }
    summaryRows.push({
      label: `近 ${days} 天合计`,
      value: ctx.format.number(total.totalTokens),
      secondaryValue: `${start} – ${end}`,
    });

    const modelRows: CodexBarDetailRow[] = models.slice(0, 12).map(([model, value]) => ({
      label: model,
      value: ctx.format.number(value),
      secondaryValue: `${((value / Math.max(latest?.totalTokens || 0, 1)) * 100).toFixed(1)}%`,
    }));

    const details: CodexBarDetailSection[] = [{
      title: `日用量 · ${latest?.date || "暂无记录"} · UTC+8`,
      rows: summaryRows,
      chart: history.length ? {
        kind: "bars",
        title: `每日 Token · ${start} – ${history[history.length - 1].date}`,
        unit: "tokens",
        points: history.map((day) => ({
          label: day.reported ? day.date : `${day.date}（无记录）`,
          value: day.totalTokens,
          ...(supportsDetails ? { detail: dayDetail(day.date, byDate.get(day.date) || [], ctx) } : {}),
        })),
      } : undefined,
    }];
    details.unshift({
      title: `本月额度 · ${end.slice(0, 7)} · UTC+8`,
      rows: [
        { label: "每人每月额度", value: "10 亿 Token", secondaryValue: "按自然月重置，所有模型合计" },
        {
          label: "本月已出账",
          value: `${ctx.format.number(monthUsed)} / ${ctx.format.number(JOYCODE_MONTHLY_QUOTA)}`,
          secondaryValue: monthLatest ? `已用 ${(monthUsed / JOYCODE_MONTHLY_QUOTA * 100).toFixed(1)}% · 最近记录 ${monthLatest}` : "本月暂无记录",
          ...(monthLatest ? { progress: Math.min(1, Math.max(0, monthUsed / JOYCODE_MONTHLY_QUOTA)) } : {}),
          ...(monthUsed >= JOYCODE_MONTHLY_QUOTA ? { severity: "critical" as const } : {}),
        },
        {
          label: monthUsed > JOYCODE_MONTHLY_QUOTA ? "已超出额度" : "按已出账计算剩余",
          value: `${ctx.format.number(Math.abs(JOYCODE_MONTHLY_QUOTA - monthUsed))} Token`,
          secondaryValue: byDate.has(end) ? "按接口已返回的记录计算" : "不含今日待出账用量 · T+1",
        },
        { label: "下次重置", value: `${ymd(nextMonth)} 00:00 · UTC+8` },
      ],
    });
    const recentDays = history.slice(-7).reverse();
    if (!supportsDetails && recentDays.length) {
      details.push({
        title: `最近 ${recentDays.length} 天 · 每日 Token（无记录按 0 绘图）`,
        rows: recentDays.map((day) => ({
          label: day.date,
          value: day.reported ? ctx.format.number(day.totalTokens) : "无记录",
          secondaryValue: day.reported
            ? `输入 ${compact(day.inputTokens)} · 输出 ${compact(day.outputTokens)}`
            : undefined,
        })),
      });
    }
    if (!supportsDetails && modelRows.length) {
      details.push({
        title: `按模型名称 · ${latest?.date}`,
        rows: modelRows,
        chart: {
          kind: "bars",
          title: `模型 Token · ${latest?.date}`,
          unit: "tokens",
          points: models.slice(0, 12).map(([model, value]) => ({ label: model, value })),
        },
      });
    }

    return {
      identity: identity || { loginMethod: loginType },
      dataConfidence: "exact",
      details,
    };
  },
});
