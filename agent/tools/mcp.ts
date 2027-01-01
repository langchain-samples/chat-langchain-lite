import { defineMcp } from "managed-deepagents";

export const mcp = defineMcp({
  servers: {
    langchainDocs: {
      transport: "http",
      url: "https://docs.langchain.com/mcp",
      // The server also offers submit_feedback, which writes to the docs team. Keep it read-only.
      includeTools: ["search_docs_by_lang_chain", "query_docs_filesystem_docs_by_lang_chain"],
      // The server occasionally stalls, and the SDK would wait 60s. Normal calls finish in under 3s.
      defaultToolTimeout: 15_000,
    },
  },
});
