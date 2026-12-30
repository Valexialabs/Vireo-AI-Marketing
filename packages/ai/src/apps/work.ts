// Your numbers and your work: the dashboard and the marketing agent.
import { dailyMetrics } from "../agents/tools.ts";
import { runAgent } from "../agents/runner.ts";
import type { AppDef, Block, Row } from "./types.ts";
import { arr, column, count, fail, groupBy, money, obj, percent, round, str, sum, toNumber } from "./kit.ts";

const NOTES = obj({ summary: str("Two or three plain sentences: what changed and what to look at first."), notes: arr(obj({ title: str(), text: str() })) });
interface Said { summary: string; notes: { title: string; text: string }[] }
/** The second half of the period against the first half. */
const change = (list: number[]): number | null => {
  const half = Math.floor(list.length / 2);
  const [a, b] = [sum(list.slice(0, half)), sum(list.slice(-half))];
  return half && a ? (b - a) / a : null;
};
const versus = (v: number | null): string => (v === null ? "" : `${v >= 0 ? "+" : ""}${percent(v)} against the earlier half`);

const dashboard: AppDef = {
  id: "analytics-dashboard", name: "Analytics Dashboard", tagline: "Build my marketing dashboard", icon: "chart", categories: ["Analytics"], agent: "Marketing Analyst", button: "Build my dashboard", needs: "analytics", repeat: true,
  description: "Builds a dashboard from the data in Vireo or from any table you upload, and tells you in plain words what changed. Set it to repeat and it is ready every morning.",
  inputs: [
    { key: "table", label: "Your data", kind: "csv", hint: "Leave empty to use the visitors, signups and sales in Vireo. A table needs a date column to show a trend.", sample: "Date,Channel,Sessions,Signups,Revenue\n2026-12-01,Search,420,18,1200\n2026-12-01,Ads,310,9,640\n2026-12-02,Search,450,21,1460\n2026-12-02,Ads,290,6,410\n2026-12-03,Search,470,24,1580\n2026-12-03,Ads,330,7,520\n2026-12-04,Search,510,27,1890\n2026-12-04,Ads,350,8,560" },
    { key: "days", label: "Days (Vireo data)", kind: "select", options: [{ value: "30", label: "Last 30 days" }, { value: "14", label: "Last 14 days" }, { value: "90", label: "Last 90 days" }] },
    { key: "question", label: "What do you want to know?", kind: "text", placeholder: "Which channel is growing?", sample: "Which channel brings the most revenue?" },
  ],
  async run(c) {
    const rows = c.csv("table");
    const blocks: Block[] = [];
    let facts: unknown;
    let rules: () => Said;
    let metric: { label: string; value: number };
    if (!rows.length) {
      c.step("Reading your workspace data");
      const { series, anomalies } = dailyMetrics(Number(c.text("days")) || 30);
      if (!series.length) throw fail("Vireo has no visitor data for this period yet. Upload a table instead.");
      const get = (k: "visitors" | "signups" | "purchasers" | "revenue") => series.map((d) => d[k]);
      const kpis = ([["Visitors", "visitors"], ["Signups", "signups"], ["Buyers", "purchasers"], ["Revenue", "revenue"]] as const).map(([label, k]) => ({ label, k, total: sum(get(k)), move: change(get(k)) }));
      blocks.push({ id: "kpi", type: "stats", items: kpis.map((k) => ({ label: k.label, value: k.k === "revenue" ? money(k.total) : count(k.total), sub: versus(k.move) })) },
        { id: "people", type: "line", title: "Visitors and signups per day", series: [{ key: "visitors", label: "Visitors" }, { key: "signups", label: "Signups" }], data: series.map((d) => ({ x: d.date, visitors: d.visitors, signups: d.signups })) },
        { id: "revenue", type: "line", title: "Revenue per day", money: true, series: [{ key: "revenue", label: "Revenue" }], data: series.map((d) => ({ x: d.date, revenue: d.revenue })) });
      facts = { kpis, series, unusual: anomalies };
      const big = [...kpis].filter((k) => k.move !== null).sort((a, b) => Math.abs(b.move!) - Math.abs(a.move!))[0];
      rules = () => ({ summary: big ? `The biggest change is in ${big.label.toLowerCase()}: ${versus(big.move)}. Visitors are counted per day, so someone who comes back is counted again.` : "There is not enough data yet to compare two periods.", notes: anomalies.length ? [{ title: "Unusual days", text: `${anomalies.length} value${anomalies.length === 1 ? " was" : "s were"} far from normal on the last day. Open Analytics to see more.` }] : [] });
      metric = { label: "Revenue", value: round(kpis[3]!.total) };
    } else {
      c.step("Reading your table");
      const heads = Object.keys(rows[0]!);
      const date = column(rows, /^(date|day|week|month)$/i, /date|day|month/i);
      const numeric = heads.filter((h) => h !== date && rows.filter((r) => toNumber(r[h]) !== null && /^[^a-z]*$/i.test(String(r[h]))).length >= rows.length * 0.6 && !/^(id|year|zip|phone)$|\bid$/i.test(h)).slice(0, 8);
      if (!numeric.length) throw fail("No column with numbers was found in this table");
      const rate = (h: string): boolean => /rate|%|ctr|cpc|cpa|average|avg|position/i.test(h);
      const total = (list: Row[], h: string): number => { const v = list.map((r) => toNumber(r[h])).filter((x): x is number => x !== null); return v.length ? (rate(h) ? sum(v) / v.length : sum(v)) : 0; };
      const cash = (h: string): boolean => /revenue|cost|spend|sales|value|amount|price/i.test(h);
      const text = heads.find((h) => h !== date && !numeric.includes(h) && new Set(rows.map((r) => r[h])).size > 1 && new Set(rows.map((r) => r[h])).size <= Math.max(20, rows.length / 2)) ?? null;
      const days = date ? [...groupBy(rows, (r) => String(r[date] ?? ""))].map(([x, list]) => ({ x, at: Date.parse(x), list })).filter((d) => !Number.isNaN(d.at)).sort((a, b) => a.at - b.at) : [];
      const kpis = numeric.map((h) => ({ label: h, total: round(total(rows, h)), move: rate(h) ? null : change(days.map((d) => total(d.list, h))) }));
      blocks.push({ id: "kpi", type: "stats", items: kpis.slice(0, 6).map((k) => ({ label: rate(k.label) ? `${k.label} (average)` : k.label, value: money(k.total), sub: versus(k.move) })) });
      if (days.length > 1) numeric.slice(0, 4).forEach((h, i) => blocks.push({ id: `line${i}`, type: "line", title: h, money: cash(h), series: [{ key: "v", label: h }], data: days.map((d) => ({ x: d.x, v: round(total(d.list, h)) })) }));
      const main = numeric.find(cash) ?? numeric[0]!;
      const groups = text ? [...groupBy(rows, (r) => String(r[text] || "Unknown"))].map(([label, list]) => ({ label, value: round(total(list, main)), all: Object.fromEntries(numeric.map((h) => [h, round(total(list, h))])) })).sort((a, b) => b.value - a.value) : [];
      if (text && groups.length) blocks.push({ id: "groups", type: "bars", title: `${main} by ${text}`, money: cash(main), items: groups.slice(0, 10).map(({ label, value }) => ({ label, value })) }, { id: "table", type: "table", title: `Every ${text.toLowerCase()}`, columns: [{ key: "label", label: text }, ...numeric.map((h) => ({ key: h, label: h, kind: "number" as const }))], rows: groups.slice(0, 200).map((g) => ({ label: g.label, ...g.all })) });
      facts = { kpis, groups: groups.slice(0, 20), days: days.slice(-60).map((d) => ({ day: d.x, ...Object.fromEntries(numeric.map((h) => [h, round(total(d.list, h))])) })) };
      rules = () => ({ summary: `${count(rows.length)} rows${days.length ? ` over ${days.length} days` : ""}.${groups[0] ? ` ${groups[0].label} leads in ${main.toLowerCase()} with ${money(groups[0].value)}${!rate(main) && kpis.find((k) => k.label === main)!.total ? `, ${percent(groups[0].value / kpis.find((k) => k.label === main)!.total)} of the total` : ""}.` : ""}`, notes: [] });
      metric = { label: main, value: round(total(rows, main)) };
    }
    c.step("Writing the summary");
    const said = await c.write<Said>(`Marketing data, already calculated: ${JSON.stringify(facts).slice(0, 30_000)}\n${c.text("question") ? `Answer this question first: ${c.text("question")}` : ""}\nUse only these numbers. Don't claim a cause the data can't show. Give at most 4 notes.`, NOTES, rules);
    if (said.notes.length) blocks.splice(1, 0, { id: "notes", type: "notes", title: "What stands out", items: said.notes.slice(0, 6) });
    return { summary: said.summary, blocks, metric };
  },
};

const marketingAgent: AppDef = {
  id: "ai-marketing-agent", name: "Marketing Agent", tagline: "Get a marketing agent for my team", icon: "bot", categories: ["Analytics", "Product"], agent: "Copilot", button: "Ask the agent", needs: "agents", repeat: true,
  description: "Give your team one agent to ask. It looks at your experiments, flags, content and numbers and answers with what it found. Connect Slack below and the team can ask it there. It reads only; it never changes anything.",
  inputs: [{ key: "task", label: "What do you want to know?", kind: "area", required: true, sample: "What needs our attention this week?" }],
  async run(c) {
    c.step("The agent is looking at your workspace");
    const r = await runAgent("copilot", c.text("task"), { allowWrites: false, useAI: c.useAI, trigger: "manual" });
    if (r.source === "claude") c.usedClaude();
    else if (c.useAI && r.note) c.note(r.note);
    return {
      summary: r.report.summary,
      blocks: [
        { id: "findings", type: "notes", title: "What it found", items: r.report.findings.map((f) => ({ title: f.title, text: [f.detail, f.recommendation].filter(Boolean).join(" ") })) },
        ...(r.report.next_steps.length ? [{ id: "next", type: "actions" as const, title: "Next steps", items: r.report.next_steps.map((s, i) => ({ id: `n${i + 1}`, title: s, detail: "", tag: String(i + 1), tone: "info" as const, status: "open" as const })) }] : []),
      ],
    };
  },
};

export const WORK: AppDef[] = [dashboard, marketingAgent];
