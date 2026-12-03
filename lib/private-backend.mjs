import { createClient } from "@supabase/supabase-js";
import { randomBytes, createHash } from "node:crypto";
export const random = () => randomBytes(32).toString("base64url");
export const hash = (value) =>
  createHash("sha256").update(value).digest("base64url");
export const future = (seconds) =>
  new Date(Date.now() + seconds * 1000).toISOString();
export const origin = (req) =>
  process.env.NODE_ENV === "development"
    ? new URL(req.url).origin
    : "https://finan-as-e-ads.vercel.app";
export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
export function db() {
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) fail("Configure a chave de servidor do Supabase.", 503);
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
export async function owner(req, client) {
  const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) fail("Entre no aplicativo.", 401);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) fail("Entre novamente no aplicativo.", 401);
  if (data.user.app_metadata?.pluggy_owner !== true)
    fail("Acesso exclusivo do titular.", 403);
  return data.user.id;
}
export async function read(query) {
  const { data, error } = await query;
  if (error) fail("Falha ao acessar os dados da conexão.", 503);
  return data;
}
export const reply = (data, status = 200, headers = {}) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
export const problem = (e) =>
  reply(
    { error: e.status ? e.message : "Falha na integração." },
    e.status || 502,
  );
