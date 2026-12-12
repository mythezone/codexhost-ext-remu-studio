export interface SessionSummary {
  sessionId: string;
  blank?: boolean;
  archived?: boolean;
  running?: boolean;
  agentAvailable?: boolean;
  projections?: { values?: { remoteHost?: { state?: string }; harnessIdentity?: { id?: string } } };
}

export function sessionHarnessId(row: SessionSummary): string | undefined {
  const id = row.projections?.values?.harnessIdentity?.id;
  return typeof id === "string" ? id.trim() || undefined : undefined;
}

interface SessionPage {
  items: SessionSummary[];
  archivedSessionIds?: string[];
  nextCursor?: string | null;
}

export async function* sessionPages(includeArchived: boolean, signal: AbortSignal, baseUrl: string): AsyncGenerator<SessionPage> {
  const seen = new Set<string>();
  let cursor: string | undefined;
  while (!signal.aborted) {
    const response = await fetch(new URL("./api/session/list", baseUrl), {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID?.() ?? "remu-sessions-" + Date.now(),
        method: "session/list",
        payload: { args: { _request: { includeArchived, cursor } } },
      }),
      signal,
    });
    if (!response.ok) throw new Error("Session list unavailable");
    const { result } = await response.json();
    const page = result?.value;
    if (!result?.ok || !Array.isArray(page?.items)) throw new Error("Invalid session list");
    yield page;
    cursor = page.nextCursor;
    if (!cursor) break;
    if (typeof cursor !== "string" || seen.has(cursor)) {
      if (includeArchived) throw new Error("Incomplete archive list");
      break;
    }
    seen.add(cursor);
  }
}
