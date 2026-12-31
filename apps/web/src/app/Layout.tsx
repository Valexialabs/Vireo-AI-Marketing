import { Suspense, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, Link, useLocation, useNavigate } from "react-router-dom";
import type { PublicApp } from "@vireo/ai/apps/types";
import { Icon, Loading, Logo } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { api } from "../api.ts";
import AuthGate, { useAuth } from "./AuthGate.tsx";
import { UserAvatar } from "./access.tsx";
import { openFor } from "./tools.ts";
import type { Section } from "./tools.ts";

/** Number of agent drafts waiting for review; refreshes on navigation and every minute. */
function useReviewCount() {
  const [n, setN] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => {
    const load = () => api.get<{ count: number }>("/review/count").then((d) => setN(d.count)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    window.addEventListener("vireo:review-changed", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("vireo:review-changed", load);
    };
  }, [pathname]);
  return n;
}

const isAt = (pathname: string, to: string): boolean => (to === "/app" ? pathname === "/app" : pathname === to || pathname.startsWith(`${to}/`));

interface Found { to: string; icon: IconName; label: string; text: string; group: string }
/** Type a word, press Enter, and you are there. */
function FindTool({ sections, apps, onClose }: { sections: Section[]; apps: boolean; onClose: () => void }) {
  const go = useNavigate();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [jobs, setJobs] = useState<Found[]>([]);
  useEffect(() => {
    if (apps) api.get<{ apps: (PublicApp & { locked: boolean })[] }>("/apps").then((d) => setJobs(d.apps.filter((a) => !a.locked).map((a) => ({ to: `/app/apps/${a.id}`, icon: a.icon as IconName, label: a.name, text: a.tagline, group: "Growth Apps" })))).catch(() => {});
  }, [apps]);
  const list = useMemo(() => {
    const all: Found[] = [...sections.flatMap((s) => s.tools.map((t) => ({ ...t, group: s.sec }))), ...jobs];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const name = (x: Found): number => (words.length && x.label.toLowerCase().startsWith(words[0]!) ? 0 : words.some((w) => x.label.toLowerCase().includes(w)) ? 1 : 2);
    return all.filter((x) => words.every((w) => `${x.label} ${x.text} ${x.group}`.toLowerCase().includes(w))).sort((x, y) => (words.length ? name(x) - name(y) : 0));
  }, [q, sections, jobs]);
  const open = (x: Found | undefined): void => { if (x) { onClose(); go(x.to); } };
  const move = (to: number): void => { setAt(to); document.getElementById(`find-${to}`)?.scrollIntoView({ block: "nearest" }); };
  return (
    <div className="overlay find-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal find" role="dialog" aria-modal="true" aria-label="Find a tool">
        <div className="find-top"><Icon name="search" /><input autoFocus type="search" placeholder="What do you want to do?" aria-label="Find a tool" role="combobox" aria-expanded="true" aria-controls="find-list" aria-activedescendant={list[at] ? `find-${at}` : undefined} value={q}
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "Enter") open(list[at]);
            else if (e.key === "ArrowDown") { e.preventDefault(); move(Math.min(at + 1, list.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); move(Math.max(at - 1, 0)); }
          }} /><button type="button" className="x" onClick={onClose} aria-label="Close">×</button></div>
        <div id="find-list" role="listbox" aria-label="Tools" className="find-list">
          {list.map((x, i) => <div key={x.to} id={`find-${i}`} role="option" aria-selected={i === at} className={`find-row ${i === at ? "on" : ""}`} onMouseMove={() => i !== at && setAt(i)} onClick={() => open(x)}><Icon name={x.icon} /><span className="grow"><b>{x.label}</b><span className="small muted">{x.text}</span></span><span className="small muted">{x.group}</span></div>)}
          {!list.length && <p className="muted find-none">No tool matches "{q}". Try another word, such as "ads" or "email".</p>}
        </div>
      </div>
    </div>
  );
}

const KEEP = "vireo:menu";
const FIRST_OPEN = ["Attract", "Sell"];

function Shell() {
  const { workspace, signIn, authEnabled, user, isAdmin, can, signOut } = useAuth();
  const sections = useMemo(() => openFor(can, isAdmin), [can, isAdmin]);
  const reviewCount = useReviewCount();
  const { pathname } = useLocation();
  const [open, setOpen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(KEEP) ?? "") as string[]; } catch { return FIRST_OPEN; } });
  const place = sections.flatMap((s) => s.tools.map((tool) => ({ sec: s.sec, tool }))).find((x) => isAt(pathname, x.tool.to));
  const [menu, setMenu] = useState(false);
  const [finding, setFinding] = useState(false);
  const toggle = (sec: string): void => { const next = open.includes(sec) ? open.filter((x) => x !== sec) : [...open, sec]; setOpen(next); try { localStorage.setItem(KEEP, JSON.stringify(next)); } catch { /* private window */ } };
  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFinding(true); }
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  // A new page closes the phone menu, starts at the top, and stays in sight in the long menu.
  useEffect(() => { setMenu(false); window.scrollTo(0, 0); document.querySelector(".sidebar .nav-link.active")?.scrollIntoView({ block: "nearest" }); }, [pathname]);
  return (
    <div className="shell">
      <aside id="menu" className={`sidebar ${menu ? "open" : ""}`}>
        <div className="brand"><Link to="/" style={{ textDecoration: "none" }}><Logo /></Link><button type="button" className="menu-close" onClick={() => setMenu(false)} aria-label="Close menu">×</button></div>
        <button type="button" className="find-open" onClick={() => { setMenu(false); setFinding(true); }}><Icon name="search" size={16} /> Find a tool <kbd>Ctrl K</kbd></button>
        <nav aria-label="Tools">
          {sections.map((s, i) => {
            const here = s.tools.some((t) => isAt(pathname, t.to));
            const shown = i === 0 || here || open.includes(s.sec);
            const waiting = !shown && reviewCount > 0 && s.tools.some((t) => t.badge === "review");
            return (
              <div key={s.sec} className="nav-group">
                {i > 0 && <button type="button" className="nav-sec" aria-expanded={shown} disabled={here} onClick={() => toggle(s.sec)}>{s.sec}{waiting && <span className="nav-count">{reviewCount}</span>}{!here && <Icon name="down" size={14} />}</button>}
                {shown && s.tools.map((t) => (
                  <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`}>
                    <Icon name={t.icon} /> {!signIn && t.to === "/app/admin" ? "Workspace" : t.label}
                    {t.badge === "review" && reviewCount > 0 && <span className="nav-count">{reviewCount}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        {signIn && <div className="foot">
          <NavLink to="/app/account" className={({ isActive }) => `nav-link ${isActive ? "active" : ""}`} style={{ margin: "0 -8px" }}>
            <UserAvatar name={user?.name ?? "?"} url={user?.avatar ?? null} size={28} />
            <span style={{ minWidth: 0 }}><span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user?.name}</span><span className="small" style={{ fontWeight: 400 }}>{authEnabled ? (isAdmin ? "Admin" : "User") : "Sign-in is off"}</span></span>
          </NavLink>
        </div>}
      </aside>
      {menu && <div className="menu-shade" onClick={() => setMenu(false)} />}
      <div className="main">
        <div className="topbar">
          <button type="button" className="menu-open" onClick={() => setMenu(true)} aria-label="Open menu" aria-expanded={menu} aria-controls="menu"><Icon name="menu" size={22} /></button>
          <div className="where">
            <b className="topbar-name">{workspace}</b>
            {place && place.sec !== sections[0]?.sec && <span className="wide-only">{place.sec}</span>}
            {place && <span className="wide-only">{place.tool.label}</span>}
          </div>
          <div className="right row">
            <button type="button" className="btn btn-ghost btn-sm phone-only" onClick={() => setFinding(true)} aria-label="Find a tool"><Icon name="search" size={15} /></button>
            <a className="btn btn-ghost btn-sm wide-only" href="/showcase" target="_blank" rel="noreferrer"><Icon name="ext" size={15} /> Showcase store</a>
            <Link className="btn btn-ghost btn-sm wide-only" to="/help"><Icon name="book" size={15} /> Help</Link>
            {can("agents", "edit") && <Link className="btn btn-lime btn-sm" to="/app/agents?agent=copilot"><Icon name="sparkle" size={15} /> Ask Copilot</Link>}
            {signIn && <Link className="btn btn-ghost btn-sm wide-only" to="/app/account" title="My account" aria-label="My account"><Icon name="user" size={15} /></Link>}
            {authEnabled && <button className="btn btn-ghost btn-sm" onClick={signOut} title="Sign out" aria-label="Sign out"><Icon name="logout" size={15} /></button>}
          </div>
        </div>
        {/* A page that still has to load only replaces this part, so the menu stays. */}
        <Suspense fallback={<Loading />}><Outlet /></Suspense>
      </div>
      {finding && <FindTool sections={sections} apps={can("apps")} onClose={() => setFinding(false)} />}
    </div>
  );
}

export default function Layout() {
  return (
    <AuthGate>
      <Shell />
    </AuthGate>
  );
}
