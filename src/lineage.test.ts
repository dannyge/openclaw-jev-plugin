import { describe, expect, it } from "vitest";
import { isCronSessionKey, isSubagentSessionKey, traceSpawnOrigin } from "./lineage.js";

type Entry = { spawnedBy?: string } | undefined;

/** A session store as the host serves it: entries by key, and a record of every read. */
function store(entries: Record<string, Entry>) {
  const reads: string[] = [];
  const readEntry = async (params: { agentId: string; sessionKey: string }) => {
    reads.push(`${params.agentId}:${params.sessionKey}`);
    return entries[params.sessionKey];
  };
  return { readEntry, reads };
}

describe("session key kinds", () => {
  it("tells a subagent key from a cron key and from a person's session", () => {
    expect(isSubagentSessionKey("agent:finance:subagent:abc")).toBe(true);
    expect(isSubagentSessionKey("agent:finance:feishu:group:g1")).toBe(false);
    expect(isCronSessionKey("agent:finance:cron:job-1")).toBe(true);
    expect(isCronSessionKey("agent:finance:cron:job-1:run:r1")).toBe(true);
    expect(isCronSessionKey("agent:finance:subagent:abc")).toBe(false);
    expect(isSubagentSessionKey(undefined)).toBe(false);
    expect(isCronSessionKey("subagent:abc")).toBe(false);
  });
});

describe("traceSpawnOrigin", () => {
  const cronRun = "agent:finance:cron:job-1:run:r1";

  it("finds the cron run behind a subagent it spawned", async () => {
    const { readEntry, reads } = store({ "agent:finance:subagent:child": { spawnedBy: cronRun } });
    expect(await traceSpawnOrigin("agent:finance:subagent:child", readEntry)).toEqual({
      kind: "cron",
      root: cronRun,
    });
    expect(reads).toEqual(["finance:agent:finance:subagent:child"]);
  });

  it("finds the session a person's request spawned a subagent from", async () => {
    const group = "agent:work:feishu:group:g1";
    const { readEntry } = store({ "agent:work:subagent:child": { spawnedBy: group } });
    expect(await traceSpawnOrigin("agent:work:subagent:child", readEntry)).toEqual({ kind: "user", root: group });
  });

  it("follows a nested spawn to its root, across agents", async () => {
    const { readEntry, reads } = store({
      "agent:ops:subagent:grandchild": { spawnedBy: "agent:main:subagent:child" },
      "agent:main:subagent:child": { spawnedBy: cronRun },
    });
    expect(await traceSpawnOrigin("agent:ops:subagent:grandchild", readEntry)).toEqual({
      kind: "cron",
      root: cronRun,
    });
    expect(reads).toEqual(["ops:agent:ops:subagent:grandchild", "main:agent:main:subagent:child"]);
  });

  it("reports a chain it cannot read to the root instead of guessing", async () => {
    const child = "agent:finance:subagent:child";
    const missing = store({});
    expect(await traceSpawnOrigin(child, missing.readEntry)).toMatchObject({
      kind: "unknown",
      reason: expect.stringContaining("no spawnedBy"),
    });

    const blank = store({ [child]: { spawnedBy: "  " } });
    expect((await traceSpawnOrigin(child, blank.readEntry)).kind).toBe("unknown");

    const failing = { readEntry: async () => Promise.reject(new Error("store offline")) };
    expect(await traceSpawnOrigin(child, failing.readEntry)).toEqual({
      kind: "unknown",
      reason: `reading session "${child}" failed: store offline`,
    });
  });

  it("stops on a loop or a chain that never ends", async () => {
    const loop = store({
      "agent:finance:subagent:a": { spawnedBy: "agent:finance:subagent:b" },
      "agent:finance:subagent:b": { spawnedBy: "agent:finance:subagent:a" },
    });
    expect(await traceSpawnOrigin("agent:finance:subagent:a", loop.readEntry)).toEqual({
      kind: "unknown",
      reason: "the spawn lineage loops",
    });

    const entries: Record<string, Entry> = {};
    for (let i = 0; i < 20; i += 1) {
      entries[`agent:finance:subagent:s${i}`] = { spawnedBy: `agent:finance:subagent:s${i + 1}` };
    }
    const deep = store(entries);
    expect((await traceSpawnOrigin("agent:finance:subagent:s0", deep.readEntry)).kind).toBe("unknown");
  });
});
