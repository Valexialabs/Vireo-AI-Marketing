// MCP server: lets AI apps such as Claude read the workspace, and make drafts when an
// admin allows it. JSON-RPC over HTTP, one request per call, no sessions.
import { timingSafeEqual } from "node:crypto";
import express from "express";
import type { Request } from "express";
import { actorContext, deleteSetting, getSetting, logActivity, setSetting } from "@vireo/db";
import { TOOLS, callTool, isWriteTool, toolDefs } from "@vireo/ai";
import type { ToolContext } from "@vireo/ai";
import { wrap } from "../lib/http.ts";
import { randomToken, sha256 } from "../services/crypto.ts";
import { setting } from "../services/settings.ts";

export const router = express.Router();
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const HASH = "mcp_key_hash";
const WRITES = "mcp_writes";

const status = () => ({ on: !!getSetting(HASH), writes: getSetting(WRITES) === "true", tools: toolDefs(Object.keys(TOOLS)).map((t) => ({ name: t.name, description: t.description, write: isWriteTool(t.name) })) });
// These settings are not in the permission table, so only admins can open them.
router.get("/settings/mcp", (req, res) => res.json(status()));
router.post(
  "/settings/mcp/key",
  wrap((req, res) => {
    const key = `vmcp_${randomToken(24)}`;
    setSetting(HASH, sha256(key));
    logActivity("settings", "MCP key created");
    res.json({ ...status(), key }); // shown once; only the hash is kept
  }),
);
router.put(
  "/settings/mcp",
  wrap((req, res) => {
    setSetting(WRITES, req.body?.writes === true);
    logActivity("settings", `MCP clients ${req.body?.writes === true ? "may" : "may not"} create drafts`);
    res.json(status());
  }),
);
router.delete(
  "/settings/mcp",
  wrap((req, res) => {
    deleteSetting(HASH);
    logActivity("settings", "MCP access switched off");
    res.json(status());
  }),
);

function allowed(req: Request): boolean {
  const hash = getSetting(HASH);
  const key = /^Bearer (.+)$/i.exec(req.get("authorization") ?? "")?.[1];
  return !!hash && !!key && timingSafeEqual(Buffer.from(hash), Buffer.from(sha256(key)));
}

router.all(
  "/mcp",
  wrap(async (req, res) => {
    if (req.method !== "POST") return res.status(405).set("Allow", "POST").json({ error: "Use POST" });
    if (!allowed(req)) return res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Invalid or missing MCP key" });
    const m = req.body;
    const fail = (code: number, message: string, http = 200, data?: unknown) => res.status(http).json({ jsonrpc: "2.0", id: m?.id ?? null, error: { code, message, ...(data ? { data } : {}) } });
    if (!m || Array.isArray(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(-32600, "Send one JSON-RPC 2.0 request", 400);
    const version = req.get("mcp-protocol-version");
    if (version && m.method !== "initialize" && !VERSIONS.includes(version)) return fail(-32602, `Unsupported protocol version ${version}`, 400, { supported: VERSIONS });
    if (m.id === undefined) return res.status(202).end(); // a notification needs no answer
    const ok = (result: unknown) => res.json({ jsonrpc: "2.0", id: m.id, result });
    const writes = getSetting(WRITES) === "true";
    switch (m.method) {
      case "initialize":
        return ok({
          protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "vireo", title: `Vireo (${setting("workspaceName")})`, version: "1.0.0" },
          instructions: "Vireo is a digital experience platform: tests, feature flags, personalization, content, commerce and analytics. Anything you create is a draft that a person reviews.",
        });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: toolDefs(Object.keys(TOOLS).filter((n) => writes || !isWriteTool(n))).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: !isWriteTool(t.name), destructiveHint: false } })) });
      case "tools/call": {
        const name = String(m.params?.name ?? "");
        if (!Object.hasOwn(TOOLS, name) || (isWriteTool(name) && !writes)) return fail(-32602, `Unknown tool: ${name}`);
        const ctx: ToolContext = { agentName: "MCP client", allowWrites: writes, steps: [], actions: [], action: (a) => void ctx.actions.push(a), recordTool: () => undefined };
        const r = await actorContext.run("MCP client", () => callTool(name, m.params?.arguments, ctx));
        return ok({ content: [{ type: "text", text: r.ok ? JSON.stringify(r.result) : r.error }], isError: !r.ok });
      }
      default:
        return fail(-32601, `Unknown method ${m.method}`);
    }
  }),
);
