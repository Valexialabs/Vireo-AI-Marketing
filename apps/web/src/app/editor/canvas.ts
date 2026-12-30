// Works on the page inside the editor's frame. The frame runs no scripts of its own;
// the editor listens to it from outside.

/** Turn what someone typed back into plain text with **bold**, *italic*, [links](url) and "- " lists. */
export function toText(root: Node): string {
  const mark = (sign: string, s: string): string => { const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!; return m[2] ? `${m[1]}${sign}${m[2]}${sign}${m[3]}` : s; };
  const walk = (n: Node): string => {
    if (n.nodeType === 3) return (n.nodeValue ?? "").replace(/[\u00a0\n]/g, " ");
    const inner = [...n.childNodes].map(walk).join("");
    switch (n.nodeName) {
      case "BR": return "\n";
      case "B": case "STRONG": return mark("**", inner);
      case "I": case "EM": return mark("*", inner);
      case "A": { const url = (n as Element).getAttribute("href"); return url && inner.trim() ? `[${inner}](${url})` : inner; }
      case "LI": return `- ${inner.trim().replace(/\n+/g, " ")}\n`;
      case "UL": case "OL": case "P": case "DIV": return `\n\n${inner}\n\n`;
      default: return inner;
    }
  };
  return [...root.childNodes].map(walk).join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const make = (doc: Document, tag: string, cls: string, text = "", attrs: Record<string, string> = {}): HTMLElement => {
  const e = doc.createElement(tag);
  e.className = cls;
  e.textContent = text;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
export const blockAt = (t: EventTarget | null): HTMLElement | null => (t as Element | null)?.closest?.<HTMLElement>(".blk[data-i]") ?? null;

/** Which place between the blocks is nearest to the pointer. */
export function placeAt(doc: Document, y: number): number {
  const blocks = [...doc.querySelectorAll<HTMLElement>(".blk[data-i]")];
  const below = blocks.find((b) => { const r = b.getBoundingClientRect(); return y < r.top + r.height / 2; });
  return below ? Number(below.dataset.i) : blocks.length ? Number(blocks.at(-1)!.dataset.i) + 1 : 0;
}
export function showLine(doc: Document, at: number | null): void {
  doc.querySelector(".ed-line")?.remove();
  if (at === null) return;
  const line = make(doc, "div", "ed-line");
  const next = doc.querySelector(`.blk[data-i="${at}"]`);
  if (next) next.before(line);
  else (doc.querySelector(".ed-end") ?? doc.querySelector("main"))?.[doc.querySelector(".ed-end") ? "before" : "append"](line);
}

/** Bold, italic, link and list, above the text being edited. */
export function richBar(doc: Document, field: HTMLElement | null): void {
  doc.querySelector(".ed-rich")?.remove();
  if (!field || !("rich" in field.dataset)) return;
  const bar = make(doc, "div", "ed-rich", "", { role: "toolbar", "aria-label": "Text" });
  for (const [cmd, label, text] of [["bold", "Bold", "B"], ["italic", "Italic", "I"], ["createLink", "Link", "Link"], ["insertUnorderedList", "List", "• List"]] as const) {
    const b = make(doc, "button", "", text, { type: "button", title: label, "aria-label": label });
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (cmd !== "createLink") return void doc.execCommand(cmd);
      const sel = doc.getSelection();
      if (!sel || sel.isCollapsed) return void window.alert("Select the words that should become a link first.");
      const range = sel.getRangeAt(0);
      const url = window.prompt("Where does the link go?", "https://")?.trim();
      if (!url) return;
      if (!/^(https?:\/\/\S+|\/(?![/\\])\S*)$/i.test(url) || /[()]/.test(url)) return void window.alert("Use an address that starts with https:// or /");
      field.focus();
      sel.removeAllRanges();
      sel.addRange(range);
      doc.execCommand("createLink", false, url);
    });
    bar.append(b);
  }
  const r = field.getBoundingClientRect();
  const top = r.top + (doc.defaultView?.scrollY ?? 0);
  bar.style.top = `${Math.max(4, top - 42)}px`;
  bar.style.left = `${Math.max(4, r.left)}px`;
  doc.body.append(bar);
}
