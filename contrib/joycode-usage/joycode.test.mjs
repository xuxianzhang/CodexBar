import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const resources = "/Applications/CodexBar.app/Contents/Resources/CodexBar_CodexBarCore.bundle/Contents/Resources";
const transpiler = vm.createContext({});
vm.runInContext(readFileSync(`${resources}/sucrase-3.35.1.min.js`, "utf8"), transpiler);
transpiler.source = readFileSync(new URL("./joycode.ts", import.meta.url), "utf8");
const compiled = vm.runInContext("sucrase.transform(source, {transforms: ['typescript']}).code", transpiler);

function loadProvider() {
  let provider;
  vm.runInNewContext(compiled, { defineProvider: (value) => { provider = value; }, Intl: undefined });
  assert.ok(provider, "插件必须调用 defineProvider");
  return provider;
}

const provider = loadProvider();
const settings = { JOYCODE_PT_KEY: "test-pt-key", JOYCODE_SIGN_KEY: "test-sign-key" };
const row = (dt, model, totalTokens, inputTokens = 0, outputTokens = 0, cacheHitTokens = 0, cacheWriteTokens = 0) =>
  ({ dt, model, totalTokens, inputTokens, outputTokens, cacheHitTokens, cacheWriteTokens, userErp: "test-user" });

async function usage(data, options = {}) {
  const requests = [];
  const configured = { ...settings, JOYCODE_DAYS: options.days ?? "30", ...options.settings };
  const snapshot = await provider.fetchUsage({
    settings: { get: (key) => configured[key] ?? null, getSecret: (key) => configured[key] ?? null },
    date: { now: () => new Date(options.now ?? "2026-11-16T00:05:00Z") },
    format: { number: (value) => value.toLocaleString("en-US") },
    http: { postJSON: async (url, request) => {
      requests.push({ url, ...request });
      return { status: options.status ?? 200, json: options.body ?? { code: 0, data } };
    } },
    fail: Object.fromEntries([
      "missingCredential", "authenticationExpired", "rateLimited", "providerUnavailable", "apiFailure", "parseFailure",
    ].map((kind) => [kind, (message) => Object.assign(new Error(message), { kind })])),
    env: { timeZone: "America/New_York", ...options.env },
  });
  return { snapshot: JSON.parse(JSON.stringify(snapshot)), requests: JSON.parse(JSON.stringify(requests)) };
}

const section = (snapshot, title) => snapshot.details.find((item) => item.title.startsWith(title));
const detailRow = (snapshot, label) => snapshot.details.flatMap((item) => item.rows).find((item) => item.label === label);

test("同一天的多模型记录合并，模型占比和明细都使用这一天的数据", async () => {
  const { snapshot, requests } = await usage([
    row("2026-11-14", "old-model", 9000, 8000, 1000, 100, 50),
    row([2026, 11, 15], "model-a", 120, 70, 10, 30, 10),
    row("2026-11-15", "model-b", "80", "50", "10", "15", "5"),
    row("2026-11-15", "model-a", 20, 12, 3, 4, 1),
  ]);
  assert.match(section(snapshot, "日用量").title, /2026-11-15/);
  assert.equal(detailRow(snapshot, "当日 Token").value, "220");
  assert.equal(detailRow(snapshot, "输入").value, "132");
  assert.equal(detailRow(snapshot, "输出").value, "23");
  assert.equal(detailRow(snapshot, "缓存命中").value, "49");
  assert.equal(detailRow(snapshot, "缓存写入").value, "16");
  assert.equal(detailRow(snapshot, "近 30 天合计").value, "9,220");
  assert.deepEqual(section(snapshot, "按模型").rows, [
    { label: "model-a", value: "140", secondaryValue: "63.6%" },
    { label: "model-b", value: "80", secondaryValue: "36.4%" },
  ]);
  assert.deepEqual(section(snapshot, "按模型名称").chart, {
    kind: "bars", title: "模型 Token · 2026-11-15", unit: "tokens",
    points: [{ label: "model-a", value: 140 }, { label: "model-b", value: 80 }],
  });
  assert.equal(snapshot.identity.accountID, "test-user");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, { dtStart: "2026-10-18", dtEnd: "2026-11-16" });
  const url = new URL(requests[0].url);
  const expected = createHmac("sha256", settings.JOYCODE_SIGN_KEY)
    .update(`joycode_ide&tokenUsage&${url.searchParams.get("t")}`).digest("hex");
  assert.equal(url.searchParams.get("sign"), expected);
});

test("今日未返回记录时显示待出账，历史按连续自然日排列", async () => {
  const { snapshot } = await usage([row("2026-11-13", "model-a", 100), row("2026-11-15", "model-a", 200)]);
  assert.equal(detailRow(snapshot, "今日").value, "待出账");
  assert.match(detailRow(snapshot, "今日").secondaryValue, /2026-11-16.*T\+1/);
  const history = section(snapshot, "最近");
  assert.deepEqual(history.rows.map((item) => item.label), [
    "2026-11-15", "2026-11-14", "2026-11-13", "2026-11-12", "2026-11-11", "2026-11-10", "2026-11-09",
  ]);
  assert.equal(history.rows[0].value, "200");
  assert.equal(history.rows[1].value, "无记录");
  const points = section(snapshot, "日用量").chart.points;
  assert.equal(points.length, 29);
  assert.deepEqual(points.at(-2), { label: "2026-11-14（无记录）", value: 0 });
  assert.deepEqual(points.at(-1), { label: "2026-11-15", value: 200 });
  assert.equal(points.some((point) => point.label === "2026-11-16"), false);
});

test("今日已有数据时按实际数值展示，零用量记录也算已返回", async () => {
  const { snapshot } = await usage([row("2026-11-15", "model-a", 100), row("2026-11-16", "model-a", 0)]);
  assert.match(section(snapshot, "日用量").title, /2026-11-16/);
  assert.equal(detailRow(snapshot, "当日 Token").value, "0");
  assert.equal(detailRow(snapshot, "今日")?.value === "待出账", false);
  assert.deepEqual(section(snapshot, "日用量").chart.points.at(-1), { label: "2026-11-16", value: 0 });
});

test("总 Token 使用接口报告值，不重复累加输入、输出和缓存分类", async () => {
  const { snapshot } = await usage([row("2026-11-15", "model-a", 200, 170, 30, 100, 20)]);
  assert.equal(detailRow(snapshot, "当日 Token").value, "200");
  assert.equal(detailRow(snapshot, "近 30 天合计").value, "200");
  assert.equal(section(snapshot, "日用量").chart.points.at(-1).value, 200);
  assert.equal(section(snapshot, "按模型").rows[0].secondaryValue, "100.0%");
});

test("UTC+8 的午夜和跨月日期不受宿主时区影响", async () => {
  const before = await usage([], { days: "2", now: "2026-10-31T15:59:59Z" });
  const after = await usage([], { days: "2", now: "2026-10-31T16:00:00Z" });
  assert.deepEqual(before.requests[0].body, { dtStart: "2026-10-01", dtEnd: "2026-10-31" });
  assert.deepEqual(after.requests[0].body, { dtStart: "2026-10-31", dtEnd: "2026-11-01" });
  const leap = await usage([row([2024, 2, 29], "model-a", 10)], { days: "2", now: "2024-03-01T00:00:00Z" });
  assert.deepEqual(leap.requests[0].body, { dtStart: "2024-02-29", dtEnd: "2024-03-01" });
  assert.equal(detailRow(leap.snapshot, "当日 Token").value, "10");
});

test("忽略无效日期和查询范围外的记录，不污染日用量和区间总量", async () => {
  const { snapshot } = await usage([
    row("2026-11-15", "model-a", 10),
    row("2026-11-31", "bad-model", 1000),
    row([2026, 2, 30], "bad-model", 1000),
    row([2026, 13, 1], "bad-model", 1000),
    row("2026-10-17", "old-model", 1000),
    row("2026-11-17", "future-model", 1000),
  ]);
  assert.equal(detailRow(snapshot, "近 30 天合计").value, "10");
  assert.equal(detailRow(snapshot, "当日 Token").value, "10");
});

test("空记录、一天窗口和 90 天窗口都符合宿主的展示限制", async () => {
  for (const days of ["1", "30", "90", "999", "0", "bad"]) {
    const { snapshot, requests } = await usage([], { days });
    assert.equal(detailRow(snapshot, "今日").value, "待出账");
    assert.ok(snapshot.details.length <= 8);
    for (const item of snapshot.details) {
      assert.ok(item.rows.length <= 24);
      if (item.chart) assert.ok(item.chart.points.length <= 120);
      for (const entry of item.rows) {
        for (const text of Object.values(entry)) { if (typeof text === "string") assert.ok(text.length <= 120); }
      }
    }
    const boundedDays = days === "999" ? 90 : days === "0" ? 1 : days === "bad" ? 30 : Number(days);
    assert.equal(detailRow(snapshot, `近 ${boundedDays} 天合计`).value, "0");
    if (boundedDays === 1) assert.equal(section(snapshot, "最近"), undefined);
    if (boundedDays === 90) assert.equal(requests[0].body.dtStart, "2026-08-19");
  }
});

test("多模型的最长历史仍满足宿主限制，柱状图保留完整窗口", async () => {
  const data = Array.from({ length: 90 }, (_, index) =>
    row(new Date(Date.UTC(2026, 7, 19 + index)).toISOString().slice(0, 10), "model-a", index));
  data.push(...Array.from({ length: 15 }, (_, index) => row("2026-11-16", `model-${index}`, 10)));
  const { snapshot } = await usage(data, { days: "90" });
  assert.equal(section(snapshot, "日用量").chart.points.length, 90);
  assert.equal(section(snapshot, "最近").rows.length, 7);
  assert.equal(section(snapshot, "按模型").rows.length, 12);
  assert.equal(section(snapshot, "按模型名称").chart.points.length, 12);
  assert.ok(snapshot.details.every((item) => item.rows.length <= 24));
  assert.equal(detailRow(snapshot, "近 90 天合计").value, "4,155");
});

test("保留凭据缺失、鉴权失效、限流和异常响应的失败分类", async () => {
  const cases = [
    [{ settings: { JOYCODE_PT_KEY: null } }, "missingCredential"],
    [{ settings: { JOYCODE_SIGN_KEY: null } }, "missingCredential"],
    [{ status: 401 }, "authenticationExpired"],
    [{ status: 403 }, "authenticationExpired"],
    [{ status: 429 }, "rateLimited"],
    [{ status: 503 }, "providerUnavailable"],
    [{ body: { code: 401 } }, "authenticationExpired"],
    [{ body: { code: 0, data: {} } }, "parseFailure"],
  ];
  for (const [options, kind] of cases) await assert.rejects(usage([], options), (error) => error.kind === kind);
});

test("每人自然月额度为十亿，历史天数缩短也查询月初且不混入图表合计", async () => {
  const { snapshot, requests } = await usage([
    row("2026-10-31", "old-month", 900_000_000),
    row("2026-11-01", "model-a", 300_000_000),
    row("2026-11-15", "model-b", 100_000_000),
  ], { days: "2" });
  assert.deepEqual(requests[0].body, { dtStart: "2026-11-01", dtEnd: "2026-11-16" });
  assert.equal(detailRow(snapshot, "每人每月额度").value, "10 亿 Token");
  assert.equal(detailRow(snapshot, "本月已出账").value, "400,000,000 / 1,000,000,000");
  assert.equal(detailRow(snapshot, "本月已出账").progress, 0.4);
  assert.equal(detailRow(snapshot, "按已出账计算剩余").value, "600,000,000 Token");
  assert.match(detailRow(snapshot, "按已出账计算剩余").secondaryValue, /T\+1/);
  assert.equal(detailRow(snapshot, "近 2 天合计").value, "100,000,000");
  assert.equal(detailRow(snapshot, "下次重置").value, "2026-12-01 00:00 · UTC+8");
});

test("月额度保留超出数值，进度只绘制到满额且空记录不显示实测进度", async () => {
  for (const total of [1_000_000_000, 1_200_000_000]) {
    const { snapshot } = await usage([row("2026-11-15", "model-a", total)]);
    assert.equal(detailRow(snapshot, "本月已出账").progress, 1);
    assert.equal(detailRow(snapshot, "本月已出账").severity, "critical");
    const remaining = detailRow(snapshot, total > 1_000_000_000 ? "已超出额度" : "按已出账计算剩余");
    assert.equal(remaining.value, `${Math.abs(1_000_000_000 - total).toLocaleString("en-US")} Token`);
  }
  const { snapshot } = await usage([]);
  assert.equal(detailRow(snapshot, "本月已出账").progress, undefined);
  assert.equal(detailRow(snapshot, "本月已出账").secondaryValue, "本月暂无记录");
});

test("月额度按 UTC+8 跨年重置，闰年二月按自然月统计", async () => {
  const yearEnd = await usage([row("2026-12-31", "model-a", 700)], { now: "2026-12-31T15:59:59Z" });
  const newYear = await usage([row("2026-12-31", "model-a", 700)], { now: "2026-12-31T16:00:00Z" });
  assert.equal(detailRow(yearEnd.snapshot, "下次重置").value, "2027-01-01 00:00 · UTC+8");
  assert.equal(detailRow(newYear.snapshot, "本月已出账").value, "0 / 1,000,000,000");
  assert.equal(detailRow(newYear.snapshot, "下次重置").value, "2027-02-01 00:00 · UTC+8");
  const leap = await usage([], { now: "2024-02-29T00:00:00Z" });
  assert.equal(detailRow(leap.snapshot, "下次重置").value, "2024-03-01 00:00 · UTC+8");
});

test("新版宿主的每个日期携带当天明细，模型合并后不串用其他日期的数据", async () => {
  const { snapshot } = await usage([
    row("2026-11-13", "fictional-model-a", 100, 70, 10, 20),
    row("2026-11-15", "fictional-model-b", 200, 100, 20, 80),
    row("2026-11-15", "fictional-model-b", 30, 20, 10),
    row("2026-11-15", "fictional-model-c", 70, 50, 20),
  ], { env: { supportsChartPointDetails: true } });
  const points = section(snapshot, "日用量").chart.points;
  const old = points.find((point) => point.label === "2026-11-13").detail;
  const current = points.at(-1).detail;
  assert.equal(old.title, "2026-11-13 · UTC+8");
  assert.equal(old.rows.find((r) => r.label === "当日 Token").value, "100");
  assert.deepEqual(old.chart.points, [{ label: "fictional-model-a", value: 100 }]);
  assert.equal(current.title, "2026-11-15 · UTC+8");
  assert.equal(current.rows.find((r) => r.label === "当日 Token").value, "300");
  assert.equal(current.rows.find((r) => r.label === "输入").value, "170");
  assert.equal(current.rows.find((r) => r.label === "fictional-model-b").value, "230 Token");
  assert.deepEqual(current.chart.points, [
    { label: "fictional-model-b", value: 230 }, { label: "fictional-model-c", value: 70 },
  ]);
  assert.equal(current.rows.find((r) => r.label === "分时用量").value, "接口未提供分时数据");
  assert.equal(section(snapshot, "按模型"), undefined);
  assert.equal(section(snapshot, "最近"), undefined);
});

test("悬停空日期和实测零用量给出不同明细，旧宿主不收到新字段", async () => {
  const data = [row("2026-11-15", "fictional-model-a", 0)];
  const modern = await usage(data, { days: "3", env: { supportsChartPointDetails: true } });
  const points = section(modern.snapshot, "日用量").chart.points;
  assert.equal(points[0].detail.rows[0].value, "无记录");
  assert.equal(points[0].detail.chart, undefined);
  assert.equal(points[1].detail.rows[0].value, "0");
  assert.deepEqual(points[1].detail.chart.points, [{ label: "fictional-model-a", value: 0 }]);
  const legacy = await usage(data);
  assert.ok(section(legacy.snapshot, "日用量").chart.points.every((point) => point.detail === undefined));
});

test("每天超过十二个模型时保留总量和其他模型合计，侧栏符合宿主数量限制", async () => {
  const data = Array.from({ length: 15 }, (_, index) => row("2026-11-15", `fictional-model-${index}`, 10));
  const { snapshot } = await usage(data, { env: { supportsChartPointDetails: true } });
  const detail = section(snapshot, "日用量").chart.points.at(-1).detail;
  assert.equal(detail.chart.points.length, 12);
  assert.equal(detail.rows.find((r) => r.label === "当日 Token").value, "150");
  assert.deepEqual(detail.rows.at(-1), { label: "其他模型", value: "3 个", secondaryValue: "合计 30 Token" });
  assert.ok(detail.rows.length <= 24);
  assert.ok(detail.chart.points.every((point) => point.detail === undefined));
});
