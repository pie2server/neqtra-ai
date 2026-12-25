import { z } from 'zod';

export type ProviderKind =
  | 'OPENAI'
  | 'GEMINI'
  | 'ANTHROPIC'
  | 'OLLAMA'
  | 'OPENAI_COMPATIBLE';

export interface AIProviderRuntimeConfig {
  providerType: ProviderKind;
  apiKey?: string | null;
  baseUrl?: string | null;
  /** `apiKey` is a ChatGPT sign-in token, so requests count towards the user's ChatGPT plan. */
  chatgptPlan?: boolean;
  modelKey: string;
  fallbackModelKey?: string | null;
  timeoutMs?: number;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AICompletionRequest {
  config: AIProviderRuntimeConfig;
  messages: ChatMessage[];
  jsonMode?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface AICompletionResponse {
  content: string;
  providerType: ProviderKind;
  modelKey: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  latencyMs: number;
  estimatedCostUsd: number;
  usedFallback: boolean;
}

export const classificationOutputSchema = z.object({
  intent: z.enum([
    'INTERESTED',
    'NOT_INTERESTED',
    'REQUESTING_PRICING',
    'REQUESTING_INFO',
    'MEETING_REQUEST',
    'FOLLOW_UP_LATER',
    'OUT_OF_OFFICE',
    'UNSUBSCRIBE',
    'COMPLAINT',
    'EXISTING_CUSTOMER',
    'PARTNERSHIP_INQUIRY',
    'TECHNICAL_QUESTION',
    'UNKNOWN',
  ]),
  sentiment: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'MIXED']),
  priority: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  confidence: z.number().min(0).max(1),
  entities: z
    .object({
      requested_date: z.string().nullable().optional(),
      requested_time: z.string().nullable().optional(),
      product: z.string().nullable().optional(),
      company: z.string().nullable().optional(),
    })
    .default({}),
  summary: z.string().min(1).max(600),
  recommended_action: z.string().min(1).max(120),
  requires_human_review: z.boolean(),
});

export type ClassificationOutput = z.infer<typeof classificationOutputSchema>;

export interface LeadScoreBreakdownItem {
  factor: string;
  delta: number;
  reason: string;
}

export interface LeadScoreResult {
  score: number;
  band: 'Cold' | 'Low' | 'Warm' | 'Hot' | 'Very Hot';
  confidence: number;
  reason: string;
  breakdown: LeadScoreBreakdownItem[];
}

export interface KnowledgeCitation {
  documentId: string;
  documentTitle: string;
  chunkIndex: number;
  score: number;
  excerpt: string;
}

export interface SafetyEvaluation {
  safeToAutoSend: boolean;
  promptInjectionDetected: boolean;
  optOutDetected: boolean;
  complaintDetected: boolean;
  flags: string[];
}

export interface AICompletionTransport {
  complete(req: AICompletionRequest): Promise<AICompletionResponse>;
  testConnection(config: AIProviderRuntimeConfig): Promise<{
    ok: boolean;
    latencyMs: number;
    availableModels?: string[];
    error?: string;
  }>;
}
