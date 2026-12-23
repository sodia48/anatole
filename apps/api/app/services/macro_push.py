"""Optional payload-free RFC 8030 wake-ups. Never accept arbitrary HTTP targets."""
from __future__ import annotations

import base64
import logging
import re
import time
from http.client import HTTPSConnection

from app.core.config import settings

logger = logging.getLogger(__name__)
_ENDPOINT = re.compile(
    r"https://(?:fcm\.googleapis\.com/(?:fcm/send|wp)/|"
    r"updates\.push\.services\.mozilla\.com/wpush/v[12]/|"
    r"web\.push\.apple\.com/)[a-zA-Z0-9:_=-]{16,1800}"
)


def supported(endpoint: str) -> bool:
    return _ENDPOINT.fullmatch(endpoint) is not None


class MacroPush:
    public_key: str | None = None

    def __init__(self):
        key = settings.macro_vapid_private_key.get_secret_value()
        storage = settings.macro_push_storage_key.get_secret_value()
        self.subject = settings.macro_vapid_subject
        if not key or not storage or not re.fullmatch(r"mailto:[^@\s]+@[^@\s]+\.[^@\s]+", self.subject):
            return
        try:
            from cryptography.fernet import Fernet
            from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
            from py_vapid import Vapid

            self.signer = Vapid.from_string(key)
            self.cipher = Fernet(storage.encode("ascii"))
            public = self.signer.public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
            self.public_key = base64.urlsafe_b64encode(public).decode("ascii").rstrip("=")
        except Exception:
            logger.warning("macro_push_not_configured")

    def seal(self, endpoint: str) -> str:
        if not self.public_key or not supported(endpoint):
            raise ValueError("Web Push unavailable")
        return self.cipher.encrypt(endpoint.encode("ascii")).decode("ascii")

    def deliver(self, sealed: str) -> int:
        if not self.public_key:
            return 0
        try:
            endpoint = self.cipher.decrypt(sealed.encode("ascii")).decode("ascii")
            if not supported(endpoint):
                return 0
            host, path = endpoint.removeprefix("https://").split("/", 1)
            headers = self.signer.sign({"sub": self.subject, "aud": "https://" + host,
                                        "exp": int(time.time()) + 600})
            # No redirects, automatic retries, proxy discovery or full-URL request logging.
            # The service worker only displays a generic notice; content requires sign-in.
            conn = HTTPSConnection(host, timeout=5)
            try:
                conn.request("POST", "/" + path, body=b"", headers={**headers, "TTL": "3600"})
                return conn.getresponse().status
            finally:
                conn.close()
        except Exception:
            logger.warning("macro_push_delivery_error")
            return 0
