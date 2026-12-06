"""Ultima chiusura dei titoli arrivati da TradingView (in D1). Lanciato da bases.yml dopo il giro; mai bloccante."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from basewatch.prezzi_tv import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
