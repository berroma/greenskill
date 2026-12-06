# Fichier de test : « expect: <règle> » = ce que scan.mjs doit trouver.
import re
import requests
import pandas as pd


def fetch_all(ids):
    out = []
    for i in ids:
        out.append(requests.get(f"https://api.example.test/item/{i}").json())  # expect: py-net-loop
    return out


def report(rows, cursor):
    text = ""
    for row in rows:
        text += f"{row}\n"  # expect: py-str-concat-loop
        cursor.execute("SELECT * FROM users WHERE id = %s", (row,))  # expect: py-db-loop, sql-select-star
        with open("log.txt", "a") as fh:  # expect: py-open-loop
            fh.write(row)
    return text


def grow(chunks):
    df = pd.DataFrame()
    for c in chunks:
        df = pd.concat([df, c])  # expect: py-pandas-loop
    for _, r in df.iterrows():  # expect: py-iterrows
        if re.match(r"^a", r["name"]):  # expect: py-regex-loop
            pass
    return df


def dedupe(items):
    seen = []
    for x in items:
        if x not in seen:  # expect: py-lookup-loop
            seen.append(x)
    return seen


# Faux positif à NE PAS signaler (hors boucle) :
data = requests.get("https://api.example.test/once")


# Faux positifs à NE PAS signaler, relevés sur un projet open source (testhunch) :
# une recherche dans un ensemble ou un dictionnaire est en temps constant, un bytearray grandit sur place,
# et « for x in re.findall(…) » n'appelle la regex qu'une fois.
def migrate(rows, pending, wanted: set[int]):
    done = {int(row[0]) for row in rows}
    found: dict[int, str] = {}
    applied = []
    for version in pending:
        if version in done:
            continue
        if version in found:
            continue
        if version in wanted:
            applied.append(version)
    return applied


def multipart(reports, marker):
    body = bytearray()
    for report in reports:
        body += b"Content-Type: application/xml" + marker
    longest = max((len(run) for run in re.findall(r"`+", str(reports))), default=0)
    return bytes(body), longest
