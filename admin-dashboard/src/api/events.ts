import { clearApiKey, getApiKey, getBaseUrl } from "./client";

export type LiveStatus = "connected" | "reconnecting" | "disconnected";

export type MeasurementsUpdatedEvent = {
  device_id: string;
  inserted: number;
  latest_record_id?: number;
  session_ids?: string[];
  last_seen_at?: string | null;
};

export function connectAdminEvents(
  onUpdate: (event: MeasurementsUpdatedEvent) => void,
  onStatus?: (status: LiveStatus) => void,
) {
  let stopped = false;
  let controller: AbortController | null = null;

  const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  async function connect() {
    let retryDelay = 1000;

    while (!stopped) {
      const key = getApiKey();

      if (!key) {
        onStatus?.("disconnected");
        return;
      }

      controller = new AbortController();

      try {
        const response = await fetch(
          `${getBaseUrl()}/api/admin/events`,
          {
            headers: { "X-API-Key": key },
            signal: controller.signal,
          },
        );

        if (response.status === 401) {
          clearApiKey();
          window.dispatchEvent(
            new Event("greencompute:unauthorized"),
          );
          onStatus?.("disconnected");
          return;
        }

        if (!response.ok || !response.body) {
          throw new Error(`SSE connection failed: ${response.status}`);
        }

        onStatus?.("connected");
        retryDelay = 1000;

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!stopped) {
          const { value, done } = await reader.read();

          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          buffer = buffer.replace(/\r\n/g, "\n");

          const messages = buffer.split("\n\n");
          buffer = messages.pop() ?? "";

          for (const message of messages) {
            const lines = message.split("\n");
            const eventName = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
            const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
            if (eventName === "measurements_updated" && data) {
              try {
                onUpdate(JSON.parse(data) as MeasurementsUpdatedEvent);
              } catch {
                // Ignore malformed notifications; periodic reconciliation recovers missed state.
              }
            }
          }
        }

        if (!stopped) {
          throw new Error("SSE connection closed");
        }
      } catch {
        if (stopped) break;

        onStatus?.("reconnecting");
        await wait(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 15000);
      }
    }
  }

  void connect();

  return () => {
    stopped = true;
    controller?.abort();
  };
}
