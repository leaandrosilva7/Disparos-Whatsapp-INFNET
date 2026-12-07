import { createFileRoute } from "@tanstack/react-router";
import { saudeHandler } from "@/server/api/saude";

export const Route = createFileRoute("/api/saude")({
  server: { handlers: { GET: () => saudeHandler() } },
});
