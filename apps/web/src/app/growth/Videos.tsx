// Short videos: play, change the scenes, record yourself with the script on screen, and export.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Scene, Video } from "@vireo/ai/apps/types";
import { errMsg } from "../../api.ts";
import { Badge, Field, Icon, Modal, Spinner, useSave, useToast } from "../../ui.tsx";
import { useAuth } from "../AuthGate.tsx";
import { VIDEO_H, VIDEO_W, canRecord, drawCaption, drawCover, drawVideo, extensionOf, recordCanvas, sceneAt, videoLength } from "./draw.ts";
import { download, fileName, saveToAssets } from "./files.ts";

const secs = (n: number): string => `${Math.round(n)} s`;
/** Draw once a frame while the video plays. Also works, slower, while the tab is in the background. */
function runFrames(draw: (t: number) => void, length: number, done: () => void): () => void {
  const start = performance.now();
  const timer = setInterval(() => {
    const t = (performance.now() - start) / 1000;
    draw(Math.min(t, length));
    if (t >= length) { clearInterval(timer); done(); }
  }, 1000 / 30);
  return () => clearInterval(timer);
}
export function Videos({ items, onSave }: { items: Video[]; onSave: (items: Video[]) => Promise<boolean> }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <div className="ad-grid">
        {items.map((v, i) => (
          <div key={v.id} className="ad-card">
            <button type="button" className="ad-pic tall" onClick={() => setOpen(i)} aria-label={`Open ${v.title}`}><Still video={v} /><span className="play-mark"><Icon name="play" size={22} /></span></button>
            <b>{v.title}</b>
            <p className="small muted">{v.scenes.length} scenes, {secs(videoLength(v))}</p>
          </div>
        ))}
      </div>
      {open !== null && items[open] && <Studio video={items[open]} onClose={() => setOpen(null)} onSave={(v) => onSave(items.map((x, i) => (i === open ? v : x)))} />}
    </>
  );
}
function Still({ video }: { video: Video }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
    const show = () => drawVideo(ctx, video, Math.max(0, (video.scenes[0]?.seconds ?? 1) - 0.05));
    show();
    void document.fonts.ready.then(show);
  }, [video]);
  return <canvas ref={ref} width={VIDEO_W / 2} height={VIDEO_H / 2} />;
}

function Studio({ video: start, onClose, onSave }: { video: Video; onClose: () => void; onSave: (v: Video) => Promise<boolean> }) {
  const toast = useToast();
  const { can } = useAuth();
  const { save, busy } = useSave();
  const [v, setV] = useState(start);
  const [mode, setMode] = useState<"idle" | "playing" | "exporting" | "camera" | "recording">("idle");
  const [gettingReady, setGettingReady] = useState(false);
  const [at, setAt] = useState(0);
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  const job = useRef(0); // goes up when the person stops or closes, so a recording that is still getting ready ends
  const camera = useRef<{ stream: MediaStream; el: HTMLVideoElement } | null>(null);
  const length = videoLength(v);
  const dirty = JSON.stringify(v) !== JSON.stringify(start);

  const still = useCallback(() => { const ctx = canvas.current?.getContext("2d"); if (ctx) drawVideo(ctx, v, Math.max(0, (v.scenes[0]?.seconds ?? 1) - 0.05)); }, [v]);
  useEffect(() => { if (mode === "idle" && !file) still(); }, [mode, file, still]);
  const cameraOff = () => { camera.current?.stream.getTracks().forEach((t) => t.stop()); camera.current = null; };
  useEffect(() => () => { job.current++; cancel.current?.(); cameraOff(); }, []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  const keep = (blob: Blob) => setFile({ blob, url: URL.createObjectURL(blob) });

  const play = () => {
    const ctx = canvas.current!.getContext("2d")!;
    setMode("playing");
    cancel.current = runFrames((t) => { drawVideo(ctx, v, t); setAt(t); }, length, () => setMode("idle"));
  };
  const stopAll = () => { job.current++; cancel.current?.(); cancel.current = null; cameraOff(); setAt(0); setMode("idle"); };
  const exportIt = async () => {
    const id = ++job.current;
    setMode("exporting");
    try {
      const ctx = canvas.current!.getContext("2d")!;
      const rec = await recordCanvas(canvas.current!);
      if (id !== job.current) return void rec.stop().catch(() => {});
      const stop = runFrames((t) => { drawVideo(ctx, v, t); setAt(t); }, length, () => void rec.stop().then(keep, (e) => toast(errMsg(e), "error")).then(() => setMode("idle")));
      cancel.current = () => { stop(); rec.stop().catch(() => {}); };
    } catch (e) { toast(errMsg(e), "error"); setMode("idle"); }
  };
  const openCamera = async () => {
    setFile(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
      const el = document.createElement("video");
      el.srcObject = stream;
      el.muted = true;
      el.playsInline = true;
      await el.play();
      camera.current = { stream, el };
      setMode("camera");
      const ctx = canvas.current!.getContext("2d")!;
      const timer = setInterval(() => drawCover(ctx, el, VIDEO_W, VIDEO_H), 1000 / 30);
      cancel.current = () => clearInterval(timer);
    } catch {
      toast("The camera or microphone could not be opened. Allow both in your browser, and check that one is connected.", "error");
    }
  };
  const record = async () => {
    const cam = camera.current;
    if (!cam) return;
    const id = ++job.current;
    setGettingReady(true);
    try {
      const ctx = canvas.current!.getContext("2d")!;
      const rec = await recordCanvas(canvas.current!, cam.stream.getAudioTracks());
      if (id !== job.current) return void rec.stop().catch(() => {});
      cancel.current?.();
      setMode("recording");
      const finish = () => { cancel.current = null; void rec.stop().then(keep, (e) => toast(errMsg(e), "error")).then(() => { cameraOff(); setAt(0); setMode("idle"); }); };
      const stop = runFrames((t) => { drawCover(ctx, cam.el, VIDEO_W, VIDEO_H); drawCaption(ctx, v.scenes[sceneAt(v, t).index]?.text ?? "", VIDEO_W, VIDEO_H); setAt(t); }, length + 0.6, finish);
      cancel.current = () => { stop(); finish(); };
    } catch (e) { toast(errMsg(e), "error"); } finally { setGettingReady(false); }
  };
  const scene = (i: number, c: Partial<Scene>) => { setFile(null); setV({ ...v, scenes: v.scenes.map((s, n) => (n === i ? { ...s, ...c } : s)) }); };
  const working = mode !== "idle";
  const now = sceneAt(v, at).index;
  const close = () => { if (!dirty || confirm("Close without saving your changes?")) onClose(); };
  return (
    <Modal wide title={v.title} onClose={close} footer={
      <>
        {file && <button className="btn btn-ghost" onClick={() => download(`${fileName(v.title)}.${extensionOf(file.blob)}`, file.blob)}><Icon name="download" /> Download video</button>}
        {file && can("assets", "edit") && <button className="btn btn-ghost" disabled={busy} onClick={() => void save(() => saveToAssets(`${v.title}.${extensionOf(file.blob)}`, file.blob), "Saved to Assets")}>{busy ? <Spinner /> : null} Save to Assets</button>}
        <button className="needs-edit btn btn-dark" disabled={!dirty || working} onClick={() => void onSave(v).then((ok) => ok && onClose())}>Save changes</button>
      </>
    }>
      <div className="ad-editor">
        <div>
          <div className="video-stage">
            {file ? <video src={file.url} controls playsInline /> : <canvas ref={canvas} width={VIDEO_W} height={VIDEO_H} />}
            {(mode === "recording" || mode === "camera") && <div className="prompter"><span className="done">{mode === "recording" ? v.scenes[now - 1]?.text : ""}</span><b>{v.scenes[mode === "recording" ? now : 0]?.text}</b><span>{v.scenes[(mode === "recording" ? now : 0) + 1]?.text}</span></div>}
          </div>
          <div className="row wrap mt8">
            {mode === "idle" && !file && <button className="btn btn-dark btn-sm" onClick={play}><Icon name="play" size={15} /> Play</button>}
            {mode === "idle" && !file && canRecord() && <button className="btn btn-lime btn-sm" onClick={() => void exportIt()}>Make video file</button>}
            {mode === "idle" && file && <button className="btn btn-ghost btn-sm" onClick={() => setFile(null)}>Back to the scenes</button>}
            {mode === "idle" && v.style === "talking" && canRecord() && <button className="btn btn-dark btn-sm" onClick={() => void openCamera()}><Icon name="user" size={15} /> {file ? "Record again" : "Record myself"}</button>}
            {mode === "camera" && <button className="btn btn-lime btn-sm" disabled={gettingReady} onClick={() => void record()}>{gettingReady ? <><Spinner /> Getting ready…</> : "Start recording"}</button>}
            {mode === "recording" && <button className="btn btn-danger btn-sm" onClick={() => cancel.current?.()}>Finish now</button>}
            {(mode === "playing" || mode === "camera") && <button className="btn btn-ghost btn-sm" onClick={stopAll}>Stop</button>}
            {mode === "exporting" && <><Spinner /> <span className="small">Making the file: {secs(at)} of {secs(length)}. Keep this page open.</span></>}
          </div>
          <p className="small muted mt8">{v.style === "talking" ? "Read the bold line out loud while you record. The captions are part of the video, and nothing is uploaded until you save it to Assets." : "The video has no sound, so you can add music where you post it."}</p>
        </div>
        <fieldset className="plain-set" disabled={working}>
          <Field label="Scenes" hint={`${secs(length)} in total`}>
            <div className="scene-list">{v.scenes.map((s, i) => (
              <div key={i} className={working && now === i ? "scene on" : "scene"}>
                <input className="input emoji" aria-label={`Picture of scene ${i + 1}`} value={s.emoji} maxLength={8} onChange={(e) => scene(i, { emoji: e.target.value })} />
                <textarea className="input" rows={2} aria-label={`Text of scene ${i + 1}`} value={s.text} onChange={(e) => scene(i, { text: e.target.value })} />
                <input className="input secs" type="number" min={0.5} max={20} step={0.5} aria-label={`Seconds of scene ${i + 1}`} value={s.seconds} onChange={(e) => scene(i, { seconds: Math.min(20, Math.max(0.5, Number(e.target.value) || 1)) })} />
                <button type="button" className="needs-edit x" aria-label={`Remove scene ${i + 1}`} disabled={v.scenes.length < 2} onClick={() => { setFile(null); setV({ ...v, scenes: v.scenes.filter((_, n) => n !== i) }); }}>×</button>
              </div>
            ))}</div>
          </Field>
          <div className="row wrap mb16 needs-edit">
            <button type="button" className="btn btn-ghost btn-sm" disabled={v.scenes.length >= 60} onClick={() => setV({ ...v, scenes: [...v.scenes, { text: "New scene", emoji: "✨", seconds: 2 }] })}><Icon name="plus" size={15} /> Scene</button>
            <label className="row small">Background <input type="color" aria-label="Background colour" value={v.bg} onChange={(e) => { setFile(null); setV({ ...v, bg: e.target.value }); }} /></label>
            <label className="row small">Accent <input type="color" aria-label="Accent colour" value={v.accent} onChange={(e) => { setFile(null); setV({ ...v, accent: e.target.value }); }} /></label>
          </div>
          <Field label="Text to post with it"><textarea className="input" aria-label="Text to post with it" rows={4} value={v.caption} onChange={(e) => setV({ ...v, caption: e.target.value })} /></Field>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void navigator.clipboard?.writeText(v.caption).then(() => toast("Copied"))}>Copy text</button>
        </fieldset>
      </div>
      {mode === "recording" && <p className="mt8"><Badge status="on">Recording</Badge></p>}
    </Modal>
  );
}
