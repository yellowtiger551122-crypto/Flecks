"""Alpaca（ペーパートレード専用）への薄いラッパーとリスクチェック。

AI からの注文は必ず RiskGuard.check() を通ってから送信される。
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from alpaca.data.enums import DataFeed
from alpaca.data.historical import StockHistoricalDataClient
from alpaca.data.requests import StockBarsRequest, StockLatestTradeRequest
from alpaca.data.timeframe import TimeFrame
from alpaca.trading.client import TradingClient
from alpaca.trading.enums import OrderSide, QueryOrderStatus, TimeInForce
from alpaca.trading.requests import GetOrdersRequest, MarketOrderRequest

from config import RiskLimits, Settings


class OrderRejected(Exception):
    """リスクチェックで注文が拒否されたことを表す。"""


@dataclass
class PortfolioSnapshot:
    equity: float
    cash: float
    buying_power: float
    # symbol -> (保有数量, 時価評価額)
    positions: dict[str, tuple[float, float]]


class RiskGuard:
    def __init__(self, limits: RiskLimits) -> None:
        self.limits = limits
        self.orders_this_run = 0

    def check(
        self,
        *,
        symbol: str,
        side: str,
        qty: float,
        price: float,
        portfolio: PortfolioSnapshot,
        market_open: bool,
    ) -> None:
        lim = self.limits
        if qty <= 0:
            raise OrderRejected("数量は正の数にしてください。")
        if lim.allowed_symbols and symbol not in lim.allowed_symbols:
            raise OrderRejected(
                f"{symbol} は取引許可リストにありません。許可銘柄: {sorted(lim.allowed_symbols)}"
            )
        if lim.require_market_open and not market_open:
            raise OrderRejected("市場が閉まっているため注文できません。")
        if self.orders_this_run >= lim.max_orders_per_run:
            raise OrderRejected(f"1 回の実行の注文上限（{lim.max_orders_per_run} 件）に達しました。")

        notional = qty * price
        if notional > lim.max_order_notional:
            raise OrderRejected(
                f"注文金額 ${notional:,.2f} が上限 ${lim.max_order_notional:,.2f} を超えています。"
                f"最大 {int(lim.max_order_notional // price)} 株までです。"
            )

        held_qty, held_value = portfolio.positions.get(symbol, (0.0, 0.0))
        if side == "buy":
            if notional > portfolio.buying_power:
                raise OrderRejected("買付余力が不足しています。")
            new_value = held_value + notional
            cap = portfolio.equity * lim.max_position_pct
            if new_value > cap:
                raise OrderRejected(
                    f"購入後の {symbol} の評価額 ${new_value:,.2f} が、"
                    f"1 銘柄上限（総資産の {lim.max_position_pct:.0%} = ${cap:,.2f}）を超えます。"
                )
        elif side == "sell":
            # 空売りは禁止（保有数量までしか売れない）
            if qty > held_qty:
                raise OrderRejected(f"{symbol} の保有数量 {held_qty} を超えて売ることはできません（空売り禁止）。")
        else:
            raise OrderRejected("side は 'buy' か 'sell' を指定してください。")

    def record_order(self) -> None:
        self.orders_this_run += 1


class Broker:
    def __init__(self, settings: Settings) -> None:
        # paper=True を固定。本番口座には絶対に接続しない。
        self.trading = TradingClient(settings.alpaca_api_key, settings.alpaca_secret_key, paper=True)
        self.data = StockHistoricalDataClient(settings.alpaca_api_key, settings.alpaca_secret_key)
        self.guard = RiskGuard(settings.limits)
        self.dry_run = settings.dry_run
        settings.log_dir.mkdir(parents=True, exist_ok=True)
        self.trade_log = settings.log_dir / "trades.jsonl"

    # ---------- 参照系 ----------

    def snapshot(self) -> PortfolioSnapshot:
        acct = self.trading.get_account()
        positions = {
            p.symbol: (float(p.qty), float(p.market_value or 0))
            for p in self.trading.get_all_positions()
        }
        return PortfolioSnapshot(
            equity=float(acct.equity),
            cash=float(acct.cash),
            buying_power=float(acct.buying_power),
            positions=positions,
        )

    def account_summary(self) -> dict[str, Any]:
        acct = self.trading.get_account()
        return {
            "equity": float(acct.equity),
            "cash": float(acct.cash),
            "buying_power": float(acct.buying_power),
            "last_equity": float(acct.last_equity),
            "currency": acct.currency,
        }

    def positions(self) -> list[dict[str, Any]]:
        return [
            {
                "symbol": p.symbol,
                "qty": float(p.qty),
                "avg_entry_price": float(p.avg_entry_price),
                "current_price": float(p.current_price or 0),
                "market_value": float(p.market_value or 0),
                "unrealized_pl": float(p.unrealized_pl or 0),
                "unrealized_plpc": float(p.unrealized_plpc or 0),
            }
            for p in self.trading.get_all_positions()
        ]

    def clock(self) -> dict[str, Any]:
        c = self.trading.get_clock()
        return {
            "is_open": c.is_open,
            "now": c.timestamp.isoformat(),
            "next_open": c.next_open.isoformat(),
            "next_close": c.next_close.isoformat(),
        }

    def latest_price(self, symbol: str) -> float:
        req = StockLatestTradeRequest(symbol_or_symbols=symbol, feed=DataFeed.IEX)
        trade = self.data.get_stock_latest_trade(req)[symbol]
        return float(trade.price)

    def daily_bars(self, symbol: str, days: int) -> list[dict[str, Any]]:
        days = max(1, min(days, 365))
        start = datetime.now(timezone.utc) - timedelta(days=int(days * 1.6) + 5)
        req = StockBarsRequest(
            symbol_or_symbols=symbol, timeframe=TimeFrame.Day, start=start, feed=DataFeed.IEX
        )
        bars = self.data.get_stock_bars(req).data.get(symbol, [])
        return [
            {
                "date": b.timestamp.date().isoformat(),
                "open": b.open,
                "high": b.high,
                "low": b.low,
                "close": b.close,
                "volume": b.volume,
            }
            for b in bars[-days:]
        ]

    def open_orders(self) -> list[dict[str, Any]]:
        orders = self.trading.get_orders(GetOrdersRequest(status=QueryOrderStatus.OPEN))
        return [
            {
                "id": str(o.id),
                "symbol": o.symbol,
                "side": o.side.value,
                "qty": float(o.qty or 0),
                "status": o.status.value,
                "submitted_at": o.submitted_at.isoformat() if o.submitted_at else None,
            }
            for o in orders
        ]

    # ---------- 発注 ----------

    def place_market_order(self, symbol: str, side: str, qty: float, reason: str) -> dict[str, Any]:
        symbol = symbol.upper().strip()
        side = side.lower().strip()
        price = self.latest_price(symbol)
        market_open = self.trading.get_clock().is_open
        self.guard.check(
            symbol=symbol,
            side=side,
            qty=qty,
            price=price,
            portfolio=self.snapshot(),
            market_open=market_open,
        )

        entry: dict[str, Any] = {
            "time": datetime.now(timezone.utc).isoformat(),
            "symbol": symbol,
            "side": side,
            "qty": qty,
            "ref_price": price,
            "reason": reason,
            "dry_run": self.dry_run,
        }

        if self.dry_run:
            entry["status"] = "dry_run_not_sent"
        else:
            order = self.trading.submit_order(
                MarketOrderRequest(
                    symbol=symbol,
                    qty=qty,
                    side=OrderSide.BUY if side == "buy" else OrderSide.SELL,
                    time_in_force=TimeInForce.DAY,
                    client_order_id=f"ai-{uuid.uuid4().hex[:16]}",
                )
            )
            entry["status"] = order.status.value
            entry["order_id"] = str(order.id)

        self.guard.record_order()
        self._log(entry)
        return entry

    def _log(self, entry: dict[str, Any]) -> None:
        with Path(self.trade_log).open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
