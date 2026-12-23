// Browser calls to the LangSmith API, authenticated as the signed-in user (verified CORS-safe in Phase 0).
export const LANGSMITH_API_URL = "https://api.smith.langchain.com";
export const LANGSMITH_APP_URL = "https://smith.langchain.com";

export const FEEDBACK_KEY = "user_score";

export interface FeedbackInput {
  readonly runId: string;
  readonly score: 0 | 1;
  readonly comment?: string;
}

interface Deps {
  /** Adds the user's credential; see apiFetch. */
  readonly fetchFn: typeof fetch;
}

interface FeedbackTarget extends Deps {
  /** The run's tracing project; LangSmith rejects new feedback without it from February 15, 2027. */
  readonly projectId: () => Promise<string>;
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`LangSmith returned ${response.status}`);
  return (await response.json()) as T;
}

/** Creates the feedback row, or updates it when the user changes their vote or adds a comment. */
export async function saveFeedback(
  { fetchFn, projectId }: FeedbackTarget,
  input: FeedbackInput,
  existingId?: string,
): Promise<string> {
  const body = { score: input.score, comment: input.comment ?? null };
  const response = existingId
    ? await fetchFn(`${LANGSMITH_API_URL}/api/v1/feedback/${existingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    : await fetchFn(`${LANGSMITH_API_URL}/api/v1/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          run_id: input.runId,
          session_id: await projectId(),
          key: FEEDBACK_KEY,
        }),
      });
  const saved = await json<{ id: string }>(response);
  return saved.id ?? existingId;
}

export async function findProjectId({ fetchFn }: Deps, projectName: string): Promise<string> {
  const response = await fetchFn(
    `${LANGSMITH_API_URL}/api/v2/sessions?name=${encodeURIComponent(projectName)}`,
  );
  const { items } = await json<{ items: Array<{ id: string }> }>(response);
  const project = items[0];
  if (!project) throw new Error(`No LangSmith project named ${projectName}`);
  return project.id;
}

/** Looks the project up once. A failure is forgotten, so the next click tries again. */
export function projectLookup(deps: Deps, projectName: string): () => Promise<string> {
  let pending: Promise<string> | undefined;
  return () =>
    (pending ??= findProjectId(deps, projectName).catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
}

export function traceUrl(workspaceId: string, projectId: string, runId: string): string {
  return `${LANGSMITH_APP_URL}/o/${workspaceId}/projects/p/${projectId}/r/${runId}?trace_id=${runId}`;
}
