# 第7章 Cognito で認証を追加する

現在の API は誰でも呼び出せ、全員が同じ `demo-user` の TODO を共有しています。この章では Amazon Cognito でユーザー認証を追加し、**ログインしたユーザーが自分の TODO だけを操作できる** ようにします。

## 7.1 全体の流れ

```text
 ① ログイン（ユーザー名 / パスワード）
 Client ─────────────────────────────▶ Cognito ユーザープール
        ◀───────────────────────────── ② JWT（ID トークン）

 ③ Authorization: Bearer <JWT>
 Client ─────────▶ API Gateway ──④ 署名・有効期限・発行者・audience を検証
                        │
                        ▼ ⑤ 検証済みのクレームを event に付与
                     Lambda（claims.sub をユーザー ID として使う）
```

ポイントは、**トークンの検証を API Gateway の JWT オーソライザーに任せられる** ことです。Lambda のコードで署名検証を実装する必要はありません。不正なトークンのリクエストは Lambda に届く前に 401 で拒否されるため、無駄な課金も発生しません。

## 7.2 ユーザープールを定義する

`template.yaml` の `Resources` に、Cognito ユーザープールとアプリクライアントを追加します。

```yaml
  # ---------- 認証 ----------
  UserPool:
    Type: AWS::Cognito::UserPool
    Properties:
      UserPoolName: !Sub ${AWS::StackName}-users
      UsernameAttributes:
        - email
      AutoVerifiedAttributes:
        - email
      Policies:
        PasswordPolicy:
          MinimumLength: 12
          RequireLowercase: true
          RequireUppercase: true
          RequireNumbers: true
          RequireSymbols: false

  UserPoolClient:
    Type: AWS::Cognito::UserPoolClient
    Properties:
      UserPoolId: !Ref UserPool
      ClientName: todo-web
      GenerateSecret: false
      ExplicitAuthFlows:
        - ALLOW_USER_SRP_AUTH
        - ALLOW_USER_PASSWORD_AUTH   # ハンズオンでの CLI ログイン用
        - ALLOW_REFRESH_TOKEN_AUTH
```

> `ALLOW_USER_PASSWORD_AUTH` は、パスワードをそのまま送る認証フローです。本書では CLI から簡単にトークンを取得するために有効にしています。実際の Web アプリでは、AWS Amplify ライブラリなどを使った SRP 認証（`ALLOW_USER_SRP_AUTH`）や、マネージドログインページを利用しましょう。

## 7.3 API に JWT オーソライザーを設定する

`TodoApi` の定義を次のように書き換えます。

```yaml
  TodoApi:
    Type: AWS::Serverless::HttpApi
    Properties:
      Auth:
        DefaultAuthorizer: CognitoAuthorizer
        Authorizers:
          CognitoAuthorizer:
            IdentitySource: $request.header.Authorization
            JwtConfiguration:
              issuer: !Sub https://cognito-idp.${AWS::Region}.amazonaws.com/${UserPool}
              audience:
                - !Ref UserPoolClient
```

`DefaultAuthorizer` を指定したので、`TodoApi` のすべてのルートに認証がかかります。特定のルートだけ認証を外したい場合は、イベントの `Properties` に `Auth: { Authorizer: NONE }` を指定します。

`Outputs` にも、ログインに必要な値を追加しておきましょう。

```yaml
  UserPoolId:
    Value: !Ref UserPool
  UserPoolClientId:
    Value: !Ref UserPoolClient
```

## 7.4 ユーザー ID をトークンから取り出す

JWT オーソライザーで検証されたトークンのクレーム（中身）は、`event.requestContext.authorizer.jwt.claims` に入っています。`sub` クレームは、Cognito がユーザーごとに割り当てる不変の一意な ID です。

`src/lib/http.js` の `getUserId` を書き換えます。

```javascript
export const getUserId = (event) => {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (!sub) {
    // オーソライザーの設定漏れなどで、認証なしのリクエストが届いた場合の安全策
    throw new HttpError(401, 'Unauthorized');
  }
  return sub;
};
```

各ハンドラーはすでに `getUserId(event)` でユーザー ID を取得し、DynamoDB のパーティションキーとして使っているので、**ハンドラー側の変更は不要** です。最初から「ユーザー ID でデータを分ける」設計にしておいたことが効いてきます。

> **メールアドレスをキーにしない理由**
> メールアドレスは変更される可能性があります。データのキーには、変わらない `sub` を使いましょう。

テストも更新しておきます。`src/tests/helpers.js` の `httpEvent` は `claims` を受け取れるようにしてあったので、テストでは次のように渡します。

```javascript
const res = await handler(
  httpEvent({ body: { title: 'テストを書く' }, claims: { sub: 'user-123' } }), {});
```

さらに、クレームがない場合に 401 になることもテストしておきましょう。

```javascript
it('認証情報がなければ 401', async () => {
  const res = await handler(httpEvent({ body: { title: 'x' } }), {});
  expect(res.statusCode).toBe(401);
});
```

## 7.5 デプロイと動作確認

```bash
$ sam build && sam deploy
```

### トークンなしで呼んでみる

```bash
$ curl -s "$API_URL/todos"
{"message":"Unauthorized"}
```

API Gateway が 401 を返し、Lambda は呼ばれていません。

### テストユーザーを作る

```bash
$ get_output () {
    aws cloudformation describe-stacks --stack-name todo-app \
      --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
  }
$ USER_POOL_ID=$(get_output UserPoolId)
$ CLIENT_ID=$(get_output UserPoolClientId)

$ aws cognito-idp admin-create-user --user-pool-id "$USER_POOL_ID" \
    --username alice@example.com \
    --user-attributes Name=email,Value=alice@example.com Name=email_verified,Value=true \
    --message-action SUPPRESS

$ aws cognito-idp admin-set-user-password --user-pool-id "$USER_POOL_ID" \
    --username alice@example.com --password 'Handson-Passw0rd' --permanent
```

### ログインしてトークンを取得する

```bash
$ TOKEN=$(aws cognito-idp initiate-auth \
    --client-id "$CLIENT_ID" \
    --auth-flow USER_PASSWORD_AUTH \
    --auth-parameters USERNAME=alice@example.com,PASSWORD='Handson-Passw0rd' \
    --query 'AuthenticationResult.IdToken' --output text)
```

### トークン付きで API を呼ぶ

```bash
$ curl -s -X POST "$API_URL/todos" \
    -H "authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' \
    -d '{"title":"認証付きで作成"}'

$ curl -s "$API_URL/todos" -H "authorization: Bearer $TOKEN"
```

もう 1 人ユーザー（`bob@example.com`）を作ってトークンを取得し、`GET /todos` を呼んでみてください。Alice の TODO は見えないはずです。また、Bob のトークンで Alice の `todoId` を指定して `GET /todos/{todoId}` を呼んでも、パーティションキーが異なるため 404 になります。

> **ID トークンとアクセストークン**
> Cognito は ID トークンとアクセストークンを発行します。本書では、`aud` クレームにクライアント ID が入る ID トークンを使っています。API の認可でスコープ（`scope`）を使いたい場合は、アクセストークンを使う設計にします。

トークンの有効期限はデフォルトで 1 時間です。期限が切れたら、もう一度 `initiate-auth` を実行してください。

## 7.6 この章のまとめ

- Cognito ユーザープールでユーザーを管理し、JWT を発行した
- API Gateway の JWT オーソライザーで、Lambda に届く前にトークンを検証した
- 検証済みクレームの `sub` をパーティションキーに使い、ユーザーごとにデータを分離した
