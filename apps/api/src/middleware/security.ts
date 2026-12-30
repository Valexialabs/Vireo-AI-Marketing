// Security headers and cross-site request protection.
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.ts";

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // React style attributes + Google Fonts CSS
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob:", // the video tools play and record files that stay in the browser
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  // Only the workspace itself may ask for the camera, to record a video ad. Published pages may not.
  const own = req.path.startsWith("/p/") ? "()" : "(self)";
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": `camera=${own}, microphone=${own}, geolocation=(), payment=()`,
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups", // the visual editor talks to the page it opens
    "Content-Security-Policy": CSP,
  });
  if (config.isProduction && req.secure) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
}

/**
 * Block cross-site writes to the admin API. Browsers send an Origin header on
 * cross-origin requests; it must match this host or an allowed origin. Writes
 * must also be JSON, which plain HTML forms cannot send.
 */
export function sameOriginWrites(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  const origin = req.get("origin");
  if (origin) {
    let ok = config.allowedOrigins.includes(origin);
    try {
      ok ||= new URL(origin).host === req.get("host");
    } catch {
      ok = false;
    }
    if (!ok) {
      res.status(403).json({ error: "Cross-origin request blocked" });
      return;
    }
  }
  const len = Number(req.get("content-length") || 0);
  if (len > 0 && !req.is("application/json")) {
    res.status(415).json({ error: "Send JSON (content-type: application/json)" });
    return;
  }
  next();
}
