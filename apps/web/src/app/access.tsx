// Small pieces shared by the admin console and the account page.
import type { AccessLevel } from "../types.ts";

const LEVEL_LABEL: Record<AccessLevel, string> = { none: "No access", view: "Can view", edit: "Can edit" };
export const levelLabel = (level: AccessLevel, tool?: boolean): string => (tool && level !== "none" ? "Can use" : LEVEL_LABEL[level]);

export function LevelBadge({ level, tool }: { level: AccessLevel; tool?: boolean }) {
  return <span className={`badge ${level === "edit" ? "on" : level === "view" ? "concluded" : "off"}`} style={{ textTransform: "none" }}>{levelLabel(level, tool)}</span>;
}

export function LevelSelect({ value, onChange, tool, inherit, label }: { value: AccessLevel | ""; onChange: (v: AccessLevel | "") => void; tool?: boolean; inherit?: AccessLevel; label: string }) {
  const levels: AccessLevel[] = tool ? ["none", "edit"] : ["none", "view", "edit"];
  return (
    <select className="input" aria-label={label} style={{ width: inherit ? 210 : 140 }} value={value} onChange={(e) => onChange(e.target.value as AccessLevel | "")}>
      {inherit && <option value="">Default ({levelLabel(inherit, tool).toLowerCase()})</option>}
      {levels.map((l) => <option key={l} value={l}>{levelLabel(l, tool)}</option>)}
    </select>
  );
}

export function UserAvatar({ name, url, size = 32 }: { name: string; url: string | null; size?: number }) {
  if (url) return <img src={url} alt="" width={size} height={size} referrerPolicy="no-referrer" style={{ borderRadius: "50%", flexShrink: 0 }} />;
  return <span aria-hidden="true" style={{ width: size, height: size, borderRadius: "50%", background: "var(--forest-3)", color: "var(--lime-2)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: size * 0.42, flexShrink: 0 }}>{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}
