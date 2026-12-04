import { AIMessage, type BaseMessage, ToolMessage } from "@langchain/core/messages";
import { createMiddleware } from "langchain";

const SEARCH_TOOL_PREFIX = "langchainDocs_search";
const CHUNK_START = /(?<=\n)(?=Title: [^\n]*\nLink: )/;
const CHUNK_HEADER = /^Title: [^\n]*\nLink: ([^\n]+)/;
const STEP_TTL_MS = 5 * 60_000;

// Parallel tool calls in one model step run concurrently and can't see each other in state,
// so they share the chunks already sent through this map, keyed by their AI message's id.
const steps = new Map<string, { seen: Set<string>; expires: number }>();

const isSearch = (name: string | undefined) => name?.startsWith(SEARCH_TOOL_PREFIX) ?? false;

function texts(content: ToolMessage["content"]): string[] {
  if (typeof content === "string") return [content];
  return content.flatMap((block) =>
    block.type === "text" && typeof block.text === "string" ? [block.text] : [],
  );
}

/** The search results a text holds, trimmed; text without a Title/Link header is not one. */
function chunkKeys(text: string): string[] {
  return text
    .split(CHUNK_START)
    .map((chunk) => chunk.trim())
    .filter((key) => CHUNK_HEADER.test(key));
}

function dedupeText(text: string, seen: Set<string>): string {
  return text
    .split(CHUNK_START)
    .map((chunk) => {
      const key = chunk.trim();
      const link = CHUNK_HEADER.exec(key)?.[1];
      if (!link) return chunk;
      if (!seen.has(key)) {
        seen.add(key);
        return chunk;
      }
      return chunk.replace(key, `(same as an earlier search result: ${link})`);
    })
    .join("");
}

function seenFor(messages: BaseMessage[], toolCallId: string | undefined): Set<string> {
  const now = Date.now();
  for (const [key, step] of steps) if (step.expires < now) steps.delete(key);

  const parent = messages.find(
    (message) =>
      AIMessage.isInstance(message) && message.tool_calls?.some((call) => call.id === toolCallId),
  );
  const step = parent?.id ? steps.get(parent.id) : undefined;
  if (step) return step.seen;

  const seen = new Set(
    messages
      .filter((message) => ToolMessage.isInstance(message) && isSearch(message.name))
      .flatMap((message) => texts(message.content).flatMap(chunkKeys)),
  );
  if (parent?.id) steps.set(parent.id, { seen, expires: now + STEP_TTL_MS });
  return seen;
}

/** Replaces docs-search chunks the model has already seen with a stub that keeps their Link. */
export function docsDedupeMiddleware() {
  return createMiddleware({
    name: "docsDedupe",
    wrapToolCall: async (request, handler) => {
      const result = await handler(request);
      if (!isSearch(request.toolCall.name) || !ToolMessage.isInstance(result)) return result;

      const seen = seenFor(request.state.messages, request.toolCall.id);
      const content =
        typeof result.content === "string"
          ? dedupeText(result.content, seen)
          : result.content.map((block) =>
              block.type === "text" && typeof block.text === "string"
                ? { ...block, text: dedupeText(block.text, seen) }
                : block,
            );
      if (JSON.stringify(content) === JSON.stringify(result.content)) return result;
      return new ToolMessage({
        content,
        tool_call_id: result.tool_call_id,
        name: result.name,
        id: result.id,
        artifact: result.artifact,
        status: result.status,
        additional_kwargs: result.additional_kwargs,
        response_metadata: result.response_metadata,
      });
    },
  });
}
