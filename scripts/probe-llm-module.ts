// End-to-end check of src/lib/llm against the real internal API. Never prints secrets.
// Run: npm run probe:module
import { createLlmClient } from "../src/lib/llm/client";
import { loadLlmConfig } from "../src/lib/llm/config";
import { createTokenProvider } from "../src/lib/llm/token";

async function main() {
  const config = loadLlmConfig();
  const tokens = createTokenProvider({
    tokenUrl: config.tokenUrl,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
  });
  const llm = createLlmClient(config, () => tokens.getToken());

  const started = Date.now();
  let pieces = 0;
  let text = "";
  for await (const piece of llm.streamChat([
    { role: "user", content: "Count from 1 to 20 separated by commas, then stop." },
  ])) {
    pieces++;
    text += piece;
  }
  console.log(`OK: ${pieces} pieces in ${Date.now() - started}ms`);
  console.log(`text: ${text}`);
  if (pieces < 2) {
    console.log("NOTE: only one piece arrived; streaming may be buffered by the gateway.");
  }
}

main().catch((e) => {
  console.error(`FAILED: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
  process.exit(1);
});
