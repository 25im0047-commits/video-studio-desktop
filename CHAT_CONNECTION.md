# CodexからVIDEO STUDIOに依頼する

このMacのCodexで、使いたい写真や動画を添えて「VIDEO STUDIOで、この商品の15秒の縦型広告を作って。ここで試写も見たい」と頼みます。映像や写真はこのMacから読めるファイルを指定します。チャットから実体を読めない添付はFinder上のファイルを指定してください。

- 編集画面を閉じていても依頼できます。処理中だけアプリ本体が裏で動きます。編集画面がすでにあれば、開いている作業を切り替えずに受け付けます。
- 1件につき新規プロジェクトを作ります。依頼IDを控えると別のチャットからも「このIDの進み具合を見せて」「停止して」「このIDをVIDEO STUDIOで開いて」と頼めます。保存済みのデータは停止後も残ります。
- 「試写も」と頼んだ場合だけ、先頭最大30秒、長辺640pxまでの一時MP4を用意します。キャッシュ整理で消えることがあります。完成動画への書き出しやAI評価は行いません。
- 外部チャットから既存作品の上書き、削除、一般のファイル検索はできません。既存作品は編集画面で調整してください。

## 接続

macOS Apple Silicon用。Node.js 22とCodex CLIを使います。同じMacのCodex用のローカルstdio接続です。Webやスマホからは接続できません。サーバーの公開や常駐設定は不要です。

アプリのパスを実際の配置に合わせて、未登録のときだけ次を実行します。設定後は新しいCodexチャットで「VIDEO STUDIOの接続を確認して」と頼めます。アプリを移動した場合は登録先も変更してください。

```sh
bridge="/Applications/VIDEO STUDIO.app/Contents/Resources/video-studio.cjs"
node "$bridge" check
codex mcp add video-studio -- "$(command -v node)" "$bridge" mcp
```

接続解除は `codex mcp remove video-studio` です。登録先のアプリとNodeは信頼できるものだけを使ってください。

## 制作方式

- timeline は依頼元のAIがカット順、尺、字幕、BGMを指定します。素材番号は0始まり、時間は秒です。自由文を渡すときは別の方式を使います。
- photo_ad は同一商品の写真1〜12枚から端末内で広告を組みます。標準は15秒です。素材の外部送信を避けたいときは依頼元チャットにも写真を貼らず、ローカルのパスのみ指定してください。
- chatgpt は自由な依頼からプランを立てて制作します。ChatGPTログインと利用枠を使い、指示と対象素材をCodexに送る場合があります。本人の許可を確認してください。別課金のAPIやフルアクセス、外部MCPへの切替は行いません。

## CLIでも同じ操作ができます

```sh
echo '{"engine":"timeline","title":"短いタイトル","shots":[{"text":"HELLO","seconds":2}],"preview":true}' | node "$bridge" create
node "$bridge" status "$id" 15
node "$bridge" cancel "$id"
node "$bridge" open "$id"
```

id はcreateが返した依頼IDです。statusの待機は0〜30秒で、queued / running の間は同じIDを照会します。completed / failed / cancelled / interrupted が終了状態です。previewError がある場合は編集結果と試写の成否を区別してください。同じ内容と同じ requestId（小文字のUUID）で再送すると重複作成を防げます。受付停止や異常終了後に勝手に再実行しません。受付情報はアプリのユーザーデータ内のChatRequestsに保存します。受理した入力JSONは取り除きます。状態、照合用のハッシュ、プロジェクトや制作履歴は残ります。
