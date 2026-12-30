// Growth apps: ready-made marketing tools. A person fills in a short form, the app's
// agent does the work, and the result is made of blocks the page can show and edit.

export type Cell = string | number | null;
export type Row = Record<string, Cell>;

export interface Field {
  key: string;
  label: string;
  /** csv: a file or pasted table. list: one item per line. image: a picture from Assets. */
  kind: "text" | "area" | "url" | "list" | "select" | "csv" | "image" | "toggle";
  hint?: string;
  placeholder?: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  /** Filled in by "Try an example". */
  sample?: string;
}

export interface Column {
  key: string;
  label: string;
  kind?: "number" | "money" | "percent" | "link" | "long";
}
export type Tone = "good" | "bad" | "info";
export interface ActionItem {
  id: string;
  title: string;
  detail: string;
  tag: string;
  tone: Tone;
  status: "open" | "approved" | "dismissed";
}
export interface Article {
  title: string;
  description: string;
  body: string;
  keyword: string;
}
export interface Message {
  to: string;
  label: string;
  subject: string;
  body: string;
}
/** One part of an ad. Positions and sizes are percent of the picture. */
export interface Layer {
  id: string;
  kind: "text" | "image" | "shape";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  size: number;
  bold: boolean;
  color: string;
  src: string;
}
export interface Ad {
  id: string;
  name: string;
  angle: string;
  format: "square" | "portrait" | "story" | "wide";
  bg: string;
  layers: Layer[];
}
export interface Scene {
  text: string;
  emoji: string;
  seconds: number;
}
export interface Video {
  id: string;
  title: string;
  /** What the person says out loud. */
  script: string;
  caption: string;
  style: "motion" | "story" | "talking";
  bg: string;
  accent: string;
  scenes: Scene[];
}
export interface Cue {
  id: string;
  start: number;
  end: number;
  text: string;
  keep: boolean;
  reason: string;
}
export type Block =
  | { id: string; type: "stats"; items: { label: string; value: string; sub?: string }[] }
  | { id: string; type: "line"; title: string; series: { key: string; label: string }[]; data: ({ x: string } & Record<string, Cell>)[]; money?: boolean }
  | { id: string; type: "bars"; title: string; items: { label: string; value: number; sub?: string }[]; money?: boolean }
  | { id: string; type: "table"; title: string; columns: Column[]; rows: Row[]; note?: string }
  | { id: string; type: "actions"; title: string; note?: string; items: ActionItem[]; /** Each item is an idea that can be tested on this page. */ testPage?: string }
  | { id: string; type: "article"; title: string; article: Article }
  | { id: string; type: "messages"; title: string; note?: string; items: Message[] }
  | { id: string; type: "ads"; title: string; items: Ad[] }
  | { id: string; type: "videos"; title: string; items: Video[] }
  | { id: string; type: "cuts"; title: string; cues: Cue[] }
  | { id: string; type: "notes"; title: string; items: { title: string; text: string; link?: string }[] };
export type BlockType = Block["type"];

export interface AppResult {
  summary: string;
  blocks: Block[];
  /** The number to follow over time. */
  metric?: { label: string; value: number };
}

export const CATEGORIES = ["Analytics", "SEO", "Content", "Ads", "Outbound", "Video", "Social", "Creative", "Product"] as const;
export type Category = (typeof CATEGORIES)[number];

export type Schema = Record<string, unknown>;
export interface AppContext {
  /** What was filled in, trimmed. */
  text(key: string): string;
  list(key: string, max?: number): string[];
  on(key: string): boolean;
  /** Rows of a pasted or uploaded table. */
  csv(key: string): Row[];
  /** Tell the person what is happening. */
  step(message: string): void;
  /** Something the person should know about this result. */
  note(message: string): void;
  /** Ask Claude for data in a fixed shape; without Claude, use the rules. */
  write<T>(prompt: string, schema: Schema, rules: () => T): Promise<T>;
  /** Live web research, or null without Claude. */
  research(prompt: string, maxSearches?: number): Promise<{ text: string; sources: { url: string; title: string }[] } | null>;
  /** For apps that let another agent do the work: Claude was used. */
  usedClaude(): void;
  /** The result of the last run, when there was one. */
  previous: AppResult | null;
  useAI: boolean;
}

export interface AppDef {
  id: string;
  name: string;
  tagline: string;
  /** What it does, in a sentence or two. */
  description: string;
  categories: Category[];
  icon: string;
  agent: string;
  button: string;
  inputs: Field[];
  /** Also needs access to this area, because it shows that kind of data. */
  needs?: "customers" | "analytics" | "agents";
  /** Makes sense to run again every day or week. */
  repeat?: boolean;
  /** Can't do its main job without Claude. */
  bestWithClaude?: string;
  run(c: AppContext): Promise<AppResult>;
}
export type PublicApp = Omit<AppDef, "run">;
