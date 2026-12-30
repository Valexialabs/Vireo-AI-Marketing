// Small helpers shared by every route module.
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { all } from "@vireo/db";
import type { AudienceRow, Env } from "@vireo/db";
import type { AudienceMap } from "@vireo/engine";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg: string): HttpError => new HttpError(400, msg);
export const notFound = (what: string): HttpError => new HttpError(404, `${what} not found`);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
/** Wrap a handler so thrown errors and rejected promises reach the error middleware. */
export const wrap =
  (fn: Handler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch(next);
  };
export const idParam = (req: Request): number => Number(req.params.id);

export const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
export const ENVS: readonly Env[] = ["development", "production"];
export const isEnv = (v: unknown): v is Env => typeof v === "string" && (ENVS as readonly string[]).includes(v);
export const slugify = (s: unknown): string =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
export const audienceMap = (): AudienceMap => new Map(all<AudienceRow>("SELECT * FROM audiences").map((a) => [a.id, a]));

/** A link that is safe to put on a page: a full web address or a path on this site. Null when it is not. */
export function safeLink(v: unknown): string | null {
  const s = String(v ?? "").trim().slice(0, 2000);
  return /^https?:\/\/[^\s]+$/i.test(s) || /^\/(?![\/\\])\S*$/.test(s) || /^#[\w-]*$/.test(s) ? s : null;
}
/** A percentage from a form, kept between min and max. */
export const percent = (v: unknown, fallback: number, min = 0, max = 100): number => {
  const n = v === "" || v == null ? fallback : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** A parsed JSON request body. Route validators check each field before use. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = Record<string, any>;

/** A string query parameter, or undefined. */
export const queryString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
