"""Calcola gli esiti degli allert archiviati (5/20/60 sedute). Lanciato da bases.yml dopo il giro; mai bloccante."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from basewatch.esiti_allert import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
