// Consistent online backup of the SQLite database, safe while the server is running.
//   npm run backup                      -> <data dir>/backups/vireo-<timestamp>.db, keeps the newest 14
//   npm run backup -- D:/backups/x.db   -> a specific file
// Restore: stop the server, replace vireo.db with a backup file, start the server.
import { db, DB_PATH } from "@vireo/db";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const KEEP = Number(process.env.VIREO_BACKUP_KEEP || 14);
const dir = path.join(path.dirname(DB_PATH), "backups");
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const target = path.resolve(process.argv[2] || path.join(dir, `vireo-${stamp}.db`));

mkdirSync(path.dirname(target), { recursive: true });
// VACUUM INTO writes a compact, transactionally consistent copy without blocking readers.
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
console.log(`Backup written: ${target} (${(statSync(target).size / 1024).toFixed(0)} KB)`);

if (!process.argv[2]) {
  const old = readdirSync(dir)
    .filter((f) => /^vireo-.*\.db$/.test(f))
    .sort()
    .reverse()
    .slice(KEEP);
  for (const f of old) rmSync(path.join(dir, f));
  if (old.length) console.log(`Removed ${old.length} old backup(s); keeping the newest ${KEEP}.`);
}
