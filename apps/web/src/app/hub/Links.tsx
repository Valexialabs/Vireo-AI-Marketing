// Campaign links: short addresses with tags, clicks and a QR code.
import { useState } from "react";
import { api, ago, money, num } from "../../api.ts";
import { Badge, BarList, Empty, Field, Icon, LineChart, Loading, Modal, PageHead, Stat, useFetch, useSave } from "../../ui.tsx";
import { download, fileName } from "../growth/files.ts";
import { CopyButton } from "./shared.tsx";

interface LinkItem { id: number; code: string; name: string; url: string; utm_source: string; utm_medium: string; utm_campaign: string; active: boolean; short: string; full: string; clicks: number; people: number; scans: number; lastClick: string | null; orders: number; revenue: number }
type Draft = Pick<LinkItem, "name" | "url" | "utm_source" | "utm_medium" | "utm_campaign" | "code"> & { id?: number };
const blank: Draft = { name: "", url: "", utm_source: "", utm_medium: "", utm_campaign: "", code: "" };
const PRESETS: [label: string, source: string, medium: string][] = [["Instagram post", "instagram", "social"], ["Facebook ad", "facebook", "cpc"], ["Google ad", "google", "cpc"], ["TikTok", "tiktok", "social"], ["Email", "newsletter", "email"], ["Influencer", "influencer", "referral"], ["Poster or flyer", "print", "qr"]];

function Editor({ initial, onClose, onSaved }: { initial: Draft; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [d, setD] = useState(initial);
  const chat = /^https:\/\/wa\.me\/(\d*)(?:\?text=(.*))?$/.exec(d.url);
  const setChat = (phone: string, text: string) => setD({ ...d, url: `https://wa.me/${phone.replace(/\D/g, "").replace(/^0+/, "")}${text ? `?text=${encodeURIComponent(text)}` : ""}` });
  const said = (() => { try { return decodeURIComponent(chat?.[2] ?? ""); } catch { return ""; } })();
  const input = (k: keyof Omit<Draft, "id">, label: string, hint?: string, placeholder?: string) => <Field label={label} hint={hint}><input className="input" aria-label={label} placeholder={placeholder} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title={d.id ? initial.name : "New campaign link"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !d.name.trim() || !d.url.trim()} onClick={async () => { if (await save(() => (d.id ? api.put(`/links/${d.id}`, d) : api.post("/links", d)), "Link saved")) onSaved(); }}>Save</button></>}>
      <div className="grid g2">{input("name", "Name", "Only your team sees this.")}{input("url", "Where should it go?", undefined, "https://www.example.com/sale")}</div>
      {chat ? <div className="grid g2"><Field label="WhatsApp number" hint="With the country code, such as 91 98765 43210."><input className="input" type="tel" aria-label="WhatsApp number" value={chat[1]} onChange={(e) => setChat(e.target.value, said)} /></Field><Field label="Message they start with"><input className="input" aria-label="Message they start with" placeholder="Hi, I have a question about…" value={said} onChange={(e) => setChat(chat[1]!, e.target.value)} /></Field></div> : <p><button type="button" className="btn btn-ghost btn-sm" onClick={() => setChat("", "")}><Icon name="chat" size={15} /> Open a WhatsApp chat instead</button></p>}
      <Field label="Where will you use it?"><div className="chips">{PRESETS.map(([l, s, m]) => <button key={l} type="button" className={`chip ${d.utm_source === s && d.utm_medium === m ? "on" : ""}`} onClick={() => setD({ ...d, utm_source: s, utm_medium: m })}>{l}</button>)}</div></Field>
      <div className="grid g3">{input("utm_source", "Source", "The website or place")}{input("utm_medium", "Medium", "cpc for ads, social, email, qr")}{input("utm_campaign", "Campaign", "The same name everywhere", "spring_sale")}</div>
      {input("code", "Short name", "Optional. The end of the short address, such as spring. Printed QR codes stop working if you change it.")}
    </Modal>
  );
}
function Detail({ item, onClose }: { item: LinkItem; onClose: () => void }) {
  const { data } = useFetch<LinkItem & { daily: { x: string; clicks: number }[]; devices: { label: string; value: number }[] }>(`/links/${item.id}`);
  const { data: qr, error } = useFetch<{ svg: string }>(`/links/${item.id}/qr`);
  const src = qr ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}` : "";
  const png = () => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 1200;
      const g = c.getContext("2d")!;
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, 1200, 1200);
      c.toBlob((b) => b && download(`qr-${fileName(item.name)}.png`, b));
    };
    img.src = src;
  };
  return (
    <Modal wide title={item.name} onClose={onClose}>
      <div className="link-detail">
        <div>
          {error ? <p>{error}</p> : qr ? <img className="qr" src={src} alt={`QR code for ${item.short}`} /> : <Loading />}
          <div className="row wrap mt8"><button className="btn btn-ghost btn-sm" disabled={!qr} onClick={png}>PNG picture</button><button className="btn btn-ghost btn-sm" disabled={!qr} onClick={() => qr && download(`qr-${fileName(item.name)}.svg`, qr.svg, "image/svg+xml")}>SVG for print</button></div>
        </div>
        <div style={{ minWidth: 0 }}>
          <Field label="Short address"><div className="row"><code className="address grow">{item.short}</code><CopyButton text={item.short} /></div></Field>
          <Field label="Goes to"><code className="address">{item.full}</code></Field>
          {/localhost|127\.0\.0\.1/.test(item.short) && <p className="notice info">This address only works on this computer. Set PUBLIC_URL when you put Vireo online, then download the QR code again.</p>}
        </div>
      </div>
      {data ? <div className="grid mt16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}><div><h3>Clicks, last 30 days</h3><LineChart data={data.daily} series={[{ key: "clicks", label: "Clicks" }]} height={180} area xFormat={(x) => String(x).slice(5)} format={(v) => Math.round(v)} /></div><div><h3 className="mb8">Devices</h3>{data.devices.length ? <BarList items={data.devices} /> : <p className="muted">No clicks yet.</p>}</div></div> : <Loading />}
    </Modal>
  );
}

export default function Links() {
  const { data, error, reload } = useFetch<LinkItem[]>("/links");
  const { save } = useSave();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [open, setOpen] = useState<LinkItem | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  const sum = (k: "clicks" | "people" | "scans") => (data ?? []).reduce((s, l) => s + l[k], 0);
  return (
    <div className="page">
      <PageHead title="Campaign links and QR codes" sub="One short address per post, ad or poster, so you know what worked."><button className="needs-edit btn btn-dark" onClick={() => setEditing(blank)}><Icon name="plus" /> New link</button></PageHead>
      {!data ? <Loading /> : !data.length ? <div className="card"><Empty title="No links yet">Make one for your next post, ad or flyer.</Empty></div> : <>
        <div className="stat-row mb16"><Stat dark label="Clicks" value={num(sum("clicks"))} /><Stat label="QR scans" value={num(sum("scans"))} /><Stat label="Active links" value={num(data.filter((l) => l.active).length)} /></div>
        <div className="card table-scroll" style={{ padding: 0 }}><table className="table">
          <thead><tr><th>Link</th><th className="num">Clicks</th><th className="num">People</th><th className="num">Orders</th><th className="num">Sales</th><th>Last click</th><th /></tr></thead>
          <tbody>{data.map((l) => <tr key={l.id}>
            <td><button className="link-btn" onClick={() => setOpen(l)}><b>{l.name}</b></button> {!l.active && <Badge status="off">Off</Badge>}<div className="small muted">/go/{l.code}{[l.utm_source, l.utm_medium, l.utm_campaign].some(Boolean) && ` · ${[l.utm_source, l.utm_medium, l.utm_campaign].filter(Boolean).join(" / ")}`}</div></td>
            <td className="num">{num(l.clicks)}</td><td className="num">{num(l.people)}</td><td className="num">{l.utm_campaign ? num(l.orders) : "—"}</td><td className="num">{l.utm_campaign ? money(l.revenue) : "—"}</td><td>{l.lastClick ? ago(l.lastClick) : "—"}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}><CopyButton text={l.short} /><button className="btn btn-ghost btn-sm" onClick={() => setOpen(l)}>QR code</button><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(l)}>Edit</button><button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (await save(() => api.put(`/links/${l.id}`, { active: !l.active }), l.active ? "Link switched off" : "Link switched on")) void reload(); }}>{l.active ? "Switch off" : "Switch on"}</button><button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${l.name}`} onClick={async () => { if (confirm(`Delete "${l.name}"? The address and its QR codes stop working.`) && (await save(() => api.del(`/links/${l.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button></div></td>
          </tr>)}</tbody>
        </table></div>
        <p className="small muted">Orders and sales belong to the source and campaign tags since the link was made, so links with the same tags show the same orders. People are counted per day, without storing who they are.</p>
      </>}
      {editing && <Editor initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
      {open && <Detail item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
