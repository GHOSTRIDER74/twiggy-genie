import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export async function connect(url, token) {
  const client = new Client({ name: "twiggy-genie", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
    },
  });
  try {
    await client.connect(transport);
    return client;
  } catch (e) {
    await client.close();
    throw e;
  }
}
