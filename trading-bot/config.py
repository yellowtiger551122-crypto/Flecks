"""設定の読み込み。値はすべて環境変数（または .env）から取得する。"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    """依存を増やさないための最小限の .env ローダー（既存の環境変数は上書きしない）。"""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    return float(raw) if raw not in (None, "") else default


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    return int(raw) if raw not in (None, "") else default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw in (None, ""):
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class RiskLimits:
    """AI が守らなければならない安全装置。注文はすべてここでチェックされる。"""

    # 取引してよい銘柄（空なら全銘柄可。ただし推奨しない）
    allowed_symbols: frozenset[str]
    # 1 注文あたりの最大金額（USD）
    max_order_notional: float
    # 1 銘柄のポジションが総資産に占める最大割合（0.2 = 20%）
    max_position_pct: float
    # 1 回の実行で出せる最大注文数
    max_orders_per_run: int
    # 市場が閉まっているときの注文を拒否するか
    require_market_open: bool


@dataclass(frozen=True)
class Settings:
    alpaca_api_key: str
    alpaca_secret_key: str
    model: str
    effort: str
    enable_web_search: bool
    dry_run: bool
    log_dir: Path
    limits: RiskLimits = field(repr=False)


def load_settings(dry_run_override: bool | None = None) -> Settings:
    _load_dotenv(Path(__file__).with_name(".env"))

    key = os.environ.get("ALPACA_API_KEY", "")
    secret = os.environ.get("ALPACA_SECRET_KEY", "")
    if not key or not secret:
        raise SystemExit(
            "ALPACA_API_KEY / ALPACA_SECRET_KEY が未設定です。"
            ".env.example をコピーして .env を作成してください。"
        )

    symbols = os.environ.get("ALLOWED_SYMBOLS", "AAPL,MSFT,NVDA,GOOGL,AMZN,SPY,QQQ")
    limits = RiskLimits(
        allowed_symbols=frozenset(s.strip().upper() for s in symbols.split(",") if s.strip()),
        max_order_notional=_env_float("MAX_ORDER_NOTIONAL", 1000.0),
        max_position_pct=_env_float("MAX_POSITION_PCT", 0.20),
        max_orders_per_run=_env_int("MAX_ORDERS_PER_RUN", 3),
        require_market_open=_env_bool("REQUIRE_MARKET_OPEN", True),
    )

    dry_run = _env_bool("DRY_RUN", False) if dry_run_override is None else dry_run_override

    return Settings(
        alpaca_api_key=key,
        alpaca_secret_key=secret,
        model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
        effort=os.environ.get("CLAUDE_EFFORT", "high"),
        enable_web_search=_env_bool("ENABLE_WEB_SEARCH", True),
        dry_run=dry_run,
        log_dir=Path(os.environ.get("LOG_DIR", Path(__file__).with_name("logs"))),
        limits=limits,
    )
