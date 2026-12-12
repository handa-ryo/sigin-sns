# 第5章 DynamoDB で TODO API を作る

この章から、本書のメインとなる TODO アプリ `todo-app` を作り始めます。データベースには、サーバーレスと相性のよい Amazon DynamoDB を使います。

## 5.1 DynamoDB の基本

DynamoDB は、フルマネージドの NoSQL（キーバリュー＆ドキュメント）データベースです。

- サーバーやストレージの管理が不要
- **オンデマンドモード** なら、使った読み書きの量だけ課金される
- HTTP ベースの API でアクセスするため、Lambda からの接続管理が不要

### キー設計

DynamoDB のテーブルは、**パーティションキー**（必須）と **ソートキー**（任意）で項目を一意に識別します。RDB と違い、「どのようなクエリをするか」から逆算してキーを設計するのが基本です。

TODO アプリで必要なアクセスパターンは次のとおりです。

| アクセスパターン | 方法 |
|---|---|
| あるユーザーの TODO 一覧を取得 | `userId` で Query |
| ある TODO を 1 件取得・更新・削除 | `userId` + `todoId` で Get/Update/Delete |

そこで、次のように設計します。

| 属性 | 型 | 役割 |
|---|---|---|
| `userId` | 文字列 | パーティションキー |
| `todoId` | 文字列（UUID） | ソートキー |
| `title` | 文字列 | タイトル |
| `done` | 真偽値 | 完了フラグ |
| `dueDate` | 文字列（`YYYY-MM-DD`） | 期限（任意） |
| `createdAt` / `updatedAt` | 文字列（ISO 8601） | 作成・更新日時 |

第7章で認証を入れるまでは、`userId` は固定値 `demo-user` を使います。

## 5.2 プロジェクトの作成

```bash
$ cd ~/lambda-handson
$ mkdir todo-app && cd todo-app
$ git init
$ mkdir -p src/handlers src/lib events
```

`src/package.json` を作成し、依存パッケージをインストールします。

```json
{
  "name": "todo-app",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run"
  }
}
```

```bash
$ cd src
$ npm install @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb
$ cd ..
```

> **AWS SDK はランタイムに含まれているのでは？**
> Node.js ランタイムには AWS SDK for JavaScript v3 が同梱されていますが、バージョンは AWS の都合で更新されます。動作を固定するため、本書では依存関係として明示的にインストールしてバンドルします。

`.gitignore` も作っておきます。

```text
node_modules/
.aws-sam/
```

## 5.3 SAM テンプレート

プロジェクト直下に `template.yaml` を作成します。共通設定は `Globals` にまとめます。

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Description: Serverless TODO application

Globals:
  Function:
    Runtime: nodejs22.x
    Architectures:
      - arm64
    MemorySize: 512
    Timeout: 10
    CodeUri: src/
    Environment:
      Variables:
        TABLE_NAME: !Ref TodosTable

Resources:
  # ---------- データストア ----------
  TodosTable:
    Type: AWS::DynamoDB::Table
    Properties:
      BillingMode: PAY_PER_REQUEST
      AttributeDefinitions:
        - AttributeName: userId
          AttributeType: S
        - AttributeName: todoId
          AttributeType: S
      KeySchema:
        - AttributeName: userId
          KeyType: HASH
        - AttributeName: todoId
          KeyType: RANGE

  # ---------- API ----------
  TodoApi:
    Type: AWS::Serverless::HttpApi

  CreateTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/createTodo.handler
      Policies:
        - DynamoDBCrudPolicy:
            TableName: !Ref TodosTable
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /todos
            Method: POST

  ListTodosFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/listTodos.handler
      Policies:
        - DynamoDBReadPolicy:
            TableName: !Ref TodosTable
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /todos
            Method: GET

  GetTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/getTodo.handler
      Policies:
        - DynamoDBReadPolicy:
            TableName: !Ref TodosTable
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /todos/{todoId}
            Method: GET

  UpdateTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/updateTodo.handler
      Policies:
        - DynamoDBCrudPolicy:
            TableName: !Ref TodosTable
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /todos/{todoId}
            Method: PATCH

  DeleteTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/deleteTodo.handler
      Policies:
        - DynamoDBCrudPolicy:
            TableName: !Ref TodosTable
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /todos/{todoId}
            Method: DELETE

Outputs:
  ApiUrl:
    Value: !Sub https://${TodoApi}.execute-api.${AWS::Region}.amazonaws.com
  TableName:
    Value: !Ref TodosTable
```

### ポリシーテンプレート

`DynamoDBCrudPolicy` や `DynamoDBReadPolicy` は SAM の **ポリシーテンプレート** です。指定したテーブルに対する必要最小限の権限を、関数の実行ロールに付与してくれます。読み取りしかしない関数には `DynamoDBReadPolicy` を与えるなど、**関数ごとに権限を絞る** のがサーバーレスのセキュリティの基本です。

### 1 関数 1 ルートか、1 関数で全ルートか

本書では、ルートごとに関数を分ける構成をとります。権限を細かく分けられ、関数ごとのメトリクスも見やすくなります。一方、1 つの関数で全ルートを処理する構成（いわゆる「Lambdalith」）は、コールドスタートの回数を減らせ、既存の Web フレームワークを流用しやすい利点があります。どちらも広く使われているので、チームやアプリの性質に合わせて選びましょう。

## 5.4 共通モジュール

### HTTP ユーティリティ

`src/lib/http.js` に、レスポンス生成やエラー処理などの共通処理をまとめます。

```javascript
// HTTP 用のエラー。ステータスコードを持たせる
export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

// JSON レスポンスを作る
export const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: body === undefined ? '' : JSON.stringify(body),
});

// リクエストボディを JSON として読む
export const parseBody = (event) => {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'リクエストボディが不正な JSON です');
  }
};

// 認証を入れるまでは固定ユーザー（第7章で書き換えます）
export const getUserId = (_event) => 'demo-user';

// ハンドラーを包んで、例外を HTTP レスポンスに変換する
export const withErrorHandling = (fn) => async (event, context) => {
  try {
    return await fn(event, context);
  } catch (err) {
    if (err instanceof HttpError) {
      return json(err.statusCode, { message: err.message });
    }
    console.error('Unhandled error', err);
    return json(500, { message: 'Internal Server Error' });
  }
};
```

### DynamoDB クライアント

`src/lib/db.js` を作成します。クライアントはハンドラーの外（モジュールのトップレベル）で生成し、ウォームスタート時に再利用されるようにします。

```javascript
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

const client = new DynamoDBClient({});

// DocumentClient を使うと、JavaScript の値をそのまま読み書きできる
export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

export const TABLE_NAME = process.env.TABLE_NAME;
```

## 5.5 CRUD ハンドラー

### 作成（POST /todos）

`src/handlers/createTodo.js`

```javascript
import { randomUUID } from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, parseBody, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const body = parseBody(event);

  if (typeof body.title !== 'string' || body.title.trim() === '') {
    throw new HttpError(400, 'title は必須です');
  }

  const now = new Date().toISOString();
  const item = {
    userId,
    todoId: randomUUID(),
    title: body.title.trim(),
    done: false,
    dueDate: body.dueDate,
    createdAt: now,
    updatedAt: now,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
  return json(201, item);
});
```

### 一覧（GET /todos）

`src/handlers/listTodos.js`

```javascript
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);

  const result = await ddb.send(new QueryCommand({
    TableName: TABLE_NAME,
    KeyConditionExpression: 'userId = :u',
    ExpressionAttributeValues: { ':u': userId },
  }));

  const items = (result.Items ?? []).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt));
  return json(200, { items });
});
```

> **ページネーション**
> Query は 1 回で最大 1MB までしか返しません。件数が多くなる場合は、`LastEvaluatedKey` を使ったページネーションを実装します（章末の演習を参照）。

### 1 件取得（GET /todos/{todoId}）

`src/handlers/getTodo.js`

```javascript
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;

  const result = await ddb.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { userId, todoId },
  }));

  if (!result.Item) throw new HttpError(404, 'TODO が見つかりません');
  return json(200, result.Item);
});
```

### 更新（PATCH /todos/{todoId}）

`src/handlers/updateTodo.js`

更新では、送られてきた項目だけを書き換えます。また `ConditionExpression` で「その TODO が存在すること」を条件にし、存在しない場合に新しい項目が作られてしまうのを防ぎます。

```javascript
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, parseBody, getUserId, withErrorHandling } from '../lib/http.js';

const UPDATABLE = ['title', 'done', 'dueDate'];

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;
  const body = parseBody(event);

  const fields = UPDATABLE.filter((key) => body[key] !== undefined);
  if (fields.length === 0) {
    throw new HttpError(400, `更新する項目（${UPDATABLE.join(', ')}）を指定してください`);
  }

  const names = { '#updatedAt': 'updatedAt' };
  const values = { ':updatedAt': new Date().toISOString() };
  const sets = ['#updatedAt = :updatedAt'];
  for (const key of fields) {
    names[`#${key}`] = key;
    values[`:${key}`] = body[key];
    sets.push(`#${key} = :${key}`);
  }

  try {
    const result = await ddb.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { userId, todoId },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ConditionExpression: 'attribute_exists(todoId)',
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: 'ALL_NEW',
    }));
    return json(200, result.Attributes);
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new HttpError(404, 'TODO が見つかりません');
    }
    throw err;
  }
});
```

### 削除（DELETE /todos/{todoId}）

`src/handlers/deleteTodo.js`

```javascript
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { HttpError, json, getUserId, withErrorHandling } from '../lib/http.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;

  try {
    await ddb.send(new DeleteCommand({
      TableName: TABLE_NAME,
      Key: { userId, todoId },
      ConditionExpression: 'attribute_exists(todoId)',
    }));
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new HttpError(404, 'TODO が見つかりません');
    }
    throw err;
  }
  return json(204);
});
```

ここまでのディレクトリ構成です。

```text
todo-app/
├── template.yaml
├── .gitignore
├── events/
└── src/
    ├── package.json
    ├── package-lock.json
    ├── lib/
    │   ├── db.js
    │   └── http.js
    └── handlers/
        ├── createTodo.js
        ├── listTodos.js
        ├── getTodo.js
        ├── updateTodo.js
        └── deleteTodo.js
```

## 5.6 デプロイと動作確認

```bash
$ sam validate --lint
$ sam build
$ sam deploy --guided   # スタック名は todo-app
```

> スタック名は **小文字** にしておいてください。第8章で、スタック名を S3 バケット名の一部に使います。

デプロイが終わったら、`ApiUrl` を環境変数に入れて API を叩いてみましょう。

```bash
$ API_URL=$(aws cloudformation describe-stacks --stack-name todo-app \
    --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)

# 作成
$ curl -s -X POST "$API_URL/todos" \
    -H 'content-type: application/json' \
    -d '{"title":"牛乳を買う","dueDate":"2026-12-20"}'
{"userId":"demo-user","todoId":"3f1c...","title":"牛乳を買う","done":false,...}

# 一覧
$ curl -s "$API_URL/todos"

# 更新（todoId は作成時のレスポンスから）
$ TODO_ID=3f1c...
$ curl -s -X PATCH "$API_URL/todos/$TODO_ID" \
    -H 'content-type: application/json' -d '{"done":true}'

# 削除
$ curl -s -o /dev/null -w '%{http_code}\n' -X DELETE "$API_URL/todos/$TODO_ID"
204

# 存在しない ID
$ curl -s "$API_URL/todos/$TODO_ID"
{"message":"TODO が見つかりません"}
```

マネジメントコンソールの DynamoDB の「項目を探索」から、テーブルに保存されたデータも確認してみてください。

## 5.7 この章のまとめ

- アクセスパターンから逆算して DynamoDB のキーを設計した
- SAM の `Globals` で共通設定をまとめ、ポリシーテンプレートで関数ごとに権限を絞った
- DocumentClient と条件付き書き込みで CRUD API を実装した

### 演習

1. `GET /todos?limit=10&cursor=...` でページネーションできるようにしてみましょう。Query の `Limit` と `ExclusiveStartKey`、レスポンスの `LastEvaluatedKey` を使い、カーソルは Base64 でエンコードした JSON にすると扱いやすくなります。
2. `GET /todos?done=false` で未完了の TODO だけを返すようにしてみましょう（`FilterExpression` を使います）。
