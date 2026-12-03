import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import { receiveUpdate, processUpdate } from "./pluggy-webhook.mjs";

test("Pluggy autentica o corpo bruto antes de aceitar, deduplica e permite nova tentativa", async t => {
  const itemId = randomUUID(), eventId = randomUUID(), ownerId = randomUUID();
  const secret = "whsec_" + "ab".repeat(32);
  Object.assign(process.env, {
    PLUGGY_WEBHOOK_SECRET:secret, PLUGGY_CLIENT_ID:"local-client", PLUGGY_CLIENT_SECRET:"fixture",
    NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:31104", SUPABASE_SECRET_KEY:"fixture",
  });
  const event = { event:"item/updated", eventId, itemId, clientId:"local-client" };
  const now = Math.floor(Date.now() / 1000);
  function request(payload, { signed = payload, time = now } = {}) {
    const mac = createHmac("sha256", secret).update(time + "." + signed).digest("hex");
    return new Request("http://localhost/api/pluggy/webhook", {
      method:"POST", body:payload, headers:{"X-Pluggy-Signature":"t=" + time + ",v1=" + mac},
    });
  }
  const serialize = data => JSON.stringify(data, null, 2);
  const raw = serialize(event);
  let saved = false, databaseCalls = 0, snapshots = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const req = new Request(input, init), url = new URL(req.url);
    if (url.hostname === "api.pluggy.ai") {
      if (url.pathname === "/auth") return Response.json({apiKey:"mock-authorization"});
      if (url.pathname === "/items/" + itemId) return Response.json({id:itemId, status:"UPDATED"});
      return Response.json({results:[],totalPages:1});
    }
    assert.equal(url.hostname, "127.0.0.1");
    databaseCalls++;
    if (url.pathname.endsWith("/rpc/receive_pluggy_update")) {
      const body = await req.json();
      assert.equal(body.event_id_in, eventId);
      return Response.json(body.item_id_in === itemId && !saved);
    }
    if (url.pathname.endsWith("/pluggy_webhook_events")) {
      assert.equal(url.searchParams.get("event_id"), "eq." + eventId);
      return Response.json(saved ? [] : [{
        financial_connections:{provider:"pluggy",user_id:ownerId,status:"active",external_item_id:itemId},
      }]);
    }
    assert.ok(url.pathname.endsWith("/rpc/finish_pluggy_update"));
    const body = await req.json();
    assert.equal(body.owner_in, ownerId);
    assert.equal(body.item_id_in, itemId);
    assert.deepEqual(body.accounts_in, []);
    saved = true;
    snapshots++;
    return new Response(null, {status:204});
  });
  const published = [];
  const publish = async id => published.push(id);
  for (const invalid of [request(raw + " ", {signed:raw}), request(raw, {time:now-302}), request(raw, {time:now+302})]) {
    await assert.rejects(receiveUpdate(invalid, publish), {status:401});
  }
  await receiveUpdate(request(serialize({...event, clientId:"another-client"})), publish);
  await receiveUpdate(request(serialize({...event, event:"item/deleted"})), publish);
  assert.equal(databaseCalls, 0);
  await receiveUpdate(request(serialize({...event, itemId:randomUUID()})), publish);
  await assert.rejects(receiveUpdate(request(raw), async () => {throw new Error("queue offline");}), /queue offline/);
  await receiveUpdate(request(raw), publish);
  assert.deepEqual(published, [eventId]);
  await processUpdate({ eventId });
  await processUpdate({ eventId });
  await receiveUpdate(request(raw), publish);
  assert.equal(snapshots, 1);
  assert.deepEqual(published, [eventId]);
});
