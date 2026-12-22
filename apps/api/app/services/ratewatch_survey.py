"""Read the published table 2.1, preserving monthly and quarterly horizons."""
from datetime import date
import html
import re

MONTHS = "January February March April May June July August September October November December".split()
INDEX = "https://www.bankofcanada.ca/publications/market-participants-survey/"


def links(index):
    return list(dict.fromkeys(re.findall(
        r'href="(https://www\.bankofcanada\.ca/\d{4}/\d{2}/market-participants-survey-[a-z]+-quarter-of-\d{4}/)"',
        index)))


def parse(body, url, today):
    issued = date.fromisoformat(re.search(r'name="publication_date" content="(\d{4}-\d\d-\d\d)"', body)[1])
    if issued > today:
        raise ValueError("not published")
    period = re.search(r"survey-(first|second|third|fourth)-quarter-of-(\d{4})/", url)
    q = ["first","second","third","fourth"].index(period[1])+1
    table = next(s for s in re.findall(r"<table\b.*?</table>",body,re.S)
                 if "forecast for the Bank of Canada" in s and "policy interest rate?" in s)
    header, raw = table.split("<tbody>")
    if not re.search("25th percentile.*Median.*75th percentile.*Number of responses",header,re.S):
        raise ValueError("columns")
    result, year = {}, None
    for row in re.findall(r"<tr\b.*?</tr>",raw,re.S):
        cells = [html.unescape(c).strip() for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>",row,re.S)]
        if not cells:
            continue
        key = cells[0]
        if re.fullmatch(r"\d{4}",key):
            year = key
            continue
        if not year or not (key in MONTHS or re.fullmatch(r"Q[1-4]",key)):
            raise ValueError("period")
        month = f"{MONTHS.index(key)+1:02}" if key in MONTHS else key
        low, median, high = map(float,cells[1:4])
        n = int(cells[4])
        if not -10 <= low <= median <= high <= 100 or n <= 0 or f"{year}-{month}" in result:
            raise ValueError("invalid quantiles")
        result[f"{year}-{month}"] = [low,median,high,n]
    if not result:
        raise ValueError("missing rates")
    return {"quarter":q, "year":period[2], "published":issued.isoformat(),"url":url,"values":result}
