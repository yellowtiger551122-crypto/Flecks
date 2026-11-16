"""AI 株取引ボットのエントリーポイント。

使い方:
  python main.py                 # 1 回だけ実行
  python main.py --dry-run       # 注文を送らずに判断だけ見る
  python main.py --loop 60       # 市場が開いている間、60 分ごとに実行
  python main.py -m "NVDA を中心に分析して"   # 追加の指示
"""

from __future__ import annotations

import argparse
import time

from agent import run_session
from broker import Broker
from config import load_settings


def main() -> None:
    p = argparse.ArgumentParser(description="Claude × Alpaca ペーパートレードボット")
    p.add_argument("--dry-run", action="store_true", help="注文を送信せずログだけ残す")
    p.add_argument("--loop", type=int, metavar="MIN", help="市場の開場中、指定分ごとに繰り返す")
    p.add_argument("-m", "--message", help="AI への追加指示")
    args = p.parse_args()

    settings = load_settings(dry_run_override=True if args.dry_run else None)
    print(f"モデル: {settings.model} / 口座: PAPER / DRY RUN: {settings.dry_run}")

    if not args.loop:
        print(run_session(settings, args.message))
        return

    clock_broker = Broker(settings)
    while True:
        clock = clock_broker.clock()
        if clock["is_open"]:
            print(f"\n===== {clock['now']} 実行 =====")
            try:
                print(run_session(settings, args.message))
            except Exception as e:  # ループは止めずに次回へ
                print(f"エラー: {e!r}")
        else:
            print(f"市場は閉場中です（次の開場: {clock['next_open']}）")
        time.sleep(args.loop * 60)


if __name__ == "__main__":
    main()
