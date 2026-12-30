// Drawing ads and video scenes on a canvas. The same code draws the preview and the finished file.
import type { Ad, Layer, Video } from "@vireo/ai/apps/types";

export const SIZES: Record<Ad["format"], [w: number, h: number]> = { square: [1080, 1080], portrait: [1080, 1350], story: [1080, 1920], wide: [1200, 628] };
const FONT = '"Space Grotesk", Inter, system-ui, sans-serif';
type Ctx = CanvasRenderingContext2D;

function wrap(ctx: Ctx, text: string, width: number): string[] {
  const out: string[] = [];
  for (const part of text.split("\n")) {
    let line = "";
    for (const w of part.split(/\s+/)) {
      const next = line ? `${line} ${w}` : w;
      if (line && ctx.measureText(next).width > width) {
        out.push(line);
        line = w;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}
/** Set the largest font that makes the text fit its box, at most `size`. */
function fitText(ctx: Ctx, text: string, w: number, h: number, size: number, weight: number): { lines: string[]; size: number } {
  for (let s = size; ; s = Math.floor(s * 0.93)) {
    ctx.font = `${weight} ${s}px ${FONT}`;
    const lines = wrap(ctx, text, w);
    if (s <= 12 || (lines.length * s * 1.12 <= h && lines.every((l) => ctx.measureText(l).width <= w))) return { lines, size: s };
  }
}
function drawLayer(ctx: Ctx, l: Layer, W: number, H: number, images: Map<string, HTMLImageElement>): void {
  const [x, y, w, h] = [(l.x / 100) * W, (l.y / 100) * H, (l.w / 100) * W, (l.h / 100) * H];
  if (l.kind === "shape") {
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(w, h) * 0.28);
    ctx.fill();
  } else if (l.kind === "image") {
    const img = images.get(l.src);
    if (!img) return;
    const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const [iw, ih] = [img.naturalWidth * s, img.naturalHeight * s];
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  } else if (l.text) {
    const f = fitText(ctx, l.text, w, h, Math.round((l.size / 100) * Math.min(W, H)), l.bold ? 700 : 500);
    ctx.fillStyle = l.color;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    f.lines.forEach((t, i) => ctx.fillText(t, x, y + i * f.size * 1.12));
  }
}
export function drawAd(canvas: HTMLCanvasElement, ad: Ad, images: Map<string, HTMLImageElement>, scale = 1): void {
  const [W, H] = SIZES[ad.format];
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.fillStyle = ad.bg;
  ctx.fillRect(0, 0, W, H);
  for (const l of ad.layers) drawLayer(ctx, l, W, H, images);
}

// ------------------------------------------------------------------ video
export const VIDEO_W = 720;
export const VIDEO_H = 1280;
export const videoLength = (v: Pick<Video, "scenes">): number => v.scenes.reduce((s, x) => s + x.seconds, 0);
export function sceneAt(v: Pick<Video, "scenes">, t: number): { index: number; into: number } {
  let from = 0;
  for (const [index, s] of v.scenes.entries()) {
    if (t < from + s.seconds || index === v.scenes.length - 1) return { index, into: Math.min(s.seconds, t - from) };
    from += s.seconds;
  }
  return { index: 0, into: 0 };
}
const light = (hex: string): boolean => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11 > 150;
};
const ease = (x: number): number => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
/** One moment of an animated video. */
export function drawVideo(ctx: Ctx, v: Video, t: number): void {
  const [W, H] = [VIDEO_W, VIDEO_H];
  const { index, into } = sceneAt(v, t);
  const s = v.scenes[index];
  const story = v.style === "story";
  ctx.globalAlpha = 1;
  ctx.fillStyle = v.bg;
  ctx.fillRect(0, 0, W, H);
  // A slow circle behind everything keeps the picture alive.
  ctx.fillStyle = v.accent;
  ctx.globalAlpha = story ? 0.28 : 0.14;
  ctx.beginPath();
  ctx.arc(W * (0.5 + 0.28 * Math.sin(t * 0.7 + index)), H * (story ? 0.36 : 0.2) + 40 * Math.cos(t * 0.9), W * (0.36 + 0.04 * Math.sin(t * 1.3)), 0, 7);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (!s) return;
  const come = ease(into / 0.45);
  if (s.emoji) {
    const size = story ? 300 : 150;
    ctx.save();
    ctx.translate(W / 2 + (story ? Math.sin(t * 2) * 14 : 0), H * (story ? 0.36 : 0.27) + (1 - come) * 90 + Math.sin(t * 3) * (story ? 16 : 6));
    ctx.rotate(story ? Math.sin(t * 2.2) * 0.07 : 0);
    ctx.scale(0.6 + 0.4 * come, 0.6 + 0.4 * come);
    ctx.font = `${size}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#000";
    ctx.fillText(s.emoji, 0, 0);
    ctx.restore();
  }
  // The words appear one after another.
  const box = { x: 60, y: H * (story ? 0.62 : 0.4), w: W - 120, h: H * (story ? 0.26 : 0.42) };
  const f = fitText(ctx, s.text, box.w, box.h, story ? 60 : 78, 700);
  const total = s.text.split(/\s+/).length;
  const shown = Math.ceil(total * Math.min(1, into / Math.max(0.4, s.seconds * 0.45)));
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  let n = 0;
  f.lines.forEach((l, i) => {
    const w = l.split(" ");
    const part = w.slice(0, Math.max(0, shown - n)).join(" ");
    n += w.length;
    ctx.fillStyle = light(v.bg) ? "#10231a" : "#ffffff";
    ctx.fillText(part, W / 2, box.y + i * f.size * 1.16 + (1 - come) * 30);
  });
  ctx.fillStyle = v.accent;
  ctx.fillRect(0, H - 12, W * Math.min(1, t / Math.max(0.1, videoLength(v))), 12);
}
/** Captions on a recording: white words on a dark band. */
export function drawCaption(ctx: Ctx, text: string, W: number, H: number): void {
  if (!text) return;
  const size = Math.round(Math.min(W, H) * 0.062);
  const f = fitText(ctx, text, W * 0.84, H * 0.2, size, 700);
  const lh = f.size * 1.25;
  const top = H * 0.8 - (f.lines.length * lh) / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  f.lines.forEach((l, i) => {
    const w = ctx.measureText(l).width + f.size;
    ctx.fillStyle = "rgba(8,37,26,.82)";
    ctx.beginPath();
    ctx.roundRect(W / 2 - w / 2, top + i * lh, w, lh, 10);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillText(l, W / 2, top + (i + 0.54) * lh);
  });
}
/** Draw a camera or video picture so it fills the frame. */
export function drawCover(ctx: Ctx, el: HTMLVideoElement, W: number, H: number): void {
  if (!el.videoWidth) return;
  const s = Math.max(W / el.videoWidth, H / el.videoHeight);
  const [w, h] = [el.videoWidth * s, el.videoHeight * s];
  ctx.drawImage(el, (W - w) / 2, (H - h) / 2, w, h);
}

// ------------------------------------------------------------------ recording
// MP4 first: most social sites ask for it. Firefox and older browsers make WebM.
const TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
export const canRecord = (): boolean => typeof MediaRecorder !== "undefined" && TYPES.some((t) => MediaRecorder.isTypeSupported(t));
export const extensionOf = (b: Blob): string => (b.type.includes("mp4") ? "mp4" : "webm");
export interface Recording { recorder: MediaRecorder; stop: () => Promise<Blob> }
/** The first recording can take seconds to get going, and the browser drops what is drawn before that. A throwaway recording wakes it up. */
async function wakeRecorder(type: string, width: number, height: number): Promise<void> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType: type });
  let n = 0;
  const timer = setInterval(() => { ctx.fillStyle = n++ % 2 ? "#000" : "#fff"; ctx.fillRect(0, 0, width, height); }, 1000 / 30);
  await new Promise<void>((resolve) => { recorder.onstart = recorder.onerror = () => resolve(); setTimeout(resolve, 8000); recorder.start(100); });
  clearInterval(timer);
  if (recorder.state !== "inactive") recorder.stop();
  stream.getTracks().forEach((t) => t.stop());
}
/** Records a canvas, with sound when given. `stop` gives the finished file. */
export async function recordCanvas(canvas: HTMLCanvasElement, sound: MediaStreamTrack[] = []): Promise<Recording> {
  const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This browser can't make videos. Use a recent Chrome, Edge, Firefox or Safari.");
  await wakeRecorder(type, canvas.width, canvas.height);
  const stream = canvas.captureStream(30);
  for (const t of sound) stream.addTrack(t);
  const parts: Blob[] = [];
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 });
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  // The browser can need a second before it really records. Stopping earlier gives an empty file.
  let failed = false;
  const started = new Promise<void>((resolve) => { recorder.onstart = () => resolve(); recorder.onerror = () => { failed = true; resolve(); }; setTimeout(resolve, 5000); });
  recorder.start(1000);
  return {
    recorder,
    stop: async () => {
      await started;
      if (recorder.state !== "inactive") await new Promise<void>((resolve) => { recorder.onstop = () => resolve(); recorder.stop(); });
      stream.getTracks().forEach((t) => t.stop());
      const file = new Blob(parts, { type: type.split(";")[0] });
      if (failed || !file.size) throw new Error("The browser could not make this video. Please try again.");
      return file;
    },
  };
}
