import { origin, reply } from "../../../lib/private-backend.mjs";
import { metadata } from "../../../lib/assistant-auth.mjs";
export function GET(req) {
  return reply(metadata(origin(req)));
}
