import { getPrisma } from "../db/client";
import { createHistoryRepository, type HistoryRepository } from "../db/history";
import { createLlmClient } from "../llm/client";
import { loadLlmConfig } from "../llm/config";
import { createTokenProvider } from "../llm/token";
import { createChatService, type ChatService } from "./service";

// Production wiring: environment -> config -> token provider -> LLM client -> chat service.
// Built lazily so a missing environment variable becomes a clean 500 on the request
// (see handler.ts) rather than a crash while the route module is imported.
let service: ChatService | undefined;
let history: HistoryRepository | undefined;

export function getHistory(): HistoryRepository {
  history ??= createHistoryRepository(getPrisma());
  return history;
}

export function getChatService(): ChatService {
  if (!service) {
    const config = loadLlmConfig();
    const tokens = createTokenProvider({
      tokenUrl: config.tokenUrl,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    });
    const llm = createLlmClient(
      {
        endpoint: config.endpoint,
        deployment: config.deployment,
        apiVersion: config.apiVersion,
        appKey: config.appKey,
        userId: config.userId,
      },
      () => tokens.getToken(),
    );
    service = createChatService({ history: getHistory(), llm });
  }
  return service;
}
