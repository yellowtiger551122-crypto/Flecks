# AI 株取引ボット（Claude × Alpaca ペーパートレード）

Claude が Alpaca API を「道具（ツール）」として使い、口座状況・株価・ニュースを自分で調べて、
必要なときだけ米国株を売買するボットです。**ペーパートレード（仮想資金）専用**で、
本番口座には接続しない作りになっています（`broker.py` で `paper=True` を固定）。

## 仕組み

```
main.py ──► agent.py (Claude / tool runner)
                │  Claude が必要なツールを自分で選んで呼ぶ
                ▼
            broker.py ──► RiskGuard（安全装置）──► Alpaca Paper API
```

Claude が使えるツール:

| ツール | 内容 |
| --- | --- |
| `get_account` | 総資産・現金・買付余力 |
| `get_positions` | 保有株と評価損益 |
| `get_market_clock` | 市場の開閉状況 |
| `get_latest_price` | 最新株価 |
| `get_price_history` | 日足チャートデータ |
| `get_open_orders` | 未約定注文 |
| `get_trading_rules` | 安全装置の内容 |
| `place_market_order` | 成行注文（安全装置チェック後に発注） |
| `web_search` | ニュース・決算などの Web 検索（オフにできます） |

## 安全装置

AI がどう判断しても、次のルールに反する注文はプログラム側で拒否されます（`.env` で変更可）。

- 取引許可銘柄のみ（既定: AAPL, MSFT, NVDA, GOOGL, AMZN, SPY, QQQ）
- 1 注文あたり最大 $1,000
- 1 銘柄は総資産の 20% まで
- 1 回の実行で最大 3 注文
- 市場が閉まっているときは注文しない
- 空売り禁止（保有数量までしか売れない）

注文はすべて `logs/trades.jsonl` に判断理由つきで記録され、毎回のレポートは `logs/report-*.md` に保存されます。

## セットアップ

1. **Alpaca のペーパー口座を作る** — https://alpaca.markets でサインアップ（無料）→
   ダッシュボードで「Paper Trading」に切り替え → API Keys で Key と Secret を発行。
2. **Claude の API キーを取得** — https://platform.claude.com で API キーを発行（従量課金）。
3. インストールと設定:

   ```bash
   cd trading-bot
   python -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   cp .env.example .env   # .env にキーを書き込む
   ```

## 実行

```bash
python main.py --dry-run          # まずは注文を送らずに AI の判断だけ確認
python main.py                    # 1 回実行（ペーパー口座に実際に発注）
python main.py --loop 60          # 市場が開いている間、60 分ごとに実行
python main.py -m "半導体株を中心に検討して"   # 追加の指示
```

テスト（安全装置の動作確認）:

```bash
python test_risk.py
```

## 注意

- 米国市場の取引時間は日本時間で 23:30〜翌 6:00（夏時間は 22:30〜翌 5:00）です。
- 株価データは Alpaca 無料プランの IEX フィードを使っています。
- Claude API は実行ごとに料金がかかります。`CLAUDE_EFFORT` を `medium` や `low` に、
  `ENABLE_WEB_SEARCH=false` にすると費用を抑えられます。
- AI の判断は利益を保証しません。本番資金での運用は、ペーパートレードで十分に検証してから
  ご自身の責任で行ってください（このコードは本番口座に対応していません）。
