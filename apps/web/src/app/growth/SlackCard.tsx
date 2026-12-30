// Connect Slack, so the team can ask the marketing agent there. Admins only.
import { useState } from "react";
import { api } from "../../api.ts";
import { Badge, Field, useFetch, useSave, useToast } from "../../ui.tsx";

export default function SlackCard() {
  const toast = useToast();
  const { data, setData } = useFetch<{ connected: boolean; team: string }>("/admin/slack");
  const { save, busy } = useSave();
  const [f, setF] = useState({ token: "", signingSecret: "" });
  if (!data) return null;
  const url = `${window.location.origin}/api/slack/events`;
  // Slack makes the whole app from this text, so nobody has to click permissions together.
  const manifest = JSON.stringify({
    display_information: { name: "Vireo Marketing Agent" },
    features: { bot_user: { display_name: "Vireo", always_online: true }, app_home: { messages_tab_enabled: true, messages_tab_read_only_enabled: false } },
    oauth_config: { scopes: { bot: ["app_mentions:read", "chat:write", "im:history"] } },
    settings: { event_subscriptions: { request_url: url, bot_events: ["app_mention", "message.im"] } },
  }, null, 2);
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.host);
  return (
    <div className="card mt16">
      <div className="card-head"><div className="grow"><h3>Ask the agent in Slack</h3><div className="small muted">Mention it in a channel or send it a message. It answers in the thread and never changes anything.</div></div><Badge status={data.connected ? "on" : "off"}>{data.connected ? `Connected to ${data.team}` : "Not connected"}</Badge></div>
      {data.connected ? <>
        <p className="muted">Everyone in this Slack workspace can ask about your tests, content and numbers. If Slack still shows the address as not verified, press Retry there.</p>
        <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => { if (confirm("Disconnect Slack?")) void save(async () => { await api.del("/admin/slack"); setData({ connected: false, team: "" }); }, "Disconnected"); }}>Disconnect</button>
      </> : <>
        {local && <p className="notice info">Slack can only reach a public address. This works once Vireo runs on the internet, not on {window.location.host}.</p>}
        <ol className="steps">
          <li>Open <a href="https://api.slack.com/apps?new_app=1" target="_blank" rel="noreferrer">Slack's app page</a>, choose <b>From a manifest</b> and paste this: <button className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(manifest).then(() => toast("Copied"))}>Copy the setup text</button></li>
          <li>Press <b>Install to Workspace</b>. Copy the bot token and the signing secret into the fields below and connect.</li>
          <li>Back in Slack, open <b>Event Subscriptions</b> and press <b>Retry</b>, so Slack checks the address.</li>
        </ol>
        <form onSubmit={(e) => { e.preventDefault(); void save(async () => { setData(await api.put("/admin/slack", f)); setF({ token: "", signingSecret: "" }); }, "Slack is connected"); }}>
          <div className="grid g2">
            <Field label="Bot token" hint="Under OAuth & Permissions. Starts with xoxb-."><input className="input" type="password" autoComplete="off" aria-label="Bot token" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} /></Field>
            <Field label="Signing secret" hint="Under Basic Information."><input className="input" type="password" autoComplete="off" aria-label="Signing secret" value={f.signingSecret} onChange={(e) => setF({ ...f, signingSecret: e.target.value })} /></Field>
          </div>
          <button className="btn btn-dark" disabled={busy || !f.token || !f.signingSecret}>Connect Slack</button>
        </form>
      </>}
    </div>
  );
}
