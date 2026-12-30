// Cuts a recording inside the browser: lines from the subtitles, silence, preview and export.
import { useEffect, useRef, useState } from "react";
import type { Cue } from "@vireo/ai/apps/types";
import { errMsg } from "../../api.ts";
import { Empty, Icon, Spinner, Switch, useToast } from "../../ui.tsx";
import { useAuth } from "../AuthGate.tsx";
import { canRecord, drawCaption, extensionOf, recordCanvas } from "./draw.ts";
import type { Recording } from "./draw.ts";
import { download, fileName, saveToAssets } from "./files.ts";

const clock = (s: number): string => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const MAX_SOUND = 400 * 1024 * 1024;
/** Loud and quiet stretches of the sound. A pause shorter than 0.7 seconds is normal speech. */
export function findSilence(samples: Float32Array, rate: number, total: number): Pick<Cue, "start" | "end" | "keep">[] {
  const size = Math.round(rate * 0.05);
  const loud: number[] = [];
  for (let i = 0; i < samples.length; i += size) {
    let s = 0;
    const end = Math.min(i + size, samples.length);
    for (let n = i; n < end; n++) s += samples[n]! ** 2;
    loud.push(Math.sqrt(s / (end - i)));
  }
  const sorted = [...loud].sort((a, b) => a - b);
  const limit = Math.max(0.004, (sorted[Math.floor(sorted.length * 0.9)] ?? 0) * 0.12);
  const parts: Pick<Cue, "start" | "end" | "keep">[] = [];
  loud.forEach((v, i) => {
    const keep = v > limit;
    const last = parts.at(-1);
    if (last && last.keep === keep) last.end = (i + 1) * 0.05;
    else parts.push({ start: i * 0.05, end: (i + 1) * 0.05, keep });
  });
  const out: typeof parts = [];
  for (const p of parts) {
    const keep = p.keep || p.end - p.start < 0.7;
    const last = out.at(-1);
    if (last && last.keep === keep) last.end = p.end;
    else out.push({ ...p, keep });
  }
  // Leave a little air around speech, so no word is cut short.
  for (const [i, p] of out.entries()) if (!p.keep) { if (i) { p.start += 0.12; out[i - 1]!.end = p.start; } if (out[i + 1]) { p.end -= 0.12; out[i + 1]!.start = p.end; } }
  if (out.length) out.at(-1)!.end = total;
  return out;
}
/** What stays, as stretches of the video. Lines that follow each other closely stay one piece. */
export function pieces(cues: Cue[], total: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  cues.forEach((c, i) => {
    if (!c.keep || c.start >= total) return;
    const last = out.at(-1);
    const end = Math.min(c.end, total);
    if (last && cues[i - 1]?.keep && c.start - last.end < 0.7) last.end = Math.max(last.end, end);
    else out.push({ start: c.start, end });
  });
  return out.filter((p) => p.end - p.start > 0.05);
}

export function Cutter({ cues: start, name, onSave }: { cues: Cue[]; name: string; onSave: (cues: Cue[]) => Promise<boolean> }) {
  const toast = useToast();
  const { can } = useAuth();
  const [cues, setCues] = useState(start);
  const [video, setVideo] = useState<{ file: File; url: string } | null>(null);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<"idle" | "listening" | "playing" | "exporting">("idle");
  const [captions, setCaptions] = useState(start.length > 0);
  const [done, setDone] = useState<{ blob: Blob; url: string } | null>(null);
  const [progress, setProgress] = useState(0);
  const el = useRef<HTMLVideoElement>(null);
  const stop = useRef(false);
  const sound = useRef<{ ctx: AudioContext; out: MediaStreamAudioDestinationNode; el: HTMLVideoElement } | null>(null);
  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); }, [video]);
  useEffect(() => () => { if (done) URL.revokeObjectURL(done.url); }, [done]);
  useEffect(() => () => { stop.current = true; void sound.current?.ctx.close(); }, []);
  const change = (next: Cue[]) => { setDone(null); setCues(next); };
  const left = pieces(cues, total || Infinity).reduce((s, p) => s + p.end - p.start, 0);
  const dirty = JSON.stringify(cues) !== JSON.stringify(start);

  /** Videos recorded in a browser often don't say how long they are. Jumping to the end makes the browser find out. */
  const measure = (v: HTMLVideoElement) => {
    if (Number.isFinite(v.duration)) return setTotal(v.duration);
    const found = () => {
      if (!Number.isFinite(v.duration)) return;
      v.removeEventListener("durationchange", found);
      setTotal(v.duration);
      v.currentTime = 0;
    };
    v.addEventListener("durationchange", found);
    v.currentTime = 1e7;
  };
  const listen = async () => {
    if (!video) return;
    if (video.file.size > MAX_SOUND) return toast("This file is too large to find silence in. Use one below 400 MB, or add subtitles.", "error");
    setState("listening");
    try {
      const audio = await new OfflineAudioContext(1, 1, 16_000).decodeAudioData(await video.file.arrayBuffer());
      const found = findSilence(audio.getChannelData(0), audio.sampleRate, audio.duration);
      const r = (n: number) => Math.round(n * 100) / 100;
      change(found.map((p, i) => ({ id: `s${i + 1}`, start: r(p.start), end: r(p.end), text: p.keep ? "Speech or sound" : "Silence", keep: p.keep, reason: p.keep ? "" : "Silence" })));
      setCaptions(false);
      const quiet = found.filter((p) => !p.keep).length;
      toast(quiet === 1 ? "1 silent part found" : `${quiet} silent parts found`);
    } catch {
      toast("The sound of this video could not be read. It may have no sound.", "error");
    }
    setState("idle");
  };
  /** Play only what stays. When exporting, every frame also goes into the new file. */
  const run = async (exporting: boolean) => {
    const v = el.current;
    const list = pieces(cues, total);
    if (!v || !list.length) return toast("Keep at least one part", "error");
    stop.current = false;
    setState(exporting ? "exporting" : "playing");
    let rec: Recording | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      if (exporting) {
        const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [Math.round((v.videoWidth * scale) / 2) * 2, Math.round((v.videoHeight * scale) / 2) * 2];
        const ctx = canvas.getContext("2d")!;
        // A video element can be connected to sound only once, so the connection is kept.
        if (sound.current?.el !== v) {
          void sound.current?.ctx.close();
          const a = new AudioContext();
          const source = a.createMediaElementSource(v);
          const out = a.createMediaStreamDestination();
          source.connect(out);
          source.connect(a.destination);
          sound.current = { ctx: a, out, el: v };
        }
        await sound.current.ctx.resume();
        const draw = () => {
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          if (captions) drawCaption(ctx, cues.find((c) => c.keep && v.currentTime >= c.start && v.currentTime < c.end)?.text ?? "", canvas.width, canvas.height);
        };
        draw();
        rec = await recordCanvas(canvas, sound.current.out.stream.getAudioTracks().map((t) => t.clone()));
        rec.recorder.pause();
        timer = setInterval(draw, 1000 / 30);
      }
      let before = 0;
      for (const p of list) {
        if (stop.current) break;
        if (Math.abs(v.currentTime - p.start) > 0.01) await new Promise<void>((r) => { v.addEventListener("seeked", () => r(), { once: true }); v.currentTime = p.start; });
        await v.play();
        rec?.recorder.resume();
        while (!stop.current && !v.ended && v.currentTime < p.end) { setProgress(before + v.currentTime - p.start); await new Promise((r) => setTimeout(r, 15)); }
        rec?.recorder.pause();
        v.pause();
        before += p.end - p.start;
      }
      if (rec) {
        const blob = await rec.stop();
        if (!stop.current) setDone({ blob, url: URL.createObjectURL(blob) });
      }
    } catch (e) {
      toast(errMsg(e), "error");
    }
    clearInterval(timer);
    v.pause();
    setProgress(0);
    setState("idle");
  };
  const working = state !== "idle";
  const file = done && `${fileName(name)}-cut.${extensionOf(done.blob)}`;
  return (
    <div className="ad-editor">
      <div>
        {video ? <video ref={el} className="cut-video" src={video.url} controls={!working} playsInline onLoadedMetadata={(e) => measure(e.currentTarget)} onError={() => { toast("This browser can't play this file. Try MP4 or WebM.", "error"); setVideo(null); }} />
          : <label className="drop"><Icon name="play" size={28} /><b>Open your video</b><span className="small muted">It stays on this computer and is not uploaded.</span><input type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setDone(null); setVideo({ file: f, url: URL.createObjectURL(f) }); } }} /></label>}
        {video && (
          <div className="row wrap mt8">
            {working ? <><Spinner /> <span className="small">{state === "listening" ? "Listening for silence…" : `${state === "exporting" ? "Making the file" : "Playing"}: ${clock(progress)} of ${clock(left)}`}</span>{state !== "listening" && <button className="btn btn-ghost btn-sm" onClick={() => { stop.current = true; }}>Stop</button>}</> : <>
              <button className="btn btn-ghost btn-sm" onClick={() => { if (!cues.length || confirm("Replace the list with speech and silence from the sound?")) void listen(); }}>Find silent parts</button>
              {cues.length > 0 && <button className="btn btn-dark btn-sm" onClick={() => void run(false)}><Icon name="play" size={15} /> Watch the cut</button>}
              {cues.length > 0 && canRecord() && <button className="btn btn-lime btn-sm" onClick={() => void run(true)}>Export</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => setVideo(null)}>Other video</button>
            </>}
          </div>
        )}
        {video && cues.some((c) => c.text && c.reason !== "Silence" && c.text !== "Speech or sound") && <div className="row mt8 small"><Switch label="Put the words on the video" on={captions} onChange={(on) => { setDone(null); setCaptions(on); }} /> Put the words on the video</div>}
        {state === "exporting" && <p className="small muted mt8">This takes as long as the video itself. Keep this page open and in front.</p>}
        {done && file && <div className="card mt16"><b>Your cut is ready</b><video className="cut-video mt8" src={done.url} controls playsInline /><div className="row wrap mt8"><button className="btn btn-dark btn-sm" onClick={() => download(file, done.blob)}><Icon name="download" size={15} /> Download</button>{can("assets", "edit") && <button className="btn btn-ghost btn-sm" onClick={() => void saveToAssets(file, done.blob).then(() => toast("Saved to Assets"), (e) => toast(errMsg(e), "error"))}>Save to Assets</button>}</div></div>}
      </div>
      <div>
        {cues.length === 0 ? <Empty title="No cuts yet">Open a video and press Find silent parts, or run the app again with subtitles.</Empty> : <>
          <div className="row mb8"><b>{clock(left)}</b><span className="muted small">stays of {clock(total || cues.at(-1)!.end)}</span>{dirty && <button className="needs-edit btn btn-dark btn-sm right" disabled={working} onClick={() => void onSave(cues)}>Save cuts</button>}</div>
          <div className="cue-list">{cues.slice(0, 600).map((c, i) => (
            <label key={c.id} className={c.keep ? "cue" : "cue off"}>
              <input type="checkbox" checked={c.keep} disabled={working} onChange={(e) => change(cues.map((x, n) => (n === i ? { ...x, keep: e.target.checked } : x)))} />
              <span className="mono muted">{clock(c.start)}</span><span className="grow">{c.text}</span>{c.reason && <span className="badge plain">{c.reason}</span>}
            </label>
          ))}</div>
        </>}
      </div>
    </div>
  );
}
