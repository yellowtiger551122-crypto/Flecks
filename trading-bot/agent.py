"""Claude に Alpaca のツールを渡し、売買判断から発注までを任せるエージェント。"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import anthropic
from anthropic import beta_tool
from anthropic.lib.tools import ToolError

from broker import Broker, OrderRejected
from config import Settings

# サーバー側フォールバックに対応しているモデル
_FALLBACK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5"}


SYSTEM_PROMPT = """\
あなたは米国株のペーパートレード（仮想資金）口座を運用するトレーディングアシスタントです。
与えられたツールで口座・保有株・株価を確認し、必要と判断した場合だけ注文を出してください。

運用方針:
- 目的は中長期で無理のないリスクでリターンを得ることです。毎回取引する必要はありません。
  根拠が弱いときは「何もしない」が正しい判断です。
- 注文前に必ず口座情報・保有ポジション・市場の開閉・対象銘柄の直近の値動きを確認してください。
- 1 銘柄への集中を避け、利益確定や損切りの判断も検討してください。
- 注文ツールにはシステム側の安全装置（許可銘柄、1 注文の上限額、1 銘柄の上限比率、
  1 回の注文数上限、空売り禁止）があります。拒否された場合は理由を読んで、
  上限を回避しようとせず、条件内で判断し直すか取引を見送ってください。
- 注文の reason には判断根拠を具体的に書いてください（後から人間が確認します）。

最後に、日本語で次の形式の短いレポートを書いてください:
1. 市場と口座の状況
2. 実行した注文（なければ「なし」）とその理由
3. 次回以降に注目する点
"""


def _dump(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, default=str)


def build_tools(broker: Broker, settings: Settings) -> list[Any]:
    allowed = sorted(settings.limits.allowed_symbols)

    @beta_tool
    def get_account() -> str:
        """口座の総資産・現金・買付余力を取得する。"""
        return _dump(broker.account_summary())

    @beta_tool
    def get_positions() -> str:
        """現在保有している株式ポジション（数量・取得単価・評価損益）を取得する。"""
        return _dump(broker.positions())

    @beta_tool
    def get_market_clock() -> str:
        """米国市場が現在開いているか、次の開場・閉場時刻を取得する。"""
        return _dump(broker.clock())

    @beta_tool
    def get_latest_price(symbol: str) -> str:
        """銘柄の最新約定価格（USD）を取得する。

        Args:
            symbol: ティッカーシンボル（例: AAPL）。
        """
        symbol = symbol.upper().strip()
        return _dump({"symbol": symbol, "price": broker.latest_price(symbol)})

    @beta_tool
    def get_price_history(symbol: str, days: int = 30) -> str:
        """銘柄の日足（始値・高値・安値・終値・出来高）を取得する。

        Args:
            symbol: ティッカーシンボル（例: AAPL）。
            days: 取得する営業日数（1〜365）。
        """
        symbol = symbol.upper().strip()
        return _dump({"symbol": symbol, "bars": broker.daily_bars(symbol, days)})

    @beta_tool
    def get_open_orders() -> str:
        """まだ約定していない注文の一覧を取得する。"""
        return _dump(broker.open_orders())

    @beta_tool
    def get_trading_rules() -> str:
        """このシステムの安全装置（取引ルール）を取得する。注文前に確認すること。"""
        lim = settings.limits
        return _dump(
            {
                "allowed_symbols": allowed or "制限なし",
                "max_order_notional_usd": lim.max_order_notional,
                "max_position_pct_of_equity": lim.max_position_pct,
                "max_orders_per_run": lim.max_orders_per_run,
                "orders_used_this_run": broker.guard.orders_this_run,
                "require_market_open": lim.require_market_open,
                "short_selling": "禁止",
                "order_type": "成行（当日有効）のみ",
            }
        )

    @beta_tool
    def place_market_order(symbol: str, side: str, qty: int, reason: str) -> str:
        """成行注文を出す（ペーパートレード口座）。安全装置に反する注文は拒否される。

        Args:
            symbol: ティッカーシンボル（例: AAPL）。
            side: "buy"（買い）または "sell"（売り）。
            qty: 株数（正の整数）。
            reason: この注文を出す具体的な判断根拠。
        """
        try:
            result = broker.place_market_order(symbol, side, qty, reason)
        except OrderRejected as e:
            raise ToolError(f"注文拒否: {e}") from e
        return _dump(result)

    tools: list[Any] = [
        get_account,
        get_positions,
        get_market_clock,
        get_latest_price,
        get_price_history,
        get_open_orders,
        get_trading_rules,
        place_market_order,
    ]
    if settings.enable_web_search:
        # ニュースや決算情報を調べるためのサーバー側 Web 検索
        tools.append({"type": "web_search_20260209", "name": "web_search", "max_uses": 5})
    return tools


def run_session(settings: Settings, instruction: str | None = None) -> str:
    """1 回分の「確認 → 判断 → (必要なら) 発注 → レポート」を実行し、レポートを返す。"""
    client = anthropic.Anthropic()
    broker = Broker(settings)

    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    user_msg = instruction or "口座と市場の状況を確認し、必要であれば売買してください。"
    user_msg = f"現在時刻: {now}\n{'（DRY RUN: 注文は送信されません）' if settings.dry_run else ''}\n\n{user_msg}"

    extra: dict[str, Any] = {}
    if settings.model in _FALLBACK_MODELS:
        # 安全分類器による拒否時に別モデルで自動的に再実行する
        extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}

    runner = client.beta.messages.tool_runner(
        model=settings.model,
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        tools=build_tools(broker, settings),
        messages=[{"role": "user", "content": user_msg}],
        output_config={"effort": settings.effort},
        max_iterations=30,
        **extra,
    )

    final = None
    for message in runner:
        final = message
        for block in message.content:
            if block.type == "tool_use":
                print(f"  → {block.name}({_dump(block.input)})")

    if final is None:
        return "（応答がありませんでした）"
    if final.stop_reason == "refusal":
        return "モデルが応答を拒否しました。指示内容を見直してください。"

    report = "\n".join(b.text for b in final.content if b.type == "text").strip()
    _save_report(settings, report)
    return report


def _save_report(settings: Settings, report: str) -> None:
    settings.log_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    (settings.log_dir / f"report-{stamp}.md").write_text(report + "\n", encoding="utf-8")
