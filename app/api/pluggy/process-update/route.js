import { handleCallback } from "@vercel/queue";
import { processUpdate } from "../../../../lib/pluggy-webhook.mjs";

export const maxDuration = 120;
export const POST = handleCallback(processUpdate, {
  visibilityTimeoutSeconds: 180,
  retry: (_error, { deliveryCount }) => ({
    afterSeconds: Math.min(6 * 3600, 60 * 2 ** Math.min(deliveryCount, 9)),
  }),
});
