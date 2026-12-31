/*! Vireo browser SDK v1.0
 * Usage:
 *   <script src="https://your-vireo-host/sdk/vireo.js"></script>
 *   const vireo = await Vireo.init({ sdkKey: "vk_...", attributes: { device: "mobile" } });
 *   vireo.variation("homepage_hero")   // -> "control" | "bold_outcome" | null
 *   vireo.isEnabled("free_shipping_banner")
 *   vireo.getVariable("free_shipping_banner", "threshold")
 *   vireo.content("homepage_personalization")
 *   vireo.track("purchase", { value: 49, sku: "MUG-S4" })
 *   vireo.recommend("for_you")
 *   vireo.setCart(42.5)   // the cart total, for the free delivery and rewards bars
 *   await vireo.checkCod({ total: 42.5, pincode: "110001", phone })   // may they pay on delivery?
 *   await vireo.deliveryDate("110001")   // { from: "2026-03-02", to: "2026-03-05" } or null
 *   vireo.setContact({ email, phone, consent: true })   // who is ordering, for left carts
 *   document.addEventListener("vireo:add", (e) => { e.preventDefault(); cart.add(e.detail.sku); })   // offers in a pop-up
 * Or without writing any code (page edits, messages and page views work by themselves):
 *   <script src="https://your-vireo-host/sdk/vireo.js" data-key="vk_..." data-anti-flicker></script>
 */
// This file is a classic script (no imports/exports): it compiles to one file
// that sets window.Vireo, so it can be dropped into any page with a <script> tag.

type VireoJson = string | number | boolean | null | VireoJson[] | { [key: string]: VireoJson };

interface VireoInitOptions {
  /** Public SDK key from Developers → SDK key. */
  sdkKey: string;
  /** Vireo server origin; defaults to the origin the script was loaded from. */
  host?: string;
  /** Stable id for the visitor; a random id is stored in localStorage when omitted. */
  userId?: string;
  /** Visitor attributes used for audience targeting. */
  attributes?: Record<string, VireoJson>;
  env?: "production" | "development";
  /** Send a pageview event on init (default true). */
  trackPageview?: boolean;
  /** Hide the page until the edits of a test are in place, for at most one second. */
  antiFlicker?: boolean;
  /** Show popups, bars and social proof made in Vireo (default true). */
  messages?: boolean;
  /** The product this page is about, for social proof. */
  sku?: string;
  /** Tell Google Analytics 4 (through window.dataLayer) which version this visitor sees. */
  dataLayer?: boolean;
}

interface VireoChange {
  selector: string;
  kind: "text" | "hide" | "color" | "background" | "image" | "link" | "card";
  value: string;
}
interface VireoMessage {
  kind: "popup" | "bar" | "social_proof";
  trigger: "load" | "delay" | "scroll" | "exit";
  settings: { headline: string; body: string; button: string; url: string; delay: number; every_days: number; position?: "middle" | "side"; widget?: "countdown" | "shipping" | "rewards" | "signup" | "spin" | "products"; steps?: { at: number; text: string }[]; ends_at?: string; goal?: number; currency?: string; ask?: "email" | "phone" | "both"; agree?: string; prizes?: { text: string }[]; pick?: "together" | "similar" | "for_you" | "popular"; count?: number; after_cart?: boolean };
  held: boolean;
}
interface VireoProduct {
  sku: string;
  name: string;
  description: string;
  category: string;
  price: number;
  inStock: boolean;
  image: string | null;
  /** The product's page, when its address is filled in under Product Feeds. */
  url?: string | null;
}
/** True counts from your own visitors; stock is null without a product. */
interface VireoProof {
  viewers: number;
  purchases: number;
  stock: number | null;
}

interface VireoDecision {
  userId: string;
  env: string;
  experiments: Record<string, { variation: string; name?: string; payload: Record<string, VireoJson>; changes?: VireoChange[]; page?: string; redirect?: string; rolled?: boolean }>;
  flags: Record<string, { enabled: boolean; variables: Record<string, VireoJson>; reason: string }>;
  personalization: Record<string, { experience: string; content: VireoContent | null }>;
  messages: Record<string, VireoMessage>;
}

interface VireoContent {
  id: number;
  type: string;
  title: string;
  slug: string;
  fields: Record<string, VireoJson>;
  version: number;
}

interface VireoConfig {
  sdkKey: string;
  host: string;
  userId: string;
  attributes: Record<string, VireoJson>;
  env: string;
}

interface VireoTrackResult {
  ok: boolean;
  /** Running experiments this event was credited to. */
  attributed: { experiment: string; variation: string }[];
}

interface VireoClient {
  /** The settings this client was created with (read-only). */
  readonly opts: VireoConfig;
  /** Everything decided for this visitor at init (read-only). */
  readonly decision: VireoDecision;
  variation(experimentKey: string): string | null;
  payload(experimentKey: string): Record<string, VireoJson> | null;
  isEnabled(flagKey: string): boolean;
  getVariable(flagKey: string, variableKey: string): VireoJson | undefined;
  content(campaignKey: string): VireoContent | null;
  track(eventName: string, options?: VireoTrackOptions): Promise<VireoTrackResult>;
  /** Products to show, best first. "together" and "similar" need a sku. */
  recommend(algorithm?: "popular" | "trending" | "together" | "similar" | "recent" | "for_you" | `collection:${number}`, options?: { sku?: string; limit?: number }): Promise<(VireoProduct & { why: string })[]>;
  socialProof(sku?: string): Promise<VireoProof>;
  /** Tell Vireo the cart total whenever it changes. The free delivery and rewards bars follow it. */
  setCart(total: number): void;
  /** May this order be paid on delivery? When Vireo can't be reached the answer is "allow", so checkout never stops. */
  checkCod(order: { total: number; pincode?: string; phone?: string; email?: string }): Promise<VireoCodAnswer>;
  /** When an order placed now arrives at this postcode, learned from past deliveries. Null: too few to say. */
  deliveryDate(pincode?: string): Promise<{ from: string; to: string } | null>;
  /** Who is ordering. With consent: true Vireo may remind them of a cart they leave behind. */
  setContact(contact: { name?: string; email?: string; phone?: string; consent?: boolean }): Promise<void>;
}

interface VireoCodAnswer {
  /** allow: offer it. confirm: offer it, and ask the customer before sending. prepaid: offer online payment only. */
  cod: "allow" | "confirm" | "prepaid";
  /** What to tell the customer when they have to pay online. */
  message: string;
  /** Your price for paying on delivery, to add to the total. */
  fee: number;
  /** What the customer saves by paying online now. */
  saving: number;
  /** With "prepaid": paying this much now is enough, the rest on delivery. 0: everything online. */
  payNow: number;
}

interface VireoTrackOptions {
  value?: number;
  /** The product this event is about. Send it with product_view, add_to_cart and purchase to feed recommendations. */
  sku?: string;
  /** Anything else worth keeping with this event. */
  properties?: Record<string, VireoJson>;
}

interface VireoStatic {
  init(opts: VireoInitOptions): Promise<VireoClient>;
  resetUser(): void;
}

interface Window {
  Vireo: VireoStatic;
  /** The client, when the script tag has a data-key. */
  vireoReady?: Promise<VireoClient>;
  dataLayer?: object[];
}

(function (global: Window & typeof globalThis) {
  "use strict";
  const STORAGE_KEY = "vireo_uid";

  function uuid(): string {
    if (global.crypto && typeof global.crypto.randomUUID === "function") return global.crypto.randomUUID();
    return "u_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function getUserId(explicit?: string): string {
    if (explicit) return String(explicit);
    try {
      let id = global.localStorage.getItem(STORAGE_KEY);
      if (!id) {
        id = uuid();
        global.localStorage.setItem(STORAGE_KEY, id);
      }
      return id;
    } catch {
      return uuid();
    }
  }

  function scriptOrigin(): string {
    const s = (document.currentScript || document.querySelector('script[src*="/sdk/vireo.js"]')) as HTMLScriptElement | null;
    try {
      return s ? new URL(s.src).origin : global.location.origin;
    } catch {
      return global.location.origin;
    }
  }
  const DEFAULT_HOST = typeof document !== "undefined" ? scriptOrigin() : "";
  const TAG = (typeof document !== "undefined" ? document.currentScript : null) as HTMLScriptElement | null;

  async function read<T>(cfg: VireoConfig, path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const q = new URLSearchParams();
    for (const k of Object.keys(query)) if (query[k] !== undefined) q.set(k, String(query[k]));
    const r = await fetch(`${cfg.host}/api/sdk/${path}?${q}`, { headers: { "x-vireo-key": cfg.sdkKey } });
    const data = (await r.json()) as T & { error?: string };
    if (!r.ok) throw new Error((data && data.error) || "Vireo request failed");
    return data;
  }

  // ---------------------------------------------------------------- page edits
  function find(selector: string): HTMLElement[] {
    try {
      return Array.from(document.querySelectorAll<HTMLElement>(selector));
    } catch {
      return []; // not a valid selector
    }
  }
  /** Make one edit. Returns a function that puts the element back. */
  function edit(el: HTMLElement, c: VireoChange): () => void {
    if (c.kind === "text") {
      const before = Array.from(el.childNodes);
      el.textContent = c.value;
      return () => el.replaceChildren(...before);
    }
    const attr = c.kind === "link" ? "href" : c.kind === "image" && el instanceof HTMLImageElement ? "src" : "style";
    const before = el.getAttribute(attr);
    const srcset = el.getAttribute("srcset");
    if (c.kind === "hide") el.style.setProperty("display", "none", "important");
    else if (c.kind === "color") el.style.setProperty("color", c.value, "important");
    else if (c.kind === "background") el.style.setProperty("background", c.value, "important");
    else if (attr === "style") el.style.setProperty("background-image", `url("${c.value.replace(/["\\\n]/g, encodeURIComponent)}")`, "important");
    else if (/^(https?:\/\/|\/(?!\/)|#)/i.test(c.value)) {
      if (attr === "src") el.removeAttribute("srcset");
      el.setAttribute(attr, c.value);
    }
    return () => {
      if (before === null) el.removeAttribute(attr);
      else el.setAttribute(attr, before);
      if (attr === "src" && srcset !== null) el.setAttribute("srcset", srcset);
    };
  }
  /** A card that slides in at the side. Its settings travel as JSON in the edit's value. */
  function slideIn(c: VireoChange): () => void {
    let s: Record<string, string>;
    try {
      s = JSON.parse(c.value) as Record<string, string>;
    } catch {
      return () => undefined;
    }
    const colour = (v: string, other: string) => (/^#[0-9a-f]{3,8}$/i.test(v || "") ? v : other);
    const left = s.side === "left";
    const ink = colour(s.color, "#12241c");
    const host = el("div", "all:initial;");
    const box = el("div", FONT + `position:fixed;z-index:2147483000;${left ? "left" : "right"}:16px;bottom:16px;width:min(320px,calc(100vw - 32px));background:${colour(s.background, "#ffffff")};color:${ink};border-radius:12px;padding:22px;box-shadow:0 12px 40px rgba(0,0,0,.25);text-align:center;transition:transform .45s ease;transform:translateX(${left ? "-" : ""}120%);`);
    box.setAttribute("role", "complementary");
    if (s.headline) box.append(el("b", "display:block;font-size:18px;line-height:1.3;margin:0 22px 8px;", s.headline));
    if (s.body) box.append(el("div", "margin-bottom:14px;font-size:14px;white-space:pre-line;", s.body));
    if (s.button) {
      const url = /^(https?:\/\/|\/(?!\/)|#)/i.test(s.url || "") ? s.url : "";
      const b = url ? el("a", BUTTON, s.button) : el("button", BUTTON, s.button);
      if (b instanceof HTMLAnchorElement) b.href = url;
      b.style.background = colour(s.button_color, "#145238");
      b.addEventListener("click", () => {
        if (current) void current.track("card_click", { properties: { card: s.headline || "" } }).catch(() => undefined);
        host.remove();
      });
      box.append(b);
    }
    const x = el("button", "position:absolute;top:6px;right:8px;width:32px;height:32px;border:0;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer;", "\u00d7");
    x.setAttribute("aria-label", "Close");
    x.addEventListener("click", () => host.remove());
    box.append(x);
    host.attachShadow({ mode: "open" }).append(box);
    const page = document.documentElement;
    const at = Math.min(100, Math.max(0, Number(s.after) || 0)) / 100;
    const show = () => {
      if (!EDITING && at && (page.scrollTop + page.clientHeight) / page.scrollHeight < at) return;
      global.removeEventListener("scroll", show);
      (document.body || page).append(host);
      void box.offsetWidth; // start outside, then move in
      box.style.transform = "none";
    };
    ready(() => {
      global.addEventListener("scroll", show, { passive: true });
      show();
    });
    return () => {
      global.removeEventListener("scroll", show);
      host.remove();
    };
  }
  /** Apply edits now, and to elements that appear later (many sites draw the page with scripts). */
  function applyChanges(all: VireoChange[]): () => void {
    if (!all.length) return () => undefined;
    const changes = all.filter((c) => c.kind !== "card");
    const cards = all.filter((c) => c.kind === "card").map(slideIn);
    let repeats = 0;
    const done = new Map<VireoChange, Set<HTMLElement>>();
    const undo: (() => void)[] = [];
    const run = () => {
      for (const c of changes) {
        const seen = done.get(c) || new Set<HTMLElement>();
        done.set(c, seen);
        for (const el of find(c.selector)) {
          // Put a text back when the site's own script wrote over it, but don't fight a script that never stops.
          if (seen.has(el) && (c.kind !== "text" || el.textContent === c.value || repeats++ > 50)) continue;
          seen.add(el);
          undo.push(edit(el, c));
        }
      }
    };
    run();
    const watch = new MutationObserver(run);
    watch.observe(document.documentElement, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      undo.reverse().forEach((f) => f());
      cards.forEach((f) => f());
    };
  }

  // ---------------------------------------------------------------- messages
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.style.cssText = css;
    if (text) node.textContent = text;
    return node;
  }
  const FONT = "font-family:system-ui,-apple-system,'Segoe UI',sans-serif;line-height:1.5;color:#12241c;box-sizing:border-box;";
  const BUTTON = "display:inline-block;border:0;border-radius:8px;padding:11px 18px;background:#145238;color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none;cursor:pointer;";

  const CART = "vireo_cart";
  /** The cart total the website told us about, kept for this visit. */
  function cartTotal(): number | null {
    try {
      const v = global.sessionStorage.getItem(CART);
      return v === null ? null : Number(v);
    } catch {
      return memoryCart;
    }
  }
  let memoryCart: number | null = null;
  const cartWatchers = new Set<() => void>();
  function setCart(total: number): void {
    if (!isFinite(total) || total < 0) return;
    memoryCart = total;
    try {
      global.sessionStorage.setItem(CART, String(total));
    } catch {
      /* no storage: only this page */
    }
    cartWatchers.forEach((f) => f());
  }
  const two = (n: number) => (n < 10 ? "0" : "") + n;
  /** Keep a bar's text up to date. Returns a function that stops it. */
  function runWidget(m: VireoMessage, text: HTMLElement, box: HTMLElement, close: () => void): () => void {
    const s = m.settings;
    if (s.widget === "countdown") {
      const clock = el("span", "font-variant-numeric:tabular-nums;white-space:nowrap;");
      const [before, after] = s.headline.split("{time}");
      text.replaceChildren(before + (after === undefined ? " " : ""), clock, after || "");
      const tick = () => {
        const left = Math.floor((Date.parse(s.ends_at || "") - Date.now()) / 1000);
        if (!(left > 0)) return close(); // the offer is over: never start again
        const days = Math.floor(left / 86400);
        clock.textContent = (days ? days + "d " : "") + [Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60].map(two).join(":");
      };
      const timer = setInterval(tick, 1000);
      tick();
      return () => clearInterval(timer);
    }
    if (s.widget === "shipping") {
      const goal = s.goal || 0;
      const track = el("div", "flex-basis:100%;height:5px;border-radius:3px;background:rgba(255,255,255,.25);overflow:hidden;max-width:420px;");
      const fill = el("div", "height:100%;border-radius:3px;background:#9bd14b;transition:width .3s;");
      track.append(fill);
      box.append(track);
      const update = () => {
        const left = Math.max(0, goal - (cartTotal() || 0));
        const amount = (s.currency || "$") + (left % 1 ? left.toFixed(2) : String(left));
        text.textContent = left ? s.headline.replace("{left}", () => amount) : s.body || "Your order ships free";
        fill.style.width = `${goal ? 100 - (left / goal) * 100 : 0}%`;
      };
      cartWatchers.add(update);
      update();
      return () => cartWatchers.delete(update);
    }
    if (s.widget === "rewards") {
      const steps = s.steps || [];
      const row = el("div", "flex-basis:100%;display:flex;gap:8px;max-width:640px;");
      const parts = steps.map((step) => {
        const part = el("div", "flex:1;min-width:0;font-size:12px;");
        const track = el("div", "height:5px;border-radius:3px;background:rgba(255,255,255,.25);overflow:hidden;margin-bottom:3px;");
        const fill = el("div", "height:100%;border-radius:3px;background:#9bd14b;transition:width .3s;");
        const label = el("span", "", step.text);
        track.append(fill);
        part.append(track, label);
        row.append(part);
        return { fill, label };
      });
      box.append(row);
      const update = () => {
        const total = cartTotal() || 0;
        const next = steps.find((x) => total < x.at);
        const left = next ? next.at - total : 0;
        const amount = (s.currency || "$") + (left % 1 ? left.toFixed(2) : String(left));
        text.textContent = next ? s.headline.replace("{left}", () => amount).replace("{reward}", () => next.text) : s.body || "You have every reward";
        steps.forEach((step, i) => {
          const from = i ? steps[i - 1].at : 0;
          parts[i].fill.style.width = `${Math.min(100, Math.max(0, ((total - from) / (step.at - from)) * 100))}%`;
          parts[i].label.textContent = (total >= step.at ? "✓ " : "") + step.text;
        });
      };
      cartWatchers.add(update);
      update();
      return () => cartWatchers.delete(update);
    }
    return () => undefined;
  }

  // ---------------------------------------------------------------- sign-ups, the wheel and product offers
  interface SignUp { thanks: string; code: string | null; prize: string | null; index: number | null }
  const FIELD = "display:block;width:100%;box-sizing:border-box;margin:6px 0 12px;padding:11px 12px;border:1px solid #9fb0a4;border-radius:8px;background:#fff;color:#12241c;font:16px system-ui,sans-serif;";
  const SLICES = ["#145238", "#e4f3d3", "#2f7a55", "#ffffff"];
  /** The wheel. Returns a function that turns it until this prize is at the top. */
  function wheel(prizes: { text: string }[], box: HTMLElement): (index: number) => Promise<void> {
    const NS = "http://www.w3.org/2000/svg";
    const make = (tag: string, attrs: Record<string, string | number>, text = "") => {
      const node = document.createElementNS(NS, tag);
      for (const k of Object.keys(attrs)) node.setAttribute(k, String(attrs[k]));
      if (text) node.textContent = text;
      return node;
    };
    const svg = make("svg", { viewBox: "-104 -112 208 216", width: 240, height: 249, role: "img", "aria-label": `A wheel with ${prizes.length} prizes: ${prizes.map((p) => p.text).join(", ")}` });
    svg.setAttribute("style", "display:block;margin:4px auto 14px;max-width:100%;");
    const disc = make("g", {}) as SVGGElement;
    const turn = 360 / prizes.length;
    const point = (deg: number) => `${(100 * Math.sin((deg * Math.PI) / 180)).toFixed(2)} ${(-100 * Math.cos((deg * Math.PI) / 180)).toFixed(2)}`;
    disc.append(make("circle", { r: 102, fill: "#145238" }));
    prizes.forEach((p, i) => {
      // An odd number of slices would put two dark ones side by side.
      const color = prizes.length % 2 && i === prizes.length - 1 ? "#9bd14b" : SLICES[i % 4];
      disc.append(make("path", { d: `M0 0L${point(i * turn - turn / 2)}A100 100 0 ${turn > 180 ? 1 : 0} 1 ${point(i * turn + turn / 2)}Z`, fill: color, stroke: "#145238", "stroke-width": 1 }));
      const label = p.text.length > 16 ? p.text.slice(0, 15) + "\u2026" : p.text;
      disc.append(make("text", { transform: `rotate(${i * turn - 90}) translate(84 0)`, "text-anchor": "end", "dominant-baseline": "central", "font-size": label.length > 11 ? 8.5 : 11.5, "font-weight": 600, "font-family": "system-ui,sans-serif", fill: color === "#145238" || color === "#2f7a55" ? "#fff" : "#12241c" }, label));
    });
    disc.append(make("circle", { r: 10, fill: "#fff", stroke: "#145238", "stroke-width": 3 }));
    svg.append(disc, make("path", { d: "M-9 -111L9 -111L0 -90Z", fill: "#c4343a", stroke: "#fff", "stroke-width": 1.5 }));
    box.append(svg);
    return (index) =>
      new Promise((done) => {
        const still = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
        disc.style.cssText = `transform:rotate(0deg);transition:${still ? "none" : "transform 3.6s cubic-bezier(.15,.75,.2,1)"};`;
        void svg.getBoundingClientRect(); // start from here
        disc.style.transform = `rotate(${(still ? 0 : 1800) - index * turn}deg)`;
        setTimeout(done, still ? 0 : 3700);
      });
  }
  /** Asks for an email address, a phone number, or first one and then the other. */
  function signUp(client: Client, key: string, m: VireoMessage, box: HTMLElement, onDone: () => void): void {
    const s = m.settings;
    const spin = s.widget === "spin" ? wheel(s.prizes || [], box) : null;
    const form = el("form", "margin:0;");
    const problem = el("div", "color:#a3231f;font-size:14px;margin:0 0 10px;");
    problem.setAttribute("role", "alert");
    const field = (label: string, type: string, complete: AutoFill) => {
      const wrap = el("label", "display:block;font-size:14px;font-weight:600;", label);
      const input = el("input", FIELD);
      input.type = type;
      input.required = true;
      input.autocomplete = complete;
      wrap.append(input);
      return { wrap, input };
    };
    const email = field("Your email address", "email", "email");
    const phone = field("Your phone number", "tel", "tel");
    const agree = el("label", "display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:0 0 14px;");
    const tick = el("input", "margin:3px 0 0;flex:none;");
    tick.type = "checkbox";
    agree.append(tick, el("span", "", s.agree || ""));
    const go = el("button", BUTTON + "width:100%;", s.button || (spin ? "Spin the wheel" : "Sign me up"));
    go.type = "submit";
    let step = s.ask === "phone" ? 2 : 1;
    const last = () => step === 2 || s.ask !== "both";
    const show = () => {
      form.replaceChildren(...(step === 1 ? [email.wrap] : [phone.wrap]), ...(last() ? [agree] : []), problem, go);
      go.textContent = last() ? s.button || (spin ? "Spin the wheel" : "Sign me up") : "Next";
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      problem.textContent = "";
      if (!last()) {
        step = 2;
        show();
        return phone.input.focus();
      }
      go.disabled = true;
      go.style.opacity = ".6";
      post<SignUp>(client.opts.host, "/api/sdk/signup", client.opts.sdkKey, { userId: client.opts.userId, message: key, email: email.input.value, phone: phone.input.value, consent: tick.checked })
        .then(async (r) => {
          onDone();
          form.style.display = "none";
          if (spin && r.index !== null) await spin(r.index);
          const out = el("div", "text-align:center;");
          out.setAttribute("role", "status");
          if (r.prize) out.append(el("b", "display:block;font-size:20px;margin-bottom:4px;", r.prize));
          out.append(el("div", "", r.thanks));
          if (r.code) {
            const code = r.code;
            out.append(el("div", "margin:14px 0 10px;padding:12px;border:2px dashed #145238;border-radius:10px;font-size:22px;font-weight:700;letter-spacing:.04em;overflow-wrap:anywhere;", code));
            const copy = el("button", BUTTON, "Copy code");
            copy.addEventListener("click", () => void global.navigator.clipboard?.writeText(code).then(() => (copy.textContent = "Copied"), () => undefined));
            out.append(copy);
          }
          form.replaceWith(out);
        })
        .catch((x: Error) => {
          problem.textContent = x.message;
          if (/email/i.test(x.message) && s.ask === "both") step = 1;
          show();
          go.disabled = false;
          go.style.opacity = "1";
        });
    });
    show();
    box.append(form);
  }
  /** Products with a button each. The website puts them in its cart; if it doesn't, the button opens the product's page. */
  function offerProducts(m: VireoMessage, list: VireoProduct[], box: HTMLElement, onAdd: (sku: string) => void): void {
    for (const p of list) {
      const row = el("div", "display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid #e3eae0;");
      if (p.image) {
        const img = el("img", "width:56px;height:56px;object-fit:cover;border-radius:8px;flex:none;");
        img.src = /^https?:/i.test(p.image) ? p.image : (current ? current.opts.host : "") + p.image;
        img.alt = "";
        row.append(img);
      }
      const text = el("div", "flex:1;min-width:0;font-size:14px;");
      text.append(el("b", "display:block;", p.name), el("span", "", (m.settings.currency || "$") + (p.price % 1 ? p.price.toFixed(2) : String(p.price))));
      const add = el("button", BUTTON + "padding:9px 14px;font-size:14px;flex:none;", "Add");
      add.setAttribute("aria-label", `Add ${p.name}`);
      add.addEventListener("click", () => {
        onAdd(p.sku);
        const taken = !document.dispatchEvent(new CustomEvent("vireo:add", { cancelable: true, detail: { sku: p.sku, name: p.name, price: p.price, quantity: 1 } }));
        if (!taken && p.url && /^https?:/i.test(p.url)) return global.location.assign(p.url);
        add.textContent = taken ? "Added \u2713" : "Not available";
        add.disabled = true;
        add.style.opacity = ".7";
      });
      row.append(text, add);
      box.append(row);
    }
  }
  /** The last product put in the cart, and who waits for that. */
  let lastAdded: string | undefined;
  const addWatchers = new Set<() => void>();

  function draw(m: VireoMessage, body: string, onClick: () => void, fill?: (box: HTMLElement) => void): void {
    const opener = document.activeElement as HTMLElement | null;
    const host = el("div", "all:initial;");
    const root = host.attachShadow({ mode: "open" });
    const side = m.kind === "popup" && m.settings.position === "side";
    const popup = m.kind === "popup" && !side;
    let stop: () => void = () => undefined;
    const close = () => {
      stop();
      host.remove();
      document.removeEventListener("keydown", keys);
      if (popup && opener) opener.focus();
    };
    const box = el(
      "div",
      FONT +
        (popup
          ? "position:relative;width:min(440px,100%);max-height:90vh;overflow:auto;background:#fff;border-radius:14px;padding:30px;box-shadow:0 24px 70px rgba(0,0,0,.28);"
          : m.kind === "bar"
            ? "position:fixed;z-index:2147483000;inset:0 0 auto 0;background:#145238;color:#fff;padding:12px 52px 12px 20px;display:flex;gap:16px;align-items:center;justify-content:center;flex-wrap:wrap;text-align:center;"
            : side
              ? "position:fixed;z-index:2147483000;right:16px;bottom:16px;width:min(330px,calc(100vw - 32px));background:#fff;border-radius:12px;padding:22px;box-shadow:0 12px 40px rgba(0,0,0,.22);font-size:14px;"
            : "position:fixed;z-index:2147483000;left:16px;bottom:16px;max-width:min(320px,calc(100vw - 32px));background:#fff;border:1px solid #dbe3dc;border-radius:10px;padding:14px 40px 14px 16px;box-shadow:0 8px 28px rgba(0,0,0,.16);font-size:14px;"),
    );
    // A clock that ticks every second must not be read out every second.
    box.setAttribute("role", popup ? "dialog" : m.settings.widget === "countdown" ? "note" : "status");
    if (popup) box.setAttribute("aria-modal", "true");
    if (m.settings.headline) {
      const h = el(popup ? "h2" : "b", popup ? "margin:0 28px 10px 0;font-size:24px;line-height:1.2;" : side ? "display:block;margin:0 24px 6px 0;font-size:18px;line-height:1.3;" : "display:block;", m.settings.headline);
      h.id = "t";
      box.append(h);
      if (popup) box.setAttribute("aria-labelledby", "t");
    }
    if (body && (popup || side || !m.settings.widget)) box.append(el("div", popup || side ? `margin:0 0 ${side ? 14 : 20}px;white-space:pre-line;` : "", body));
    if (fill) fill(box);
    if (m.settings.button && !(m.settings.widget === "signup" || m.settings.widget === "spin")) {
      const url = /^(https?:\/\/|\/(?!\/)|#)/i.test(m.settings.url) ? m.settings.url : "";
      const b = url ? el("a", BUTTON, m.settings.button) : el("button", BUTTON, m.settings.button);
      if (b instanceof HTMLAnchorElement) b.href = url;
      if (m.kind === "bar") b.style.cssText += "background:#fff;color:#145238;padding:7px 14px;";
      b.addEventListener("click", () => {
        onClick();
        close();
      });
      box.append(b);
    }
    const x = el("button", `position:absolute;top:${popup ? 12 : 6}px;right:${popup ? 12 : 8}px;width:32px;height:32px;border:0;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer;`, "×");
    x.setAttribute("aria-label", "Close");
    x.addEventListener("click", close);
    box.append(x);
    // Keep the keyboard inside an open popup.
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key !== "Tab" || !popup) return;
      const stops = Array.from(box.querySelectorAll<HTMLElement>("a,button:not(:disabled),input")).filter((n) => n.offsetParent !== null || n === x);
      const at = stops.indexOf(root.activeElement as HTMLElement);
      e.preventDefault();
      stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    };
    document.addEventListener("keydown", keys);
    if (popup) {
      const back = el("div", "position:fixed;z-index:2147483000;inset:0;background:rgba(10,20,15,.5);display:grid;place-items:center;padding:16px;");
      back.addEventListener("click", (e) => {
        if (e.target === back) close();
      });
      back.append(box);
      root.append(back);
    } else root.append(box);
    (document.body || document.documentElement).append(host);
    const headline = box.querySelector<HTMLElement>("#t");
    if (m.settings.widget && headline) stop = runWidget(m, headline, box, close);
    if (popup) x.focus();
  }

  function whenDue(m: VireoMessage, show: () => void): void {
    const root = document.documentElement;
    if (m.settings.after_cart) {
      const once = () => {
        addWatchers.delete(once);
        show();
      };
      return void addWatchers.add(once);
    }
    if (m.trigger === "load") return show();
    if (m.trigger === "delay") return void setTimeout(show, m.settings.delay * 1000);
    const [event, target, due]: [string, EventTarget, (e: Event) => boolean] =
      m.trigger === "exit"
        ? ["mouseleave", root, (e) => (e as MouseEvent).clientY <= 0]
        : ["scroll", global, () => (root.scrollTop + root.clientHeight) / root.scrollHeight >= m.settings.delay / 100];
    const check = (e: Event) => {
      if (!due(e)) return;
      target.removeEventListener(event, check);
      show();
    };
    target.addEventListener(event, check, { passive: true });
  }

  function runMessages(client: Client, sku?: string): void {
    for (const key of Object.keys(client.decision.messages || {})) {
      const m = client.decision.messages[key];
      if (m.settings.widget === "countdown" && !(Date.parse(m.settings.ends_at || "") > Date.now())) continue;
      const store = `vireo_msg_${key}`;
      try {
        const last = Number(global.localStorage.getItem(store) || 0);
        if (last && Date.now() - last < m.settings.every_days * 86400000) continue;
        if (global.localStorage.getItem(store + "_done")) continue; // they signed up here before
      } catch {
        /* no storage: show it */
      }
      const send = (event: string) => void client.track(event, { properties: { message: key } }).catch(() => undefined);
      whenDue(m, async () => {
        let body = m.settings.body;
        if (m.kind === "social_proof") {
          const proof = await client.socialProof(sku).catch(() => null);
          if (!proof) return;
          let enough = true;
          body = (body || "{viewers} people looked at this in the last half hour").replace(/\{(viewers|purchases|stock)\}/g, (_, k: keyof VireoProof) => {
            const n = proof[k];
            if (n === null || n < 2) enough = false; // small numbers say the opposite of what is meant
            return String(n);
          });
          if (!enough) return;
        }
        let products: VireoProduct[] = [];
        if (m.settings.widget === "products") {
          const from = lastAdded || sku;
          products = (await client.recommend(m.settings.pick || "together", { sku: from, limit: (m.settings.count || 2) + 1 }).catch(() => [])).filter((p) => p.inStock && p.sku !== from).slice(0, m.settings.count || 2);
          if (!products.length) return; // nothing to offer, so nothing to show
        }
        try {
          global.localStorage.setItem(store, String(Date.now()));
        } catch {
          /* ignore */
        }
        // The holdback group is counted at the same moment, so both groups are alike.
        if (m.held) return send("message_held");
        send("message_shown");
        const w = m.settings.widget;
        const fill = w === "products" ? (box: HTMLElement) => offerProducts(m, products, box, (sku) => void client.track("message_click", { sku, properties: { message: key } }).catch(() => undefined))
          : w === "signup" || w === "spin" ? (box: HTMLElement) => signUp(client, key, m, box, () => {
            send("message_click");
            try {
              global.localStorage.setItem(store + "_done", "1");
            } catch {
              /* ignore */
            }
          }) : undefined;
        draw(m, body, () => send("message_click"), fill);
      });
    }
  }

  // ---------------------------------------------------------------- actions for AI assistants (WebMCP)
  interface SiteAction {
    key: string;
    description: string;
    kind: "open" | "click" | "search_products";
    target: string;
  }
  interface ModelContext {
    registerTool(tool: { name: string; description: string; inputSchema: object; annotations?: object; execute(input: { query?: string }): Promise<unknown> }): unknown;
  }
  async function registerActions(cfg: VireoConfig): Promise<void> {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context || typeof context.registerTool !== "function") return; // the browser has no assistant
    const say = (text: string) => ({ content: [{ type: "text", text }] });
    for (const a of await read<SiteAction[]>(cfg, "actions")) {
      const search = a.kind === "search_products";
      await context.registerTool({
        name: a.key,
        description: a.description,
        inputSchema: { type: "object", properties: search ? { query: { type: "string", description: "Words to look for. Leave empty for everything." } } : {}, additionalProperties: false },
        annotations: a.kind === "click" ? { consequentialHint: true } : { readOnlyHint: true },
        async execute(input) {
          if (search) {
            const words = String((input && input.query) || "").toLowerCase().split(/\s+/).filter(Boolean);
            const found = (await read<VireoProduct[]>(cfg, "catalog")).filter((p) => words.every((w) => `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(w)));
            return say(JSON.stringify(found.slice(0, 20).map(({ sku, name, price, category, inStock }) => ({ sku, name, price, category, inStock }))));
          }
          if (a.kind === "open") {
            setTimeout(() => global.location.assign(a.target), 50); // answer first, then leave the page
            return say(`Opening ${a.target}`);
          }
          const target = find(a.target)[0];
          if (!target) return say("That button is not on this page.");
          target.click();
          return say("Done.");
        },
      });
    }
  }

  // ---------------------------------------------------------------- visual editor
  // Only active in a window that the Vireo app opened, and it only talks to that app.
  const EDITING = typeof document !== "undefined" && !!global.opener && global.location.hash === "#vireo-edit";
  function selectorFor(node: Element): string {
    const quote = (s: string) => CSS.escape(s);
    const only = (s: string) => document.querySelectorAll(s).length === 1;
    const path: string[] = [];
    for (let n: Element | null = node; n && n !== document.documentElement; n = n.parentElement) {
      // Ids with long numbers are usually made by a script and change on every visit.
      if (n.id && !/\d{3,}|^:|^react|^radix/i.test(n.id) && only(`#${quote(n.id)}`)) {
        path.unshift(`#${quote(n.id)}`);
        break;
      }
      const tag = n.localName;
      const same: Element[] = n.parentElement ? Array.from(n.parentElement.children).filter((s) => s.localName === tag) : [];
      path.unshift(same.length > 1 ? `${quote(tag)}:nth-of-type(${same.indexOf(n) + 1})` : quote(tag));
    }
    return path.join(" > ");
  }
  function startEditor(host: string): void {
    const send = (data: object) => (global.opener as Window).postMessage(data, host);
    let undo: () => void = () => undefined;
    const frame = el("div", "position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2f7a55;background:rgba(155,209,75,.18);border-radius:3px;display:none;");
    document.addEventListener("mouseover", (e) => {
      const r = (e.target as Element).getBoundingClientRect();
      frame.style.cssText += `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;
      if (!frame.isConnected) document.body.append(frame);
    });
    document.addEventListener(
      "click",
      (e) => {
        const t = e.target as Element;
        e.preventDefault();
        e.stopImmediatePropagation();
        send({ type: "vireo:picked", selector: selectorFor(t), tag: t.localName, text: (t.textContent || "").trim().slice(0, 500), simple: t.children.length === 0, href: t.getAttribute("href"), src: t.getAttribute("src") });
      },
      true,
    );
    document.addEventListener("submit", (e) => e.preventDefault(), true);
    global.addEventListener("message", (e) => {
      if (e.origin !== host || e.source !== global.opener || !e.data || e.data.type !== "vireo:preview" || !Array.isArray(e.data.changes)) return;
      undo();
      undo = applyChanges(e.data.changes as VireoChange[]);
    });
    send({ type: "vireo:ready", url: global.location.pathname, title: document.title });
  }

  async function post<T>(host: string, path: string, key: string, body: unknown): Promise<T> {
    const r = await fetch(host + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vireo-key": key },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const data = (await r.json()) as T & { error?: string };
    if (!r.ok) throw new Error(data.error || "Vireo request failed");
    return data;
  }

  class Client implements VireoClient {
    readonly opts: VireoConfig;
    readonly decision: VireoDecision;

    constructor(opts: VireoConfig, decision: VireoDecision) {
      this.opts = opts;
      this.decision = decision;
    }
    variation(experimentKey: string): string | null {
      const e = this.decision.experiments[experimentKey];
      return e ? e.variation : null;
    }
    payload(experimentKey: string): Record<string, VireoJson> | null {
      const e = this.decision.experiments[experimentKey];
      return e ? e.payload : null;
    }
    isEnabled(flagKey: string): boolean {
      const f = this.decision.flags[flagKey];
      return !!(f && f.enabled);
    }
    getVariable(flagKey: string, variableKey: string): VireoJson | undefined {
      const f = this.decision.flags[flagKey];
      return f && f.variables ? f.variables[variableKey] : undefined;
    }
    content(campaignKey: string): VireoContent | null {
      const p = this.decision.personalization[campaignKey];
      return p ? p.content : null;
    }
    recommend(algorithm: string = "for_you", options: { sku?: string; limit?: number } = {}): Promise<(VireoProduct & { why: string })[]> {
      return read(this.opts, "recommend", { algorithm, userId: this.opts.userId, sku: options.sku, limit: options.limit });
    }
    socialProof(sku?: string): Promise<VireoProof> {
      return read(this.opts, "proof", { sku });
    }
    setCart(total: number): void {
      setCart(Number(total));
    }
    checkCod(order: { total: number; pincode?: string; phone?: string; email?: string }): Promise<VireoCodAnswer> {
      return post<VireoCodAnswer>(this.opts.host, "/api/sdk/cod", this.opts.sdkKey, order).catch(() => ({ cod: "allow" as const, message: "", fee: 0, saving: 0, payNow: 0 }));
    }
    deliveryDate(pincode?: string): Promise<{ from: string; to: string } | null> {
      return read<{ from: string; to: string } | null>(this.opts, "delivery-date", { pincode }).catch(() => null);
    }
    setContact(contact: { name?: string; email?: string; phone?: string; consent?: boolean }): Promise<void> {
      return post<unknown>(this.opts.host, "/api/sdk/contact", this.opts.sdkKey, { ...contact, userId: this.opts.userId }).then(() => undefined, () => undefined);
    }
    track(eventName: string, options: VireoTrackOptions = {}): Promise<VireoTrackResult> {
      if (EDITING) return Promise.resolve({ ok: true, attributed: [] }); // editing is not a visit
      if (eventName === "add_to_cart") {
        lastAdded = options.sku;
        Array.from(addWatchers).forEach((f) => f());
      }
      return post<VireoTrackResult>(this.opts.host, "/api/sdk/track", this.opts.sdkKey, {
        userId: this.opts.userId,
        event: eventName,
        value: options.value,
        attributes: this.opts.attributes,
        properties: { ...options.properties, ...(options.sku ? { sku: options.sku } : {}) },
      });
    }
  }
  let current: Client | null = null;
  /** Which campaign brought them: utm tags in the address, remembered for this visit. */
  function campaignTags(): Record<string, string> {
    const out: Record<string, string> = {};
    try {
      const here = new URLSearchParams(global.location.search);
      for (const k of ["utm_source", "utm_medium", "utm_campaign"]) {
        const v = here.get(k);
        if (v) out[k] = v.slice(0, 100);
      }
      if (Object.keys(out).length) global.sessionStorage.setItem("vireo_utm", JSON.stringify(out));
      else Object.assign(out, JSON.parse(global.sessionStorage.getItem("vireo_utm") || "{}"));
    } catch {
      /* no storage: only this page */
    }
    return out;
  }
  // ---------------------------------------------------------------- split-URL tests
  const HOPS = "vireo_hops";
  const flat = (path: string) => path.replace(/\.html$/, "").replace(/(.)\/$/, "$1");
  /** The page this visitor should be on instead, or null when they are in the right place. */
  function otherPage(decision: VireoDecision): string | null {
    for (const key of Object.keys(decision.experiments)) {
      const to = decision.experiments[key].redirect;
      if (!to) continue;
      const here = new URL(global.location.href);
      const url = new URL(to, here);
      if (url.origin !== here.origin) continue;
      let there = flat(url.pathname) === flat(here.pathname);
      url.searchParams.forEach((v, k) => {
        if (here.searchParams.get(k) !== v) there = false;
      });
      if (there) continue;
      // Two tests can point at each other. Never go back to a page we were just sent away from.
      let hops: string[] = [];
      try {
        const last = JSON.parse(global.sessionStorage.getItem(HOPS) || "{}") as { at?: number; from?: string[] };
        if (last.at && Date.now() - last.at < 10000) hops = last.from || [];
        if (hops.indexOf(flat(url.pathname) + url.search) >= 0) continue;
        global.sessionStorage.setItem(HOPS, JSON.stringify({ at: Date.now(), from: [...hops, flat(here.pathname) + here.search] }));
      } catch {
        continue; // without storage a loop can't be ruled out
      }
      here.searchParams.forEach((v, k) => {
        if (!url.searchParams.has(k)) url.searchParams.append(k, v); // campaign tags travel along
      });
      if (!url.hash) url.hash = here.hash;
      return url.toString();
    }
    return null;
  }
  const PENDING = "vireo_seen";
  /** Report which version this visitor got, in the form Google Analytics 4 expects. */
  function reportVersions(decision: VireoDecision, leaving: boolean): void {
    let list = Object.keys(decision.experiments).filter((k) => !decision.experiments[k].rolled).map((k) => [k, decision.experiments[k].variation]);
    try {
      // A visitor on the way to another page is reported there: this page is gone too soon.
      const waiting = JSON.parse(global.sessionStorage.getItem(PENDING) || "[]") as string[][];
      list = [...waiting.filter((w) => !list.some((x) => x[0] === w[0])), ...list];
      if (leaving) return global.sessionStorage.setItem(PENDING, JSON.stringify(list));
      global.sessionStorage.removeItem(PENDING);
    } catch {
      /* no storage: report what we know now */
    }
    const layer = (global.dataLayer = global.dataLayer || []);
    for (const [key, variation] of list) layer.push({ event: "experience_impression", exp_variant_string: `VIREO-${key}-${variation}`, vireo_experiment: key, vireo_variation: variation });
  }
  let undoEdits: () => void = () => undefined;
  /** Pages made in Vireo: put in the blocks that are meant for this visitor. */
  async function fillPage(cfg: VireoConfig): Promise<void> {
    const main = document.querySelector<HTMLElement>("[data-vireo-page]");
    if (!main || !main.querySelector("[data-vireo-slot]")) return;
    const blocks = await post<{ slot: number; html: string }[]>(cfg.host, "/api/sdk/page-blocks", cfg.sdkKey, { page: main.dataset.vireoPage, userId: cfg.userId, attributes: cfg.attributes });
    for (const b of blocks) {
      const slot = main.querySelector(`[data-vireo-slot="${b.slot}"]`);
      if (slot) slot.outerHTML = b.html;
    }
  }

  global.Vireo = {
    async init(opts: VireoInitOptions): Promise<VireoClient> {
      if (!opts || !opts.sdkKey) throw new Error("Vireo.init needs an sdkKey");
      const cfg: VireoConfig = {
        sdkKey: opts.sdkKey,
        host: (opts.host || DEFAULT_HOST).replace(/\/$/, ""),
        userId: getUserId(opts.userId),
        attributes: { ...campaignTags(), ...(cartTotal() === null ? {} : { cart_value: cartTotal() }), ...opts.attributes },
        env: opts.env || "production",
      };
      const page = document.documentElement;
      const show = () => page.style.removeProperty("opacity");
      let leaving = false;
      if (opts.antiFlicker && !EDITING) {
        page.style.setProperty("opacity", "0", "important");
        setTimeout(show, 1000); // never keep people waiting for a slow answer
      }
      try {
        const decision = await post<VireoDecision>(cfg.host, "/api/sdk/decide", cfg.sdkKey, { userId: cfg.userId, attributes: cfg.attributes, env: cfg.env, url: global.location.pathname, preview: EDITING });
        const client = new Client(cfg, decision);
        current = client;
        undoEdits(); // init ran again for another visitor
        const next = EDITING ? null : otherPage(decision);
        if (!EDITING && opts.dataLayer) reportVersions(decision, !!next);
        if (next) {
          leaving = true; // the page stays hidden: it is about to be replaced
          global.location.replace(next);
        } else if (!EDITING) {
          undoEdits = applyChanges(Object.keys(decision.experiments).flatMap((k) => decision.experiments[k].changes || []));
          void registerActions(cfg).catch(() => undefined);
          ready(() => void fillPage(cfg).catch(() => undefined));
          if (opts.trackPageview !== false) void client.track("pageview").catch(() => undefined);
          if (opts.messages !== false) runMessages(client, opts.sku);
        }
        return client;
      } finally {
        if (!leaving) show();
      }
    },
    resetUser(): void {
      try {
        global.localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignore */
      }
    },
  };

  const ready = (fn: () => void) => (document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", fn) : fn());
  if (EDITING) ready(() => startEditor(DEFAULT_HOST));
  if (TAG && TAG.dataset.key) {
    global.vireoReady = global.Vireo.init({ sdkKey: TAG.dataset.key, antiFlicker: "antiFlicker" in TAG.dataset, sku: TAG.dataset.sku, dataLayer: "datalayer" in TAG.dataset });
    global.vireoReady.catch((e) => console.warn("Vireo:", e));
  }
})(window);
