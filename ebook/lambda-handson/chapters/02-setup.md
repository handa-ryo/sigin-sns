# 第2章 開発環境の準備

この章では、ハンズオンに必要なアカウントとツールを準備します。

## 2.1 AWS アカウントの準備

AWS アカウントをお持ちでない場合は、AWS の公式サイトからサインアップしてください。アカウント作成後、次の 2 点を必ず行いましょう。

1. **ルートユーザーに MFA（多要素認証）を設定する**
2. **日常の作業ではルートユーザーを使わない**

### 作業用ユーザーの作成（IAM Identity Center）

現在、AWS が推奨しているのは **IAM Identity Center** を使ったユーザー管理です。

1. マネジメントコンソールで「IAM Identity Center」を開き、「有効にする」を選択します。
2. 「ユーザー」から作業用ユーザー（例: `dev-user`）を作成します。
3. 「許可セット」で `AdministratorAccess`（学習用。実務では必要最小限に絞ります）を作成します。
4. 「AWS アカウント」から自分のアカウントを選び、作成したユーザーと許可セットを割り当てます。
5. 表示される **AWS アクセスポータルの URL** を控えておきます。

> **IAM ユーザーとアクセスキーではだめ？**
> 長期的なアクセスキーは漏えいのリスクがあるため、学習用でも IAM Identity Center による一時認証情報の利用をおすすめします。

### 予算アラートの設定

「Billing and Cost Management」→「Budgets」から、月額 1,000 円など小さな予算を作成し、超過時にメール通知されるようにしておきます。想定外の課金に早く気づけます。

## 2.2 ツールのインストール

### Node.js

Node.js 22 系をインストールします。複数バージョンを切り替えられる `nvm`、`fnm`、`volta`、`mise` などのバージョンマネージャーを使うと便利です。

```bash
$ node -v
v22.x.x
$ npm -v
10.x.x
```

### AWS CLI v2

公式ドキュメントの手順に従ってインストールします。

```bash
$ aws --version
aws-cli/2.x.x Python/3.x.x ...
```

IAM Identity Center のユーザーで CLI を使えるように設定します。

```bash
$ aws configure sso
SSO session name (Recommended): handson
SSO start URL [None]: https://<YOUR_PORTAL>.awsapps.com/start
SSO region [None]: ap-northeast-1
SSO registration scopes [sso:account:access]:
```

ブラウザが開くので認証を許可します。続けてアカウントとロールを選び、次のように答えます。

```text
CLI default client Region [None]: ap-northeast-1
CLI default output format [None]: json
CLI profile name [...]: handson
```

以降、このプロファイルを使うように環境変数を設定しておきます。

```bash
$ export AWS_PROFILE=handson
$ aws sts get-caller-identity
{
    "UserId": "AROA...:dev-user",
    "Account": "123456789012",
    "Arn": "arn:aws:sts::123456789012:assumed-role/AWSReservedSSO_AdministratorAccess_.../dev-user"
}
```

自分のアカウント ID が表示されれば成功です。認証の有効期限が切れたら `aws sso login` で再ログインします。

### AWS SAM CLI

公式ドキュメントの手順でインストールします（macOS なら Homebrew、Windows ならインストーラー、Linux ならzip パッケージ）。

```bash
$ sam --version
SAM CLI, version 1.x.x
```

### Docker（任意）

`sam local invoke` や `sam local start-api` で、Lambda の実行環境をローカルで再現するときに使います。なくてもハンズオンは進められますが、あると開発がはかどります。Docker Desktop、Rancher Desktop、Finch などをインストールしてください。

### エディタ

Visual Studio Code などお好みのエディタを用意します。VS Code の場合は「AWS Toolkit」拡張を入れると、SAM テンプレートの補完やリソースの閲覧ができます。

## 2.3 作業ディレクトリの作成

本書で作るプロジェクトの置き場所を作っておきましょう。

```bash
$ mkdir -p ~/lambda-handson
$ cd ~/lambda-handson
```

## 2.4 動作確認チェックリスト

次のコマンドがすべて成功すれば準備完了です。

```bash
$ node -v
$ aws sts get-caller-identity
$ sam --version
$ docker version   # 任意
```

> **うまくいかないときは**
> `aws sts get-caller-identity` が `Token has expired` で失敗する場合は `aws sso login` を実行します。`Unable to locate credentials` の場合は `AWS_PROFILE` が設定されているか確認してください。
