import { describe, expect, it } from "vite-plus/test";

import { findProjectId, projectLookup, saveFeedback, traceUrl } from "./langsmith";

type Call = { url: string; init?: RequestInit };

function recordingFetch(body: unknown, status = 200) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, fetchFn };
}

const projectId = async () => "p-1";

describe("saveFeedback", () => {
  it("creates feedback on the root run, in its project, with the user_score key", async () => {
    const { calls, fetchFn } = recordingFetch({ id: "fb-1" });
    const id = await saveFeedback({ fetchFn, projectId }, { runId: "run-1", score: 1 });
    expect(id).toBe("fb-1");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init?.body as string)).toEqual({
      run_id: "run-1",
      session_id: "p-1",
      key: "user_score",
      score: 1,
      comment: null,
    });
  });

  it("updates existing feedback instead of adding a second row", async () => {
    const { calls, fetchFn } = recordingFetch({ id: "fb-1" });
    const input = { runId: "run-1", score: 0, comment: "cut off" } as const;
    await saveFeedback({ fetchFn, projectId }, input, "fb-1");
    expect(calls[0]!.url).toMatch(/\/api\/v1\/feedback\/fb-1$/);
    expect(calls[0]!.init?.method).toBe("PATCH");
  });

  it("surfaces API errors", async () => {
    const { fetchFn } = recordingFetch({}, 403);
    const save = saveFeedback({ fetchFn, projectId }, { runId: "r", score: 1 });
    await expect(save).rejects.toThrow(/403/);
  });
});

describe("project lookup", () => {
  it("finds the environment's tracing project by name", async () => {
    const { calls, fetchFn } = recordingFetch({ items: [{ id: "p-1" }], next_cursor: null });
    expect(await findProjectId({ fetchFn }, "chat-langchain-lite-production")).toBe("p-1");
    expect(calls[0]!.url).toMatch(/\/api\/v2\/sessions\?name=chat-langchain-lite-production$/);
  });

  it("names a project it can't find", async () => {
    const { fetchFn } = recordingFetch({ items: [], next_cursor: null });
    await expect(findProjectId({ fetchFn }, "missing")).rejects.toThrow(/missing/);
  });

  it("asks once, and again only after a failure", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls += 1;
      const body = { items: [{ id: "p-1" }], next_cursor: null };
      return new Response(JSON.stringify(body), { status: calls === 1 ? 500 : 200 });
    }) as typeof fetch;
    const lookup = projectLookup({ fetchFn }, "chat-langchain-lite-production");
    await expect(lookup()).rejects.toThrow(/500/);
    expect(await Promise.all([lookup(), lookup()])).toEqual(["p-1", "p-1"]);
    expect(calls).toBe(2);
  });
});

describe("trace links", () => {
  it("builds a run URL", () => {
    expect(traceUrl("ws", "p-1", "r-1")).toBe(
      "https://smith.langchain.com/o/ws/projects/p/p-1/r/r-1?trace_id=r-1",
    );
  });
});
