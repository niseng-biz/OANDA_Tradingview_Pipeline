# 📈 TradingView-OANDA自動売買システム クイックスタートガイド

TradingViewのアラートでOANDAの自動売買を行い、結果をDiscordに通知するシステムの設定手順です。**初回の自動取引まで約20分**で完了します。

## ⚠️ **事前確認**

- **TradingView**: Essential以上の有料プラン（Webhook機能用）
- **OANDA証券**: APIアクセス可能な口座（デモ口座推奨）
- **初期テスト**: 必ずデモ環境で実施

---

## 🚀 **自動取引開始までの流れ**

```
事前準備 → GAS設定 → TradingView設定  → 自動取引開始
```

---

## Step 1: 事前準備

### 1.1 OANDA情報の取得

1. **デモアカウント開設**
    
    - [OANDA証券デモ口座](https://www.oanda.jp/trade/web/openAccount/mailAddressCheck?type=Demo)
2. **API情報取得**
    
    - ログイン → 口座管理 → APIアクセスの管理
    - **APIトークン**を生成・コピー
    - **アカウントID**をサブアカウント一覧からコピー

### 1.2 Discord準備

1. **チャンネル作成**
    
    - 通知用チャンネル（例：`#trading-bot`）を作成
2. **Webhook URL取得**
    
    - サーバー設定 → 連携サービス → ウェブフック → 新しいウェブフック
    - 作成したチャンネルを選択 → **Webhook URL**をコピー

---

## Step 2: GAS設定

### 2.1 プロジェクト作成

1. **新規プロジェクト**
    
    - Googleドライブ → 新規 → その他 → Google Apps Script
    - プロジェクト名：`OANDA Trading Bot`
2. **コード貼り付け**
    
    - 提供されたコードをすべて`コード.gs`に貼り付け
    - `Ctrl + S`で保存

### 2.2 環境変数設定

1. **設定値編集**
    
    ```javascript
    'OANDA_API_TOKEN': 'ここにAPIトークン貼り付け',
    'OANDA_ACCOUNT_ID': 'ここにアカウントID貼り付け', 
    'WEBHOOK_SECRET': '任意のパスワード（例：MyBot2024!）',
    'DISCORD_WEBHOOK_URL': 'ここにWebhook URL貼り付け'
    ```
    
2. **設定実行**
    
    - 関数選択：`setupEnvironment` → 実行
    - 承認画面：詳細 → 安全でないページに移動 → 許可
    - Discord確認：「システム設定」通知

### 2.3 システム初期化

1. **Webアプリ公開**
    
    - デプロイ → 新しいデプロイ → ⚙️ → ウェブアプリ
    - 実行ユーザー：自分 / アクセス：全員 → デプロイ
    - **ウェブアプリURL**をコピー・保存
2. **システム開始**
    
    - 関数選択：`initialize` → 実行
    - 自動実行される処理：
        - ✅ OANDA接続テスト
        - ✅ Discord通知テスト
        - ✅ SL/TP監視開始
        - ✅ Webhook URL取得
3. **動作確認**
    
    - Discordに以下の通知が届く：
        - 🚀 システム初期化開始
        - 🔍 システムチェック（✅全て正常）
        - ✅ 接続テスト成功
        - 📋 Webhook URL取得
        - 📊 監視開始
        - ✅ 初期化完了

---

## Step 3: TradingView設定

### 3.1 アラート作成

1. **基本設定**
    
    - チャート表示 → アラート作成
    - 条件：売買シグナル条件を設定
2. **Webhook設定**
    
    - 通知タブ → Webhook URL: ON
    - URL欄：Step 2.3の**ウェブアプリURL**を貼り付け

### 3.2 メッセージ設定

**買い注文の例**

```json
{
  "action": "buy",
  "symbol": "USDJPY", 
  "units": 10000,
  "stopLoss": 149.50,
  "takeProfit": 151.50,
  "secret": "MyBot2024!"
}
```

**重要**: `secret`の値をStep 2.2で設定した値と完全一致させる

**保存**: 「作成」をクリックしてアラート有効化

---

## ✅ **自動取引開始の確認**

### 最初の取引で確認すること

1. **TradingViewアラート発動時**
    
    - Discord通知：⚡ 取引処理開始
    - 数秒後：✅ 取引成功 or ❌ 取引失敗
2. **取引時間外のアラート**
    
    - Discord通知：🌙 取引時間外 + 理由
3. **SL/TP決済時**
    
    - Discord通知：🛑 ストップロス決済 or 🎯 テイクプロフィット決済

---

## 🔧 **基本的な管理コマンド**

### システム確認

```javascript
quickCheck()           // システム全体の状態確認
testMarketHours()      // 現在の取引時間状況確認
```

### テスト機能

```javascript
testConnection()       // OANDA接続テスト
testWebhook()         // Webhook機能テスト（模擬取引）
```

### 緊急時・管理

```javascript
stopMonitoring()      // SL/TP監視停止
restart()            // システム完全再起動
```

---

## ⏰ **自動取引時間**

### 通常通貨ペア（USD/JPY、EUR/USDなど）

- **米国夏時間**：月曜06:05〜土曜05:59（日本時間）
- **米国標準時間**：月曜07:05〜土曜06:59（日本時間）

### TRY関連通貨ペア（USD/TRY、EUR/TRYなど）

- **中央ヨーロッパ夏時間**：月〜金 22:00〜翌07:00（日本時間）
- **中央ヨーロッパ標準時間**：月〜金 23:00〜翌08:00（日本時間）
- 土日は完全クローズ

### システム動作

- **取引時間内**：アラート → 自動取引実行
- **取引時間外**：アラート → 自動キャンセル（Discord通知）

---

## 🚨 **よくある初期トラブル**

### 「取引が実行されない」

1. **秘密キー確認**: TradingViewの`secret`とGASの`WEBHOOK_SECRET`が一致しているか
2. **取引時間確認**: `testMarketHours()`で現在時刻を確認
3. **接続確認**: `testConnection()`でOANDA接続を確認

### 「Discord通知が来ない」

1. **Webhook URL確認**: 正しいURLが設定されているか
2. **通知テスト**: `quickCheck()`で通知機能確認

### 「doPost関数が実行されない」

1. **デプロイ確認**: 新しいデプロイが正しく作成されているか
2. **URL確認**: `/exec`で終わるURLを使用しているか
3. **権限確認**: アクセス権限が「全員」になっているか

---

## 🎯 **設定完了チェック**

- [ ] OANDA API情報取得完了
- [ ] Discord Webhook URL取得完了
- [ ] GASプロジェクト作成・コード貼り付け完了
- [ ] `setupEnvironment`実行完了（Discord「システム設定」通知確認）
- [ ] Webアプリ公開・URL取得完了
- [ ] `initialize`実行完了（Discord「初期化完了」通知確認）
- [ ] TradingViewアラート作成・Webhook設定完了
- [ ] JSONメッセージ設定完了（secretキー一致確認）
- [ ] 初回アラート発動・取引実行確認完了

**以上で自動取引システムが稼働開始します！**

デモ環境で十分テストしてから本番環境に移行することを強く推奨します。