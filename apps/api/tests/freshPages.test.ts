// A new build must reach browsers that already hold the old page, even when both files have the same size and date.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "vireo-pages-"));
process.env.VIREO_DB = path.join(dir, "test.db");
process.env.VIREO_WEB_DIST = dir;
const build = (text: string): void => {
  for (const f of ["index.html", "showcase.html"]) {
    writeFileSync(path.join(dir, f), text);
    utimesSync(path.join(dir, f), 1540000000, 1540000000);
  }
};

test("a browser with the old page gets the new one after a build", async () => {
  build("<p>2026</p>");
  const { createApp } = await import("../src/app.ts");
  const server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const url of ["/", "/help", "/showcase"]) {
      build("<p>2026</p>");
      const first = await fetch(base + url);
      assert.match(await first.text(), /2026/);
      const headers = { "if-none-match": first.headers.get("etag")!, "cache-control": "max-age=0" };
      assert.equal((await fetch(base + url, { headers })).status, 304, "unchanged page is not sent again");
      build("<p>2027</p>");
      const next = await fetch(base + url, { headers });
      assert.equal(next.status, 200, url);
      assert.match(await next.text(), /2027/);
    }
  } finally {
    server.close();
  }
});
