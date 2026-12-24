// One run by hand (24.12.2026, data thread): the health check, the half-hour pulse and the car they look up, against the real registers. Nothing is
// sent, nothing is stored, and no plate is printed: counts and lengths only. This branch is never for main.
import { execFileSync } from "node:child_process";
import { anyCars } from "./datasets.mjs";
const env = { ...process.env, DRY_RUN: "1" };
const cars = await anyCars(5); console.log("cars read:", cars.length, "digits:", cars.map(c => c.length).join(","), "all different:", new Set(cars).size === cars.length);
const { round } = await import("./ministry-pulse.mjs");
console.log("pulse:", JSON.stringify(await round()));
try { console.log(execFileSync("node", [".github/scripts/data-health-check.mjs"], { env, encoding: "utf8", timeout: 900000 })); } catch (e) { console.log("health check exit", e.status, String(e.stdout).slice(-3000)); }
