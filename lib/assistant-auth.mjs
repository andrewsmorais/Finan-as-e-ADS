export const scopes = ["finance:read", "ads:read"];
export function assistantName(uri) {
  try {
    const u = new URL(uri);
    if (u.username || u.password || u.search || u.hash) return null;
    if (
      u.origin === "https://chatgpt.com" &&
      (u.pathname === "/connector_platform_oauth_redirect" ||
        /^\/connector\/oauth\/[\w-]+$/.test(u.pathname))
    )
      return "ChatGPT / Codex";
    if (
      ["https://claude.ai", "https://claude.com"].includes(u.origin) &&
      u.pathname === "/api/mcp/auth_callback"
    )
      return "Claude";
    if (
      u.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
      u.port &&
      u.pathname === "/callback"
    )
      return "Cliente local (Codex)";
  } catch {}
  return null;
}
export function register(uris, method = "none", instance = "") {
  if (
    !["none", "client_secret_basic", "client_secret_post"].includes(method) ||
    typeof instance !== "string" ||
    instance.length > 64
  )
    return null;
  if (
    !Array.isArray(uris) ||
    !uris.length ||
    uris.length > 8 ||
    uris.some(
      (u) => typeof u !== "string" || u.length > 400 || !assistantName(u),
    ) ||
    new Set(uris.map(assistantName)).size !== 1
  )
    return null;
  return (
    "public." +
    Buffer.from(JSON.stringify([method, instance, uris])).toString("base64url")
  );
}
export function validClient(id, uri) {
  if (typeof id !== "string" || id.length > 5000 || !assistantName(uri))
    return false;
  try {
    const [method, instance, list] = JSON.parse(
      Buffer.from(id.slice(7), "base64url"),
    );
    return register(list, method, instance) === id && list.includes(uri);
  } catch {
    return false;
  }
}
export function consent(p, base) {
  const requested = (p.scope || scopes.join(" ")).split(/\s+/).filter(Boolean);
  if (
    !validClient(p.client_id, p.redirect_uri) ||
    p.response_type !== "code" ||
    p.code_challenge_method !== "S256" ||
    !/^[\w-]{43}$/.test(p.code_challenge || "") ||
    !p.state ||
    p.state.length > 2048 ||
    requested.some((s) => !scopes.includes(s)) ||
    !requested.length ||
    (p.resource && p.resource !== base + "/api/mcp")
  )
    return null;
  return {
    name: assistantName(p.redirect_uri),
    scopes: [...new Set(requested)],
  };
}
export function metadata(base) {
  return {
    issuer: base,
    authorization_endpoint: base + "/assistentes/autorizar",
    token_endpoint: base + "/api/assistentes/token",
    registration_endpoint: base + "/api/assistentes/register",
    scopes_supported: scopes,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  };
}
