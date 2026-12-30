import { useState } from "react";
import { api } from "../api.ts";
import { useSave } from "../ui.tsx";

/** Opened from the link at the bottom of an email. A button, because some mail programs open every link. */
export default function Unsubscribe() {
  const { save, busy } = useSave();
  const [done, setDone] = useState(false);
  return (
    <div className="page" style={{ margin: "60px auto", maxWidth: 460 }}>
      <div className="card" style={{ textAlign: "center", padding: 32 }}>
        <h2 className="mb8">{done ? "You're unsubscribed" : "Stop these emails?"}</h2>
        <p className="muted">{done ? "We won't send you marketing emails any more." : "You will no longer get marketing emails from us."}</p>
        {!done && <button className="btn btn-dark" disabled={busy} onClick={async () => setDone(await save(() => api.post("/e/unsubscribe", { token: window.location.hash.slice(1) })))}>Unsubscribe</button>}
      </div>
    </div>
  );
}
