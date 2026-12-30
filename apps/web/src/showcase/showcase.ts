// Showcase store logic (kept out of the HTML so the Content-Security-Policy can
// forbid inline scripts). It talks to Vireo through the real browser SDK, which
// showcase.html loads first from /sdk/vireo.js and which sets window.Vireo.
/// <reference path="../../../../packages/sdk/dist/vireo.d.ts" />

interface Product {
  sku?: string;
  name: string;
  price: number;
  color: string;
  category: string;
  material: string;
  text: string;
  image?: string | null;
  soldOut?: boolean;
}
/** A product as GET /api/sdk/catalog returns it. */
interface CatalogProduct {
  sku: string;
  name: string;
  price: number;
  category: string;
  description: string;
  image: string | null;
  inStock: boolean;
}

// Shown until Commerce answers, or when it has no products. Invented products, nothing is sold.
let PRODUCTS: Product[] = [
  { name: "Linen throw", price: 89, color: "#d9c9a8", category: "Living", material: "Stonewashed linen", text: "A light, breathable throw that softens with every wash." },
  { name: "Stoneware mug set", price: 42, color: "#b8c4b0", category: "Kitchen", material: "Glazed stoneware, set of 4", text: "Heavy, hand-glazed mugs that keep coffee warm for longer." },
  { name: "Oak serving board", price: 65, color: "#c9a27a", category: "Kitchen", material: "Solid oak, oiled", text: "One long board for bread, cheese and everything in between." },
  { name: "Ceramic bud vase", price: 34, color: "#c7b8c9", category: "Decor", material: "Matte ceramic", text: "Small enough for a windowsill, made for a single stem." },
  { name: "Wool blanket", price: 120, color: "#a9b7c6", category: "Bedroom", material: "Lambswool", text: "A warm, woven blanket for the end of the bed." },
  { name: "Brass candle holder", price: 38, color: "#d8c27a", category: "Decor", material: "Solid brass", text: "A simple holder that gains a soft patina over time." },
  { name: "Linen cushion cover", price: 29, color: "#e1d5bd", category: "Living", material: "Linen, zip closure", text: "Relaxed texture that pairs with the linen throw." },
  { name: "Linen tea towels", price: 24, color: "#cfd8c4", category: "Kitchen", material: "Linen, set of 2", text: "Absorbent, quick-drying towels with a hanging loop." },
  { name: "Percale duvet set", price: 149, color: "#d3dae3", category: "Bedroom", material: "Organic cotton percale", text: "Crisp and cool, for people who sleep warm." },
  { name: "Knitted pouf", price: 98, color: "#cdbfa9", category: "Living", material: "Chunky cotton knit", text: "Extra seating or a footrest that moves where you need it." },
  { name: "Linen pillowcases", price: 39, color: "#c9d3dd", category: "Bedroom", material: "Linen, pair", text: "Naturally temperature-regulating, softer with time." },
  { name: "Hand-poured candle", price: 26, color: "#e6d8a8", category: "Decor", material: "Soy wax, 40-hour burn", text: "A calm, woody scent in a reusable glass jar." },
];

interface Profile {
  device: string;
  plan: string;
  country: string;
  source: string;
  returning: string;
}
interface SentEvent {
  time: string;
  name: string;
  value?: number;
  credited: string;
}

let vireo: VireoClient | null = null;
/** Product codes Vireo picked for this visitor, best first. */
let picks: string[] = [];
let filter = "All";
let sort = "featured";
const cart: number[] = [];
const sent: SentEvent[] = [];

/** An element of showcase.html; the page is static, so a missing id is a bug. */
function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from showcase.html`);
  return el as T;
}
const select = (id: string) => $<HTMLSelectElement>(id);
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const money = (n: number): string => `$${n.toLocaleString()}`;
/** Escape text before it goes into innerHTML (server content included). */
const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const row = (k: string, v: string): string => `<div><span>${k}</span><span>${v}</span></div>`;

function log(msg: string): void {
  $("log").textContent = `${new Date().toLocaleTimeString()}  ${msg}\n${$("log").textContent}`;
}

function profile(): Profile {
  const saved = JSON.parse(localStorage.getItem("showcase_profile") || "{}") as Partial<Profile>;
  return {
    device: saved.device || "desktop",
    plan: saved.plan || "free",
    country: saved.country || "US",
    source: "direct",
    returning: localStorage.getItem("vireo_uid") ? "true" : "false",
  };
}

/** Vireo's picks for this visitor, when the feature flag is on for them. */
const recommended = (client: VireoClient): number[] => (client.isEnabled("ai_recommendations") ? picks.map((sku) => PRODUCTS.findIndex((p) => p.sku === sku)).filter((i) => i >= 0) : []);
async function loadPicks(client: VireoClient): Promise<void> {
  const limit = Number(client.getVariable("ai_recommendations", "max_items") ?? 4);
  picks = client.isEnabled("ai_recommendations") ? (await client.recommend("for_you", { limit })).map((p) => p.sku) : [];
}

function renderProducts(): void {
  const recs = vireo ? recommended(vireo) : [];
  let list = PRODUCTS.map((p, i) => ({ p, i })).filter(({ p }) => filter === "All" || p.category === filter);
  if (sort === "low") list = [...list].sort((a, b) => a.p.price - b.p.price);
  if (sort === "high") list = [...list].sort((a, b) => b.p.price - a.p.price);
  $("products").innerHTML = list
    .map(
      ({ p, i }) =>
        `<div class="card product"><div class="img" data-view="${i}" style="background:${p.image ? `center/cover url(${esc(p.image)})` : p.color}">${recs.includes(i) ? '<span class="badge">Recommended</span>' : ""}</div>` +
        `<span class="tag">${p.category}</span>` +
        `<div class="meta"><h3 style="margin:10px 0 0;font-size:17px">${esc(p.name)}</h3><span class="price">${money(p.price)}</span></div>` +
        `<p>${esc(p.text)}</p><div class="material">${esc(p.material)}</div>` +
        (p.soldOut ? `<button class="btn secondary small" disabled>Sold out</button></div>` : `<button class="btn secondary small" data-cart="${i}">Add to cart</button> <button class="btn small" data-buy="${i}">Buy</button></div>`),
    )
    .join("");
  document.querySelectorAll<HTMLButtonElement>("#tabs .tab").forEach((t) => t.classList.toggle("on", t.dataset.filter === filter));
}

function renderCart(): void {
  $("cartPill").textContent = `Sample cart: ${cart.length}`;
  const total = cart.reduce((s, i) => s + PRODUCTS[i].price, 0);
  $("cartTotal").textContent = money(total);
  vireo?.setCart(total); // the free delivery bar follows the cart
  $("cartLines").innerHTML = cart.length
    ? cart.map((i) => `<li><span>${esc(PRODUCTS[i].name)}</span><span>${money(PRODUCTS[i].price)}</span></li>`).join("")
    : "<li><span>Your cart is empty.</span><span></span></li>";
}

function renderEvents(): void {
  $("cEvents").textContent = String(sent.length);
  $("cCart").textContent = String(sent.filter((e) => e.name === "add_to_cart").length);
  $("cBuys").textContent = String(sent.filter((e) => e.name === "purchase").length);
  $("cValue").textContent = money(sent.filter((e) => e.name === "purchase").reduce((s, e) => s + (e.value ?? 0), 0));
  $("events").innerHTML = sent.length
    ? sent
        .slice(0, 15)
        .map((e) => `<tr><td>${e.time}</td><td><code>${esc(e.name)}</code></td><td>${e.value ? money(e.value) : "–"}</td><td>${esc(e.credited) || "–"}</td></tr>`)
        .join("")
    : '<tr><td colspan="4" style="color:var(--muted)">No events yet. Click a button above.</td></tr>';
}

function renderDecisions(client: VireoClient): void {
  const { decision, opts } = client;
  const attrs = opts.attributes ?? {};
  $("decVisitor").innerHTML =
    row("Visitor ID", `<code>${esc(opts.userId.slice(0, 14))}…</code>`) +
    Object.entries(attrs).map(([k, v]) => row(esc(k), `<code>${esc(v)}</code>`)).join("") +
    row("Environment", `<code>${esc(decision.env)}</code>`);

  const exps = Object.entries(decision.experiments);
  $("decExps").innerHTML = exps.length
    ? exps.map(([k, e]) => row(`${esc(e.name || k)}<span class="reason">${esc(k)}</span>`, `<code>${esc(e.variation)}</code>`)).join("")
    : row("No running experiments for this profile", "");

  $("decFlags").innerHTML = Object.entries(decision.flags)
    .map(([k, f]) => row(`<code>${esc(k)}</code><span class="reason">${esc(f.reason)}</span>`, f.enabled ? '<span class="on-pill">ON</span>' : '<span class="off-pill">off</span>'))
    .join("");

  const pers = Object.entries(decision.personalization);
  $("decPers").innerHTML = pers.length
    ? pers.map(([k, p]) => row(`${esc(k)}<span class="reason">experience: ${esc(p.experience)}</span>`, esc(p.content?.title))).join("")
    : row("No campaign content for this profile", "");

  $("statFlags").textContent = String(Object.keys(decision.flags).length);
  $("statExps").textContent = String(exps.length);
}

function render(client: VireoClient): void {
  const hero = client.payload("homepage_hero");
  const v = client.variation("homepage_hero");
  $("headline").textContent = String(hero?.headline || "Everything you need, beautifully made");
  $("cta").textContent = String(hero?.cta || "Shop the collection");

  const shipOn = client.isEnabled("free_shipping_banner");
  $("strip").style.display = shipOn ? "block" : "none";
  $("strip").textContent = String(client.getVariable("free_shipping_banner", "message") ?? "");
  document.body.classList.toggle("dark", client.isEnabled("dark_mode"));

  const recs = recommended(client);
  $("rec").style.display = recs.length ? "block" : "none";
  $("recCount").textContent = recs.length ? `(${recs.length} items, set by the flag's max_items variable)` : "";
  $("recList").innerHTML = recs.map((i) => `<span>${esc(PRODUCTS[i].name)} · ${money(PRODUCTS[i].price)}</span>`).join("");

  const c = client.content("homepage_personalization");
  $("pers").style.display = c ? "block" : "none";
  if (c) {
    $("persHead").textContent = String(c.fields.headline ?? "");
    $("persBody").textContent = String(c.fields.body ?? "");
    const exp = client.decision.personalization.homepage_personalization?.experience;
    $("persWhy").textContent = `Personalized by Vireo · experience: ${exp ?? "default"}`;
  }

  renderProducts();
  renderDecisions(client);

  const { decision, opts } = client;
  const flags = Object.entries(decision.flags)
    .map(([k, f]) => `  ${k}: ${f.enabled ? "ON" : "off"} (${f.reason})`)
    .join("\n");
  const experience = c ? decision.personalization.homepage_personalization?.experience : "none";
  $("info").textContent =
    `Visitor: ${opts.userId.slice(0, 18)}…\nAttributes: ${JSON.stringify(opts.attributes)}` +
    `\n\nExperiment homepage_hero → ${v || "not in experiment"}\nPersonalization → ${experience}\nFlags:\n${flags}`;
}

function track(client: VireoClient, name: string, value?: number, sku?: string): void {
  client
    .track(name, { value, sku })
    .then((r) => {
      const credited = r.attributed.map((a) => `${a.experiment}: ${a.variation}`).join(", ");
      sent.unshift({ time: new Date().toLocaleTimeString(), name, value, credited });
      renderEvents();
      log(`track(${name}${value ? `, $${value}` : ""})${credited ? ` → credited to ${credited}` : ""}`);
    })
    .catch((e: unknown) => log(`error: ${errText(e)}`));
}

/** Use the products, prices and stock from Commerce. Colours and materials are only known for the built-in ones. */
async function loadCatalog(sdkKey: string): Promise<void> {
  const r = await fetch("/api/sdk/catalog", { headers: { "x-vireo-key": sdkKey } });
  if (!r.ok) return;
  const list = (await r.json()) as CatalogProduct[];
  if (!list.length || cart.length) return; // the cart points at products by position
  const known = new Map(PRODUCTS.map((p) => [p.name, p]));
  PRODUCTS = list.map((p) => ({ sku: p.sku, name: p.name, price: p.price, category: p.category, text: p.description, image: p.image, soldOut: !p.inStock, color: known.get(p.name)?.color ?? "#d5e3cd", material: known.get(p.name)?.material ?? "" }));
}

function boot(): void {
  const p = profile();
  select("device").value = p.device;
  select("plan").value = p.plan;
  select("country").value = p.country;
  fetch("/api/sdk/key")
    .then((r) => r.json() as Promise<{ sdkKey: string }>)
    .then(async (k) => {
      await loadCatalog(k.sdkKey).catch(() => {}); // the built-in products still work
      return k;
    })
    .then((k) => window.Vireo.init({ sdkKey: k.sdkKey, attributes: { ...p } }))
    .then(async (client) => {
      vireo = client;
      client.setCart(cart.reduce((s, i) => s + PRODUCTS[i].price, 0));
      await loadPicks(client).catch(() => {}); // the store works without picks
      render(client);
      log("init + pageview");
    })
    .catch((e: unknown) => {
      $("info").textContent = `SDK error: ${errText(e)}`;
    });
}

document.addEventListener("click", (e) => {
  const seen = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-view]") : null;
  if (seen && vireo) {
    const p = PRODUCTS[Number(seen.dataset.view)];
    const client = vireo;
    track(client, "product_view", undefined, p?.sku);
    setTimeout(() => void loadPicks(client).then(() => render(client), () => {}), 400); // picks follow what people look at
    return;
  }
  const t = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("button") : null;
  if (!t) return;

  // Page-only controls (work even before the SDK has loaded).
  if (t.dataset.filter || t.dataset.cat) {
    filter = t.dataset.filter || t.dataset.cat || "All";
    renderProducts();
    if (t.dataset.cat) $("shop").scrollIntoView();
    return;
  }
  if (t.id === "togglePanel") {
    $("panel").classList.toggle("min");
    t.textContent = $("panel").classList.contains("min") ? "+" : "–";
    return;
  }
  if (t.id === "clearCart") {
    cart.length = 0;
    renderCart();
    $("cartMsg").textContent = "";
    return;
  }

  if (!vireo) return;
  if (t.id === "cta") track(vireo, "cta_click");
  if (t.id === "signup") track(vireo, "signup");
  if (t.dataset.cart) {
    cart.push(Number(t.dataset.cart));
    renderCart();
    track(vireo, "add_to_cart", PRODUCTS[Number(t.dataset.cart)]?.price, PRODUCTS[Number(t.dataset.cart)]?.sku);
  }
  if (t.dataset.buy) track(vireo, "purchase", PRODUCTS[Number(t.dataset.buy)]?.price, PRODUCTS[Number(t.dataset.buy)]?.sku);
  if (t.id === "checkout") {
    const total = cart.reduce((s, i) => s + PRODUCTS[i].price, 0);
    if (!cart.length) {
      $("cartMsg").textContent = "Add a product first.";
      return;
    }
    track(vireo, "checkout_start", total);
    $("cartMsg").textContent = `checkout_start sent with ${money(total)}. This is a showcase: no order is placed and no payment is taken.`;
  }
  if (t.id === "apply") {
    localStorage.setItem("showcase_profile", JSON.stringify({ device: select("device").value, plan: select("plan").value, country: select("country").value }));
    boot();
  }
  if (t.id === "newUser") {
    window.Vireo.resetUser();
    boot();
  }
});

$("sort").addEventListener("change", () => {
  sort = select("sort").value;
  renderProducts();
});

renderProducts();
renderCart();
boot();

export {}; // a module, so its helpers stay out of the global scope
