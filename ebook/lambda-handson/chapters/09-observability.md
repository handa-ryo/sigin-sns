# 第9章 監視とオブザーバビリティ

サーバーレスでは、サーバーにログインして調べることができません。「今、何が起きているか」を外から把握できるように、**ログ・メトリクス・トレース** の 3 つを整えておくことが重要です。

| 種類 | 答えられる問い | 本書で使うもの |
|---|---|---|
| ログ | 個々のリクエストで何が起きたか | CloudWatch Logs + 構造化ログ |
| メトリクス | 全体として正常か、傾向はどうか | CloudWatch メトリクス |
| トレース | どこで時間がかかっているか | AWS X-Ray |

## 9.1 Lambda が標準で提供するもの

何も設定しなくても、Lambda は次の情報を記録しています。

- **ログ**: `console.log` の出力と、各呼び出しの `START` / `END` / `REPORT` 行（実行時間、メモリ使用量など）
- **メトリクス**: `Invocations`（呼び出し数）、`Errors`（エラー数）、`Duration`（実行時間）、`Throttles`（スロットリング数）、`ConcurrentExecutions`（同時実行数）など

まずはマネジメントコンソールの Lambda 関数の「モニタリング」タブを開き、これまでの呼び出しのグラフを眺めてみましょう。

## 9.2 Powertools for AWS Lambda を導入する

**Powertools for AWS Lambda** は、AWS が提供するオープンソースのユーティリティ集で、構造化ログ・カスタムメトリクス・トレースをベストプラクティスに沿って簡単に実装できます。TypeScript 版は JavaScript からも利用できます。

```bash
$ cd src
$ npm install @aws-lambda-powertools/logger @aws-lambda-powertools/metrics @aws-lambda-powertools/tracer
$ cd ..
```

### テンプレートの設定

`Globals` に、トレースの有効化と Powertools の設定を追加します。

```yaml
Globals:
  Function:
    Runtime: nodejs22.x
    Architectures:
      - arm64
    MemorySize: 512
    Timeout: 10
    CodeUri: src/
    Tracing: Active
    Environment:
      Variables:
        TABLE_NAME: !Ref TodosTable
        POWERTOOLS_SERVICE_NAME: todo-app
        POWERTOOLS_LOG_LEVEL: INFO
```

`Tracing: Active` で X-Ray によるトレースが有効になり、必要な権限も自動で付与されます。

### 共通モジュール

`src/lib/observability.js` を作成します。

```javascript
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics, MetricUnit } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';

export const logger = new Logger();
export const metrics = new Metrics({ namespace: 'TodoApp' });
export const tracer = new Tracer();
export { MetricUnit };
```

`src/lib/db.js` では、DynamoDB クライアントをトレース対象にします。

```javascript
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { tracer } from './observability.js';

const client = tracer.captureAWSv3Client(new DynamoDBClient({}));

export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

export const TABLE_NAME = process.env.TABLE_NAME;
```

### 構造化ログとメトリクスの出力

`src/lib/http.js` の `withErrorHandling` を、Powertools を使うように書き換えます。

```javascript
import { logger, metrics } from './observability.js';

// ...（HttpError, json, parseBody, getUserId は変更なし）

export const withErrorHandling = (fn) => async (event, context) => {
  logger.addContext(context); // requestId や関数名などがログに自動で付く
  try {
    return await fn(event, context);
  } catch (err) {
    if (err instanceof HttpError) {
      logger.warn('Client error', { statusCode: err.statusCode, reason: err.message });
      return json(err.statusCode, { message: err.message, details: err.details });
    }
    logger.error('Unhandled error', err);
    return json(500, { message: 'Internal Server Error' });
  } finally {
    metrics.publishStoredMetrics(); // 記録したメトリクスを出力する
  }
};
```

`createTodo.js` では、ビジネス上意味のある出来事をログとメトリクスに残します。

```javascript
import { logger, metrics, MetricUnit } from '../lib/observability.js';
// ...

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  logger.info('TODO を作成しました', { todoId: item.todoId, hasDueDate: !!item.dueDate });
  metrics.addMetric('TodoCreated', MetricUnit.Count, 1);
```

Powertools のメトリクスは、**CloudWatch Embedded Metric Format（EMF）** という形式でログに出力され、CloudWatch が自動的にメトリクスに変換します。`PutMetricData` API を呼ぶ必要がないので、レイテンシもコストも抑えられます。

デプロイしていくつか TODO を作成すると、ログは次のような JSON になります。

```json
{
  "level": "INFO",
  "message": "TODO を作成しました",
  "timestamp": "2026-12-12T03:21:09.123Z",
  "service": "todo-app",
  "function_name": "todo-app-CreateTodoFunction-AbCdEf",
  "function_request_id": "6c1e0a2b-...",
  "cold_start": true,
  "xray_trace_id": "1-675a...",
  "todoId": "8f2b...",
  "hasDueDate": false
}
```

## 9.3 CloudWatch Logs Insights でログを分析する

構造化ログにしておくと、CloudWatch Logs Insights で SQL ライクに検索・集計できます。コンソールの「CloudWatch」→「Logs Insights」でロググループを選び、クエリを実行してみましょう。

エラーログだけを新しい順に表示する:

```text
fields @timestamp, function_name, message, error.message
| filter level = "ERROR"
| sort @timestamp desc
| limit 50
```

コールドスタートの割合と平均初期化時間を調べる（`REPORT` 行を使用）:

```text
filter @type = "REPORT"
| stats count(*) as invocations,
        sum(strcontains(@message, "Init Duration")) as coldStarts,
        avg(@initDuration) as avgInitMs,
        pct(@duration, 99) as p99Ms
  by bin(1h)
```

## 9.4 X-Ray でトレースを見る

コンソールの「CloudWatch」→「X-Ray トレース」→「トレースマップ」を開くと、Lambda から DynamoDB への呼び出しが可視化されています。個々のトレースを開くと、初期化（Init）、ハンドラーの実行、DynamoDB の呼び出しにそれぞれ何ミリ秒かかったかがタイムラインで確認できます。

> HTTP API 自体は X-Ray トレースに対応していないため、トレースは Lambda から始まります。API Gateway 部分も含めて追跡したい場合は REST API を使います。

## 9.5 アラームを設定する

問題が起きたら気づけるように、CloudWatch アラームを設定します。`template.yaml` に通知先のメールアドレスを受け取るパラメータを追加します。

```yaml
Parameters:
  AlarmEmail:
    Type: String
    Description: アラーム通知先のメールアドレス
```

`Resources` にアラームと通知用の SNS トピックを追加します。

```yaml
  # ---------- 監視 ----------
  AlarmTopic:
    Type: AWS::SNS::Topic
    Properties:
      Subscription:
        - Protocol: email
          Endpoint: !Ref AlarmEmail

  CreateTodoErrorsAlarm:
    Type: AWS::CloudWatch::Alarm
    Properties:
      AlarmDescription: CreateTodoFunction でエラーが発生しています
      Namespace: AWS/Lambda
      MetricName: Errors
      Dimensions:
        - Name: FunctionName
          Value: !Ref CreateTodoFunction
      Statistic: Sum
      Period: 300
      EvaluationPeriods: 1
      Threshold: 1
      ComparisonOperator: GreaterThanOrEqualToThreshold
      TreatMissingData: notBreaching
      AlarmActions:
        - !Ref AlarmTopic

  ApiServerErrorsAlarm:
    Type: AWS::CloudWatch::Alarm
    Properties:
      AlarmDescription: API で 5xx エラーが発生しています
      Namespace: AWS/ApiGateway
      MetricName: 5xx
      Dimensions:
        - Name: ApiId
          Value: !Ref TodoApi
        - Name: Stage
          Value: $default
      Statistic: Sum
      Period: 300
      EvaluationPeriods: 1
      Threshold: 5
      ComparisonOperator: GreaterThanOrEqualToThreshold
      TreatMissingData: notBreaching
      AlarmActions:
        - !Ref AlarmTopic

  NotificationDLQAlarm:
    Type: AWS::CloudWatch::Alarm
    Properties:
      AlarmDescription: 通知の DLQ にメッセージがあります
      Namespace: AWS/SQS
      MetricName: ApproximateNumberOfMessagesVisible
      Dimensions:
        - Name: QueueName
          Value: !GetAtt NotificationDLQ.QueueName
      Statistic: Maximum
      Period: 300
      EvaluationPeriods: 1
      Threshold: 1
      ComparisonOperator: GreaterThanOrEqualToThreshold
      TreatMissingData: notBreaching
      AlarmActions:
        - !Ref AlarmTopic
```

> `CreateTodoFunction` の `Errors` メトリクスは、関数が例外を投げて終了したときにカウントされます。本書のハンドラーは例外を 500 レスポンスに変換して正常終了するため、API のエラー検知には API Gateway の `5xx` メトリクスのアラームが有効です。両方を設定しておくと安心です。

デプロイ時にパラメータを指定します。

```bash
$ sam build
$ sam deploy --parameter-overrides AlarmEmail=you@example.com
```

SNS から確認メールが届くので、リンクをクリックして購読を承認してください。第8章の「FAIL するタスク」を作成すると、数分後に DLQ のアラームメールが届くはずです。

## 9.6 ログの保持期間

Lambda が自動作成するロググループは、デフォルトでは **ログが無期限に保存** されます。コストを抑えるため、保持期間を設定しましょう。ロググループをテンプレートで明示的に作成し、関数の `LoggingConfig` で指定します。

```yaml
  CreateTodoLogGroup:
    Type: AWS::Logs::LogGroup
    Properties:
      RetentionInDays: 30

  CreateTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      # ...
      LoggingConfig:
        LogGroup: !Ref CreateTodoLogGroup
```

> すでに関数を一度デプロイしている場合、自動作成されたロググループ（`/aws/lambda/<関数名>`）は残ったままになります。不要であればコンソールから削除するか、保持期間を設定してください。

## 9.7 この章のまとめ

- Powertools for AWS Lambda で、構造化ログ・カスタムメトリクス・トレースを導入した
- Logs Insights で構造化ログを分析し、X-Ray で処理時間の内訳を可視化した
- CloudWatch アラームと SNS で、エラーや DLQ の滞留を通知するようにした
