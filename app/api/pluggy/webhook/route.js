import { send } from "@vercel/queue";
import { receiveUpdate } from "../../../../lib/pluggy-webhook.mjs";
import { problem } from "../../../../lib/private-backend.mjs";

export function GET() {
  return new Response(`<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Webhook da Pluggy · Finanças &amp; ADS</title>
  <style>
    :root { color-scheme: light dark; font-family: system-ui, sans-serif }
    main { max-width: 36rem; margin: 12vh auto; padding: 0 1.25rem; line-height: 1.6 }
    h1 { line-height: 1.15 }
    a { text-underline-offset: .2em }
  </style>
</head>
<body><main>
  <h1>Webhook da Pluggy</h1>
  <p>Este endereço recebe os avisos de atualização das contas conectadas ao Finanças &amp; ADS.</p>
  <p>Para cadastrar o webhook na Pluggy, clique em <strong>Adicionar Webhook</strong>,
  copie o endereço desta página para o campo URL e selecione o evento <code>item/updated</code>.</p>
  <a href="/">Entrar no Finanças &amp; ADS</a>
</main></body>
</html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function POST(request) {
  try {
    await receiveUpdate(request, eventId => send("pluggy-item-updates", { eventId }, {
      idempotencyKey: eventId,
      retentionSeconds: 7 * 24 * 60 * 60,
    }));
    return new Response(null, { status: 202 });
  } catch (error) {
    if ([400,401,413].includes(error.status)) return problem(error);
    return new Response(null, { status: 503 });
  }
}
