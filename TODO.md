# TODO

進捗管理用。作業を終えるたびに更新し、コードと一緒にコミットする。仕様の正は `CLAUDE.md`。
最終更新: 2027-01-01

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

- [x] shadcn/ui の導入(`components.json`、base-nova スタイル、Base UI ベース。`button` / `textarea` を追加)
- [x] クライアントのAPI呼び出し `src/lib/chat/client.ts`(34テスト): NDJSON のストリーム読み取り(チャンク境界・マルチバイト分断・途中切断)、履歴の取得
- [x] 画面の状態遷移 `src/lib/chat/chat-state.ts`(35テスト): 送信・ストリーミング・失敗時は応答を破棄して再送可能・中断・会話の切り替え
- [x] チャット画面と会話一覧(`src/components/chat/`): Enter送信(日本語変換中のEnterでは送らない)、停止ボタン、エラー表示と再送、タイトルが `null` の会話は「新しい会話」と表示
  - 本物のサーバー+ブラウザで確認済み(送信、ストリーミング表示、リロード後に履歴から再開、続きの質問で文脈が使われる、サーバー停止時のエラー表示)

- [x] 回答のMarkdown表示(`src/components/chat/markdown.tsx` 14テスト、`react-markdown` + `remark-gfm`): 見出し・リスト・表・コード・リンク(新しいタブ、`rel=noopener noreferrer`)。生のHTMLは文字として表示、`javascript:` リンクは無効、**画像は読み込まない**(画像URLからの情報漏えい対策)。ユーザーの発言はプレーンテキストのまま
- [x] Playwright の導入とE2Eテスト(`npm run test:e2e`、11テスト)
  - 社内APIの代わりに偽のLLMサーバー(`e2e/fake-llm-server.mjs`)を使う。アプリ側は既存の `LLM_ENDPOINT` / `LLM_TOKEN_URL` を向けるだけで、本番コードにテスト用の分岐はない。専用のポート(アプリ3102、偽LLM 3103)とDB(`e2e.db`)
  - 確認項目: 送信と履歴、逐次表示、リロード後の再開と続きの会話、新しい会話、Markdown表示と危険な内容の無効化、失敗表示と再送ボタン、途中切断の回答が画面にも保存にも残らない、停止ボタン、日本語変換中のEnterで送信しない、`user` フィールド(appkey/user)が渡る
  - E2Eで見つけた不具合を修正: クライアントが切断したあとにサーバーが誤って `Controller is already closed` をログに出していた(`handler.ts`、テスト追加)

## 進行中

- [ ] 仕上げ(下の「品質・仕上げ」): `CLAUDE.md` の実態反映、`README.md`、`.env.example`

## 未着手(この順で進める予定)

### 品質・仕上げ
- [ ] `CLAUDE.md` のコマンド節・ディレクトリ構成を実態に合わせて更新(一部は更新済み)
- [ ] `README.md` の整備(セットアップ手順、`.env.local` の用意、起動方法)
- [ ] `.env.example` の作成(キー名のみ、値なし)

## 未決事項(実装前にユーザーへ確認する)

- [ ] 「再送」の扱い: 失敗した質問はサーバーに保存済みのため、再送すると同じ質問が履歴に2回残り、LLMにも2回渡る。質問を再送せず「回答だけ作り直す」APIを足すか、このままにするか
- [x] アシスタントの回答をMarkdownとして表示する(**決定済み**、実装済み)

- [ ] 会話タイトルを後から変えられるようにするか(現状は最初の発言から自動で決まり、変更手段なし)。タイトルが `null` の古い会話はUIで「新しい会話」などと表示する
- [ ] 会話の削除機能は初期スコープに含めるか
- [ ] LLMに渡す履歴の上限(件数やトークン数。長い会話をどう切り詰めるか)。現状は**全履歴をそのまま渡している**
- [ ] リクエストのメッセージ長の上限(現状は無制限)
- [ ] システムプロンプトを固定で持つか(スコープ上、UIでの変更は対象外)
- [ ] DBファイルの置き場所: プロジェクトがOneDrive配下のため、`dev.db` が同期やロックの影響を受ける可能性がある。問題が出たらOneDrive外のパスにする

## スコープ外(依頼があるまで実装しない)

ユーザー認証、ファイル/画像アップロード、Web検索・ツール連携、システムプロンプトのUI設定、本番デプロイ対応
