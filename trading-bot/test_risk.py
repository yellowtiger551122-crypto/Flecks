"""安全装置（RiskGuard）のテスト。実行: python -m pytest test_risk.py  または  python test_risk.py"""

import unittest

from broker import OrderRejected, PortfolioSnapshot, RiskGuard
from config import RiskLimits


def make_guard(**kw) -> RiskGuard:
    base = dict(
        allowed_symbols=frozenset({"AAPL", "MSFT"}),
        max_order_notional=1000.0,
        max_position_pct=0.2,
        max_orders_per_run=2,
        require_market_open=True,
    )
    base.update(kw)
    return RiskGuard(RiskLimits(**base))


PORTFOLIO = PortfolioSnapshot(
    equity=10_000.0, cash=8_000.0, buying_power=8_000.0, positions={"AAPL": (5.0, 1_000.0)}
)


def order(guard, **kw):
    args = dict(symbol="MSFT", side="buy", qty=2, price=400.0, portfolio=PORTFOLIO, market_open=True)
    args.update(kw)
    guard.check(**args)


class RiskGuardTest(unittest.TestCase):
    def test_valid_order_passes(self):
        order(make_guard())

    def test_symbol_not_allowed(self):
        with self.assertRaises(OrderRejected):
            order(make_guard(), symbol="TSLA")

    def test_market_closed(self):
        with self.assertRaises(OrderRejected):
            order(make_guard(), market_open=False)
        order(make_guard(require_market_open=False), market_open=False)

    def test_notional_limit(self):
        with self.assertRaises(OrderRejected):
            order(make_guard(), qty=3)  # $1,200 > $1,000

    def test_position_concentration(self):
        # AAPL は既に $1,000。$1,200 追加すると $2,200 > 総資産の 20% ($2,000)
        with self.assertRaises(OrderRejected):
            order(make_guard(max_order_notional=5000), symbol="AAPL", qty=6, price=200.0)

    def test_no_short_selling(self):
        with self.assertRaises(OrderRejected):
            order(make_guard(), symbol="AAPL", side="sell", qty=6, price=200.0)
        order(make_guard(), symbol="AAPL", side="sell", qty=5, price=200.0)

    def test_orders_per_run(self):
        g = make_guard()
        for _ in range(2):
            order(g)
            g.record_order()
        with self.assertRaises(OrderRejected):
            order(g)

    def test_bad_qty_and_side(self):
        with self.assertRaises(OrderRejected):
            order(make_guard(), qty=0)
        with self.assertRaises(OrderRejected):
            order(make_guard(), side="short")


if __name__ == "__main__":
    unittest.main()
