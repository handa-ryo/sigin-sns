# 第6章 入力検証・エラーハンドリング・テスト

第5章で API は動くようになりましたが、まだ「とりあえず動く」段階です。この章では、不正な入力をきちんと弾き、自動テストで品質を守れるようにします。

## 6.1 なぜ入力検証が重要か

API には、想定外のデータが送られてくる前提で備える必要があります。

- 型が違う（`done` に `"yes"` という文字列）
- 長すぎる（`title` に 1MB の文字列）
- 形式が違う（`dueDate` に `"来週"`）

DynamoDB は項目の属性の型をスキーマで強制しないため、**検証しなければ不正なデータがそのまま保存されてしまいます**。

## 6.2 HttpError に詳細情報を持たせる

`src/lib/http.js` の `HttpError` と `withErrorHandling` を拡張し、エラーの詳細（どの項目が不正か）を返せるようにします。

```javascript
export class HttpError extends Error {
  constructor(statusCode, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

// ...（json, parseBody, getUserId は変更なし）

export const withErrorHandling = (fn) => async (event, context) => {
  try {
    return await fn(event, context);
  } catch (err) {
    if (err instanceof HttpError) {
      return json(err.statusCode, { message: err.message, details: err.details });
    }
    console.error('Unhandled error', err);
    return json(500, { message: 'Internal Server Error' });
  }
};
```

> **500 エラーの中身は返さない**
> 想定外のエラーのメッセージやスタックトレースをクライアントに返すと、内部構造が漏れる原因になります。詳細はログにだけ出し、クライアントには汎用的なメッセージを返します。

## 6.3 バリデーションモジュール

`src/lib/validation.js` を作成します。ライブラリ（Zod など）を使う方法もありますが、ここでは依存を増やさずに書いてみます。

```javascript
import { HttpError } from './http.js';

const TITLE_MAX = 200;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isValidDate = (value) =>
  typeof value === 'string' &&
  DATE_RE.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const checkTitle = (title, errors) => {
  if (typeof title !== 'string' || title.trim() === '') {
    errors.push({ field: 'title', message: 'title は必須の文字列です' });
  } else if (title.trim().length > TITLE_MAX) {
    errors.push({ field: 'title', message: `title は ${TITLE_MAX} 文字以内にしてください` });
  }
};

const checkDueDate = (dueDate, errors) => {
  if (dueDate !== undefined && dueDate !== null && !isValidDate(dueDate)) {
    errors.push({ field: 'dueDate', message: 'dueDate は YYYY-MM-DD 形式の日付にしてください' });
  }
};

const fail = (errors) => {
  throw new HttpError(400, '入力内容に誤りがあります', errors);
};

export const validateCreateInput = (body) => {
  const errors = [];
  checkTitle(body.title, errors);
  checkDueDate(body.dueDate, errors);
  if (errors.length > 0) fail(errors);

  return { title: body.title.trim(), dueDate: body.dueDate ?? undefined };
};

export const validateUpdateInput = (body) => {
  const errors = [];
  const input = {};

  if (body.title !== undefined) {
    checkTitle(body.title, errors);
    input.title = typeof body.title === 'string' ? body.title.trim() : body.title;
  }
  if (body.done !== undefined) {
    if (typeof body.done !== 'boolean') {
      errors.push({ field: 'done', message: 'done は true または false にしてください' });
    }
    input.done = body.done;
  }
  if (body.dueDate !== undefined) {
    checkDueDate(body.dueDate, errors);
    input.dueDate = body.dueDate;
  }

  if (Object.keys(input).length === 0) {
    errors.push({ field: null, message: '更新する項目（title, done, dueDate）を指定してください' });
  }
  if (errors.length > 0) fail(errors);
  return input;
};
```

`isValidDate` では、`2026-02-30` のような存在しない日付も弾くため、パースした結果を文字列に戻して元の値と一致するかまで確認しています。

## 6.4 ハンドラーで検証を使う

`createTodo.js` を書き換えます。

```javascript
import { randomUUID } from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { json, parseBody, getUserId, withErrorHandling } from '../lib/http.js';
import { validateCreateInput } from '../lib/validation.js';

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const input = validateCreateInput(parseBody(event));

  const now = new Date().toISOString();
  const item = {
    userId,
    todoId: randomUUID(),
    title: input.title,
    done: false,
    dueDate: input.dueDate,
    createdAt: now,
    updatedAt: now,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
  return json(201, item);
});
```

`updateTodo.js` では、`fields` の組み立て部分を `validateUpdateInput` に置き換えます。

```javascript
import { validateUpdateInput } from '../lib/validation.js';
// ...

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const { todoId } = event.pathParameters;
  const input = validateUpdateInput(parseBody(event));

  const names = { '#updatedAt': 'updatedAt' };
  const values = { ':updatedAt': new Date().toISOString() };
  const sets = ['#updatedAt = :updatedAt'];
  for (const [key, value] of Object.entries(input)) {
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    sets.push(`#${key} = :${key}`);
  }

  // ...（UpdateCommand 以降は第5章と同じ。UPDATABLE 定数は不要になります）
});
```

## 6.5 ユニットテストを書く

Lambda のハンドラーは「イベントを受け取り、レスポンスを返す関数」なので、ユニットテストが書きやすいのが特徴です。AWS へのアクセスはモックに置き換えます。

### テストツールのインストール

```bash
$ cd src
$ npm install -D vitest aws-sdk-client-mock
```

`devDependencies` は `sam build` 時にパッケージに含まれません。

`src/vitest.config.js` を作成し、テスト時の環境変数を設定します。

```javascript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { TABLE_NAME: 'test-table' },
  },
});
```

### テスト用イベントのヘルパー

`src/tests/helpers.js`

```javascript
export const httpEvent = ({ body, pathParameters, claims } = {}) => ({
  version: '2.0',
  body: body === undefined ? undefined : JSON.stringify(body),
  isBase64Encoded: false,
  pathParameters,
  requestContext: {
    http: { method: 'GET' },
    authorizer: claims ? { jwt: { claims } } : undefined,
  },
});
```

### バリデーションのテスト

`src/tests/validation.test.js`

```javascript
import { describe, it, expect } from 'vitest';
import { validateCreateInput, validateUpdateInput } from '../lib/validation.js';

describe('validateCreateInput', () => {
  it('正しい入力を受け付け、title の前後の空白を取り除く', () => {
    expect(validateCreateInput({ title: '  買い物  ', dueDate: '2026-12-20' }))
      .toEqual({ title: '買い物', dueDate: '2026-12-20' });
  });

  it('title がないとエラー', () => {
    expect(() => validateCreateInput({})).toThrow('入力内容に誤りがあります');
  });

  it('存在しない日付はエラー', () => {
    try {
      validateCreateInput({ title: 'x', dueDate: '2026-02-30' });
      expect.unreachable();
    } catch (err) {
      expect(err.statusCode).toBe(400);
      expect(err.details[0].field).toBe('dueDate');
    }
  });
});

describe('validateUpdateInput', () => {
  it('done が真偽値でないとエラー', () => {
    expect(() => validateUpdateInput({ done: 'yes' })).toThrow();
  });

  it('空のボディはエラー', () => {
    expect(() => validateUpdateInput({})).toThrow();
  });
});
```

### ハンドラーのテスト

`aws-sdk-client-mock` を使うと、SDK クライアントの `send` をモックできます。

`src/tests/createTodo.test.js`

```javascript
import { describe, it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from '../handlers/createTodo.js';
import { httpEvent } from './helpers.js';

const ddbMock = mockClient(DynamoDBDocumentClient);

beforeEach(() => {
  ddbMock.reset();
});

describe('createTodo', () => {
  it('TODO を保存して 201 を返す', async () => {
    ddbMock.on(PutCommand).resolves({});

    const res = await handler(httpEvent({ body: { title: 'テストを書く' } }), {});

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.title).toBe('テストを書く');
    expect(body.done).toBe(false);

    const calls = ddbMock.commandCalls(PutCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input.TableName).toBe('test-table');
  });

  it('不正な JSON なら 400 を返し、DynamoDB は呼ばない', async () => {
    const event = httpEvent();
    event.body = '{ invalid';

    const res = await handler(event, {});

    expect(res.statusCode).toBe(400);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('DynamoDB のエラーは 500 に変換される', async () => {
    ddbMock.on(PutCommand).rejects(new Error('boom'));

    const res = await handler(httpEvent({ body: { title: 'x' } }), {});

    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body).message).toBe('Internal Server Error');
  });
});
```

`src/tests/updateTodo.test.js`

```javascript
import { describe, it, expect, beforeEach } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { handler } from '../handlers/updateTodo.js';
import { httpEvent } from './helpers.js';

const ddbMock = mockClient(DynamoDBDocumentClient);
beforeEach(() => ddbMock.reset());

describe('updateTodo', () => {
  it('存在しない TODO は 404', async () => {
    ddbMock.on(UpdateCommand).rejects(
      new ConditionalCheckFailedException({ message: 'not found', $metadata: {} }),
    );

    const res = await handler(
      httpEvent({ pathParameters: { todoId: 'nope' }, body: { done: true } }), {});

    expect(res.statusCode).toBe(404);
  });

  it('更新後の項目を返す', async () => {
    ddbMock.on(UpdateCommand).resolves({ Attributes: { todoId: 't1', done: true } });

    const res = await handler(
      httpEvent({ pathParameters: { todoId: 't1' }, body: { done: true } }), {});

    expect(res.statusCode).toBe(200);
    const input = ddbMock.commandCalls(UpdateCommand)[0].args[0].input;
    expect(input.UpdateExpression).toContain('#done = :done');
  });
});
```

### テストの実行

```bash
$ cd src
$ npm test

 ✓ tests/validation.test.js (5 tests)
 ✓ tests/createTodo.test.js (3 tests)
 ✓ tests/updateTodo.test.js (2 tests)

 Test Files  3 passed (3)
      Tests  10 passed (10)
```

## 6.6 ローカル実行による結合テスト

ユニットテストに加えて、実際のイベント形式で関数を動かして確認することも大切です。SAM CLI はサンプルイベントを生成できます。

```bash
$ sam local generate-event apigateway http-api-proxy > events/http-api.json
```

生成された JSON の `body` や `pathParameters` を書き換えて、Docker 上で実行します。

```bash
$ sam build
$ sam local invoke CreateTodoFunction --event events/http-api.json \
    --env-vars env.json
```

`env.json` には、関数ごとの環境変数を指定します。

```json
{
  "CreateTodoFunction": { "TABLE_NAME": "todo-app-TodosTable-XXXX" }
}
```

> `sam local` は AWS 上の実際の DynamoDB テーブルにアクセスします（テーブル名は `sam list outputs --stack-name todo-app` などで確認できます）。開発用のテーブルを使いましょう。

### テストピラミッドの考え方

| 層 | 内容 | 速さ | 本書での例 |
|---|---|---|---|
| ユニットテスト | ロジックを AWS から切り離して検証 | 速い | Vitest + モック |
| 結合テスト | 実際の AWS サービスと組み合わせて検証 | 中 | 開発環境のスタックに curl |
| E2E テスト | 利用者の操作を通して検証 | 遅い | フロントエンドから一連の操作 |

サーバーレスでは、**ローカルで AWS を完全に再現しようとするより、開発用スタックをクラウドにデプロイしてテストする** 方が確実なことが多いです。`sam sync --watch` で素早く反映しながら、クラウド上で結合テストを行うスタイルがおすすめです。

## 6.7 デプロイ

```bash
$ sam build && sam deploy
$ curl -s -X POST "$API_URL/todos" -H 'content-type: application/json' \
    -d '{"title":"","dueDate":"2026-13-01"}'
{"message":"入力内容に誤りがあります","details":[{"field":"title","message":"title は必須の文字列です"},{"field":"dueDate","message":"dueDate は YYYY-MM-DD 形式の日付にしてください"}]}
```

## 6.8 この章のまとめ

- 入力検証で不正なデータを入口で弾き、エラーの詳細を構造化して返した
- 想定外のエラーはログに出し、クライアントには汎用メッセージを返す
- Vitest と aws-sdk-client-mock で、AWS に依存しないユニットテストを書いた
