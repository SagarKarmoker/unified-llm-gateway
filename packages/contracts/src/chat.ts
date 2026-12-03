import { z } from 'zod';

/** Public request surface. OpenAI-compatible subset we commit to in v1. */
export const ChatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.string(),
  name: z.string().min(1).max(64).optional(),
});

export const ChatCompletionRequestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(ChatMessageSchema).min(1),
  stream: z.boolean().optional().default(false),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(1_000_000).optional(),
  max_completion_tokens: z.number().int().positive().max(1_000_000).optional(),
  top_p: z.number().min(0).max(1).optional(),
  stop: z.union([z.string(), z.array(z.string()).max(4)]).optional(),
  user: z.string().max(256).optional(),
});

export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatCompletionRequest = z.infer<typeof ChatCompletionRequestSchema>;

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface NormalizedCompletion {
  readonly id: string;
  readonly model: string;
  readonly provider: string;
  readonly content: string;
  readonly finishReason: 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'error';
  readonly usage: TokenUsage;
}

export interface NormalizedChunk {
  readonly id: string;
  readonly delta: string;
  readonly done: boolean;
  readonly usage?: TokenUsage;
  readonly finishReason?: NormalizedCompletion['finishReason'];
}
