// A small OpenID Connect provider for tests and for trying OAuth on your own
// computer without a Google or Microsoft account:
//   npm run oauth:demo   ->  http://localhost:4700
// It signs in anyone as anyone. Never use it for a real workspace.
import express from "express";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const DEMO_CLIENT = { id: "vireo-demo", secret: "vireo-demo-secret" };

export interface MockUser {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

const html = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startMockOAuth({ port = 0, autoUser }: { port?: number; autoUser?: () => MockUser } = {}): Promise<{ issuer: string; server: http.Server }> {
  const app = express();
  const codes = new Map<string, { user: MockUser; challenge: string; redirectUri: string }>();
  const tokens = new Map<string, MockUser>();
  let issuer = "";
  app.use(express.urlencoded({ extended: false }));

  app.get("/.well-known/openid-configuration", (req, res) => {
    res.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/userinfo`, token_endpoint_auth_methods_supported: ["client_secret_post"] });
  });

  const finish = (res: express.Response, q: Record<string, string>, user: MockUser) => {
    const code = randomBytes(16).toString("hex");
    codes.set(code, { user, challenge: q.code_challenge!, redirectUri: q.redirect_uri! });
    const back = new URL(q.redirect_uri!);
    back.searchParams.set("code", code);
    back.searchParams.set("state", q.state!);
    res.redirect(303, back.toString());
  };

  app.get("/authorize", (req, res) => {
    const q = req.query as Record<string, string>;
    if (q.client_id !== DEMO_CLIENT.id || q.response_type !== "code" || q.code_challenge_method !== "S256" || !q.code_challenge || !q.state) return res.status(400).send("Bad authorization request");
    if (autoUser) return finish(res, q, autoUser());
    const hidden = ["redirect_uri", "state", "code_challenge"].map((k) => `<input type="hidden" name="${k}" value="${html(q[k] ?? "")}">`).join("");
    res.send(`<!doctype html><meta name="viewport" content="width=device-width"><title>Demo sign-in</title>
      <body style="font:16px system-ui;display:grid;place-items:center;min-height:90vh;background:#f3f5f7"><form method="post" action="/authorize" style="background:#fff;padding:28px;border-radius:14px;width:320px;display:grid;gap:12px">
      <b>Demo sign-in (not real)</b><label>Email<br><input name="email" type="email" required autofocus style="width:100%;padding:8px;box-sizing:border-box"></label>
      <label>Name<br><input name="name" style="width:100%;padding:8px;box-sizing:border-box"></label>${hidden}<button style="padding:10px">Continue</button></form>`);
  });
  app.post("/authorize", (req, res) => {
    const email = String(req.body.email ?? "").toLowerCase();
    finish(res, req.body, { sub: createHash("sha256").update(email).digest("hex").slice(0, 20), email, email_verified: true, name: String(req.body.name ?? "") });
  });

  app.post("/token", (req, res) => {
    const b = req.body as Record<string, string>;
    const grant = codes.get(b.code ?? "");
    codes.delete(b.code ?? "");
    const pkce = createHash("sha256").update(b.code_verifier ?? "").digest("base64url");
    if (b.client_id !== DEMO_CLIENT.id || b.client_secret !== DEMO_CLIENT.secret) return res.status(401).json({ error: "invalid_client" });
    if (!grant || grant.challenge !== pkce || grant.redirectUri !== b.redirect_uri || b.grant_type !== "authorization_code") return res.status(400).json({ error: "invalid_grant" });
    const token = randomBytes(16).toString("hex");
    tokens.set(token, grant.user);
    res.json({ access_token: token, token_type: "Bearer", expires_in: 300 });
  });
  app.get("/userinfo", (req, res) => {
    const user = tokens.get((req.get("authorization") ?? "").replace(/^Bearer /, ""));
    if (!user) return res.status(401).json({ error: "invalid_token" });
    res.json(user);
  });

  const server = app.listen(port, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  issuer = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { issuer, server };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.NODE_ENV === "production") throw new Error("The demo provider signs in anyone. Do not run it in production.");
  const { issuer } = await startMockOAuth({ port: Number(process.env.OAUTH_DEMO_PORT) || 4700 });
  console.log(`Demo OAuth provider running. In Vireo open Users & access > OAuth sign-in > Company SSO and enter:\n  Issuer URL     ${issuer}\n  Client ID      ${DEMO_CLIENT.id}\n  Client secret  ${DEMO_CLIENT.secret}`);
}
