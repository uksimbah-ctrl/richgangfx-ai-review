import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/watch")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { armWatcher, scanAndNotify, watchAuthorized } = await import("@/lib/alerts/scan.server");
        if (!watchAuthorized(request)) return new Response("Unauthorized", { status: 401 });
        armWatcher();
        const result = await scanAndNotify();
        return Response.json({ devices: result.devices, sent: result.sent, note: result.note });
      },
    },
  },
});
