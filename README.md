# 家計簿 (local-first PWA)

収入・支出の記録、カテゴリ別集計、月次レポートを行う個人用家計簿。家計データは端末内 (IndexedDB) に保存する。共有を設定した場合だけ、自宅の LAN 内にある PC とも同期する。それ以外の外部へは送信しない。

## 機能
- 取引の登録・編集・削除 (論理削除)、カテゴリ管理 (追加・名称変更・並べ替え・非表示・未使用時のみ削除)
- 履歴: 月別一覧、メモ / カテゴリで絞り込み
- レポート: 月の収入・支出・収支、前月比、カテゴリ別支出 (金額・構成比)、直近 12 か月推移
- 定期取引: 毎月指定日に自動登録 (起動時に未生成分を作成)
- JSON バックアップ書き出し / 取り込み (ID 単位 last-write-wins マージ)、CSV 書き出し (UTF-8 BOM)
- 支払いの自動記録 (Android アプリ版): PayPay・三井住友カードの決済通知を読み取り、店名からカテゴリを推定して登録。直したカテゴリは店ごとに記憶
- 共有: 自宅の PC で動かす家計簿サーバーを介して、複数の端末で同じ家計簿を使う。入力者の表示、重複の候補の表示
- 口座: 銀行・カード・証券・電子マネーを登録し、明細 CSV を取り込む。通知や手入力で記録済みの取引と照合し、不足分だけを追加する。カード代金の引き落としや口座間の移動は振替とし、収支に含めない
- ホーム: 月の予算の残りと日割りの目安、7 日間の支出、カードごとの決済額と支払日、貯金の目標、最近の記録
- カード管理: 締め期間の決済額、次の支払日、決済額の目標、年会費の回収 (使った特典とポイントの見込み)、定期払い。三井住友カードの利用通知をカードに対応付けると自動で集計する
- よく使う入力: 直近 90 日に 2 回以上入力した内容を入力画面に表示
- オフライン動作 (Service Worker)、ホーム画面への追加

## 技術スタック
TypeScript (strict) / React / Vite / Dexie.js (IndexedDB) / vite-plugin-pwa (Workbox) / Vitest / Playwright

## 構成
```
src/domain/   純粋関数 (集計・日付・金額・バックアップ検証・CSV・定期取引・決済通知の解析・店名の照合)
src/db/       Dexie スキーマとリポジトリ
src/ui/       画面コンポーネント
src/sync/     家計簿サーバーとの同期
src/sw.ts     Service Worker (オフライン起動、同期通知の受信)
server/       家計簿サーバー (同期 API・端末の登録・証明書・通知・管理画面)
src/native.ts Android アプリ版との接続
android/      Android アプリ版 (Kotlin)。通知の読み取りと、同梱した画面の表示
tests/        Vitest (ドメイン・リポジトリ)
e2e/          Playwright (登録〜レポート、編集削除、オフライン、バックアップ、外部通信なし、2 台での共有)
```

## 開発
```sh
npm install
npm run dev          # 開発サーバー
npm test             # 単体テスト
npm run test:e2e     # E2E (初回は npx playwright install)
npm run build        # dist/ に出力。サブパス配信時は BASE_PATH=/kakeibo/ npm run build
```

## Android アプリ版
Web 版の画面を APK に同梱し、決済アプリの通知を読み取る機能を加えたもの。Web 版とはデータの保存場所が異なるため、移行には JSON の書き出しと取り込みを使う。

- **読み取る通知**: PayPay (`jp.ne.paypay.android.app`)、Vpass (`com.smbc_card.vpass`)、三井住友銀行 (`jp.co.smbc.direct`) だけ。ほかの通知は内容を読まずに捨てる
- **通信**: 通信できる相手は、登録した家計簿サーバー (`https://*.duckdns.org`) だけ。画面側の通信は WebView の設定と CSP で遮断し、同期は `HomeServer.kt` だけが行う。Google ドライブへの自動バックアップも無効
- **共有**: 自宅の Wi-Fi に接続している間、アプリの起動時に加えて 1 時間ごとに同期する
- **登録の流れ**: 通知は端末内の SQLite に保存し、アプリを開いたときに取引として登録する。金額を特定できない通知は「確認待ち」に入る
- **重複**: 別の経路で届いた支払いは、金額が同じ、日付の差が 3 日以内、店名が矛盾しない相手が 1 件だけのときにまとめる。画面から元に戻せる

```sh
npm run build:android                          # 画面を dist-android/ に出力
cd android && ./gradlew assembleRelease        # 未署名の APK。JDK 21 と Android SDK 36 が必要
```

CI は未署名の APK を成果物として保存し、エミュレーターで通知の読み取りから登録までを確認する。署名鍵はリポジトリにも CI にも置かない。上書き更新には毎回同じ鍵が必要。

### インストール
1. APK を端末で開き、提供元不明のアプリのインストールを許可する
2. アプリの「設定 > 支払いの自動記録」から、通知へのアクセスを許可する。「制限付き設定」と表示された場合は、アプリ情報の右上のメニューから「制限付き設定を許可」を選ぶ
3. PayPay と Vpass アプリで、利用通知をオンにする

## 配信
`main` への push で GitHub Actions (`.github/workflows/ci.yml`) が lint・単体テスト・E2E (WebKit / Chromium) を実行し、成功時に GitHub Pages へ配信する。リポジトリの Settings > Pages で Source を「GitHub Actions」にしておくこと。

## 家計簿サーバー
複数の端末で同じ家計簿を共有するための、自宅 PC 用サーバー。自宅の LAN 内だけで動作し、PWA の共有版 (`npm run build:home`) の配信・同期・同期通知・バックアップを行う。GitHub Pages 版には同期の機能を含めない。

```sh
npm run build:home && npm run build:server
npm run server       # 管理画面 http://127.0.0.1:8788/ で DuckDNS の名前とトークンを設定する
```

- Windows では `npm run build:sea` (Node.js 26 以降) で作る `kakeibo-server.exe` を実行すると、自動起動とファイアウォールを設定して管理画面を開く。`kakeibo-server.exe uninstall` で削除する (家計データは `%ProgramData%\Kakeibo` に残る)
- スマホは、管理画面に表示した QR を読み取って登録する。iPhone は「ホーム画面に追加」してから開く。Android はアプリ版で登録する
- 端末は、起動時・前面への復帰時・保存時と、表示中の 30 秒ごとに同期する。PC に届かない間の変更は端末に残し、次の同期で送る。同じ記録の競合は、更新日時が新しい方を採用する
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

共有を設定していない端末のデータは、端末ごとに独立している。定期的に JSON バックアップを取ること。
