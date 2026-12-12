# 第3章 はじめての Lambda 関数

この章では、まずマネジメントコンソールで Lambda 関数を作って動きを体感し、次に同じことを AWS SAM で行います。

## 3.1 コンソールで関数を作る

1. マネジメントコンソールで「Lambda」を開き、リージョンが「東京」になっていることを確認します。
2. 「関数の作成」→「一から作成」を選びます。
3. 次のように設定して「関数の作成」を押します。
   - 関数名: `hello-console`
   - ランタイム: `Node.js 22.x`
   - アーキテクチャ: `arm64`
4. コードエディタに表示される `index.mjs` を次のように書き換え、「Deploy」を押します。

```javascript
export const handler = async (event) => {
  const name = event.name ?? 'Lambda';
  return {
    message: `Hello, ${name}!`,
    time: new Date().toISOString(),
  };
};
```

5. 「Test」タブでイベント JSON に `{ "name": "Handson" }` を入力して「テスト」を押します。

```json
{
  "message": "Hello, Handson!",
  "time": "2026-12-12T01:23:45.678Z"
}
```

実行結果の下には「Duration（実行時間）」「Billed Duration（課金時間）」「Max Memory Used（使用メモリ）」「Init Duration（初期化時間）」が表示されます。続けてもう一度テストすると、**Init Duration が表示されない** ことに気づくでしょう。2 回目は実行環境が再利用された（ウォームスタート）からです。

### ログを見る

「モニタリング」タブ →「CloudWatch ログを表示」から、実行ログを確認できます。`console.log` で出力した内容もここに記録されます。

確認できたら、この関数は削除しておきましょう（「アクション」→「削除」）。

## 3.2 SAM プロジェクトを作る

ここからは SAM を使います。`sam init` でテンプレートから作ることもできますが、本書では仕組みを理解するため、ファイルを一つずつ作っていきます。

```bash
$ cd ~/lambda-handson
$ mkdir hello-sam && cd hello-sam
$ mkdir -p src/handlers
```

### ハンドラー

`src/handlers/hello.js` を作成します。

```javascript
export const handler = async (event, context) => {
  console.log('event:', JSON.stringify(event));
  console.log('requestId:', context.awsRequestId);

  const name = event.name ?? 'Lambda';
  return {
    message: `Hello, ${name}!`,
    remainingMs: context.getRemainingTimeInMillis(),
  };
};
```

### package.json

`src/package.json` を作成します。`"type": "module"` を指定すると、`.js` ファイルが ES Modules（`import`/`export` 構文）として扱われます。

```json
{
  "name": "hello-sam",
  "version": "1.0.0",
  "private": true,
  "type": "module"
}
```

### SAM テンプレート

プロジェクト直下に `template.yaml` を作成します。

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Description: Hello SAM

Resources:
  HelloFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: src/
      Handler: handlers/hello.handler
      Runtime: nodejs22.x
      Architectures:
        - arm64
      MemorySize: 512
      Timeout: 10

Outputs:
  HelloFunctionName:
    Value: !Ref HelloFunction
```

ポイントを確認しておきましょう。

- `Transform: AWS::Serverless-2016-10-31` が SAM テンプレートであることの宣言です。
- `CodeUri` はデプロイするコードのディレクトリ、`Handler` は `CodeUri` からの相対パスで「ファイル名.エクスポート名」を指定します。
- IAM ロールを書いていませんが、SAM が CloudWatch Logs への書き込み権限を持つ実行ロールを自動で作成します。

ディレクトリ構成は次のとおりです。

```text
hello-sam/
├── template.yaml
└── src/
    ├── package.json
    └── handlers/
        └── hello.js
```

## 3.3 ビルドとデプロイ

```bash
$ sam validate --lint
$ sam build
```

`sam build` は `.aws-sam/build/` にデプロイ用の成果物を作ります。初回のデプロイは対話形式の `--guided` を使います。

```bash
$ sam deploy --guided
```

```text
Stack Name [sam-app]: hello-sam
AWS Region [ap-northeast-1]: ap-northeast-1
Confirm changes before deploy [y/N]: y
Allow SAM CLI IAM role creation [Y/n]: Y
Disable rollback [y/N]: N
Save arguments to configuration file [Y/n]: Y
SAM configuration file [samconfig.toml]:
SAM configuration environment [default]:
```

変更セット（作成されるリソースの一覧）が表示されたら `y` で確定します。設定は `samconfig.toml` に保存されるので、2 回目以降は `sam deploy` だけでデプロイできます。

## 3.4 クラウド上の関数を呼び出す

SAM CLI から直接呼び出してみましょう。

```bash
$ sam remote invoke HelloFunction --stack-name hello-sam \
    --event '{"name": "SAM"}'
```

```json
{"message":"Hello, SAM!","remainingMs":9987}
```

AWS CLI からも呼び出せます。

```bash
$ FN=$(aws cloudformation describe-stacks --stack-name hello-sam \
    --query "Stacks[0].Outputs[?OutputKey=='HelloFunctionName'].OutputValue" \
    --output text)
$ aws lambda invoke --function-name "$FN" \
    --cli-binary-format raw-in-base64-out \
    --payload '{"name":"CLI"}' out.json && cat out.json
```

### ログを見る

```bash
$ sam logs --stack-name hello-sam --name HelloFunction --tail
```

別のターミナルで関数を呼び出すと、ログがリアルタイムで流れてきます（`Ctrl+C` で終了）。

## 3.5 ローカルで実行する（Docker がある場合）

```bash
$ sam build
$ sam local invoke HelloFunction --event <(echo '{"name":"Local"}')
```

Lambda と同じランタイムのコンテナが起動して関数が実行されます。毎回デプロイせずに動作確認できるので便利です。

> `<(...)` が使えないシェルでは、`events/hello.json` などのファイルにイベントを保存して `--event events/hello.json` と指定してください。

## 3.6 コードを変更して再デプロイ

`hello.js` のメッセージを変えて、再デプロイしてみましょう。

```bash
$ sam build && sam deploy
```

開発中に何度もデプロイする場合は、`sam sync` も便利です。

```bash
$ sam sync --stack-name hello-sam --watch
```

ファイルの変更を検知して、コードだけを素早くクラウドに反映してくれます。**`sam sync` は開発環境専用** です。本番環境へのデプロイには `sam deploy` を使います。

## 3.7 この章のまとめ

- コンソールで Lambda を作り、コールドスタートとウォームスタートを観察した
- SAM テンプレートで関数を定義し、`sam build` → `sam deploy` でデプロイした
- `sam remote invoke`、`sam logs`、`sam local invoke` で動作確認する方法を学んだ

> この `hello-sam` スタックは次章でも使います。
