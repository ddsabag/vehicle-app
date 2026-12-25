// Probe (never for main): the weekly full read of the registers with its new check of words and columns (25.12.2026), without a message and without publishing.
import { spawnSync } from "node:child_process";
const env = { ...process.env, DRY_RUN: "1", NODE_OPTIONS: "" }; for (const k of Object.keys(env)) if (/TOKEN|SECRET|TELEGRAM/i.test(k)) delete env[k];
const r = spawnSync(process.execPath, ["--max-old-space-size=12000", ".github/scripts/data-invariants.mjs"], { env, stdio: "inherit" });
process.exit(r.status ?? 1);
