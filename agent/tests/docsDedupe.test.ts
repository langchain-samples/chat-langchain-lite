import { AIMessage, type BaseMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { describe, expect, it } from "vitest";

import { docsDedupeMiddleware } from "../docsDedupe.js";

const SEARCH = "langchainDocs_search_docs_by_lang_chain";
const chunk = (page: string, body = `About ${page}.`) =>
  `Title: ${page}\nLink: https://docs.langchain.com/${page}\nPage: ${page}\nContent: ${body}`;
const blocks = (...texts: string[]) => texts.map((text) => ({ type: "text", text }));

type Hook = (
  request: unknown,
  handler: (request: unknown) => Promise<ToolMessage>,
) => Promise<ToolMessage>;
const run = (
  messages: BaseMessage[],
  id: string,
  content: ToolMessage["content"],
  name = SEARCH,
  hook = (docsDedupeMiddleware() as unknown as { wrapToolCall: Hook }).wrapToolCall,
) =>
  hook({ toolCall: { id, name, args: {} }, state: { messages } }, async () => {
    return new ToolMessage({ content, tool_call_id: id, name });
  });

const askedFor = (aiId: string, ...ids: string[]) => [
  new HumanMessage("q"),
  new AIMessage({
    id: aiId,
    content: "",
    tool_calls: ids.map((id) => ({ id, name: SEARCH, args: {} })),
  }),
];

const texts = (message: ToolMessage) =>
  typeof message.content === "string"
    ? [message.content]
    : message.content.map((block) => (block as { text: string }).text);

describe("docsDedupeMiddleware", () => {
  it("stubs a chunk an earlier search already returned, keeping its Link", async () => {
    const earlier = [
      ...askedFor("ai-1", "t1"),
      new ToolMessage({ content: blocks(chunk("a")), tool_call_id: "t1", name: SEARCH }),
    ];
    const messages = [...earlier, ...askedFor("ai-2", "t2")];

    const result = await run(messages, "t2", blocks(chunk("a"), chunk("b")));

    expect(texts(result)).toEqual([
      "(same as an earlier search result: https://docs.langchain.com/a)",
      chunk("b"),
    ]);
    expect(result.tool_call_id).toBe("t2");
  });

  it("sends a chunk in full to only one of two parallel searches in the same step", async () => {
    const messages = askedFor("ai-parallel", "p1", "p2");
    const hook = (docsDedupeMiddleware() as unknown as { wrapToolCall: Hook }).wrapToolCall;

    const [first, second] = await Promise.all([
      run(messages, "p1", blocks(chunk("shared"), chunk("x")), SEARCH, hook),
      run(messages, "p2", blocks(chunk("y"), chunk("shared")), SEARCH, hook),
    ]);

    const all = [...texts(first), ...texts(second)];
    expect(all).toHaveLength(4);
    expect(all.filter((text) => text === chunk("shared"))).toHaveLength(1);
    expect(all).toContain("(same as an earlier search result: https://docs.langchain.com/shared)");
    expect(all).toEqual(expect.arrayContaining([chunk("x"), chunk("y")]));
  });

  it("splits a string of concatenated chunks and dedupes each one", async () => {
    const result = await run(
      askedFor("ai-string", "s1"),
      "s1",
      `${chunk("a")}\n\n${chunk("b")}\n\n${chunk("a")}\n`,
    );

    expect(result.content).toBe(
      `${chunk("a")}\n\n${chunk("b")}\n\n(same as an earlier search result: https://docs.langchain.com/a)\n`,
    );
  });

  it("keeps chunks that differ in any way, such as a sibling-language page", async () => {
    const python = chunk("oss/python/agents", "Same text.");
    const js = chunk("oss/javascript/agents", "Same text.");

    const result = await run(askedFor("ai-siblings", "l1"), "l1", blocks(python, js));

    expect(texts(result)).toEqual([python, js]);
  });

  it("leaves other tools' results untouched", async () => {
    const messages = [
      ...askedFor("ai-3", "t3"),
      new ToolMessage({ content: blocks(chunk("a")), tool_call_id: "t3", name: SEARCH }),
      ...askedFor("ai-4", "f1"),
    ];

    const result = await run(
      messages,
      "f1",
      blocks(chunk("a")),
      "langchainDocs_query_docs_filesystem_docs_by_lang_chain",
    );

    expect(texts(result)).toEqual([chunk("a")]);
  });
});
