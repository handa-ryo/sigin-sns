# 第11章 セキュリティのベストプラクティス

サーバーレスでは OS やミドルウェアのパッチ適用を AWS が担ってくれますが、**アプリケーションのコード、権限設定、データの扱いは利用者の責任** です（責任共有モデル）。この章では、TODO アプリを題材に、押さえておきたいセキュリティのポイントを整理します。

## 11.1 最小権限の原則

本書では、関数ごとに SAM のポリシーテンプレートを使って権限を付与してきました。

| 関数 | 付与した権限 |
|---|---|
| ListTodos / GetTodo | DynamoDB の読み取りのみ |
| CreateTodo | DynamoDB の読み書き + SQS への送信 |
| ImportTodos | 取り込み用バケットの読み取り + DynamoDB の読み書き |
| DailySummary | DynamoDB の読み取りのみ |

ポリシーテンプレートで足りない場合は、`Statement` で明示的に書けます。`Resource` に `*` を使わず、対象のリソースを特定しましょう。

```yaml
      Policies:
        - Statement:
            - Effect: Allow
              Action:
                - dynamodb:GetItem
              Resource: !GetAtt TodosTable.Arn
```

さらに厳密にするなら、DynamoDB の条件キー `dynamodb:LeadingKeys` を使って「特定のパーティションキーの項目にしかアクセスできない」ように制限することもできます（一時認証情報を使うマルチテナント設計などで使われます）。

## 11.2 秘密情報の管理

外部 API のキーやパスワードなどの秘密情報を、**コードやテンプレート、環境変数に平文で書いてはいけません**。AWS Secrets Manager や Systems Manager Parameter Store（SecureString）に保存し、実行時に取得します。

Powertools の Parameters ユーティリティを使うと、取得した値をキャッシュしてくれるので、呼び出しのたびに API を叩かずに済みます。

```bash
$ cd src && npm install @aws-lambda-powertools/parameters @aws-sdk/client-secrets-manager
```

```javascript
import { getSecret } from '@aws-lambda-powertools/parameters/secrets';

export const handler = async () => {
  // 5 分間キャッシュされる
  const apiKey = await getSecret('todo-app/notification-api-key', { maxAge: 300 });
  // ...
};
```

テンプレートでは、そのシークレットだけを読める権限を付与します。

```yaml
      Policies:
        - AWSSecretsManagerGetSecretValuePolicy:
            SecretArn: !Sub arn:aws:secretsmanager:${AWS::Region}:${AWS::AccountId}:secret:todo-app/notification-api-key-*
```

## 11.3 入力を信用しない

- **入力検証**（第6章）: 型・長さ・形式をすべてチェックする
- **認可**: 認証されたユーザーが「そのデータを操作してよいか」を必ず確認する。本書ではパーティションキーにトークンの `sub` を使うことで、他人のデータに構造的にアクセスできないようにした
- **インジェクション対策**: DynamoDB の式には必ずプレースホルダー（`:value`、`#name`）を使い、ユーザー入力を式の文字列に直接埋め込まない
- **エラーメッセージ**: 内部の詳細を返さない（第6章）

> **OWASP Serverless Top 10 / OWASP API Security Top 10**
> Web アプリケーション一般の脆弱性はサーバーレスでもそのまま当てはまります。一度目を通しておくことをおすすめします。

## 11.4 API の保護

- **スロットリング**: HTTP API のステージ設定で、ルートごとのレート制限（`ThrottlingRateLimit` / `ThrottlingBurstLimit`）を設定できます。

```yaml
  TodoApi:
    Type: AWS::Serverless::HttpApi
    Properties:
      DefaultRouteSettings:
        ThrottlingBurstLimit: 50
        ThrottlingRateLimit: 20
      # Auth: ...（第7章の設定）
```

- **AWS WAF**: SQL インジェクションや悪意のあるボットへの対策が必要な場合は、REST API や CloudFront の前段に WAF を設置します。
- **CORS**: 許可するオリジンを限定する（第4章）。

## 11.5 データの保護

- DynamoDB、S3、SQS はデフォルトで保存時に暗号化されています。より厳密な鍵管理が必要な場合は、AWS KMS のカスタマーマネージドキーを使います。
- S3 バケットはパブリックアクセスをブロックする（第8章で設定済み）。
- DynamoDB のポイントインタイムリカバリ（PITR）を有効にすると、誤操作からデータを復旧できます。

```yaml
  TodosTable:
    Type: AWS::DynamoDB::Table
    Properties:
      # ...
      PointInTimeRecoverySpecification:
        PointInTimeRecoveryEnabled: true
```

## 11.6 依存パッケージの管理

npm パッケージの脆弱性は、サーバーレスでも主要なリスクです。

- `npm audit` を定期的に実行し、CI に組み込む（第12章）
- Dependabot や Renovate で依存関係を自動更新する
- `package-lock.json` をコミットし、`npm ci` で再現性のあるインストールを行う
- 不要な依存を追加しない

Amazon Inspector を有効にすると、Lambda 関数のパッケージに含まれる既知の脆弱性を自動でスキャンできます。

## 11.7 セキュリティチェックリスト

- [ ] 関数ごとに最小権限の IAM ポリシーになっているか
- [ ] 秘密情報を Secrets Manager / Parameter Store に保存しているか
- [ ] すべての入力を検証しているか
- [ ] 認可（自分のデータだけを操作できるか）を確認しているか
- [ ] API にスロットリングを設定しているか
- [ ] S3 のパブリックアクセスはブロックされているか
- [ ] 依存パッケージの脆弱性をチェックしているか
- [ ] CloudTrail でアカウントの操作が記録されているか
