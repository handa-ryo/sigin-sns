# 第10章 パフォーマンスとコストの最適化

Lambda は何もしなくてもそれなりに速く安価に動きますが、いくつかのポイントを押さえると、レスポンスタイムとコストを大きく改善できます。

## 10.1 コールドスタートを理解する

第1章で見たとおり、新しい実行環境が作られるときには初期化（Init）フェーズが走ります。コールドスタートの時間は主に次の要素で決まります。

| 要素 | 影響 | 対策 |
|---|---|---|
| ランタイム | Node.js / Python は比較的速い。Java / .NET は遅め | 用途に合ったランタイムを選ぶ |
| パッケージサイズ | 読み込むコードが多いほど遅い | 依存を減らす、バンドル・ミニファイする |
| 初期化処理 | トップレベルでの重い処理 | 必要なものだけを初期化する |
| メモリ量 | CPU 性能に比例 | メモリを増やす |

第9章の Logs Insights のクエリで、自分の関数のコールドスタートの頻度と時間を確認してみましょう。API 用途では、多くの場合、コールドスタートは全体の数 % 以下で、その時間も数百ミリ秒程度です。**まず計測し、問題になっている場合だけ対策する** のが鉄則です。

### バンドルで起動を速くする

SAM には esbuild によるバンドル機能があります。依存関係を 1 ファイルにまとめ、使っていないコードを取り除く（ツリーシェイキング）ことで、読み込むファイルを減らせます。関数の `Metadata` に設定します。

```yaml
  CreateTodoFunction:
    Type: AWS::Serverless::Function
    Properties:
      Handler: handlers/createTodo.handler
      # ...
    Metadata:
      BuildMethod: esbuild
      BuildProperties:
        Format: esm
        Minify: true
        Target: es2022
        Sourcemap: true
        OutExtension:
          - .js=.mjs
        EntryPoints:
          - handlers/createTodo.js
        Banner:
          - js=import { createRequire } from 'module'; const require = createRequire(import.meta.url);
```

設定のポイントは次のとおりです。

- `OutExtension` で出力ファイルの拡張子を `.mjs` にします。バンドル後の成果物には `package.json` が含まれないため、`.js` のままだと ES Modules として読み込まれません。
- `Banner` の行は、ESM 形式でバンドルしたときに、CommonJS の依存パッケージが内部で使う `require` を動作させるためのおまじないです。
- バンドル後のファイルは `createTodo.mjs` のように平坦な場所に出力されます。SAM がビルド後のテンプレートの `Handler` を `createTodo.handler` に自動で書き換えるので、テンプレート側は元のままで構いません。

esbuild は SAM CLI から実行されるため、**PATH の通った場所** にインストールしておきます。

```bash
$ npm install -g esbuild
$ sam build
```

> すべての関数に同じ設定を書くのが冗長な場合は、1 つの関数ですべてのルートを処理する構成にしたり、AWS CDK のようにコードで構成を組み立てられるツールを使ったりする方法もあります。

### 初期化処理を遅延させる

すべての呼び出しで使うわけではない重いモジュールは、必要になったときに動的 `import()` で読み込むことで、Init を短くできます。

```javascript
let pdfLib;
export const handler = async (event) => {
  if (event.wantPdf) {
    pdfLib ??= await import('some-heavy-pdf-lib');
    // ...
  }
};
```

## 10.2 メモリ設定の最適化

Lambda では、**メモリを増やすと CPU も比例して増えます**。CPU を使う処理では、メモリを 2 倍にすると実行時間が半分近くになり、料金（メモリ × 時間）はほとんど変わらないまま速くなる、ということがよくあります。

最適な値を見つけるには、オープンソースの **AWS Lambda Power Tuning** が便利です。Step Functions を使って、複数のメモリ設定で関数を実際に実行し、速度とコストのグラフを作ってくれます。

| メモリ | 平均実行時間 | 100 万回あたりの実行コスト（相対） |
|---|---|---|
| 128MB | 420ms | 1.00 |
| 512MB | 95ms | 0.90 |
| 1024MB | 60ms | 1.14 |

（数値はイメージです。実際の値は関数の内容によって大きく異なります）

I/O 待ちが中心の API（DynamoDB を呼ぶだけ、など）では、メモリを増やしても速度はあまり変わりません。

## 10.3 arm64（Graviton）を使う

本書では最初から `Architectures: [arm64]` を指定しています。arm64 は x86_64 と比べて **GB 秒あたりの料金が約 20% 安く**、多くのワークロードで同等以上の性能が出ます。ネイティブモジュール（C/C++ でビルドされた npm パッケージなど）を使う場合は、arm64 向けのバイナリが用意されているか確認しましょう。

## 10.4 コールドスタートを減らす機能

| 機能 | 概要 | 注意点 |
|---|---|---|
| プロビジョニングされた同時実行 | 指定した数の実行環境を常に初期化済みで待機させる | 待機させている分の料金がかかる |
| SnapStart | 初期化済みの実行環境のスナップショットから起動する | 対応ランタイムが限られる（Java、Python、.NET など） |

プロビジョニングされた同時実行は、SAM では関数にエイリアスを作成して設定します。

```yaml
  ListTodosFunction:
    Type: AWS::Serverless::Function
    Properties:
      # ...
      AutoPublishAlias: live
      ProvisionedConcurrencyConfig:
        ProvisionedConcurrentExecutions: 2
```

レイテンシに厳しい要件がある本番 API で、決まった時間帯だけ有効にする（Application Auto Scaling でスケジュール設定する）といった使い方が一般的です。ハンズオン環境では、費用がかかるので試したら削除しておきましょう。

## 10.5 同時実行数の管理

Lambda はリクエストに応じて自動でスケールしますが、それが常に良いとは限りません。

- 下流の DB や外部 API が、急激なアクセス増に耐えられない
- バグで無限ループ的に呼び出しが増え、費用が膨らむ

**予約された同時実行**（`ReservedConcurrentExecutions`）を設定すると、その関数の同時実行数に上限をかけられます。

```yaml
  NotifyWorkerFunction:
    Type: AWS::Serverless::Function
    Properties:
      # ...
      ReservedConcurrentExecutions: 5
```

SQS をイベントソースにする場合は、イベントソースマッピングの `ScalingConfig`（`MaximumConcurrency`）で、キューから処理する並列数を制限することもできます。

```yaml
      Events:
        Queue:
          Type: SQS
          Properties:
            Queue: !GetAtt NotificationQueue.Arn
            ScalingConfig:
              MaximumConcurrency: 5
```

## 10.6 コスト最適化のチェックリスト

- [ ] アーキテクチャは `arm64` にしているか
- [ ] メモリ設定は計測に基づいているか（Power Tuning）
- [ ] タイムアウトは必要以上に長くないか（障害時の課金と待ち時間が増える）
- [ ] ログの保持期間を設定しているか、不要な `DEBUG` ログを出していないか
- [ ] 待ち時間（`setTimeout` やポーリング）を Lambda の中で行っていないか（Step Functions の Wait などを検討）
- [ ] DynamoDB の Scan を多用していないか
- [ ] 使っていないプロビジョニングされた同時実行が残っていないか
- [ ] AWS Budgets のアラートは設定されているか

## 10.7 この章のまとめ

- コールドスタートは「まず計測」。バンドル・初期化の工夫・メモリ増量で改善できる
- メモリと CPU は比例する。Power Tuning で最適値を探す
- arm64 でコストを削減し、同時実行数の制御で下流とお財布を守る
