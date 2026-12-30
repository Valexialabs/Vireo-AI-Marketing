// 404 and error handlers for the API. Internal errors are logged, never leaked.
import type { NextFunction, Request, Response } from "express";

interface ErrorLike {
  type?: string;
  status?: number;
  message?: string;
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: "Not found" });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const e: ErrorLike = typeof err === "object" && err !== null ? (err as ErrorLike) : { message: String(err) };
  if (e.type === "entity.too.large") {
    res.status(413).json({ error: "Request body too large" });
    return;
  }
  if (e.type === "entity.parse.failed") {
    res.status(400).json({ error: "Malformed JSON" });
    return;
  }
  const status = e.status || 500;
  if (status >= 500) console.error(`[${req.method} ${req.originalUrl}]`, err);
  res.status(status).json({ error: status >= 500 ? "Internal server error" : e.message });
}
