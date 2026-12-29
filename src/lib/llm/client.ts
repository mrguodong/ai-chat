import { APIError, APIUserAbortError, AzureOpenAI } from "openai";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmClientConfig {
  endpoint: string;
  deployment: string;
  apiVersion: string;
  appKey: string;
  userId: string;
  /** Omitted from the request when undefined. */
  temperature?: number;
}

export interface StreamChatOptions {
  signal?: AbortSignal;
}

export interface LlmClient {
  /** Yields the text pieces of the answer as they arrive. */
  streamChat(messages: ChatMessage[], options?: StreamChatOptions): AsyncGenerator<string, void, undefined>;
}

export class LlmError extends Error {
  readonly status?: number;

  constructor(message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "LlmError";
    this.status = options.status;
  }
}

function toLlmError(error: unknown): Error {
  if (error instanceof LlmError || error instanceof APIUserAbortError) {
    return error;
  }
  if (error instanceof APIError && typeof error.status === "number") {
    // Only the status is reported: never echo request headers or the raw body.
    return new LlmError(`LLM request failed with HTTP ${error.status}`, { status: error.status, cause: error });
  }
  const reason = error instanceof Error ? error.message : "unknown error";
  return new LlmError(`LLM request failed: ${reason}`, { cause: error });
}

export function createLlmClient(config: LlmClientConfig, getToken: () => Promise<string>): LlmClient {
  const user = JSON.stringify({ appkey: config.appKey, user: config.userId });

  return {
    async *streamChat(messages, options = {}) {
      if (messages.length === 0) {
        throw new LlmError("messages must not be empty");
      }

      const token = await getToken();
      // The token is short-lived, so a client is built per call with the current one.
      // Retries are off: replaying a partly streamed answer would duplicate text.
      const client = new AzureOpenAI({
        endpoint: config.endpoint,
        apiKey: token,
        apiVersion: config.apiVersion,
        deployment: config.deployment,
        maxRetries: 0,
      });

      let finished = false;
      try {
        const stream = await client.chat.completions.create(
          {
            model: config.deployment,
            messages,
            stream: true,
            user,
            ...(config.temperature !== undefined && { temperature: config.temperature }),
          },
          { signal: options.signal },
        );

        for await (const chunk of stream) {
          for (const choice of chunk.choices) {
            if (choice.delta?.content) {
              yield choice.delta.content;
            }
            if (choice.finish_reason) {
              finished = true;
            }
          }
        }
      } catch (error) {
        throw toLlmError(error);
      }

      if (!finished) {
        throw new LlmError("LLM stream ended before the answer was complete");
      }
    },
  };
}
