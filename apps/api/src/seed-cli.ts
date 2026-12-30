// npm run seed: reset the database and load the sample workspace.
import { seed, resetDatabase } from "@vireo/engine/seed";

if (process.argv.includes("--reset")) resetDatabase();
seed();
console.log("Sample workspace loaded.");
