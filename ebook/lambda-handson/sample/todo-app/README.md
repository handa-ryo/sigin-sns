# todo-app（『手を動かして学ぶ AWS Lambda アプリケーション開発』完成版サンプル）

書籍の第13章時点の完成版コードです。各章の途中の状態は書籍本文を参照してください。

## 使い方

```bash
cd src && npm install && npm test && cd ..
sam build
sam deploy --guided --parameter-overrides AlarmEmail=you@example.com
```

スタック名は小文字にしてください（S3 バケット名に使われます）。
後片付けは書籍の第13章を参照してください。
