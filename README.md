# 家計簿 (local-first PWA)

収入・支出の記録、カテゴリ別集計、月次レポートを行う個人用家計簿。家計データは端末のブラウザ内 (IndexedDB) にのみ保存し、外部へ送信しない。

## 機能
- 取引の登録・編集・削除 (論理削除)、カテゴリ管理 (追加・名称変更・並べ替え・非表示・未使用時のみ削除)
- 履歴: 月別一覧、メモ / カテゴリで絞り込み
- レポート: 月の収入・支出・収支、前月比、カテゴリ別支出 (金額・構成比)、直近 12 か月推移
- 定期取引: 毎月指定日に自動登録 (起動時に未生成分を作成)
- JSON バックアップ書き出し / 取り込み (ID 単位 last-write-wins マージ)、CSV 書き出し (UTF-8 BOM)
- オフライン動作 (Service Worker)、ホーム画面への追加

## 技術スタック
TypeScript (strict) / React / Vite / Dexie.js (IndexedDB) / vite-plugin-pwa (Workbox) / Vitest / Playwright

## 構成
```
src/domain/   純粋関数 (集計・日付・金額・バックアップ検証・CSV・定期取引)
src/db/       Dexie スキーマとリポジトリ
src/ui/       画面コンポーネント
server/       家計簿サーバー (同期 API・端末の登録・証明書・通知・管理画面)
tests/        Vitest (ドメイン・リポジトリ)
e2e/          Playwright (登録〜レポート、編集削除、オフライン、バックアップ、外部通信なし)
```

## 開発
```sh
npm install
npm run dev          # 開発サーバー
npm test             # 単体テスト
npm run test:e2e     # E2E (初回は npx playwright install)
npm run build        # dist/ に出力。サブパス配信時は BASE_PATH=/kakeibo/ npm run build
```

## 配信
`main` への push で GitHub Actions (`.github/workflows/ci.yml`) が lint・単体テスト・E2E (WebKit / Chromium) を実行し、成功時に GitHub Pages へ配信する。リポジトリの Settings > Pages で Source を「GitHub Actions」にしておくこと。

## 家計簿サーバー (開発中)
複数の端末で同じ家計簿を共有するための、自宅 PC 用サーバー。自宅の LAN 内だけで動作し、PWA の配信・同期・同期通知・バックアップを行う。端末側の同期はまだ実装していない。

```sh
npm run build && npm run build:server
npm run server       # 管理画面 http://127.0.0.1:8788/ で DuckDNS の名前とトークンを設定する
```

- Windows では `npm run build:sea` (Node.js 26 以降) で作る `kakeibo-server.exe` を実行すると、自動起動とファイアウォールを設定して管理画面を開く。`kakeibo-server.exe uninstall` で削除する (家計データは `%ProgramData%\Kakeibo` に残る)
- `data/` に設定・証明書・SQLite・日次バックアップ (30 世代) を保存する。場所は `KAKEIBO_DATA_DIR` で変更できる
- PC の LAN 内アドレスを DuckDNS に登録し、Let's Encrypt の証明書を DNS-01 で取得・更新する。ポート開放は不要
- 同期通知は本文が空の Web Push で、家計データを含まない
- 復元: サーバーを止めて `node dist-server/server.mjs restore data/backups/<ファイル>`

## プライバシー
- CSP で通信先を自オリジンに限定 (`connect-src 'self'`)。外部フォント・CDN・解析タグなし
- E2E で外部ホストへのリクエストが 0 件であることを検証

## 端末間の移行
設定 > JSON 書き出し → 別端末で 設定 > JSON 取り込み。同じ ID のレコードは更新日時が新しい方を採用する。

## ホーム画面への追加
- iPhone / iPad (Safari): Safari で開いた後「ホーム画面に追加」して使うこと。ホーム画面の Web アプリは Safari の 7 日間ストレージ削除の対象外。
- Android (Chrome): メニュー (︙) から「ホーム画面に追加」または「アプリをインストール」を選ぶ。

データは端末ごとに独立している。定期的に JSON バックアップを取ること。
