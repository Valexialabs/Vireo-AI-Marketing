import { useState } from "react";
import { api } from "../api.ts";
import { useFetch, Icon, PageHead, Field, useToast } from "../ui.tsx";
import { useAuth } from "./AuthGate.tsx";
import McpCard from "./McpCard.tsx";

const ENDPOINTS = [
  ["POST", "/api/sdk/decide", "SDK key", "Variations, flag values and personalized content for one visitor. Logs impressions."],
  ["POST", "/api/sdk/track", "SDK key", "Record an event; conversions are attributed to running experiments automatically."],
  ["GET", "/api/content/delivery/:slug", "public", "Published content item as JSON (headless CMS delivery)."],
  ["GET", "/api/sdk/recommend", "SDK key", "Recommended products for a visitor or a product."],
  ["GET", "/api/sdk/proof", "SDK key", "How many people view or bought a product right now."],
  ["GET", "/api/sdk/llms.txt", "public", "The guide to your site for AI assistants."],
  ["POST", "/api/sdk/bot-visit", "SDK key", "Report a visit by an AI bot from your own server."],
  ["POST", "/api/mcp", "MCP key", "Lets AI apps such as Claude work with the workspace."],
  ["GET", "/api/experiments", "app", "List experiments with summary results."],
  ["GET", "/api/experiments/:id", "app", "Experiment with full statistical results and time series."],
  ["POST", "/api/experiments/:id/status", "app", "Start, pause or conclude (with winner)."],
  ["GET", "/api/flags", "app", "List feature flags with per-environment config."],
  ["POST", "/api/flags/:id/toggle", "app", "Flip a flag on/off in an environment (kill switch)."],
  ["GET", "/api/analytics?days=14", "app", "Traffic, funnel, breakdowns and top events."],
  ["POST", "/api/ai/ideas · /copy · /chat", "app", "Vireo Agent endpoints (Claude, with offline fallback)."],
  ["POST", "/api/agent-readiness", "app", "Audit a public URL for AI-agent readiness."],
];

function SampleSize() {
  // Inputs keep the raw text while typing (e.g. "0.0"); the API converts to numbers.
  const [s, setS] = useState<{ baselineRate: number | string; mde: number | string }>({ baselineRate: 0.05, mde: 0.1 });
  const [n, setN] = useState<number | null>(null);
  return (
    <div className="card">
      <h3>Sample size calculator</h3>
      <p className="small muted">Visitors needed per variation (95% confidence, 80% power).</p>
      <div className="grid g2">
        <Field label="Baseline conversion rate"><input className="input" type="number" step="0.01" value={s.baselineRate} onChange={(e) => setS({ ...s, baselineRate: e.target.value })} /></Field>
        <Field label="Minimum detectable lift (relative)"><input className="input" type="number" step="0.01" value={s.mde} onChange={(e) => setS({ ...s, mde: e.target.value })} /></Field>
      </div>
      <div className="row">
        <button className="btn btn-dark btn-sm" onClick={async () => setN((await api.post<{ perVariation: number }>("/tools/sample-size", s)).perVariation)}>Calculate</button>
        {n !== null && <b style={{ fontFamily: "var(--display)", fontSize: 22 }}>{n ? `${n.toLocaleString()} per variation` : "Invalid inputs"}</b>}
      </div>
    </div>
  );
}

export default function Developers() {
  const toast = useToast();
  const { data, setData } = useFetch<{ sdkKey: string }>("/settings/sdk-key");
  const { isAdmin } = useAuth();
  const origin = window.location.origin;
  const oneLine = `<script src="${origin}/sdk/vireo.js" data-key="${data?.sdkKey || "vk_..."}" data-anti-flicker></script>`;
  const snippet = `<script src="${origin}/sdk/vireo.js"></script>
<script>
  Vireo.init({
    sdkKey: "${data?.sdkKey || "vk_..."}",
    attributes: { device: "mobile", plan: "pro", country: "US" }
  }).then(function (vireo) {
    // Experiments
    var v = vireo.variation("homepage_hero");      // "control" | "bold_outcome" | ...
    var hero = vireo.payload("homepage_hero");      // { headline, cta }

    // Feature flags
    if (vireo.isEnabled("free_shipping_banner")) {
      showBanner(vireo.getVariable("free_shipping_banner", "message"));
    }

    // Personalization
    var content = vireo.content("homepage_personalization");

    // Conversions
    buyButton.onclick = function () { vireo.track("purchase", { value: 49 }); };
    vireo.setCart(42.5);                            // cart total, for the free delivery and rewards bars

    // Checkout: may this order be paid on delivery? "allow", "confirm" or "prepaid"
    vireo.checkCod({ total: 42.5, pincode: "110001", phone: "9876543210" }).then(function (a) {
      codOption.hidden = a.cod === "prepaid";
      // a.fee: price for cash. a.saving: discount for paying online. a.payNow: with "prepaid", this part now is enough
    });

    // When does it arrive? { from, to } or null
    vireo.deliveryDate("110001").then(function (d) { if (d) dateText.textContent = "Arrives by " + d.to; });

    // Left carts: what goes in, and who is ordering (only with their permission)
    addButton.onclick = function () { vireo.track("add_to_cart", { sku: "MUG-S4" }); };
    vireo.setContact({ name: "Asha", email: "asha@example.com", phone: "919876543210", consent: true });

    // "Add" in a pop-up with products
    document.addEventListener("vireo:add", function (e) { e.preventDefault(); cart.add(e.detail.sku); });
  });
</script>`;
  const curl = `curl -X POST ${origin}/api/sdk/decide \\
  -H "content-type: application/json" \\
  -H "x-vireo-key: ${data?.sdkKey || "vk_..."}" \\
  -d '{"userId":"user_123","attributes":{"plan":"enterprise"}}'`;
  return (
    <div className="page">
      <PageHead title="Developers" sub="One SDK for experiments, feature flags and personalized content.">
        <a className="btn btn-lime" href="/showcase" target="_blank" rel="noreferrer"><Icon name="ext" size={15} /> Open showcase store</a>
      </PageHead>
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr)", alignItems: "start" }}>
        <div className="card">
          <h3 className="mb8">Install with one line</h3>
          <p className="small muted">Put it in the head of every page. Page edits, on-site messages and AI actions then work without more code. Later scripts can use <code>await window.vireoReady</code>. Add <code>data-datalayer</code> to send the version each visitor sees to Google Analytics 4, through Google Tag Manager.</p>
          <pre className="code">{oneLine}</pre>
          <h3 className="mt24 mb8">Or start it yourself</h3>
          <pre className="code">{snippet}</pre>
          <h3 className="mt24 mb8">Or call the API from any server</h3>
          <pre className="code">{curl}</pre>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="card">
            <h3>SDK key</h3>
            <p className="small muted">Sent with every SDK request. Rotating it breaks existing installs until they're updated.</p>
            <div className="row"><code className="grow" style={{ background: "var(--mint-2)", padding: "8px 10px", borderRadius: 8, overflow: "hidden", textOverflow: "ellipsis" }}>{data?.sdkKey}</code></div>
            <div className="row wrap mt8">
              <button className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard?.writeText(data?.sdkKey ?? ""); toast("Copied"); }}>Copy</button>
              <button className="needs-edit btn btn-danger btn-sm" onClick={async () => { if (confirm("Rotate the SDK key? The showcase store fetches the new key automatically.")) { setData(await api.post<{ sdkKey: string }>("/settings/sdk-key/rotate")); toast("Key rotated"); } }}>Rotate</button>
            </div>
          </div>
          <div className="card">
            <h3>How bucketing works</h3>
            <p className="small muted" style={{ marginBottom: 0 }}>Each visitor ID is hashed (MurmurHash3) with the experiment key into 10,000 buckets. The same visitor always gets the same variation, on any server, with no assignment database. Traffic allocation and weights map onto bucket ranges.</p>
          </div>
          <SampleSize />
        </div>
      </div>
      {isAdmin && <McpCard />}
      <div className="card mt16" style={{ padding: 0 }}>
        <div style={{ padding: "18px 20px 6px" }}><h3>REST API reference</h3></div>
        <table className="table">
          <thead><tr><th style={{ paddingLeft: 20 }}>Method</th><th>Endpoint</th><th>Auth</th><th>Description</th></tr></thead>
          <tbody>
            {ENDPOINTS.map(([m, p, a, d]) => (
              <tr key={p}><td style={{ paddingLeft: 20 }}><span className="badge plain">{m}</span></td><td className="mono">{p}</td><td className="small">{a}</td><td className="small">{d}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
