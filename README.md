# リバーシバトロワ (Web)

64人が4人盤で挟み合い、各盤の1位だけが合流して勝ち上がるバトルロワイヤル型リバーシ。

## 構成
- `src/engine/` ゲームのルール(画面・サーバー共通)。`engine.test.ts` でテスト
- `src/ui/` 画面。`match.ts` ひとりプレイ、`online.ts` オンライン、`tutorial.ts` チュートリアル
- `src/platform.ts` CrazyGames SDK(CrazyGames上でだけ読み込む)
- `src/net/protocol.ts` オンラインの通信の形
- `server/` Cloudflare Workers + Durable Objects。`room-core.ts` が試合進行(テストあり)、`worker.ts` が待合室(Lobby)と試合部屋(Room)

## 開発
```
npm install
npm test            # ルールとサーバーのテスト
npm run build       # dist/index.html (1ファイル)
cd server && npx wrangler dev --var LOBBY_WAIT_MS:4000   # http://localhost:8787 でオンラインまで動く
```

## 公開(Cloudflare)
```
npm run build
cd server && npx wrangler login && npx wrangler deploy
```
画面とオンラインサーバーが同じ URL(`https://reversi-battle-royale.<アカウント>.workers.dev`)で公開される。

## CrazyGames 用
オンラインサーバーの URL を埋め込んでビルドする。
```
VITE_SERVER=wss://reversi-battle-royale.<アカウント>.workers.dev npm run build
```
`dist/index.html` を提出する。

## その他
- `prototype/index.html` ルール試作版(単一HTML、参考用)
- 1人用版の公開ファイルは `npm run build` で作る `dist/index.html`(リポジトリには入れない)
