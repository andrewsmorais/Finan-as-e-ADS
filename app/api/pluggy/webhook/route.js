import { send } from "@vercel/queue";
import { receiveUpdate } from "../../../../lib/pluggy-webhook.mjs";
import { problem } from "../../../../lib/private-backend.mjs";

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
