import { createHmac, timingSafeEqual } from "node:crypto";
import { isUuid, collectItem } from "./pluggy-sync.mjs";
import { db, fail, read } from "./private-backend.mjs";

const bodyLimit = 32 * 1024;

async function readBody(request) {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > bodyLimit) {
        await reader.cancel();
        fail("Notificação muito grande.", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, length);
}

export async function receiveUpdate(request, publish) {
  const header = request.headers.get("x-pluggy-signature");
  const signature = /^t=(\d{1,12}),\s*v1=([a-f0-9]{64})$/.exec(header || "");
  if (!signature || Math.abs(Date.now() / 1000 - Number(signature[1])) > 300) {
    fail("Assinatura inválida.", 401);
  }

  const secret = process.env.PLUGGY_WEBHOOK_SECRET;
  const clientId = process.env.PLUGGY_CLIENT_ID;
  if (!secret || !clientId || !process.env.PLUGGY_CLIENT_SECRET) {
    fail("Receptor temporariamente indisponível.", 503);
  }

  const raw = await readBody(request);
  const expected = createHmac("sha256", secret).update(signature[1] + ".").update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature[2], "hex"))) {
    fail("Assinatura inválida.", 401);
  }

  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    fail("JSON inválido.", 400);
  }
  if (event?.event !== "item/updated" || event.clientId !== clientId ||
      !isUuid(event.eventId) || !isUuid(event.itemId)) {
    return;
  }

  const eventId = event.eventId.toLowerCase();
  const pending = await read(db().rpc("receive_pluggy_update", {
    event_id_in: eventId, item_id_in: event.itemId.toLowerCase(),
  }));
  if (pending) await publish(eventId);
}

export async function processUpdate({ eventId }) {
  if (!isUuid(eventId)) return;
  const client = db();
  const receipt = await read(client.from("pluggy_webhook_events")
    .select("financial_connections!inner(user_id,external_item_id,status,provider)")
    .eq("event_id", eventId).is("processed_at", null).maybeSingle());
  const bank = receipt?.financial_connections;
  if (!bank || bank.provider !== "pluggy") return;
  const itemId = bank.external_item_id;
  const startedAt = new Date().toISOString();
  let snapshot;
  if (bank.status === "active") {
    snapshot = await collectItem({
      itemId,
      clientId: process.env.PLUGGY_CLIENT_ID,
      clientSecret: process.env.PLUGGY_CLIENT_SECRET,
    });
  } else {
    // A later reactivation gets its own event. Do not pass an empty snapshot to the sync RPC.
    await read(client.from("pluggy_webhook_events").update({ processed_at:startedAt })
      .eq("event_id", eventId).is("processed_at", null));
    return;
  }
  await read(client.rpc("finish_pluggy_update", {
    event_id_in: eventId, owner_in: bank.user_id, item_id_in: itemId, started_at_in: startedAt,
    accounts_in: snapshot.accounts, insights_in: snapshot.insights,
  }));
}
