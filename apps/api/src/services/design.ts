// How every page looks: colours, font, corners, logo, menu and footer. People change it in the page editor.
import { getSetting, setSetting } from "@vireo/db";
import { bad, safeLink } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";

export const FONTS = {
  modern: `"Hanken Grotesk",system-ui,-apple-system,"Segoe UI",sans-serif`,
  classic: `Georgia,"Iowan Old Style","Times New Roman",serif`,
  friendly: `ui-rounded,"SF Pro Rounded","Trebuchet MS","Segoe UI",sans-serif`,
  technical: `ui-monospace,"Cascadia Code",Menlo,Consolas,monospace`,
} as const;
export interface Design {
  brand: string;
  background: string;
  text: string;
  font: keyof typeof FONTS;
  corners: number;
  logo: string;
  name: string;
  menu: { label: string; url: string }[];
  footer: string;
}
const DEFAULT: Design = { brand: "#145238", background: "#fbfcfa", text: "#12241c", font: "modern", corners: 12, logo: "", name: "", menu: [], footer: "" };
export const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

export function getDesign(): Design {
  try {
    return { ...DEFAULT, ...(JSON.parse(getSetting("site_design") ?? "{}") as Partial<Design>) };
  } catch {
    return DEFAULT;
  }
}

export function cleanDesign(b: Body): Design {
  const now = getDesign();
  const color = (k: "brand" | "background" | "text"): string => {
    if (b[k] === undefined) return now[k];
    if (!isColor(b[k])) throw bad("Pick a colour like #145238");
    return b[k];
  };
  const text = (k: "name" | "footer", max: number): string => (b[k] === undefined ? now[k] : String(b[k] ?? "").trim().slice(0, max));
  const logo = b.logo === undefined ? now.logo : String(b.logo ?? "");
  if (logo && !safeLink(logo)) throw bad("Pick a logo from your images");
  const menu = !Array.isArray(b.menu) ? now.menu : b.menu.slice(0, 12).map((m: Body) => ({ label: String(m?.label ?? "").trim().slice(0, 40), url: String(m?.url ?? "").trim() })).filter((m: { label: string }) => m.label);
  const wrong = menu.find((m: { url: string }) => !safeLink(m.url));
  if (wrong) throw bad(`The menu link "${wrong.label}" must start with https:// or /`);
  const corners = b.corners === undefined ? now.corners : Math.min(40, Math.max(0, Math.round(Number(b.corners) || 0)));
  return { brand: color("brand"), background: color("background"), text: color("text"), font: Object.hasOwn(FONTS, b.font ?? "") ? b.font : now.font, corners, logo, name: text("name", 60), menu, footer: text("footer", 500) };
}
export const saveDesign = (d: Design): void => setSetting("site_design", JSON.stringify(d));

/** Black or white, whichever is easier to read on this colour. */
export function readableOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#111111" : "#ffffff";
}
export const designCss = (d: Design): string => `:root{--brand:${d.brand};--on-brand:${readableOn(d.brand)};--paper:${d.background};--ink:${d.text};--r:${d.corners}px;--font:${FONTS[d.font]}}`;
