# 第4章 API Gateway で Web API を公開する

Lambda 関数を HTTP 経由で呼び出せるようにするには、Amazon API Gateway を使います。この章では第3章の `hello-sam` に API を追加します。

## 4.1 HTTP API と REST API

API Gateway には主に 2 種類の API があります。

| 種類 | 特徴 |
|---|---|
| HTTP API | 低コスト・低レイテンシ。JWT 認証、CORS を簡単に設定できる |
| REST API | API キー、使用量プラン、リクエスト検証、WAF 連携など高機能 |

本書では、シンプルで安価な **HTTP API** を使います。

> **Lambda 関数 URL という選択肢**
> 関数単体に HTTPS エンドポイントを付けたいだけなら、Lambda の「関数 URL」機能でも実現できます。複数のルートや JWT 認証を扱うなら API Gateway が便利です。

## 4.2 API イベントを追加する

`template.yaml` の `HelloFunction` に `Events` を追加し、`Outputs` に API の URL を出力します。

```yaml
Resources:
  HelloFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: src/
      Handler: handlers/hello.handler
      Runtime: nodejs22.x
      Architectures:
        - arm64
      MemorySize: 512
      Timeout: 10
      Events:
        HelloApi:
          Type: HttpApi
          Properties:
            Path: /hello
            Method: GET

Outputs:
  HelloFunctionName:
    Value: !Ref HelloFunction
  ApiUrl:
    Value: !Sub https://${ServerlessHttpApi}.execute-api.${AWS::Region}.amazonaws.com
```

`HttpApi` イベントを書くと、SAM が `ServerlessHttpApi` という名前の HTTP API を自動作成し、ルートと Lambda の呼び出し権限を設定してくれます。

## 4.3 API Gateway からのイベント

API Gateway（HTTP API, ペイロード形式 2.0）から Lambda に渡される `event` は、おおむね次のような形をしています。

```json
{
  "version": "2.0",
  "routeKey": "GET /hello",
  "rawPath": "/hello",
  "rawQueryString": "name=Taro",
  "headers": { "user-agent": "curl/8.5.0", "...": "..." },
  "queryStringParameters": { "name": "Taro" },
  "requestContext": {
    "http": { "method": "GET", "path": "/hello", "sourceIp": "203.0.113.1" },
    "requestId": "abc123...",
    "...": "..."
  },
  "body": null,
  "isBase64Encoded": false
}
```

また、Lambda は次の形のオブジェクトを返すと、それが HTTP レスポンスになります。

```javascript
return {
  statusCode: 200,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ message: 'ok' }), // body は文字列
};
```

> `body` は **文字列** で返す必要があります。オブジェクトをそのまま入れないよう注意しましょう。

## 4.4 ハンドラーを HTTP 対応にする

`src/handlers/hello.js` を書き換えます。

```javascript
export const handler = async (event) => {
  const name = event.queryStringParameters?.name ?? 'World';

  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: `Hello, ${name}!`,
      method: event.requestContext.http.method,
      path: event.rawPath,
    }),
  };
};
```

デプロイします。

```bash
$ sam build && sam deploy
```

出力された `ApiUrl` に curl でアクセスしてみましょう。

```bash
$ API_URL=https://xxxxxxxx.execute-api.ap-northeast-1.amazonaws.com
$ curl "$API_URL/hello?name=Taro"
{"message":"Hello, Taro!","method":"GET","path":"/hello"}
```

ブラウザで開いても同じ結果が返ります。これで、サーバーを 1 台も用意せずに Web API を公開できました。

## 4.5 ローカルで API を動かす（Docker がある場合）

```bash
$ sam build
$ sam local start-api
```

`http://127.0.0.1:3000/hello?name=Local` にアクセスすると、ローカルのコンテナで関数が実行されます。

## 4.6 CORS の設定

ブラウザ上の JavaScript（別オリジンの Web アプリ）から API を呼ぶ場合は、CORS の設定が必要です。SAM の `Globals` で HTTP API に設定できます。

```yaml
Globals:
  HttpApi:
    CorsConfiguration:
      AllowOrigins:
        - http://localhost:3000
      AllowMethods:
        - GET
        - POST
        - PATCH
        - DELETE
      AllowHeaders:
        - content-type
        - authorization
```

> 本番では `AllowOrigins` に `*` を指定せず、実際のフロントエンドのオリジンを列挙しましょう。

## 4.7 後片付け

この `hello-sam` スタックはここで役目を終えます。削除しておきましょう。

```bash
$ sam delete --stack-name hello-sam
```

## 4.8 この章のまとめ

- SAM の `HttpApi` イベントで、Lambda を HTTP API として公開できる
- HTTP API からの `event` はペイロード形式 2.0。レスポンスは `statusCode`・`headers`・`body`（文字列）で返す
- ブラウザから呼ぶ場合は CORS を設定する

次章から、いよいよ本格的な TODO アプリを作っていきます。
