"""Independent, synthetic test grants. Never used by a publication command."""
from datetime import UTC, datetime, timedelta
import hashlib
import json

from app.services import funds


def approve(path, grants=None):
    data = path.read_bytes()
    if grants is None:
        grants = {x["code"]: dict(
            agreement="test-only", currency=x["currency"], series=x["series"],
            valid_until=str(datetime.now(UTC).date() + timedelta(days=5)),
            allowed_fields=sorted(funds.OBSERVATIONS),
        ) for x in json.loads(data)}
    grant_file = path.with_name(path.name + ".permissions.json")
    grant_file.write_text(json.dumps(dict(sha256=hashlib.sha256(data).hexdigest(), grants=grants)), encoding="utf8")
    return grant_file
