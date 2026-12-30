import { useState } from "react";
import { api } from "../api.ts";
import { Field, Modal, useSave } from "../ui.tsx";
import type { AudienceRow, Condition } from "../types.ts";

/** Keep a group of customers as an audience, ready for journeys, emails, pages and tests. */
export default function SaveAudience({ name: start, conditions, onClose, onSaved }: { name: string; conditions: Condition[]; onClose: () => void; onSaved?: (a: AudienceRow) => void }) {
  const { save, busy } = useSave();
  const [name, setName] = useState(start);
  const submit = async () => {
    let made: AudienceRow | undefined;
    if (await save(async () => { made = await api.post<AudienceRow>("/audiences", { name, description: "Saved from customer data", match: "all", conditions }); }, "Audience saved")) {
      onClose();
      if (made) onSaved?.(made);
    }
  };
  return (
    <Modal title="Save as audience" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !name.trim()} onClick={() => void submit()}>Save</button></>}>
      <Field label="Name" hint="Customers join and leave this audience by themselves as they change."><input className="input" aria-label="Audience name" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
    </Modal>
  );
}
