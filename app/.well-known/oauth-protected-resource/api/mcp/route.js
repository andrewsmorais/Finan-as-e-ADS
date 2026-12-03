import { origin, reply } from "../../../../../lib/private-backend.mjs";
import { scopes } from "../../../../../lib/assistant-auth.mjs";
export function GET(req) {
  const base = origin(req);
  return reply({
    resource: base + "/api/mcp",
    authorization_servers: [base],
    scopes_supported: scopes,
    bearer_methods_supported: ["header"],
  });
}
