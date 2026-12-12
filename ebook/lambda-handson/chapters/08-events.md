# 第8章 イベント駆動処理（S3・SQS・EventBridge）

ここまでは API から同期的に呼ばれる Lambda を作ってきました。Lambda の真価は、**さまざまな AWS サービスのイベントをきっかけに処理を動かせる** ことにあります。この章では TODO アプリに 3 つのイベント駆動処理を追加します。

| 機能 | イベント発生源 | 呼び出しタイプ |
|---|---|---|
| CSV による TODO 一括登録 | Amazon S3（オブジェクト作成） | 非同期 |
| TODO 作成時の通知 | Amazon SQS | イベントソースマッピング |
| 期限切れ TODO の日次集計 | Amazon EventBridge Scheduler | 非同期 |

依存パッケージを追加しておきます。

```bash
$ cd src
$ npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner @aws-sdk/client-sqs
$ cd ..
```

## 8.1 S3 へのアップロードで CSV を取り込む

### 設計

```text
 ① POST /imports         ② 署名付き URL
 Client ─────▶ Lambda ─────▶ Client
 ③ PUT（CSV）
 Client ───────────────────▶ S3 バケット（imports/<userId>/<uuid>.csv）
                                  │ ④ ObjectCreated イベント
                                  ▼
                            Lambda（importTodos）──▶ DynamoDB
```

クライアントは Lambda を経由せず、**署名付き URL** を使って S3 に直接ファイルをアップロードします。API Gateway のペイロード上限や Lambda の実行時間を気にせずに済み、大きなファイルも扱えます。

オブジェクトキーに `userId` を含めることで、取り込み処理の側で「誰の TODO か」が分かるようにします。キーはサーバー側（Lambda）で決めるので、他人の `userId` を騙ることはできません。

### テンプレート

`Resources` に次を追加します。

```yaml
  # ---------- CSV 取り込み ----------
  ImportBucket:
    Type: AWS::S3::Bucket
    Properties:
      BucketName: !Sub ${AWS::StackName}-import-${AWS::AccountId}
      PublicAccessBlockConfiguration:
        BlockPublicAcls: true
        BlockPublicPolicy: true
        IgnorePublicAcls: true
        RestrictPublicBuckets: true
      LifecycleConfiguration:
        Rules:
          - Id: ExpireImports
            Status: Enabled
            ExpirationInDays: 7

  CreateImportUrlFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/createImportUrl.handler
      Environment:
        Variables:
          IMPORT_BUCKET: !Ref ImportBucket
      Policies:
        - S3WritePolicy:
            BucketName: !Ref ImportBucket
      Events:
        Api:
          Type: HttpApi
          Properties:
            ApiId: !Ref TodoApi
            Path: /imports
            Method: POST

  ImportTodosFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/importTodos.handler
      Timeout: 60
      Policies:
        - S3ReadPolicy:
            BucketName: !Sub ${AWS::StackName}-import-${AWS::AccountId}
        - DynamoDBCrudPolicy:
            TableName: !Ref TodosTable
      Events:
        Upload:
          Type: S3
          Properties:
            Bucket: !Ref ImportBucket
            Events: s3:ObjectCreated:*
            Filter:
              S3Key:
                Rules:
                  - Name: prefix
                    Value: imports/
                  - Name: suffix
                    Value: .csv
```

> **循環参照に注意**
> `ImportTodosFunction` の `S3ReadPolicy` で `!Ref ImportBucket` を使うと、「バケットの通知設定が関数を参照し、関数のロールがバケットを参照する」という循環参照になり、デプロイに失敗します。そのため、バケット名を `!Sub` で文字列として組み立てて指定しています。バケット名に使うため、スタック名は小文字にしておく必要があります。

### 署名付き URL を発行する

`src/handlers/createImportUrl.js`

```javascript
import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { json, getUserId, withErrorHandling } from '../lib/http.js';

const s3 = new S3Client({});

export const handler = withErrorHandling(async (event) => {
  const userId = getUserId(event);
  const key = `imports/${userId}/${randomUUID()}.csv`;

  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: process.env.IMPORT_BUCKET,
      Key: key,
      ContentType: 'text/csv',
    }),
    { expiresIn: 300 }, // 5 分間だけ有効
  );

  return json(200, { uploadUrl, key });
});
```

### CSV を取り込む

`src/handlers/importTodos.js`

S3 のイベント通知は **非同期呼び出し** です。関数がエラーで終わると、Lambda が自動的に最大 2 回リトライします。また、S3 のイベントは稀に重複して届くことがあります。そこで、**同じファイルを何度処理しても結果が変わらない（冪等な）** 作りにしておきます。ここでは、`todoId` を「オブジェクトキー＋行番号」のハッシュから決定的に生成することで、再処理されても同じ項目が上書きされるだけになるようにしています。

```javascript
import { createHash } from 'node:crypto';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';
import { validateCreateInput } from '../lib/validation.js';

const s3 = new S3Client({});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// "title,dueDate" 形式の簡易 CSV パーサー（タイトル内のカンマは非対応）
export const parseCsv = (text) =>
  text
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), lineNo: index + 1 }))
    .filter(({ line }) => line !== '' && !line.startsWith('title,'))
    .map(({ line, lineNo }) => {
      const [title, dueDate] = line.split(',').map((v) => v.trim());
      return { lineNo, title, dueDate: dueDate || undefined };
    });

// BatchWrite は 1 回 25 件まで。処理されなかった項目はリトライする
const batchPut = async (items) => {
  for (let i = 0; i < items.length; i += 25) {
    let requests = items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } }));
    for (let attempt = 0; requests.length > 0; attempt++) {
      if (attempt > 5) throw new Error('BatchWrite の再試行回数を超えました');
      if (attempt > 0) await sleep(2 ** attempt * 50);
      const res = await ddb.send(new BatchWriteCommand({
        RequestItems: { [TABLE_NAME]: requests },
      }));
      requests = res.UnprocessedItems?.[TABLE_NAME] ?? [];
    }
  }
};

export const handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // イベント内のキーは URL エンコードされている
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    const [, userId] = key.split('/'); // imports/<userId>/<file>.csv

    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const text = await obj.Body.transformToString('utf-8');

    const now = new Date().toISOString();
    const items = [];
    const skipped = [];
    for (const row of parseCsv(text)) {
      try {
        const input = validateCreateInput(row);
        const todoId = createHash('sha256')
          .update(`${key}#${row.lineNo}`).digest('hex').slice(0, 32);
        items.push({
          userId, todoId, title: input.title, done: false,
          dueDate: input.dueDate, createdAt: now, updatedAt: now,
        });
      } catch {
        skipped.push(row.lineNo);
      }
    }

    await batchPut(items);
    console.log(JSON.stringify({ key, imported: items.length, skippedLines: skipped }));
  }
};
```

### 試してみる

```bash
$ sam build && sam deploy

$ cat > todos.csv <<'CSV'
title,dueDate
企画書を書く,2026-12-15
年賀状を出す,2026-12-25
大掃除,
,2026-12-31
CSV

$ RES=$(curl -s -X POST "$API_URL/imports" -H "authorization: Bearer $TOKEN")
$ UPLOAD_URL=$(echo "$RES" | jq -r .uploadUrl)
$ curl -s -X PUT -H 'content-type: text/csv' --data-binary @todos.csv "$UPLOAD_URL"

$ sleep 5
$ curl -s "$API_URL/todos" -H "authorization: Bearer $TOKEN" | jq '.items[].title'
```

3 件が登録され、タイトルが空の 4 行目はスキップされたはずです。`sam logs --stack-name todo-app --name ImportTodosFunction` でログも確認しましょう。

> `jq` は JSON を扱うコマンドラインツールです。インストールされていない場合は、パッケージマネージャーで導入してください。

## 8.2 SQS で処理を非同期にする

TODO が作成されたら、通知（メールやチャットへの投稿など）を送りたいとします。API の Lambda の中で直接通知を送ると、通知先が遅かったり落ちていたりしたときに、API のレスポンスまで遅くなったり失敗したりします。

そこで、**API はキューにメッセージを入れるだけ** にし、通知は別の Lambda が非同期に処理するようにします。

```text
 createTodo ──SendMessage──▶ SQS ──▶ notifyWorker
                              │ 3 回失敗
                              ▼
                             DLQ（デッドレターキュー）
```

### テンプレート

```yaml
  # ---------- 通知 ----------
  NotificationDLQ:
    Type: AWS::SQS::Queue
    Properties:
      MessageRetentionPeriod: 1209600 # 14 日

  NotificationQueue:
    Type: AWS::SQS::Queue
    Properties:
      VisibilityTimeout: 60 # 関数のタイムアウトの 6 倍が目安
      RedrivePolicy:
        deadLetterTargetArn: !GetAtt NotificationDLQ.Arn
        maxReceiveCount: 3

  NotifyWorkerFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/notifyWorker.handler
      Events:
        Queue:
          Type: SQS
          Properties:
            Queue: !GetAtt NotificationQueue.Arn
            BatchSize: 10
            FunctionResponseTypes:
              - ReportBatchItemFailures
```

`CreateTodoFunction` には、キューへの送信権限と URL を追加します。

```yaml
  CreateTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/createTodo.handler
      Environment:
        Variables:
          QUEUE_URL: !Ref NotificationQueue
      Policies:
        - DynamoDBCrudPolicy:
            TableName: !Ref TodosTable
        - SQSSendMessagePolicy:
            QueueName: !GetAtt NotificationQueue.QueueName
      Events:
        # ...（変更なし）
```

> 関数ごとの `Environment` は `Globals` の環境変数とマージされるので、`TABLE_NAME` も引き続き使えます。

### メッセージを送る

`createTodo.js` で、保存後にキューへメッセージを送ります。

```javascript
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
// ...（既存の import）

const sqs = new SQSClient({});

export const handler = withErrorHandling(async (event) => {
  // ...（item を作成して PutCommand で保存するところまでは同じ）

  await sqs.send(new SendMessageCommand({
    QueueUrl: process.env.QUEUE_URL,
    MessageBody: JSON.stringify({
      type: 'TodoCreated',
      userId,
      todoId: item.todoId,
      title: item.title,
    }),
  }));

  return json(201, item);
});
```

> ユニットテストでは SQS もモックが必要です。`createTodo.test.js` に `const sqsMock = mockClient(SQSClient);` を追加し、`vitest.config.js` の `env` に `QUEUE_URL` を追加しましょう。

> **DB 保存とメッセージ送信の整合性**
> 保存後にメッセージ送信が失敗すると、「TODO はあるのに通知が飛ばない」状態になります。厳密さが必要な場合は、DynamoDB Streams や EventBridge Pipes で「テーブルの変更をきっかけにイベントを発行する」設計にすると、この問題を避けられます（第13章の発展課題）。

### メッセージを処理する

`src/handlers/notifyWorker.js`

SQS からは、複数のメッセージがまとめて（バッチで）届きます。一部のメッセージだけ失敗した場合に、**失敗したものだけを再処理させる** のが `ReportBatchItemFailures` です。

```javascript
const sendNotification = async (message) => {
  // 実際にはメール送信（SES）や Slack への投稿などを行う
  if (message.title.includes('FAIL')) {
    throw new Error('通知先でエラーが発生しました（デモ用）');
  }
  console.log(`通知: ${message.userId} さんが「${message.title}」を作成しました`);
};

export const handler = async (event) => {
  const batchItemFailures = [];

  for (const record of event.Records) {
    try {
      const message = JSON.parse(record.body);
      await sendNotification(message);
    } catch (err) {
      console.error('通知に失敗', { messageId: record.messageId, error: err.message });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  // ここに含めたメッセージだけがキューに戻され、再処理される
  return { batchItemFailures };
};
```

### 試してみる

```bash
$ sam build && sam deploy

$ curl -s -X POST "$API_URL/todos" -H "authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' -d '{"title":"通知のテスト"}'

$ curl -s -X POST "$API_URL/todos" -H "authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' -d '{"title":"FAIL するタスク"}'
```

`sam logs` で `NotifyWorkerFunction` のログを見ると、1 件目は成功し、2 件目は可視性タイムアウト（60 秒）ごとに再試行されて、3 回失敗したあとに DLQ に移動するのが分かります。

DLQ の中身を確認するため、`Outputs` に DLQ の URL を追加して再デプロイします（SQS キューを `!Ref` すると URL が得られます）。

```yaml
  NotificationDLQUrl:
    Value: !Ref NotificationDLQ
```

```bash
$ sam deploy
$ DLQ_URL=$(get_output NotificationDLQUrl)   # get_output は第7章で定義した関数
$ aws sqs receive-message --queue-url "$DLQ_URL"
```

DLQ に溜まったメッセージは、原因を修正したあとに、SQS コンソールの「DLQ 再処理の開始」で元のキューに戻せます。第9章では、DLQ にメッセージが入ったらアラームを鳴らすようにします。

## 8.3 EventBridge Scheduler で定期実行する

毎朝 8 時（日本時間）に、期限切れで未完了の TODO を集計するジョブを作ります。

### テンプレート

```yaml
  DailySummaryFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/dailySummary.handler
      Timeout: 120
      Policies:
        - DynamoDBReadPolicy:
            TableName: !Ref TodosTable
      Events:
        Daily:
          Type: ScheduleV2
          Properties:
            ScheduleExpression: cron(0 8 * * ? *)
            ScheduleExpressionTimezone: Asia/Tokyo
```

`ScheduleV2` は EventBridge Scheduler を使ったスケジュールで、タイムゾーンを指定できるのが便利です。

### ハンドラー

`src/handlers/dailySummary.js`

```javascript
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE_NAME } from '../lib/db.js';

// 日本時間の今日の日付（YYYY-MM-DD）
const todayInTokyo = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());

export const handler = async () => {
  const today = todayInTokyo();
  const overdueByUser = {};
  let lastKey;

  do {
    const res = await ddb.send(new ScanCommand({
      TableName: TABLE_NAME,
      FilterExpression: '#done = :false AND dueDate < :today',
      ExpressionAttributeNames: { '#done': 'done' },
      ExpressionAttributeValues: { ':false': false, ':today': today },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of res.Items ?? []) {
      overdueByUser[item.userId] = (overdueByUser[item.userId] ?? 0) + 1;
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);

  const summary = { date: today, users: Object.keys(overdueByUser).length, overdueByUser };
  console.log(JSON.stringify(summary));
  return summary;
};
```

> **Scan はテーブル全体を読む**
> Scan は件数が増えるとコストと時間がかかります。本格的に運用するなら、未完了 TODO の期限日をキーにしたグローバルセカンダリインデックス（GSI）を作って Query する設計を検討しましょう。

### 試してみる

スケジュールを待たずに、手動で呼び出して確認できます。

```bash
$ sam build && sam deploy
$ sam remote invoke DailySummaryFunction --stack-name todo-app
```

期限を過去の日付にした TODO を作っておくと、集計結果に現れます。

## 8.4 呼び出しタイプとエラー処理のまとめ

| 呼び出しタイプ | 失敗時の挙動 | 備えるべきこと |
|---|---|---|
| 同期（API Gateway） | 呼び出し元にエラーが返る | 適切なステータスコードを返す |
| 非同期（S3, Scheduler） | Lambda が最大 2 回リトライ | 冪等性。失敗イベントの退避先（DLQ / 失敗時の送信先）の設定 |
| イベントソースマッピング（SQS） | メッセージがキューに戻り再試行 | 部分バッチ応答、DLQ、可視性タイムアウト |

> 非同期呼び出しの失敗イベントは、関数の `EventInvokeConfig`（SAM では `EventInvokeConfig` プロパティ）で失敗時の送信先（`OnFailure`）に SQS や EventBridge を指定して退避できます。

## 8.5 この章のまとめ

- 署名付き URL と S3 イベントで、大きなファイルの取り込みを実現した
- SQS で処理を非同期化し、部分バッチ応答と DLQ で失敗に備えた
- EventBridge Scheduler でタイムゾーン付きの定期実行を設定した
- 呼び出しタイプごとのリトライの挙動を理解し、冪等な処理を設計した
