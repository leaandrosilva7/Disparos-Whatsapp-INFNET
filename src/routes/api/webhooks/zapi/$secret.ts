import { createFileRoute } from "@tanstack/react-router";
import { zapiWebhookHandler } from "@/server/api/webhook-zapi";

export const Route = createFileRoute("/api/webhooks/zapi/$secret")({
  server: { handlers: { POST: ({ request, params }) => zapiWebhookHandler(request, params.secret) } },
});
