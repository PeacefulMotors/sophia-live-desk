#!/usr/bin/env node
/**
 * Kept so the earlier command still works. The first version imported the app's
 * server module directly, which plain Node cannot load. The working script is
 * seed-owner.mjs; set DATABASE_URL, OWNER_EMAIL and OWNER_PASSWORD
 * (SEED_PASSWORD is still accepted), then run either file.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./seed-owner.mjs", import.meta.url));
const run = spawnSync(process.execPath, [script, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(run.status ?? 1);
