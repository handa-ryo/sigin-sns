# 第13章 後片付けと次のステップ

お疲れさまでした。最後に、作成したリソースを削除し、これから先の学習の道しるべを紹介します。

## 13.1 リソースの削除

### S3 バケットを空にする

CloudFormation は、中身が残っている S3 バケットを削除できません。先に空にします。

```bash
$ BUCKET=todo-app-import-$(aws sts get-caller-identity --query Account --output text)
$ aws s3 rm "s3://$BUCKET" --recursive
```

### スタックを削除する

```bash
$ sam delete --stack-name todo-app
```

確認のプロンプトに `y` と答えると、Lambda 関数、API、DynamoDB テーブル、Cognito ユーザープール、SQS キュー、アラームなどがまとめて削除されます。

> **DynamoDB のデータも消えます**
> テーブルを残したい場合は、テンプレートで `DeletionPolicy: Retain` を設定しておきます。本番環境のデータストアには、この設定をしておくのが一般的です。

CI/CD 用のスタックも削除します。

```bash
$ aws cloudformation delete-stack --stack-name todo-app-cicd
```

### 残りやすいリソース

次のリソースはスタックの外に残ることがあります。コンソールで確認しましょう。

- CloudWatch Logs のロググループ（`/aws/lambda/...`）
- `sam deploy` がアーティファクトの保存に使う S3 バケット（`aws-sam-cli-managed-default-...`）と、そのスタック
- 第3章でコンソールから作成した関数（削除し忘れていないか）

## 13.2 学んだことの振り返り

| 章 | 身につけたこと |
|---|---|
| 1〜3 | Lambda の仕組み、SAM によるデプロイ |
| 4〜5 | API Gateway と DynamoDB による CRUD API |
| 6 | 入力検証、エラーハンドリング、ユニットテスト |
| 7 | Cognito と JWT オーソライザーによる認証・認可 |
| 8 | S3・SQS・EventBridge によるイベント駆動処理、冪等性 |
| 9 | 構造化ログ、メトリクス、トレース、アラーム |
| 10 | コールドスタート対策、メモリ・コストの最適化 |
| 11 | 最小権限、秘密情報管理などのセキュリティ |
| 12 | OIDC を使った CI/CD、段階的リリース |

## 13.3 発展課題

本書の TODO アプリをさらに発展させるアイデアです。

1. **フロントエンドを作る**: React や Next.js で画面を作り、AWS Amplify のライブラリで Cognito にログインして API を呼び出す。S3 + CloudFront や Amplify Hosting で公開する。
2. **DynamoDB Streams / EventBridge Pipes**: TODO の変更をストリームで受け取り、EventBridge にイベントとして発行する。SQS への送信をハンドラーから切り離し、「保存したのに通知が送られない」問題を解消する。
3. **Step Functions**: CSV 取り込みを「検証 → 取り込み → 結果通知」のワークフローにし、大量データを並列処理（Distributed Map）する。
4. **GSI の活用**: 期限日のインデックスを作り、日次集計の Scan を Query に置き換える。
5. **TypeScript 化**: ハンドラーを TypeScript で書き直し、`@types/aws-lambda` でイベントの型を付ける。
6. **生成 AI との連携**: Amazon Bedrock を呼び出して、TODO のタイトルからサブタスクを自動生成する API を作る。
7. **AWS CDK への移行**: 同じ構成を CDK で書き直し、SAM との違いを比較する。

## 13.4 さらに学ぶためのリソース

- **AWS Lambda 開発者ガイド**: 公式ドキュメント。設定項目や制限の一次情報
- **AWS SAM 開発者ガイド**: テンプレートの仕様、CLI のリファレンス
- **Serverless Land**: AWS が運営するサーバーレスのパターン集・学習サイト
- **Powertools for AWS Lambda のドキュメント**: 冪等性、バッチ処理、パラメーターなどの便利なユーティリティ
- **AWS Well-Architected Framework サーバーレスアプリケーションレンズ**: 設計のベストプラクティス

## おわりに

サーバーレスは、「インフラの面倒をクラウドに任せ、価値を生むコードに集中する」ための強力な選択肢です。一方で、イベント駆動の設計、冪等性、観測性など、従来とは異なる考え方も求められます。

本書で作った TODO アプリは小さなものですが、実務のサーバーレスアプリケーションに必要な要素の多くが詰まっています。ぜひ、自分のアイデアを形にする土台として活用してください。

Happy Serverless Building!
