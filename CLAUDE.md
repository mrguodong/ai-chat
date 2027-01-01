# ai-chat

汎用アシスタント型のAIチャットボット(Webアプリ)。ローカル実行専用。

## 技術スタック

| 項目 | 採用 |
|---|---|
| 言語 / FW | TypeScript(strict)+ Next.js(App Router) |
| UI | Tailwind CSS + shadcn/ui |
| DB | SQLite + Prisma |
| LLM | 社内API(Azure OpenAI 互換、下記「LLM連携」参照) |
| テスト | Vitest(単体/結合)+ Playwright(E2E) |
| パッケージ管理 | npm(`package-lock.json` をコミットする) |

## 言語ルール

- アプリのUI表示文言: **日本語**
- コード(識別子・コメント)、コミットメッセージ、PR説明: **英語**

## 機能スコープ(初期バージョン)

1. チャット送信と **ストリーミング応答**(トークンを逐次表示)
2. **会話履歴の保存・再開**(会話一覧の表示、過去の会話を選んで続きから会話できる)

スコープ外(依頼があるまで実装しない): ユーザー認証、ファイル/画像アップロード、Web検索・ツール連携、システムプロンプトのUI設定、本番デプロイ対応。

## LLM連携

社内APIは Azure OpenAI 互換のエンドポイント。認証は2段階。

1. **トークン取得**: `https://id.cisco.com/oauth2/default/v1/token` へ OAuth2 client credentials(`grant_type=client_credentials`、
   `Authorization: Basic base64(client_id:client_secret)`、`Content-Type: application/x-www-form-urlencoded`)で POST し、`access_token` を得る。
2. **チャット呼び出し**: 取得した `access_token` を API キーとして、Azure OpenAI 互換のチャットAPIを呼ぶ。

呼び出しパラメータ(参照実装はPython/LangChainの `AzureChatOpenAI`):

| パラメータ | 値 |
|---|---|
| endpoint | `https://chat-ai.cisco.com` |
| deployment | `gpt-5-nano`(環境変数で変更可能にする) |
| api_version | `2025-04-01-preview` |
| `user` フィールド | JSON文字列 `{"appkey": "<APP_KEY>", "user": "<USER_ID>"}` をリクエストの `user` に渡す |

実装方針:
- LLM呼び出しは `src/lib/llm/` の1モジュールに閉じ込め、UIやAPIルートから直接SDKを呼ばない。
- トークンは有効期限があるため、**メモリにキャッシュし、期限切れ前に再取得**する(リクエストごとに取得しない)。
- ストリーミングはサーバー側(Route Handler)で受け、クライアントへ逐次転送する。
- TypeScriptクライアントは `openai` パッケージの `AzureOpenAI`(`endpoint` / `apiKey`=取得したトークン / `apiVersion` / `deployment`)を使う。
- **疎通確認済み**(`scripts/probe-llm.ts`、`npx tsx --env-file=.env.local scripts/probe-llm.ts`で再実行可): トークン取得(有効期限 `expires_in`=3600秒)、
  非ストリーミング呼び出し、`user` フィールド(JSON文字列)、`temperature: 0`、ストリーミング(`stream: true`)がすべて成功。
  なお短い応答では content チャンクが1つだけ返るため、複数チャンクの逐次表示は長めの応答で確認する。

実装済みモジュール(`src/lib/llm/`、Vitestでテスト済み):
- `config.ts`: `loadLlmConfig()` が環境変数を検証して設定を返す。必須の値が欠けると変数名のみをエラーに出す。任意の `LLM_*` は既定値あり。
- `token.ts`: `createTokenProvider()` がトークンを取得・キャッシュ。`expires_in` から60秒引いた時点で再取得。`expires_in` が無い場合は60秒キャッシュ(`defaultTtlSeconds`)。
- `client.ts`: `createLlmClient(config, getToken).streamChat(messages, { signal })` がテキスト断片を逐次返す `AsyncGenerator`。
  自動リトライなし。`finish_reason` なしで終わったストリームや切断は `LlmError`。`temperature` は未指定なら送らない(モデル既定値)。
- 実通信の確認: `npm run probe:module`(`probe` は素のSDK疎通確認)。

## チャットAPI(実装済み)

`POST /api/chat`(`src/lib/chat/`、ロジックは `service.ts`、HTTPは `handler.ts`、組み立ては `runtime.ts`)。
- リクエスト: `{ "conversationId"?: string, "message": string }`。`conversationId` が無ければ新しい会話を作る。
- レスポンス: `application/x-ndjson`。1行1イベント: `{"type":"conversation","conversationId"}` → `{"type":"delta","text"}` が複数 → `{"type":"done","messageId"}`。
  失敗時は最後が `{"type":"error","code"}`(`llm_failed` | `empty_response` | `internal`)。詳細な原因はブラウザへ出さずサーバーログのみ。
- ストリーム開始前のエラーはJSON: 400 `invalid_json` / `invalid_request` / `invalid_message`、404 `conversation_not_found`、500 `server_misconfigured` / `internal`。
- ユーザー発言はLLM呼び出し前に保存。アシスタント応答は完了して空でないときだけ保存(途中失敗・切断・中断は破棄)。
- LLMには会話の全履歴(role と content のみ)+新しい発言を渡す(履歴上限は未決、`TODO.md` 参照)。
- 新しい会話のタイトルは最初の発言の先頭30文字(`src/lib/chat/title.ts`。空白・改行は1つの空白にまとめ、超えたら `…`)。既存の会話のタイトルは変えない。タイトルが `null` の会話もあり得る(UIで代替表示)。

履歴API(`src/lib/chat/conversations.ts`)。どちらも `Cache-Control: no-store`、日時はISO文字列。
- `GET /api/conversations` → `{ "conversations": [{ id, title, createdAt, updatedAt }] }`(更新が新しい順、メッセージは含めない)
- `GET /api/conversations/[id]` → `{ id, title, createdAt, updatedAt, messages: [{ id, role, content, createdAt }] }`(追加順)。無ければ 404 `conversation_not_found`
- 失敗時は 500 `{ "error": "internal" }`(詳細はサーバーログのみ)。

## UI(実装済み)

- 画面は `/`(`src/components/chat/chat-app.tsx`)。左に会話一覧、右にチャット。タイトルが `null` の会話は「新しい会話」と表示。
- 通信は `src/lib/chat/client.ts`(NDJSONの読み取りと履歴取得)、状態遷移は `src/lib/chat/chat-state.ts`(純粋な reducer。Vitestでテスト)。
- 送信は Enter(Shift+Enterで改行、日本語の変換確定中の Enter では送らない)。応答中は停止ボタン。
- 失敗・切断時は部分的な応答を画面からも破棄し、エラー文と「再送」を出す。エラーコードそのものは画面に出さない。
- アシスタントの回答は Markdown として表示(`src/components/chat/markdown.tsx`)。LLMの出力は信頼しない: 生のHTMLは文字として表示、危険なURLは無効、画像は読み込まない。ユーザーの発言はプレーンテキスト。
- shadcn/ui は `npx shadcn@latest add <name>` で追加(`components.json`、Base UI ベースの base-nova スタイル)。`cn` は `"cn"` パッケージから使う(`src/lib/utils.ts`)。

## E2Eテスト(`e2e/`)

- `npm run test:e2e`。`playwright.config.ts` が偽LLMサーバー(`e2e/fake-llm-server.mjs`、3103)と、専用DB(`e2e.db`)でビルドしたアプリ(3102)を起動する。**本物の社内APIは呼ばない**(既存の `LLM_ENDPOINT` / `LLM_TOKEN_URL` を偽サーバーへ向け、認証情報はダミー値をプロセス環境変数で渡す)。
- 偽サーバーの挙動はメッセージ中の印で切り替える: `[slow]`(ゆっくり)、`[cut]`(途中で切断)、`[md]`(Markdownと危険な内容)。`POST /__control {failNext:n}` で次のn回をHTTP 500にする。
- 同時に `npm run dev` などで `.next` を使っていると、ビルドが競合するので止めてから実行する。

## 環境変数

シークレットは `.env.local` にのみ置き、**コミット禁止**(`.gitignore` に `.env*` を含める。`.env.example` のみコミット可)。

```
CISCO_CLIENT_ID=
CISCO_CLIENT_SECRET=
CISCO_OPENAI_APP_KEY=
CISCO_BRAIN_USER_ID=
LLM_DEPLOYMENT=gpt-5-nano
LLM_API_VERSION=2025-04-01-preview
LLM_ENDPOINT=https://chat-ai.cisco.com
LLM_TOKEN_URL=https://id.cisco.com/oauth2/default/v1/token
DATABASE_URL=file:./dev.db
```

- アプリキー・ユーザーID・クライアント情報をソースコードに直書きしない。
- ログ、エラーメッセージ、クライアントへのレスポンスに、トークン・シークレットを出さない。
- LLM呼び出しはサーバー側のみ。これらの値をブラウザへ送らない(`NEXT_PUBLIC_` を付けない)。

## データモデル(Prisma / SQLite)

最小構成(詳細は実装時に `prisma/schema.prisma` で確定する):
- `Conversation`: id, title, createdAt, updatedAt
- `Message`: id, conversationId, role(`user` | `assistant`)、content, createdAt

要点:
- ストリーミング完了後にアシスタントのメッセージを保存する。ストリームが途中で切れた(エラー・中断)場合、そのアシスタント応答は**破棄**し、DBに部分保存しない(ユーザーのメッセージは保存済みのまま残す)。UIにはエラーを表示し、再送できるようにする。この挙動はテストで検証する。
- マイグレーションは `prisma migrate` で管理し、`dev.db` はコミットしない。

## ディレクトリ構成(予定)

```
src/app/            # ページとRoute Handler(App Router)
src/components/     # UIコンポーネント(chat/ が画面、ui/ が shadcn/ui)
src/lib/llm/        # 社内API連携(トークン取得・チャット呼び出し)
src/lib/db/         # Prismaクライアントと履歴の読み書き
prisma/             # schema.prisma, migrations
tests/              # Vitestのテスト(または対象と同階層の *.test.ts)
e2e/                # Playwrightのテストと、社内APIの代わりの偽LLMサーバー
```

## コマンド

`package.json` 作成後に実際のスクリプト名へ合わせて更新する。

```
npm run dev          # 開発サーバー
npm run build        # ビルド
npm run lint         # Lint
npm test             # Vitest
npm run test:e2e     # Playwright(偽LLMサーバーと専用DBでビルドして起動。初回は npx playwright install chromium)
npx prisma migrate dev
```

## テスト方針(厳守)

### 品質
- テストは必ず実際の機能を検証する。`expect(true).toBe(true)` のような意味のないアサーションは書かない。
- 各テストは具体的な入力と期待される出力を検証する。
- モックは必要最小限。実際の動作に近い形でテストする。社内APIなど外部通信のみモック/スタブ可。DBは実際のSQLite(テスト用ファイル)を使う。
- テスト名は「何をテストしているか」が分かるように書く。

### 進め方
- **Red-Green-Refactor**: 失敗するテストから書く。
- 境界値、異常系、エラーケース(トークン取得失敗、API 4xx/5xx、ストリーム途中切断、空入力など)も必ずテストする。
- カバレッジ数値より実際の品質を重視する。

### ハードコーディング禁止
- テストを通すためだけのハードコーディングは禁止。
- 本番コードに `if (testMode)` のようなテスト用分岐や、テスト用の特別な値を入れない。
- テスト環境と本番環境の分離は、環境変数・設定ファイルで行う。

### 実装前の確認
- 仕様を正しく理解してからテストを書く。不明点は仮実装で進めず、ユーザーに確認する。

## Git運用

- このプロジェクトは個人アカウント `mrguodong` で運用する(リポジトリローカルの `user.name` / `user.email` を設定済み)。
- リモート: `git@github-mrguodong:mrguodong/ai-chat.git`(`~/.ssh/config` のホストエイリアス経由)。`--global` の git 設定は変更しない。
- コミットメッセージは英語。1コミット1目的。
- `.env*`(`.env.example` を除く)、`*.db`、`node_modules/`、`.next/` はコミットしない。
