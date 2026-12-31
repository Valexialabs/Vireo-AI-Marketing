// Website help chat: a bubble in the bottom-right corner of the public pages.
// Answers come from POST /api/support/chat (Claude when configured, otherwise
// built-in answers). The conversation is kept for this browser tab only.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { api, errMsg } from "../api.ts";
import "./support-chat.css";

interface ChatLink {
  label: string;
  href: string;
}
interface Msg {
  role: "user" | "assistant";
  content: string;
  link?: ChatLink | null;
  error?: boolean;
}
interface ChatResponse {
  reply: string;
  suggestions: string[];
  link: ChatLink | null;
  source: "claude" | "offline";
}

const STORE = "vireo_help_chat";
const GREETING: Msg = { role: "assistant", content: "Hi! I'm Vireo Assistant. How can I help you today?" };
const STARTERS = ["What is Vireo?", "Is it right for my business?", "How do I move my shop in?", "Is my data safe?"];

function load(): { messages: Msg[]; suggestions: string[] } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || "null");
    if (saved && Array.isArray(saved.messages) && saved.messages.length) return saved;
  } catch {
    /* ignore a broken saved chat */
  }
  return { messages: [GREETING], suggestions: STARTERS };
}

function Mark({ size = 40 }: { size?: number }) {
  return (
    <span className="sc-avatar" style={{ width: size, height: size }}>
      <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 32 32" aria-hidden="true">
        <path d="M8 9l8 15 8-15" stroke="#08251a" strokeWidth="4.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

function ChatLinkButton({ link, onClick }: { link: ChatLink; onClick: () => void }) {
  // The store is a separate page, so it needs a full page load.
  if (link.href.startsWith("/showcase")) return <a className="sc-cta" href={link.href}>{link.label} →</a>;
  return <Link className="sc-cta" to={link.href} onClick={onClick}>{link.label} →</Link>;
}

export default function SupportChat() {
  // A link to "#chat" (e.g. "Ask us" buttons) opens the chat.
  const [open, setOpen] = useState(() => window.location.hash === "#chat");
  const [enabled, setEnabled] = useState(true);
  // A short greeting next to the button, once per browser tab, so visitors see it's an AI chat.
  const [teaser, setTeaser] = useState(false);
  const [{ messages, suggestions }, setChat] = useState(load);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onHash = () => window.location.hash === "#chat" && setOpen(true);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    api.get<{ enabled: boolean }>("/support/config").then((c) => setEnabled(c.enabled), () => {});
  }, []);
  useEffect(() => {
    sessionStorage.setItem(STORE, JSON.stringify({ messages: messages.slice(-30), suggestions }));
  }, [messages, suggestions]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy, open]);
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (open || sessionStorage.getItem(STORE + "_teased")) return;
    const show = setTimeout(() => setTeaser(true), 2500);
    const hide = setTimeout(() => dismissTeaser(), 14000);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (open) dismissTeaser();
  }, [open]);

  function dismissTeaser() {
    setTeaser(false);
    sessionStorage.setItem(STORE + "_teased", "1");
  }

  if (!enabled) return null;

  async function send(question: string) {
    const q = question.trim().slice(0, 500);
    if (!q || busy) return;
    const history = messages.filter((m) => !m.error && m !== GREETING).map(({ role, content }) => ({ role, content }));
    setChat((c) => ({ messages: [...c.messages, { role: "user", content: q }], suggestions: [] }));
    setText("");
    setBusy(true);
    try {
      const r = await api.post<ChatResponse>("/support/chat", { message: q, history });
      setChat((c) => ({ messages: [...c.messages, { role: "assistant", content: r.reply, link: r.link }], suggestions: r.suggestions || [] }));
    } catch (e) {
      setChat((c) => ({ messages: [...c.messages, { role: "assistant", content: `Sorry, I couldn't answer that just now (${errMsg(e)}). Please try again in a moment.`, error: true }], suggestions: c.suggestions }));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(text);
  }

  function restart() {
    setChat({ messages: [GREETING], suggestions: STARTERS });
    inputRef.current?.focus();
  }

  // The newest link offered, shown as the big button above the input.
  const lastLink = [...messages].reverse().find((m) => m.role === "assistant" && m.link)?.link;

  return (
    <div className="sc-root">
      {open && (
        <section className="sc-panel" role="dialog" aria-label="Vireo Assistant chat">
          <header className="sc-head">
            <Mark />
            <div className="sc-title">
              <strong>Vireo Assistant</strong>
              <span><i className="sc-dot" /> AI help · answers instantly</span>
            </div>
            <button className="sc-icon" onClick={restart} title="Start a new chat" aria-label="Start a new chat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></svg>
            </button>
            <button className="sc-icon" onClick={() => setOpen(false)} aria-label="Close chat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </header>

          <div className="sc-list" ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <div key={i} className={`sc-bubble ${m.role === "user" ? "u" : "a"}${m.error ? " err" : ""}`}>{m.content}</div>
            ))}
            {busy && (
              <div className="sc-bubble a sc-typing" aria-label="Vireo Assistant is typing">
                <i /><i /><i />
              </div>
            )}
            {!busy && suggestions.length > 0 && (
              <div className="sc-chips">
                {suggestions.map((s) => (
                  <button key={s} onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            )}
          </div>

          <div className="sc-foot">
            <ChatLinkButton link={lastLink || { label: "Try the showcase store", href: "/showcase" }} onClick={() => setOpen(false)} />
            <form className="sc-form" onSubmit={onSubmit}>
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type your question..."
                maxLength={500}
                aria-label="Your question"
              />
              <button type="submit" className="sc-send" disabled={busy || !text.trim()} aria-label="Send">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>
              </button>
            </form>
            <p className="sc-note">AI answers can be wrong. Don't share personal details. <Link to="/legal/privacy" onClick={() => setOpen(false)}>Privacy</Link></p>
          </div>
        </section>
      )}

      {teaser && !open && (
        <div className="sc-teaser" role="status">
          <button className="sc-teaser-x" onClick={dismissTeaser} aria-label="Dismiss">×</button>
          <button className="sc-teaser-body" onClick={() => setOpen(true)}>
            <Mark size={34} />
            <span>
              <strong>Hi! I'm Vireo AI 👋</strong>
              Ask me anything about the tools or setup.
            </span>
          </button>
        </div>
      )}

      {open ? (
        <button className="sc-launcher on" onClick={() => setOpen(false)} aria-label="Close chat" aria-expanded="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      ) : (
        <button className="sc-pill" onClick={() => setOpen(true)} aria-label="Open the AI chat: Ask Vireo AI" aria-expanded="false">
          <span className="sc-pill-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>
            <svg className="sc-spark" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.2 6.6L21 11l-6.8 2.4L12 20l-2.2-6.6L3 11l6.8-2.4z" fill="currentColor" /></svg>
            <span className="sc-ai-badge">AI</span>
          </span>
          <span className="sc-pill-text">
            <strong>Ask AI</strong>
          </span>
        </button>
      )}
    </div>
  );
}

/** Shows the chat on the public pages, not inside the app or on pages meant for a company's own customers. */
export function PublicSupportChat() {
  const { pathname } = useLocation();
  if (/^\/(app|portal|unsubscribe|f|r|reviews|returns|track)(\/|$)/.test(pathname)) return null;
  return <SupportChat />;
}
