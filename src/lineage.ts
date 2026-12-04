/**
 * Finds the session a subagent run descends from. The host reports every subagent run
 * as user-triggered, cron-spawned ones included, so the trigger alone cannot keep a
 * scheduled job off the router. A session entry's `spawnedBy` is the one field that
 * carries lineage; the host's own depth policy reads it the same way.
 */
export type SpawnOrigin =
  | { kind: "cron"; root: string }
  | { kind: "user"; root: string }
  | { kind: "unknown"; reason: string };

export type SessionEntryReader = (params: {
  agentId: string;
  sessionKey: string;
}) => Promise<{ spawnedBy?: string } | undefined>;

/** Guards against a malformed chain. Real ones are two or three sessions deep. */
const MAX_LINEAGE_DEPTH = 8;

/** Splits `agent:<id>:<rest>`. Anything else is not an agent session key. */
function parseSessionKey(sessionKey: string): { agentId: string; rest: string } | undefined {
  const match = /^agent:([^:]+):(.+)$/.exec(sessionKey.trim());
  return match ? { agentId: match[1], rest: match[2].toLowerCase() } : undefined;
}

export function isSubagentSessionKey(sessionKey: string | undefined): sessionKey is string {
  return parseSessionKey(sessionKey ?? "")?.rest.startsWith("subagent:") === true;
}

export function isCronSessionKey(sessionKey: string | undefined): boolean {
  return parseSessionKey(sessionKey ?? "")?.rest.startsWith("cron:") === true;
}

/**
 * Walks `spawnedBy` from a subagent session to the session a person or a schedule
 * started it from. A chain that cannot be read to its root is `unknown`, and the
 * caller then keeps the agent's model rather than guess.
 */
export async function traceSpawnOrigin(
  sessionKey: string,
  readEntry: SessionEntryReader,
): Promise<SpawnOrigin> {
  const visited = new Set<string>();
  let current = sessionKey;
  for (let depth = 0; depth < MAX_LINEAGE_DEPTH; depth += 1) {
    const parsed = parseSessionKey(current);
    if (!parsed) {
      return { kind: "unknown", reason: `"${current}" is not an agent session key` };
    }
    if (visited.has(current)) {
      return { kind: "unknown", reason: "the spawn lineage loops" };
    }
    visited.add(current);
    let entry: Awaited<ReturnType<SessionEntryReader>>;
    try {
      entry = await readEntry({ agentId: parsed.agentId, sessionKey: current });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { kind: "unknown", reason: `reading session "${current}" failed: ${message}` };
    }
    const spawnedBy = entry?.spawnedBy?.trim();
    if (!spawnedBy) {
      return { kind: "unknown", reason: `session "${current}" has no spawnedBy` };
    }
    if (isCronSessionKey(spawnedBy)) {
      return { kind: "cron", root: spawnedBy };
    }
    if (!isSubagentSessionKey(spawnedBy)) {
      return { kind: "user", root: spawnedBy };
    }
    current = spawnedBy;
  }
  return { kind: "unknown", reason: `the spawn lineage is deeper than ${MAX_LINEAGE_DEPTH}` };
}
