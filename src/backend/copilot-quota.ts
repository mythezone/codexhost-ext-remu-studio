/**
 * Live GitHub Copilot Quota reader for CodexHost Quota Orb (`quota.copilot` RPC).
 *
 * Discovers the user's local GitHub / Copilot auth token safely (in-memory only; never
 * returned or logged) across macOS, Windows, and Linux:
 *   1) Environment (`COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`)
 *   2) GitHub CLI (`gh auth token`)
 *   3) macOS Keychain (`copilot-cli`, `gh:github.com`)
 *   4) Local GitHub Copilot config (`~/.config/github-copilot/hosts.json` / `apps.json`)
 *
 * Queries `https://api.github.com/copilot_internal/user` and projects structured
 * remaining percentage, premium requests count, plan tier, and reset date.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type QuotaTone = "normal" | "warn" | "critical";

export interface CopilotQuotaWindow {
  readonly id: string;
  readonly label: string;
  readonly remainingPercent: number;
  readonly remaining: number;
  readonly entitlement: number;
  readonly used: number;
  readonly unlimited: boolean;
  readonly tone: QuotaTone;
  readonly resetsAt?: string;
}

export interface CopilotQuotaSnapshot {
  readonly available: boolean;
  readonly plan?: string;
  readonly planLabel?: string;
  readonly remainingPercent?: number;
  readonly tone: QuotaTone;
  readonly resetsAt?: string;
  readonly windows: readonly CopilotQuotaWindow[];
  readonly fetchedAt: number;
  readonly error?: string;
}

const CACHE_TTL_MS = 3 * 60_000;
const FETCH_TIMEOUT_MS = 4_000;
const RPC_DEADLINE_MS = 6_000;

let cachedSnapshot: CopilotQuotaSnapshot | null = null;
let cachedWorkingToken: string | null = null;
let inflightPromise: Promise<CopilotQuotaSnapshot> | null = null;

export function toneForRemainingPercent(percent: number): QuotaTone {
  if (percent <= 10) return "critical";
  if (percent <= 25) return "warn";
  return "normal";
}

export function formatCopilotPlanLabel(plan: string | undefined): string | undefined {
  if (!plan) return undefined;
  const p = plan.trim().toLowerCase();
  if (!p) return undefined;
  if (p === "individual_max" || p === "pro_plus") return "Pro+";
  if (p === "individual" || p === "pro") return "Pro";
  if (p === "free" || p === "free_limited_user") return "Free";
  if (p === "business") return "Business";
  if (p === "enterprise") return "Enterprise";
  return plan;
}

/**
 * Pure parser for the JSON payload returned by `GET https://api.github.com/copilot_internal/user`.
 */
export function parseCopilotInternalUserQuota(
  raw: unknown,
  nowMs = Date.now(),
): CopilotQuotaSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      available: false,
      tone: "normal",
      windows: [],
      fetchedAt: nowMs,
      error: "Invalid Copilot quota response.",
    };
  }
  const obj = raw as Record<string, unknown>;
  const plan = typeof obj.copilot_plan === "string" ? obj.copilot_plan : undefined;
  const planLabel = formatCopilotPlanLabel(plan);
  const resetsAt =
    typeof obj.quota_reset_date_utc === "string"
      ? obj.quota_reset_date_utc
      : typeof obj.quota_reset_date === "string"
        ? obj.quota_reset_date
        : typeof obj.limited_user_reset_date === "string"
          ? obj.limited_user_reset_date
          : undefined;

  const windows: CopilotQuotaWindow[] = [];

  const snapshots = obj.quota_snapshots;
  if (snapshots && typeof snapshots === "object" && !Array.isArray(snapshots)) {
    const map = snapshots as Record<string, Record<string, unknown>>;
    const order: ReadonlyArray<readonly [string, string]> = [
      ["premium_interactions", "Premium"],
      ["chat", "Chat"],
      ["completions", "Completions"],
    ];
    for (const [key, label] of order) {
      const entry = map[key];
      if (!entry || typeof entry !== "object") continue;
      const unlimited = entry.unlimited === true;
      const entitlement =
        typeof entry.entitlement === "number" && Number.isFinite(entry.entitlement)
          ? Math.max(0, Math.round(entry.entitlement))
          : 0;
      const remaining =
        typeof entry.remaining === "number" && Number.isFinite(entry.remaining)
          ? Math.max(0, Math.round(entry.remaining))
          : typeof entry.quota_remaining === "number" && Number.isFinite(entry.quota_remaining)
            ? Math.max(0, Math.round(entry.quota_remaining))
            : 0;
      const used =
        typeof entry.credits_used === "number" && Number.isFinite(entry.credits_used)
          ? Math.max(0, Math.round(entry.credits_used))
          : Math.max(0, entitlement - remaining);
      const rawPct =
        typeof entry.percent_remaining === "number" && Number.isFinite(entry.percent_remaining)
          ? entry.percent_remaining
          : unlimited
            ? 100
            : entitlement > 0
              ? (remaining / entitlement) * 100
              : 100;
      const remainingPercent = Math.max(0, Math.min(100, Math.round(rawPct * 10) / 10));

      windows.push({
        id: key,
        label,
        remainingPercent,
        remaining,
        entitlement,
        used,
        unlimited,
        tone: unlimited ? "normal" : toneForRemainingPercent(remainingPercent),
        ...(resetsAt ? { resetsAt } : {}),
      });
    }
  }

  // Fallback for Copilot Free (`limited_user_quotas` + `monthly_quotas`)
  if (windows.length === 0 && obj.limited_user_quotas && typeof obj.limited_user_quotas === "object") {
    const remMap = obj.limited_user_quotas as Record<string, unknown>;
    const capMap =
      obj.monthly_quotas && typeof obj.monthly_quotas === "object"
        ? (obj.monthly_quotas as Record<string, unknown>)
        : {};
    for (const [key, label] of [
      ["chat", "Chat"],
      ["completions", "Completions"],
    ] as const) {
      const rem = typeof remMap[key] === "number" ? Math.max(0, Math.round(remMap[key] as number)) : undefined;
      const cap = typeof capMap[key] === "number" ? Math.max(0, Math.round(capMap[key] as number)) : 0;
      if (rem === undefined) continue;
      const pct = cap > 0 ? Math.max(0, Math.min(100, Math.round((rem / cap) * 1000) / 10)) : 100;
      windows.push({
        id: key,
        label,
        remainingPercent: pct,
        remaining: rem,
        entitlement: cap,
        used: Math.max(0, cap - rem),
        unlimited: false,
        tone: toneForRemainingPercent(pct),
        ...(resetsAt ? { resetsAt } : {}),
      });
    }
  }

  if (windows.length === 0) {
    return {
      available: false,
      plan,
      planLabel,
      tone: "normal",
      windows: [],
      fetchedAt: nowMs,
      error: "No Copilot quota snapshots available for this account.",
    };
  }

  // Pick the primary limited window (preferring premium_interactions, else lowest remaining %)
  const limited = windows.filter((w) => !w.unlimited);
  const primary =
    limited.find((w) => w.id === "premium_interactions") ??
    limited.sort((a, b) => a.remainingPercent - b.remainingPercent)[0] ??
    windows[0];

  return {
    available: true,
    plan,
    planLabel,
    remainingPercent: primary.remainingPercent,
    tone: primary.tone,
    ...(resetsAt ? { resetsAt } : {}),
    windows,
    fetchedAt: nowMs,
  };
}

async function readOauthTokenFromJsonFile(filePath: string): Promise<string | null> {
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    for (const [k, v] of Object.entries(raw)) {
      if (!/github\.com/iu.test(k) || !v || typeof v !== "object") continue;
      const tok = (v as Record<string, unknown>).oauth_token;
      if (typeof tok === "string" && tok.trim().length > 10) return tok.trim();
    }
  } catch {
    // Ignore malformed config.
  }
  return null;
}

async function discoverGitHubTokens(): Promise<string[]> {
  const tokens: string[] = [];
  const push = (t: string | null | undefined): void => {
    const clean = t?.trim();
    if (clean && clean.length > 10 && !tokens.includes(clean)) {
      tokens.push(clean);
    }
  };

  if (cachedWorkingToken) push(cachedWorkingToken);

  // 1. Environment variables (instant)
  push(process.env.COPILOT_GITHUB_TOKEN);
  push(process.env.GH_TOKEN);
  push(process.env.GITHUB_TOKEN);

  // 2. Local Copilot config files (fast disk reads)
  const home = os.homedir();
  const configDirs = [
    path.join(home, ".config", "github-copilot"),
    ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, "github-copilot")] : []),
  ];
  for (const dir of configDirs) {
    push(await readOauthTokenFromJsonFile(path.join(dir, "apps.json")));
    push(await readOauthTokenFromJsonFile(path.join(dir, "hosts.json")));
  }

  // 3. Parallel CLI / Keychain lookups (strict 1.5s cap so total never threatens CodexHost's 10s IPC timeout)
  if (tokens.length === 0) {
    const tasks: Promise<string | null>[] = [
      execFileAsync("gh", ["auth", "token"], { timeout: 1_500 })
        .then((r) => r.stdout)
        .catch(() => null),
    ];
    if (process.platform === "darwin") {
      for (const service of ["copilot-cli", "gh:github.com"]) {
        tasks.push(
          execFileAsync("security", ["find-generic-password", "-s", service, "-w"], {
            timeout: 1_500,
          })
            .then((r) => {
              const raw = r.stdout.trim();
              return raw.startsWith("go-keyring-base64:")
                ? Buffer.from(raw.slice("go-keyring-base64:".length), "base64").toString("utf8")
                : raw;
            })
            .catch(() => null),
        );
      }
    }
    const found = await Promise.all(tasks);
    for (const item of found) push(item);
  }

  return tokens;
}

async function fetchCopilotQuotaFresh(): Promise<CopilotQuotaSnapshot> {
  const now = Date.now();
  const tokens = await discoverGitHubTokens();
  if (tokens.length === 0) {
    return {
      available: false,
      tone: "normal",
      windows: [],
      fetchedAt: now,
      error: "No local GitHub / Copilot token found.",
    };
  }

  let lastError = "Failed to fetch Copilot quota.";
  for (const token of tokens) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
    timer.unref();
    try {
      const resp = await fetch("https://api.github.com/copilot_internal/user", {
        method: "GET",
        signal: ac.signal,
        headers: {
          Authorization: `token ${token}`,
          Accept: "application/json",
          "User-Agent": "remu-studio/0.5",
        },
      });
      if (!resp.ok) {
        lastError = `HTTP ${resp.status}`;
        continue;
      }
      const data = await resp.json();
      const parsed = parseCopilotInternalUserQuota(data, Date.now());
      if (parsed.available) {
        cachedWorkingToken = token;
        return parsed;
      }
      lastError = parsed.error || lastError;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    available: false,
    tone: "normal",
    windows: [],
    fetchedAt: Date.now(),
    error: lastError,
  };
}

export async function getCopilotQuota(refresh = false): Promise<CopilotQuotaSnapshot> {
  if (!refresh && cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < CACHE_TTL_MS) {
    return cachedSnapshot;
  }
  let run = !refresh && inflightPromise ? inflightPromise : null;
  if (!run) {
    const next = fetchCopilotQuotaFresh()
      .then((snap) => {
        cachedSnapshot = snap;
        return snap;
      })
      .finally(() => {
        if (inflightPromise === next) inflightPromise = null;
      });
    inflightPromise = next;
    run = next;
  }

  // Never exceed CodexHost's 10-second extension backend RPC SIGKILL timeout!
  return await new Promise<CopilotQuotaSnapshot>((resolve) => {
    const timer = setTimeout(() => {
      resolve(
        cachedSnapshot ?? {
          available: false,
          tone: "normal",
          windows: [],
          fetchedAt: Date.now(),
          error: "Copilot quota lookup timed out.",
        },
      );
    }, RPC_DEADLINE_MS);
    timer.unref();
    run.then(
      (snap) => {
        clearTimeout(timer);
        resolve(snap);
      },
      () => {
        clearTimeout(timer);
        resolve(
          cachedSnapshot ?? {
            available: false,
            tone: "normal",
            windows: [],
            fetchedAt: Date.now(),
            error: "Copilot quota lookup failed.",
          },
        );
      },
    );
  });
}
