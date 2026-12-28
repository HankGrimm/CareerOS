export type RelayImage = { mimeType: string; base64: string };

export type RelayTaskSpec = {
  taskId: string;
  providerId: string;
  model: string;
  baseUrl: string;
  system: string;
  prompt: string;
  schemaDescription?: string;
  images?: RelayImage[];
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  extraBody: Record<string, unknown>;
  timeoutMs: number;
  createdAt: string;
};

export type RelayOutcome = { ok: true; text: string } | { ok: false; error: string };
