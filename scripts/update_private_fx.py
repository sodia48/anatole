"""Update the offline Bank of Canada FX input."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from app.services.pm_fx import refresh

if __name__ == "__main__":
    print("Updated" if refresh() else "No change")
