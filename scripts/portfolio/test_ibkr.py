import unittest
from ibkr_flex import download, normalize

CSV = """ClientAccountID,Symbol,Position,MarkPrice,CurrencyPrimary,CostBasisPrice,AssetClass,LevelOfDetail,Multiplier,Side,ReportDate
U999TEST,ABC,2.5,12.90,USD,9.20,STK,SUMMARY,1,LONG,20261218
U123TEST,ABC,3,12.90,USD,,STK,SUMMARY,1,LONG,20261218"""


class TestFlex(unittest.TestCase):
    def test_read(self):
        responses = iter(['<R><Status>Success</Status><ReferenceCode>42</ReferenceCode></R>',
                          '<R><ErrorCode>1019</ErrorCode></R>', CSV])
        events = []

        def fetch(action, token, q):
            events.append((action, q))
            return next(responses)

        result, day = normalize(download("TEST", "123", fetch, lambda _: None))
        self.assertNotIn("U999TEST", result)
        self.assertIn("Compte 2,ABC,3,12.90,USD,,STK", result)
        self.assertEqual(str(day), "2026-12-18")
        self.assertEqual(events, [("SendRequest", "123"), ("GetStatement", "42"), ("GetStatement", "42")])

    def test_reject(self):
        for value in ("SHORT", "LOT", "EUR", "OPT", "20261219", "=BAD()"):
            before = {"SHORT": "LONG", "LOT": "SUMMARY", "EUR": "USD", "OPT": "STK",
                      "20261219": "20261218", "=BAD()": "ABC"}[value]
            with self.assertRaises(ValueError):
                normalize(CSV.replace(before, value, 1))
        with self.assertRaises(ValueError):
            normalize(CSV.replace("U123TEST", "U999TEST"))

    def test_market_survives_transport(self):
        header, first, second = CSV.splitlines()
        mixed = "\n".join([header + ",ListingExchange", first + ",TSE",
                           second.replace("U123TEST", "U999TEST") + ",NYSE"])
        text, _ = normalize(mixed)
        self.assertIn(",CA", text)
        self.assertIn(",US", text)
        self.assertNotIn("U999TEST", text)
        with self.assertRaises(ValueError):
            normalize(mixed.replace("NYSE", "UNKNOWN"))

    def test_stable_aliases_and_listing_check(self):
        head, first, second = CSV.splitlines()
        first_pass, _ = normalize(CSV, lambda line: {2: "bleu", 3: "vert"}[line])
        subset, _ = normalize(head + "\n" + second, lambda _: "vert")
        assert "Flex-VERT,ABC,3," in first_pass and "Flex-VERT,ABC,3," in subset
        with self.assertRaises(ValueError):
            normalize(CSV, lambda _: "same")
        for market in ["NYSE", "TSXV"]:
            with self.assertRaises(ValueError):
                normalize(head + ",ListingExchange\n" + first.replace("ABC", "ABC.TO") + "," + market)
        venture, _ = normalize(head + ",ListingExchange\n" + first + ",TSXV")
        assert ",ABC.V," in venture

    def test_errors(self):
        with self.assertRaises(ValueError):
            download("TEST", "123", lambda *_: "<R><Status>Fail</Status></R>")
