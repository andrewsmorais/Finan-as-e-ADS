import { supabase } from "./supabase";
export async function panelRequest(path, body = {}) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Entre novamente no aplicativo.");
  const res = await fetch("/api/" + path, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: "Bearer " + data.session.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json)
    throw new Error(json?.error || "A conexão não respondeu.");
  return json;
}
