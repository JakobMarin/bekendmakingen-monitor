"""Bouw config/bevoegd_gezag_contact.json uit het Register van Overheidsorganisaties (ROO).

Bron: https://organisaties.overheid.nl/archive/exportOO_<categorie>.xml (CC-0, dagelijks bijgewerkt).
Per uitgever (dt.creator uit de SRU-metadata, zoals 'Gouda', 'Zuid-Holland',
'Hoogheemraadschap van Delfland', 'Rijkswaterstaat') wordt het officiële algemene
e-mailadres van de organisatie zelf (niet van medewerkers of functies) opgenomen,
met de ROO-pagina als bron. Niet gevonden = leeg veld; er wordt nooit geraden.

Gebruik:  python scripts/build_bevoegd_gezag.py [map-met-exports]
Zonder map worden de exports gedownload.
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import sys
import xml.etree.ElementTree as ET

import requests

ROOT = pathlib.Path(__file__).resolve().parents[1]
P = "{https://organisaties.overheid.nl/static/schema/oo/export/2.6.13}"
CATS = ["gemeenten", "provincies", "waterschappen", "agentschappen", "ministeries"]
URL = "https://organisaties.overheid.nl/archive/exportOO_{}.xml"
UA = {"User-Agent": "bekendmakingen-monitor (github.com/JakobMarin/bekendmakingen-monitor)"}

# Type bevoegd gezag -> aanhef in de attenderingsmail
AANHEF = {
    "gemeente": "Geacht college van burgemeester en wethouders van {naam}",
    "provincie": "Geacht college van Gedeputeerde Staten van {naam}",
    "waterschap": "Geacht college van dijkgraaf en hoogheemraden van {naam}",
    "waterschap_dagelijks": "Geacht dagelijks bestuur van {naam}",
    "rijk": "Geachte heer/mevrouw",
}


def _laad(cat: str, map_: pathlib.Path | None) -> ET.Element:
    if map_:
        return ET.parse(map_ / f"exportOO_{cat}.xml").getroot()
    r = requests.get(URL.format(cat), headers=UA, timeout=300)
    r.raise_for_status()
    return ET.fromstring(r.content)


def _txt(el, pad):
    e = el.find(pad)
    return (e.text or "").strip() if e is not None and e.text else ""


def _org(el: ET.Element, cat: str) -> dict:
    """Alleen gegevens die direct op de organisatie staan (geen functies/medewerkers)."""
    c = el.find(f"{P}contact")
    mails, tel, web, form = [], "", "", ""
    if c is not None:
        for m in c.findall(f"{P}emailadressen/{P}emailadres"):
            mails.append({"email": _txt(m, f"{P}email"), "label": _txt(m, f"{P}label")})
        t = c.find(f"{P}telefoonnummers/{P}telefoonnummer")
        tel = _txt(t, f"{P}nummer") if t is not None else ""
        w = c.find(f"{P}internetadressen/{P}internetadres")
        web = _txt(w, f"{P}url") if w is not None else ""
        f = c.find(f"{P}contactformulieren/{P}contactformulier")
        form = _txt(f, f"{P}url") if f is not None else ""
    post = ""
    for a in el.findall(f"{P}adressen/{P}adres"):
        if _txt(a, f"{P}adresType") == "Postadres":
            pb = _txt(a, f"{P}postbus")
            straat = (_txt(a, f"{P}openbareRuimte") + " " + _txt(a, f"{P}huisnummer")).strip()
            post = ", ".join(x for x in [f"Postbus {pb}" if pb else straat,
                                          (_txt(a, f"{P}postcode") + " " + _txt(a, f"{P}woonplaats")).strip()] if x)
            break
    mails = [m for m in mails if "@" in m["email"] and " " not in m["email"]]  # soms staat er een URL
    algemeen = next((m["email"] for m in mails if m["label"].lower() == "algemeen"), "")
    if not algemeen and mails:
        algemeen = mails[0]["email"]
    sid = el.get(f"{P}systeemId")
    return {
        "naam": _txt(el, f"{P}naam"),
        "owms": (el.get(f"{P}resourceIdentifierOWMS") or "").rsplit("/", 1)[-1],
        "tooi": el.get(f"{P}resourceIdentifierTOOI") or "",
        "email": algemeen,
        "telefoon": tel,
        "website": web,
        "contactformulier": form,
        "postadres": post,
        "bron": f"https://organisaties.overheid.nl/{sid}/" if sid else "",
        "roo_categorie": cat,
    }


def main() -> None:
    map_ = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    scope = json.loads((ROOT / "config/scope.json").read_text())
    orgs: dict[str, list[dict]] = {}
    for cat in CATS:
        root = _laad(cat, map_)
        orgs[cat] = [_org(o, cat) for o in root.findall(f"{P}organisaties/{P}organisatie")]

    def zoek(cat, uitgever, prefix=""):
        for o in orgs[cat]:
            kandidaten = {uitgever, f"{prefix}{uitgever}",
                          uitgever.removeprefix("Waterschap ").removeprefix("Ministerie van ")}
            if o["owms"] == uitgever or o["naam"] in kandidaten:
                return o
        return None

    wens = [("gemeente", "gemeenten", n, "Gemeente ") for n in scope.get("gemeenten", [])]
    wens += [("provincie", "provincies", n, "Provincie ") for n in scope.get("provincies", [])]
    wens += [("waterschap", "waterschappen", n, "") for n in scope.get("waterschappen", [])]
    # Staatscourant: uitgevers die in de data voorkomen (Rijk)
    wens += [("rijk", "agentschappen", "Rijkswaterstaat", ""),
             ("rijk", "ministeries", "Ministerie van Infrastructuur en Waterstaat", "")]

    uit: dict[str, dict] = {}
    for typ, cat, naam, prefix in wens:
        o = zoek(cat, naam, prefix)
        kort = naam
        if typ == "gemeente":
            aanhef = AANHEF["gemeente"].format(naam=kort)
        elif typ == "provincie":
            aanhef = AANHEF["provincie"].format(naam=kort)
        elif typ == "waterschap":
            sleutel = "waterschap" if naam.lower().startswith("hoogheemraadschap") else "waterschap_dagelijks"
            kort_ws = naam.replace("Hoogheemraadschap van ", "").replace("Hoogheemraadschap ", "")
            aanhef = AANHEF[sleutel].format(naam=kort_ws if sleutel == "waterschap" else naam)
        else:
            aanhef = AANHEF["rijk"]
        uit[naam] = {
            "type": typ,
            "organisatie": naam if typ in ("waterschap", "rijk") else ((o or {}).get("naam") or f"{prefix}{naam}".strip()),
            "aanhef": aanhef,
            "email": (o or {}).get("email", ""),
            "telefoon": (o or {}).get("telefoon", ""),
            "website": (o or {}).get("website", ""),
            "contactformulier": (o or {}).get("contactformulier", ""),
            "postadres": (o or {}).get("postadres", ""),
            "bron": (o or {}).get("bron", ""),
        }
    doc = {
        "toelichting": ("Algemene contactgegevens van bevoegde gezagen, sleutel = uitgever (dt.creator). "
                        "Bron: Register van Overheidsorganisaties (organisaties.overheid.nl, CC-0), alleen het "
                        "algemene adres van de organisatie zelf. Leeg = niet gevonden: zelf invullen. "
                        "Gegenereerd met scripts/build_bevoegd_gezag.py."),
        "bron_export": "https://organisaties.overheid.nl/archive/",
        "gegenereerd": dt.date.today().isoformat(),
        "organisaties": uit,
    }
    (ROOT / "config/bevoegd_gezag_contact.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n")
    leeg = [k for k, v in uit.items() if not v["email"]]
    print(f"{len(uit)} organisaties, {len(uit) - len(leeg)} met e-mail; zonder: {leeg}")


if __name__ == "__main__":
    main()
