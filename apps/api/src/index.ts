// Vireo API entry point: validate config, prepare the database, start the HTTP
// server and background jobs, and shut down cleanly on SIGTERM/SIGINT.
import { count, closeDb } from "@vireo/db";
import { seed, seedSuite, seedTools, seedPages, seedCustomers, seedMarketing } from "@vireo/engine/seed";
import { config, validateConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { sdkKey } from "./services/sdkKey.ts";
import { startScheduler, stopScheduler } from "./services/scheduler.ts";
import { startWebhooks } from "./services/webhooks.ts";
import { closeUnfinishedApps } from "./services/growthApps.ts";
import { listenForWorkflows } from "./services/workflows.ts";
import { adminCanSignIn, authEnabled } from "./services/accounts.ts";

try {
  validateConfig();
  if (authEnabled() && !adminCanSignIn()) {
    throw new Error("No admin can sign in. Set VIREO_ADMIN_EMAILS with an OAuth provider (for example VIREO_GOOGLE_CLIENT_ID and VIREO_GOOGLE_CLIENT_SECRET), or VIREO_ADMIN_PASSWORD_HASH (run `npm run hash-password`). If the password was switched off in the app, set VIREO_FORCE_PASSWORD_LOGIN=true to use it again. To run without sign-in on a private network, set VIREO_SIGN_IN=false.");
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

if (config.seedSampleData && count("SELECT COUNT(*) n FROM experiments") === 0) {
  seed();
  console.log("Loaded the sample workspace.");
} else if (config.seedSampleData) {
  if (seedSuite()) console.log("Added sample data for the planner, assets, commerce, customer data and warehouse analytics.");
  if (seedTools()) console.log("Added sample data for messages, reports, page building, quotes, email, agent studio and AI visitors.");
  if (seedCustomers()) console.log("Added sample customers with repeat orders, journeys and a product collection.");
  if (seedMarketing()) console.log("Added sample campaign links, forms, reviews, loyalty points, ad costs and social posts.");
  if (seedPages()) console.log("Added a sample page for the page editor: Spring collection.");
}
sdkKey();
startWebhooks();
if (config.runJobs) {
  listenForWorkflows();
  closeUnfinishedApps();
}
if (config.runJobs) startScheduler();
else console.log("Background jobs are off on this instance (VIREO_JOBS=false).");

const server = createApp().listen(config.port, config.host, () => {
  console.log(`Vireo API listening on http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port} (${config.isProduction ? "production" : "development"})`);
  if (!authEnabled()) {
    if (config.host === "127.0.0.1" || config.host === "localhost") console.log("Sign-in is off. Only this computer can open the workspace.");
    else console.warn("WARNING: sign-in is OFF and the server accepts connections from other computers. Anyone who can reach it is an admin. Set VIREO_SIGN_IN=true before putting it on the internet.");
  }
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`${signal} received, shutting down…`);
  stopScheduler();
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// A bug that escapes every handler leaves the process in an unknown state: log it,
// then exit so Docker, Kubernetes or Render restarts a clean instance.
process.on("unhandledRejection", (reason) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), level: "fatal", msg: "unhandledRejection", error: String(reason instanceof Error ? reason.stack : reason) }));
  shutdown("SIGTERM");
});
process.on("uncaughtException", (err) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), level: "fatal", msg: "uncaughtException", error: String(err.stack ?? err) }));
  shutdown("SIGTERM");
});
