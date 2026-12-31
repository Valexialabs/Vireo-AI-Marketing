import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from "react";
import { api, errMsg } from "./api.ts";

// ---------------------------------------------------------------- brand
export function Logo({ light = true, size = 26 }: { light?: boolean; size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontFamily: "var(--display)", fontWeight: 700, fontSize: size * 0.85, letterSpacing: "-0.03em", color: light ? "#fff" : "var(--forest)" }}>
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="9" fill={light ? "#abff44" : "#08251a"} />
        <path d="M8 9l8 15 8-15" stroke={light ? "#08251a" : "#abff44"} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      vireo
    </span>
  );
}

// ---------------------------------------------------------------- icons
const P = {
  home: "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z",
  flask: "M9 3h6M10 3v6L4.5 18.5A2 2 0 006.2 21.5h11.6a2 2 0 001.7-3L14 9V3M7 15h10",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  users: "M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75",
  target: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 18a6 6 0 100-12 6 6 0 000 12zM12 14a2 2 0 100-4 2 2 0 000 4z",
  doc: "M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M8 13h8M8 17h5",
  chart: "M3 3v18h18M7 15l4-4 3 3 6-6",
  bot: "M12 8V4M8 4h8M5 8h14a1 1 0 011 1v9a3 3 0 01-3 3H7a3 3 0 01-3-3V9a1 1 0 011-1zM9 13h.01M15 13h.01M9 17h6",
  sparkle: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z",
  code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
  book: "M4 19.5A2.5 2.5 0 016.5 17H20V3H6.5A2.5 2.5 0 004 5.5zM4 19.5A2.5 2.5 0 006.5 22H20v-5",
  globe: "M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20",
  plus: "M12 5v14M5 12h14",
  play: "M6 4l14 8-14 8z",
  pause: "M7 4h4v16H7zM13 4h4v16h-4z",
  check: "M5 12l5 5L20 7",
  trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
  arrow: "M5 12h14M13 6l6 6-6 6",
  ext: "M14 3h7v7M10 14L21 3M21 14v5a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h5",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  zap: "M13 2L3 14h9l-1 8 10-12h-9z",
  inbox: "M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z",
  clock: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 6v6l4 2",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 018 0v4",
  user: "M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z",
  image: "M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15.5 9a1 1 0 100-2 1 1 0 000 2z",
  cart: "M3 4h2l2.500 11h11L21 7H6M9 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z",
  calendar: "M4 5h16v16H4zM4 10h16M8 3v4M16 3v4",
  database: "M12 8c4.400 0 8-1.300 8-3s-3.600-3-8-3-8 1.300-8 3 3.600 3 8 3zM4 5v14c0 1.700 3.600 3 8 3s8-1.300 8-3V5M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3",
  chat: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5zM9 12h.01M13 12h.01M17 12h.01",
  star: "M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z",
  mail: "M3 6h18v12H3zM3 7l9 7 9-7",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  map: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7",
  link: "M10 14a5 5 0 007.07 0l3-3a5 5 0 00-7.07-7.07l-1.5 1.5M14 10a5 5 0 00-7.07 0l-3 3a5 5 0 007.07 7.07l1.5-1.5",
  megaphone: "M3 10v4l3 .5L18 19V5L6 9.5zM7 14.7V19a1.5 1.5 0 003 0v-3.3M21 10v4",
  gift: "M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7C10 2 5 3 7.5 7M12 7c2-5 7-4 4.5 0",
  tag: "M3 12V4a1 1 0 011-1h8l9 9-9 9zM7.5 7.5h.01",
  share: "M18 8a3 3 0 100-6 3 3 0 000 6zM6 15a3 3 0 100-6 3 3 0 000 6zM18 22a3 3 0 100-6 3 3 0 000 6zM8.6 10.5l6.8-4M8.6 13.5l6.8 4",
  form: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  coins: "M12 3v18M16.5 7.5C16 6 14 5.5 12 5.5c-2.5 0-4.5 1-4.5 3s2 2.7 4.5 3.3 4.5 1.2 4.5 3.4-2 3.3-4.5 3.3c-2.2 0-4-.7-4.5-2.3",
  route: "M6 21a2 2 0 100-4 2 2 0 000 4zM18 7a2 2 0 100-4 2 2 0 000 4zM8 19h7a3.5 3.5 0 000-7H9a3.5 3.5 0 010-7h7",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z",
  thumb: "M7 11v10H3V11zM7 11l4-8a2.5 2.5 0 012.5 2.5V9H19a2 2 0 012 2.3l-1.2 8A2 2 0 0117.8 21H7",
  store: "M4 10v11h16V10M3 10l2-6h14l2 6a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0zM10 21v-6h4v6",
  truck: "M2 6h12v11H2zM14 10h4l4 4v3h-8M6 20a2 2 0 100-4 2 2 0 000 4zM17 20a2 2 0 100-4 2 2 0 000 4z",
  back: "M9 14L4 9l5-5M4 9h10a5.500 5.500 0 010 11h-4",
  cycle: "M20 11a8 8 0 00-14.5-3.5L3 10M3 4v6h6M4 13a8 8 0 0014.5 3.5L21 14M21 20v-6h-6",
  building: "M5 21V3h9v18M14 9h5v12M3 21h18M8.5 7h2M8.5 11h2M8.5 15h2",
  bell: "M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4",
  menu: "M4 7h16M4 12h16M4 17h16",
  down: "M6 9l6 6 6-6",
  logout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
} satisfies Record<string, string>;
export type IconName = keyof typeof P;
export function Icon({ name, size = 18, stroke = 2, style }: { name: IconName; size?: number; stroke?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}

// ---------------------------------------------------------------- toast
export type ToastKind = "ok" | "error";
export type Toast = (message: string, kind?: ToastKind) => void;
const ToastCtx = createContext<Toast>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string; kind: ToastKind }[]>([]);
  const push = useCallback<Toast>((message, kind = "ok") => {
    const id = Math.random();
    setItems((x) => [...x, { id, message, kind }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.message}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Save, say so, and report whether it worked. */
export function useSave() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(errMsg(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { save, busy };
}

// ---------------------------------------------------------------- data hook
export interface FetchState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: Dispatch<SetStateAction<T | null>>;
}

/** Load JSON from the admin API. T is the response shape. */
export function useFetch<T>(url: string, deps: unknown[] = []): FetchState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(() => {
    setLoading(true);
    return api
      .get<T>(url)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => setError(errMsg(e)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

// ---------------------------------------------------------------- primitives
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children?: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label?: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="field">
      {label && <label>{label}</label>}
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export const Switch = ({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label?: string }) => (
  <button type="button" className={`switch ${on ? "on" : ""}`} onClick={() => onChange(!on)} aria-pressed={on} aria-label={label} />
);
export function Badge({ status, children }: { status?: string | null; children?: ReactNode }) {
  const label = children ?? String(status || "").replace(/_/g, " ");
  return <span className={`badge ${status || ""}`} style={{ textTransform: "none" }}>{typeof label === "string" ? label.charAt(0).toUpperCase() + label.slice(1) : label}</span>;
}
export const Spinner = () => <span className="spinner" />;

export function Stat({ label, value, sub, dark }: { label: ReactNode; value: ReactNode; sub?: ReactNode; dark?: boolean }) {
  return (
    <div className={`card stat ${dark ? "dark" : ""}`}>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Loading() {
  return (
    <div className="empty"><Spinner /></div>
  );
}

export function PageHead({ title, sub, children, crumb }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; crumb?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="grow">
        {crumb}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- charts
export const SERIES = ["#145238", "#7ccf1f", "#3b82f6", "#f5a524", "#8b5cf6", "#e5484d"];

export interface Series {
  key: string;
  label: string;
  color?: string;
}
export type ChartPoint = { x: string | number } & Record<string, unknown>;
/** A score from 0 to 100, for dark cards. */
export function Ring({ value }: { value: number }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 128 128" width="128" height="128" role="img" aria-label={`Marketing score ${value} out of 100`}>
      <circle cx="64" cy="64" r={r} fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="12" />
      <circle cx="64" cy="64" r={r} fill="none" stroke="var(--lime)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(value / 100) * c} ${c}`} transform="rotate(-90 64 64)" />
      <text x="64" y="74" textAnchor="middle" style={{ fontFamily: "var(--display)", fontSize: 32, fontWeight: 700, fill: "#fff" }}>{value}</text>
    </svg>
  );
}

interface LineChartProps {
  data: ChartPoint[] | null | undefined;
  series: Series[];
  height?: number;
  format?: (v: number) => ReactNode;
  xFormat?: (x: ChartPoint["x"]) => ReactNode;
  area?: boolean;
}

/** Multi-series line chart. data: [{x, ...series}] */
export function LineChart({ data, series, height = 220, format = (v) => v, xFormat = (x) => x, area = false }: LineChartProps) {
  const W = 760;
  const H = height;
  const pad = { l: 48, r: 12, t: 12, b: 26 };
  if (!data?.length) return <div className="empty small">No data yet</div>;
  const vals = data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0));
  // Counts get whole numbers on the axis.
  const top = Math.max(...vals, 0) * 1.1;
  const max = vals.every(Number.isInteger) ? Math.max(4, Math.ceil(top / 4) * 4) : top;
  const x = (i: number): number => pad.l + (data.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (data.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number): number => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const step = Math.ceil(data.length / 8);
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img">
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e3ecdd" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => ((i % step === 0 && data.length - 1 - i > step * 0.6) || i === data.length - 1 ? <text key={i} x={x(i)} y={H - 6} textAnchor={i && i === data.length - 1 ? "end" : "middle"}>{xFormat(d.x)}</text> : null))}
        {series.map((s, si) => {
          const pts = data.map((d, i) => `${x(i)},${y(Number(d[s.key]) || 0)}`).join(" ");
          const color = s.color || SERIES[si % SERIES.length];
          return (
            <g key={s.key}>
              {area && <polygon points={`${x(0)},${y(0)} ${pts} ${x(data.length - 1)},${y(0)}`} fill={color} opacity="0.1" />}
              <polyline points={pts} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              {data.length <= 31 && data.map((d, i) => <circle key={i} cx={x(i)} cy={y(Number(d[s.key]) || 0)} r="3" fill="#fff" stroke={color} strokeWidth="2"><title>{`${s.label}: ${String(format(Number(d[s.key]) || 0))}`}</title></circle>)}
            </g>
          );
        })}
      </svg>
      {series.length > 1 && (
        <div className="legend mt8">
          {series.map((s, si) => (
            <span key={s.key}><i style={{ background: s.color || SERIES[si % SERIES.length] }} />{s.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BarItem {
  label: string;
  value: number;
  sub?: ReactNode;
}

/** Horizontal bar list. items: [{label, value, sub}] */
export function BarList({ items, format = (v) => v.toLocaleString(), color }: { items: BarItem[]; format?: (v: number) => ReactNode; color?: string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {items.map((it) => (
        <div key={it.label}>
          <div className="row small" style={{ marginBottom: 4 }}>
            <span style={{ fontWeight: 600, textTransform: "capitalize" }}>{it.label}</span>
            <span className="right muted">{format(it.value)}{it.sub ? ` · ${it.sub}` : ""}</span>
          </div>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${(it.value / max) * 100}%`, background: color }} /></div>
        </div>
      ))}
    </div>
  );
}

/** Confidence interval visual for relative uplift. */
export function CiBar({ low, high, point, color = "#145238", range = 0.5 }: { low: number | null | undefined; high: number | null | undefined; point: number | null | undefined; color?: string; range?: number }) {
  if (low == null || high == null) return <span className="muted small">—</span>;
  const clamp = (v: number): number => Math.max(-range, Math.min(range, v));
  const pos = (v: number): string => `${((clamp(v) + range) / (2 * range)) * 100}%`;
  const c = low > 0 ? "#2f9e1f" : high < 0 ? "#e5484d" : color;
  return (
    <div className="ci" title={`95% CI: ${(low * 100).toFixed(1)}% to ${(high * 100).toFixed(1)}%`}>
      <div className="axis" />
      <div className="zero" style={{ left: pos(0) }} />
      <div className="range" style={{ left: pos(low), width: `calc(${pos(high)} - ${pos(low)})`, background: c, opacity: 0.3 }} />
      <div className="dot" style={{ left: pos(point ?? 0), background: c }} />
    </div>
  );
}

/** The copyright line in every public page footer. */
export function Copyright() {
  return <span>© {Math.max(2027, new Date().getFullYear())} Vireo, a product of The Valexia Labs. All rights reserved.</span>;
}
