import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.ts";
import { Field, Modal, useSave } from "../../ui.tsx";
import type { ContentRow } from "../../types.ts";
import { TEMPLATES } from "./model.ts";

/** Pick a starting point; the page opens in the editor as a draft. */
export function NewPage({ onClose }: { onClose: () => void }) {
  const go = useNavigate();
  const { save, busy } = useSave();
  const [title, setTitle] = useState("");
  const [pick, setPick] = useState(0);
  const create = () => save(async () => {
    const c = await api.post<ContentRow>("/content", { title, type: "page", fields: { blocks: TEMPLATES[pick]!.blocks } });
    onClose();
    go(`/app/content/${c.id}/edit`);
  });
  return (
    <Modal wide title="New page" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !title.trim()} onClick={() => void create()}>Create and open</button></>}>
      <Field label="Page name"><input className="input" aria-label="Page name" autoFocus placeholder="Spring sale" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && title.trim() && !busy && void create()} /></Field>
      <div className="cards3">{TEMPLATES.map((t, i) => <button key={t.name} type="button" aria-pressed={pick === i} className={`pick ${pick === i ? "active" : ""}`} onClick={() => setPick(i)}><b>{t.name}</b><div className="small muted">{t.about}</div></button>)}</div>
    </Modal>
  );
}
