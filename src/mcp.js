import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Problem } from "./catalog.js";
import { tools, invoke } from "./commerce.js";

export function mountMcp(app, db) {
  app.post("/mcp", async (req, res) => {
    // Stateless mode binds each request to exactly one verified bearer.
    const server = new McpServer({ name: "twiggy", version: "1.0.0" });
    for (const [name, tool] of Object.entries(tools)) {
      server.registerTool(
        name,
        {
          description: tool.description,
          inputSchema: tool.input,
          outputSchema: tool.output,
          annotations: {
            readOnlyHint: [
              "view_cart",
              "get_menu",
              "search_restaurants",
              "track_order",
            ].includes(name),
            openWorldHint: false,
          },
        },
        async (args) => {
          try {
            const data = invoke(db, req.uid, name, args);
            return {
              content: [{ type: "text", text: JSON.stringify(data) }],
              structuredContent: data,
            };
          } catch (e) {
            const error =
              e instanceof Problem
                ? { code: e.code, message: e.message }
                : { code: "INPUT", message: "Invalid tool request" };
            return {
              isError: true,
              content: [{ type: "text", text: JSON.stringify(error) }],
            };
          }
        },
      );
    }
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_, res) => res.set("Allow", "POST").sendStatus(405));
}
