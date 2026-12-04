/**
 * Finds the session a subagent run descends from. The host reports every subagent run
 * as user-triggered, cron-spawned ones included, so the trigger alone cannot keep a
 * scheduled job off the router. A session entry's `spawnedBy` is the one field that
 * carries lineage; the host's own depth policy reads it the same way.
 */
export type SpawnOrigin = {
    kind: "cron";
    root: string;
} | {
    kind: "user";
    root: string;
} | {
    kind: "unknown";
    reason: string;
};
export type SessionEntryReader = (params: {
    agentId: string;
    sessionKey: string;
}) => Promise<{
    spawnedBy?: string;
} | undefined>;
export declare function isSubagentSessionKey(sessionKey: string | undefined): sessionKey is string;
export declare function isCronSessionKey(sessionKey: string | undefined): boolean;
/**
 * Walks `spawnedBy` from a subagent session to the session a person or a schedule
 * started it from. A chain that cannot be read to its root is `unknown`, and the
 * caller then keeps the agent's model rather than guess.
 */
export declare function traceSpawnOrigin(sessionKey: string, readEntry: SessionEntryReader): Promise<SpawnOrigin>;
