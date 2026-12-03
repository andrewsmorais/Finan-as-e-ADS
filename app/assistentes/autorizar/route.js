import { origin } from "../../../lib/private-backend.mjs";
export function GET(req) {
  const url = new URL("/", origin(req));
  url.search = new URL(req.url).search;
  url.searchParams.set("assistente", "autorizar");
  return Response.redirect(url, 302);
}
