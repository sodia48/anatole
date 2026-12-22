"""Reviewed issuer disclosures. These are never financing or participant amounts."""

# Values are keyed to existing ledger events. No new transaction is created.
_VALUES = {
    "pmh-d1ffa633ac6fbfd942": (
        "2026-08-14", "enterprise", 9_000_000_000,
        "https://ca.boralex.com/en/press-releases/"
        "boralex-enters-definitive-agreement-be-acquired-brookfield-alongside-la-caisse",
    ),
    "pmh-c48e730f721567dabe": (
        "2026-03-23", "equity", 1_670_000_000,
        "https://www.guardiancapital.com/investmentsolutions/insights/"
        "guardian-capital-desjardins-take-private-transaction-completion/",
    ),
    "pmh-c476b8c5c8fccd465f": (
        "2019-12-11", "enterprise", 5_000_000_000,
        "https://westjet.mediaroom.com/news-releases?item=122668",
    ),
    "pmh-271a0c70317ccaa17b": (
        "2022-09-01", "stake80", 320_000_000,
        "https://www.essity.com/media/press-release/essity-acquires-knix-and-takes-global-lead-in-leakproof-apparel/3a93117df780f1be",
    ),
    "pmh-664cd0002f30e57378": (
        "2023-04-06", "equity", 1_800_000_000,
        "https://www.thomabravo.com/press-releases/magnet-forensics-inc.-enters-into-definitive-agreement-to-be-acquired-by-thoma-bravo",
    ),
    "pmh-d9327d69128cc20df0": (
        "2021-02-11", "agreed", 2_750_000_000,
        "https://ir.nasdaq.com/node/102751",
    ),
    "notice-2961c685d9be6e385dff": (
        "2024-11-15", "ev", 6_300_000_000,
        "https://www.adventinternational.com/news/nuvei-enters-into-agreement-to-be-taken-private-by-advent-international-alongside-existing-canadian-shareholders-philip-fayer-novacap-and-cdpq-at-a-price-of-us34-00-per-share/",
    ),
}
_USD = {"stake80", "agreed", "ev"}


def disclosed_value(event):
    item = _VALUES.get(event.get("id"))
    if (item and event.get("kind") == "acquisition" and event.get("status") == "closed"
            and event.get("date") == item[0]):
        return dict(basis=item[1], value=item[2], currency="USD" if item[1] in _USD else "CAD",
                    source=item[3], reviewed="2026-12-21")
    return None
