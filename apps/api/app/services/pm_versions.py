"""Check open-data versions with bounded streaming and no CSV materialization."""

import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from app.services.private_directory import manifest

HOSTS = {"open.canada.ca", "data.novascotia.ca", "www.donneesquebec.ca", "d4bf66bykfyaf.cloudfront.net"}


class _GovernmentFiles(HTTPRedirectHandler):
    BLOB = (
        "https://opencanada.blob.core.windows.net/opengovprod/resources/"
        "1d15a62f-5656-49ad-8c88-f40ce689d831/grants.csv"
    )

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if req.host == "open.canada.ca" and newurl.partition("?")[0] == self.BLOB:
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        return None


def versions():
    result = {}
    client = build_opener(_GovernmentFiles)
    for key, item in manifest()["sources"].items():
        url = item["url"]
        parts = urlsplit(url)
        tag = item.get("etag")
        if not tag or parts.scheme != "https" or parts.netloc not in HOSTS:
            result[key] = "unknown"
            continue
        headers = {"User-Agent": "Anatole-Open-Data/1.0", "Accept-Encoding": "identity", "If-None-Match": tag}
        time.sleep(0.35)
        try:
            # Never consume or log a redirect URL, response body or raw error.
            with client.open(Request(url, headers=headers), timeout=6) as response:
                new = response.headers.get("ETag")
                result[key] = "unchanged" if tag == new else "review" if new else "unknown"
        except HTTPError as exc:
            result[key] = "unchanged" if exc.code == 304 else "unavailable"
            exc.close()
        except (OSError, ValueError):
            result[key] = "unavailable"
    return result
