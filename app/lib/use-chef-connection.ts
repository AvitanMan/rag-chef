"use client";

import { useRef, useState } from "react";
import { useAppSession } from "./app-session";

export type AISettings = {
  provider: "ollama" | "openai";
  ollamaModel: string;
  openaiModel: string;
};

interface ConnectionResponse {
  message?: string;
  capabilities?: Record<string, { ready: boolean; message: string }>;
  error?: string | { message?: string };
  ok?: boolean;
}

export function useChefConnection(settings: AISettings, setSettings: (next: AISettings) => void) {
  const { fetch: kitchenFetch } = useAppSession();
  const [connectionStatus, setConnectionStatus] = useState("");
  const [connectionDetails, setConnectionDetails] = useState<string[]>([]);
  // Both edits and retries invalidate any check still in flight.
  const connectionRequest = useRef(0);

  function changeProviderSettings(next: AISettings) {
    if (
      next.provider === settings.provider &&
      next.ollamaModel === settings.ollamaModel &&
      next.openaiModel === settings.openaiModel
    ) return;
    ++connectionRequest.current;
    setConnectionStatus("");
    setConnectionDetails([]);
    setSettings(next);
  }

  async function testConnection() {
    const requestId = ++connectionRequest.current;
    setConnectionStatus("Checking…");
    setConnectionDetails([]);
    const model =
      settings.provider === "ollama"
        ? settings.ollamaModel
        : settings.openaiModel;
    try {
      const response = await kitchenFetch(
        `/api/health?provider=${settings.provider}&model=${encodeURIComponent(model)}`,
      );
      const data = await response.json() as ConnectionResponse;
      if (requestId !== connectionRequest.current) return;
      setConnectionStatus(
        data.message ??
          (typeof data.error === "string" ? data.error : data.error?.message) ??
          (data.ok ? "Connected" : "Not configured"),
      );
      setConnectionDetails(
        ["generation", "embeddings", "verification"].flatMap(key =>
          data.capabilities?.[key] ? [data.capabilities[key].message] : [],
        ),
      );
    } catch {
      if (requestId === connectionRequest.current) setConnectionStatus("Could not reach the provider");
    }
  }

  return { changeProviderSettings, connectionStatus, connectionDetails, testConnection };
}
