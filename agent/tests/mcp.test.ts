import { describe, expect, it } from "vitest";

import { mcp } from "../tools/mcp.js";

describe("docs MCP server", () => {
  it("caps each tool call at 15 seconds instead of the SDK's 60", () => {
    expect(mcp.servers.langchainDocs?.defaultToolTimeout).toBe(15_000);
  });
});
