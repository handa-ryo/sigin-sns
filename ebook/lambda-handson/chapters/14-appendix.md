# 付録A トラブルシューティング

## デプロイ時のエラー

| 症状 | 原因と対策 |
|---|---|
| `Requires capabilities : [CAPABILITY_IAM]` | `sam deploy --capabilities CAPABILITY_IAM` を付けるか、`samconfig.toml` に設定する |
| `Circular dependency between resources` | S3 イベントと関数のポリシーが互いを参照している。バケット名を `!Sub` で文字列として組み立てる（第8章） |
| `... already exists`（S3 バケット） | バケット名は全世界で一意。名前にアカウント ID を含める |
| `Bucket name should not contain uppercase characters` | スタック名に大文字が含まれている。小文字のスタック名を使う |
| スタックが `ROLLBACK_COMPLETE` で更新できない | 初回作成に失敗したスタックは更新できない。`sam delete` してから再デプロイする |
| `Token has expired and refresh failed` | `aws sso login` で再ログインする |

## 実行時のエラー

| 症状 | 原因と対策 |
|---|---|
| `Cannot use import statement outside a module` | `package.json` に `"type": "module"` がない、またはファイルの拡張子が `.mjs` でない |
| `Runtime.ImportModuleError: Cannot find module` | `Handler` のパスが間違っている、または依存パッケージが `package.json` に書かれていない |
| `Task timed out after 10.00 seconds` | タイムアウトが短い、または外部呼び出しが応答していない。ログと X-Ray で遅い箇所を特定する |
| `AccessDeniedException` | 実行ロールに権限が足りない。エラーメッセージに出ている Action とリソースを確認し、ポリシーを追加する |
| `ResourceNotFoundException`（DynamoDB） | 環境変数 `TABLE_NAME` が設定されていない、またはリージョンが違う |
| API が `{"message":"Internal Server Error"}` を返す | Lambda の戻り値の形式が不正（`body` が文字列でない等）、または関数がエラーで終了。CloudWatch Logs を確認する |
| API が `{"message":"Unauthorized"}` を返す | トークンがない・期限切れ・`aud` が一致しない。ID トークンを使っているか確認する |
| ブラウザで CORS エラー | API の `CorsConfiguration` に、呼び出し元のオリジン・メソッド・ヘッダーが含まれているか確認する |
| SQS のメッセージが何度も処理される | 処理が可視性タイムアウト内に終わっていない、またはエラーを返している。部分バッチ応答を正しく返しているか確認する |

## ローカル実行のエラー

| 症状 | 原因と対策 |
|---|---|
| `Error: Running AWS SAM projects locally requires Docker` | Docker が起動していない |
| ローカルで AWS の権限エラー | `sam local` はローカルの認証情報（`AWS_PROFILE`）で AWS にアクセスする。プロファイルを確認する |

# 付録B コマンド早見表

## SAM CLI

| コマンド | 説明 |
|---|---|
| `sam init` | テンプレートから新規プロジェクトを作成 |
| `sam validate --lint` | テンプレートの検証 |
| `sam build` | ビルド（`.aws-sam/build` に成果物を作成） |
| `sam deploy --guided` | 対話形式でデプロイ（初回） |
| `sam deploy` | `samconfig.toml` の設定でデプロイ |
| `sam deploy --config-env dev` | 指定した環境の設定でデプロイ |
| `sam sync --watch` | 変更を検知して開発環境に素早く反映 |
| `sam local invoke <関数> --event <file>` | ローカルで関数を実行 |
| `sam local start-api` | ローカルで API を起動 |
| `sam local generate-event <サービス> <種類>` | サンプルイベントを生成 |
| `sam remote invoke <関数> --stack-name <名前>` | クラウド上の関数を実行 |
| `sam logs --stack-name <名前> --name <関数> --tail` | ログをリアルタイムで表示 |
| `sam list outputs --stack-name <名前>` | スタックの出力を表示 |
| `sam delete --stack-name <名前>` | スタックを削除 |

## AWS CLI

| コマンド | 説明 |
|---|---|
| `aws sso login` | IAM Identity Center にログイン |
| `aws sts get-caller-identity` | 現在の認証情報を確認 |
| `aws lambda invoke --function-name <名前> --cli-binary-format raw-in-base64-out --payload '<JSON>' out.json` | 関数を実行 |
| `aws logs tail /aws/lambda/<関数名> --follow` | ログをリアルタイムで表示 |
| `aws cloudformation describe-stacks --stack-name <名前>` | スタックの情報を表示 |
| `aws dynamodb scan --table-name <テーブル>` | テーブルの全項目を表示（少量のデータ向け） |

# 付録C 完成版のディレクトリ構成

```text
todo-app/
├── .github/
│   └── workflows/
│       └── ci.yml
├── cicd/
│   └── github-oidc.yaml
├── events/
│   └── http-api.json
├── template.yaml
├── samconfig.toml
├── .gitignore
└── src/
    ├── package.json
    ├── package-lock.json
    ├── vitest.config.js
    ├── lib/
    │   ├── db.js
    │   ├── http.js
    │   ├── observability.js
    │   └── validation.js
    ├── handlers/
    │   ├── createTodo.js
    │   ├── listTodos.js
    │   ├── getTodo.js
    │   ├── updateTodo.js
    │   ├── deleteTodo.js
    │   ├── createImportUrl.js
    │   ├── importTodos.js
    │   ├── notifyWorker.js
    │   └── dailySummary.js
    └── tests/
        ├── helpers.js
        ├── validation.test.js
        ├── createTodo.test.js
        └── updateTodo.test.js
```
