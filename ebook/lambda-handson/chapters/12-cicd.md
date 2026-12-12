# 第12章 GitHub Actions による CI/CD

ここまで、手元のターミナルから `sam deploy` してきました。チームで開発する場合や本番環境を運用する場合は、**テストとデプロイを自動化** し、誰がいつ何をデプロイしたかを追跡できるようにします。

## 12.1 全体像

```text
 Pull Request ──▶ GitHub Actions: テスト・lint・sam validate
 main に merge ──▶ GitHub Actions: テスト → sam build → sam deploy
                         │
                         │ OIDC で一時認証情報を取得
                         ▼
                    AWS（IAM ロールを引き受ける）
```

GitHub Actions から AWS にアクセスするときは、アクセスキーを GitHub に保存するのではなく、**OpenID Connect（OIDC）** で一時的な認証情報を取得します。漏えいするような長期の秘密情報が存在しないので安全です。

## 12.2 AWS 側の準備（OIDC と IAM ロール）

CI/CD 用の設定は、アプリとは別のスタックで管理します。`todo-app/cicd/github-oidc.yaml` を作成します。

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Description: GitHub Actions OIDC role for todo-app

Parameters:
  GitHubRepo:
    Type: String
    Description: "owner/repo 形式（例: your-name/todo-app）"

Resources:
  GitHubOidcProvider:
    Type: AWS::IAM::OIDCProvider
    Properties:
      Url: https://token.actions.githubusercontent.com
      ClientIdList:
        - sts.amazonaws.com

  DeployRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: todo-app-github-deploy
      AssumeRolePolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Effect: Allow
            Principal:
              Federated: !Ref GitHubOidcProvider
            Action: sts:AssumeRoleWithWebIdentity
            Condition:
              StringEquals:
                token.actions.githubusercontent.com:aud: sts.amazonaws.com
              StringLike:
                token.actions.githubusercontent.com:sub: !Sub repo:${GitHubRepo}:ref:refs/heads/main
      ManagedPolicyArns:
        # 学習用。実務では CloudFormation と対象サービスに必要な権限に絞る
        - arn:aws:iam::aws:policy/AdministratorAccess

Outputs:
  DeployRoleArn:
    Value: !GetAtt DeployRole.Arn
```

> **信頼ポリシーの `sub` 条件が重要**
> `sub` 条件で「どのリポジトリの、どのブランチからのワークフローか」を限定しています。この条件を緩くすると、他人のリポジトリからロールを引き受けられてしまう危険があります。

> すでにアカウントに GitHub の OIDC プロバイダーが存在する場合、同じ URL のプロバイダーは作成できません。その場合は `GitHubOidcProvider` リソースを削除し、既存プロバイダーの ARN を指定してください。

デプロイします。

```bash
$ aws cloudformation deploy \
    --template-file cicd/github-oidc.yaml \
    --stack-name todo-app-cicd \
    --capabilities CAPABILITY_NAMED_IAM \
    --parameter-overrides GitHubRepo=<YOUR_GITHUB_NAME>/todo-app

$ aws cloudformation describe-stacks --stack-name todo-app-cicd \
    --query "Stacks[0].Outputs[0].OutputValue" --output text
arn:aws:iam::123456789012:role/todo-app-github-deploy
```

## 12.3 samconfig.toml の確認

`sam deploy --guided` で作られた `samconfig.toml` をリポジトリにコミットしておくと、CI でも同じ設定でデプロイできます。

```toml
version = 0.1

[default.deploy.parameters]
stack_name = "todo-app"
resolve_s3 = true
s3_prefix = "todo-app"
region = "ap-northeast-1"
confirm_changeset = true
capabilities = "CAPABILITY_IAM"
parameter_overrides = "AlarmEmail=\"you@example.com\""
```

> 本書のテンプレートは IAM ロールを自動生成するので、`CAPABILITY_IAM` が必要です。

## 12.4 ワークフローを作る

GitHub にリポジトリ `todo-app` を作成し、Settings → Secrets and variables → Actions → **Variables** に次の値を登録します（秘密情報ではないので Variables で構いません）。

| 名前 | 値 |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | 先ほど出力されたロールの ARN |
| `AWS_REGION` | `ap-northeast-1` |

`.github/workflows/ci.yml` を作成します。

```yaml
name: CI/CD

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: src
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: src/package-lock.json
      - run: npm ci
      - run: npm test
      - run: npm audit --omit=dev --audit-level=high

  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/setup-sam@v2
        with:
          use-installer: true
      - run: sam validate --lint --region ap-northeast-1

  deploy:
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    needs: [test, validate]
    runs-on: ubuntu-latest
    environment: production
    permissions:
      id-token: write   # OIDC トークンの取得に必要
      contents: read
    concurrency: deploy-production
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - uses: aws-actions/setup-sam@v2
        with:
          use-installer: true
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - run: sam build
      - run: sam deploy --no-confirm-changeset --no-fail-on-empty-changeset
```

ポイントは次のとおりです。

- Pull Request ではテストと検証だけを行い、`main` への push でのみデプロイします。
- デプロイジョブにだけ `id-token: write` 権限を与えています。
- `concurrency` で、同時に複数のデプロイが走らないようにしています。
- `environment: production` を指定すると、GitHub の Environments 機能で「承認者がレビューしてからデプロイする」といった保護ルールを設定できます。

コミットして push しましょう。

```bash
$ git add .
$ git commit -m "Add CI/CD workflow"
$ git remote add origin git@github.com:<YOUR_GITHUB_NAME>/todo-app.git
$ git push -u origin main
```

GitHub の Actions タブで、テスト → 検証 → デプロイが順に成功することを確認します。

## 12.5 環境を分ける

実際の開発では、開発（dev）・ステージング（stg）・本番（prod）のように環境を分けます。代表的な方法は次の 2 つです。

| 方法 | 内容 |
|---|---|
| スタック名で分ける | 同じアカウントに `todo-app-dev`、`todo-app-prod` をデプロイ |
| アカウントで分ける | 環境ごとに別の AWS アカウントを用意（推奨） |

`samconfig.toml` には環境ごとの設定を書けます。

```toml
[dev.deploy.parameters]
stack_name = "todo-app-dev"
# ...

[prod.deploy.parameters]
stack_name = "todo-app-prod"
# ...
```

```bash
$ sam deploy --config-env dev
```

AWS Organizations で環境ごとにアカウントを分けると、権限や課金、障害の影響範囲を明確に分離できます。

## 12.6 安全なデプロイ（段階的リリース）

SAM の `DeploymentPreference` を使うと、AWS CodeDeploy と連携して、新しいバージョンにトラフィックを少しずつ移す **カナリアリリース** ができます。アラームが鳴ったら自動でロールバックされます。

```yaml
  ListTodosFunction:
    Type: AWS::Serverless::Function
    Properties:
      # ...
      AutoPublishAlias: live
      DeploymentPreference:
        Type: Canary10Percent5Minutes
        Alarms:
          - !Ref ApiServerErrorsAlarm
```

この設定では、新しいバージョンにまずトラフィックの 10% を流し、5 分間アラームが鳴らなければ残りの 90% を切り替えます。

## 12.7 この章のまとめ

- OIDC で、長期のアクセスキーを使わずに GitHub Actions から AWS にデプロイした
- Pull Request でテスト・検証、main への push でデプロイというフローを作った
- 環境の分離とカナリアリリースで、安全にリリースする方法を学んだ
