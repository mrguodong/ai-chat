# TODO

進捗管理用。作業を終えるたびに更新し、コードと一緒にコミットする。仕様の正は `CLAUDE.md`。
最終更新: 2026-12-29

## 完了

- [x] GitHub の別アカウント(`mrguodong`)でこのプロジェクトを運用する設定(SSH鍵・ホストエイリアス・リポジトリローカルの git 設定)
- [x] 仕様の整理と `CLAUDE.md` の作成
- [x] `.gitignore`(`.env*`、`*.db` などを除外)
- [x] 社内APIの疎通確認(`scripts/probe-llm.ts`): トークン取得、`user` フィールド、`temperature: 0`、ストリーミング
- [x] Next.js 16 のセットアップ(App Router、Tailwind CSS 4、ESLint、`src/` 構成)
- [x] Vitest の導入(`npm test`)
- [x] `src/lib/llm/token.ts`: トークン取得とキャッシュ(17テスト)
- [x] `src/lib/llm/config.ts`: 環境変数の検証と既定値(10テスト)
- [x] `src/lib/llm/client.ts`: ストリーミングのLLMクライアント(14テスト)。本物のAPIでも `npm run probe:module` で確認済み

- [x] Prisma 7.10.1 + SQLite の導入(`@prisma/adapter-better-sqlite3`、`better-sqlite3` 12.11.1)
- [x] `prisma/schema.prisma`(`Conversation` / `Message`)、`prisma.config.ts`、最初のマイグレーション(`init`)、クライアント生成
  - 生成先 `src/generated/` はコミットしない。`npm run db:generate`(`npm test` の前にも自動実行)で生成する
- [x] Serena MCP を `ai-chat` プロジェクトに登録(ローカルスコープ。Claude Code の再起動後に有効)

- [x] 履歴リポジトリ `src/lib/db/history.ts`(27テスト): 会話の作成・一覧(更新が新しい順)・取得、メッセージの追加
  - テストは一時ファイルの実SQLiteに実際のマイグレーションを適用して実行(`tests/helpers/test-db.ts`)
  - メッセージは `id`(連番)順で返す。時計が巻き戻っても挿入順が保たれる
  - 存在しない会話・不正な role・空の内容は `HistoryError`(`not_found` / `invalid`)

- [x] 本番用の Prisma クライアント `src/lib/db/client.ts`(`DATABASE_URL`、既定は `file:./dev.db`。開発時の再読み込みで接続が増えない)
- [x] チャットのロジック `src/lib/chat/service.ts`(21テスト): ユーザー発言を保存 → LLMをストリーミング → **完了して空でないときだけ**アシスタント応答を保存
  - 途中で失敗・切断・中断したら応答は破棄(ユーザー発言は残す)。クライアントには `llm_failed` / `empty_response` / `internal` のコードだけ返す
- [x] `POST /api/chat`(`src/lib/chat/handler.ts` 19テスト、`src/app/api/chat/route.ts`、`src/lib/chat/runtime.ts`)
  - 入力 `{ conversationId?, message }`、出力は NDJSON(`conversation` → `delta`... → `done` / `error`)
  - 400(`invalid_json` / `invalid_request` / `invalid_message`)、404(`conversation_not_found`)、500(`server_misconfigured` / `internal`)
  - 本物の社内APIで動作確認済み(逐次ストリーミング、続きの会話で履歴が使われる、DBへの保存)

- [x] 会話タイトル `src/lib/chat/title.ts`(17テスト): 新しい会話は最初の発言の先頭30文字(空白・改行は1つの空白に、絵文字は1文字として数え、超えたら `…`)をタイトルにする。既存の会話のタイトルは変えない(**決定済み**)
- [x] `GET /api/conversations`(一覧、更新が新しい順)と `GET /api/conversations/[id]`(メッセージ付き。無ければ404)(`src/lib/chat/conversations.ts` 12テスト)
  - `Cache-Control: no-store`。Next.js 16 の Cache Components では GET がビルド時に静的生成されるため、ルート側で `connection()` を呼んで動的にしている(ビルド出力で `ƒ` を確認)
  - 本物のサーバーで動作確認済み(新しい会話が一覧の先頭に出る)

## 進行中

- [ ] UI に着手する(shadcn/ui の導入から)

## 未着手(この順で進める予定)

### UI(表示は日本語)
- [ ] shadcn/ui の導入
- [ ] チャット画面(送信、ストリーミング表示、エラー表示と再送)
- [ ] 会話一覧(履歴の再開)

### 品質・仕上げ
- [ ] Playwright の導入とE2Eテスト(送信 → ストリーミング表示 → リロード後に履歴が残る、など)
- [ ] `CLAUDE.md` のコマンド節・ディレクトリ構成を実態に合わせて更新
- [ ] `README.md` の整備(セットアップ手順、`.env.local` の用意、起動方法)
- [ ] `.env.example` の作成(キー名のみ、値なし)

## 未決事項(実装前にユーザーへ確認する)

- [ ] 会話タイトルを後から変えられるようにするか(現状は最初の発言から自動で決まり、変更手段なし)。タイトルが `null` の古い会話はUIで「新しい会話」などと表示する
- [ ] 会話の削除機能は初期スコープに含めるか
- [ ] LLMに渡す履歴の上限(件数やトークン数。長い会話をどう切り詰めるか)。現状は**全履歴をそのまま渡している**
- [ ] リクエストのメッセージ長の上限(現状は無制限)
- [ ] システムプロンプトを固定で持つか(スコープ上、UIでの変更は対象外)
- [ ] DBファイルの置き場所: プロジェクトがOneDrive配下のため、`dev.db` が同期やロックの影響を受ける可能性がある。問題が出たらOneDrive外のパスにする

## スコープ外(依頼があるまで実装しない)

ユーザー認証、ファイル/画像アップロード、Web検索・ツール連携、システムプロンプトのUI設定、本番デプロイ対応
