# Bronnen attenderingsmail (test)

De knop "Attenderingsmail" op de kaart en in de lijst maakt een **concept**-mail (.eml voor Outlook). De site verstuurt zelf niets.
De afzender "Leidingendesk Stedin (test)" <leidingendesk@example.nl> is **fictief**: een testplaceholder, geen echt Stedin-adres.
Alle inhoudelijke regels in de mailtekst komen uit de bronnen hieronder, geraadpleegd op 11 december 2026. Er zijn geen breedtes of afstanden verzonnen.

## Stedin

| Bron | URL | Gebruikt voor |
|---|---|---|
| Stedin, *Veiligheidsvoorschriften ondergrondse hoogspanningsverbindingen (25 kV en hoger)*, ZAK.DOC.ST.061.09.22, sept. 2022 | https://www.stedin.net/-/media/project/online/files/zakelijk/branches/veiligheidsvoorschriften-ondergrondse-hoogspanningsverbindingen.pdf | Gevaar van elektrocutie (§2). Vooraf altijd toestemming vragen, met tekeningen; reactie binnen 20 werkdagen; toestemming 1 jaar geldig; opnieuw aanvragen bij wijziging; toestemming en KLIC op de werkplek (§3). Belaste/belemmerde strook van 1 tot 10 m afhankelijk van spanning en configuratie (§3). Lijst met gevaarlijke activiteiten (§3). Vooroverleg volgens CROW 500 (§4). Bouwwerken in de strook alleen na toestemming; proefsleuven met de hand; aarding (§7). Rijplaten/draglineschotten (§7). Bereikbaarheid van bovengrondse objecten (§8). Parallelle kabels en leidingen: aanvullende eisen (§8). Beplanting en wortels (§8). Gronddekking niet wijzigen, ook niet tijdelijk; controlemetingen (§12). Grondwaterstand (§12). Evenementen ook met gemeentelijke vergunning alleen met toestemming van Stedin (§13). Damwanden en (hei)palen alleen als de ligging in kaart is gebracht en de KLIC-tekening aanwezig is (§13). Oliegevulde kabels: zonder overleg minimaal 2 m afstand (§14). Calamiteit: in het voertuig blijven, 25 m afstand, 0800 9009 (§16). |
| Netbeheer Nederland / Stedin, *Uniforme aanwijzingen werken nabij kabels en leidingen* | https://www.stedin.net/-/media/project/online/files/aansluiting/uniforme-aanwijzingen-werken-nabij-kl.pdf | Bij hoogspanning altijd vooraf (3 tot 5 werkdagen) contact opnemen met de KLIC-desk. Vrijschakelen: gemiddeld 10 werkdagen voorbereiding. Schade: 112 en daarna 0800-9009. |
| Stedin, *Klicinformatie – Gaat u graven?* | https://www.stedin.net/zakelijk/techniek/klicinformatie | KLIC-melding wettelijk verplicht bij machinaal graven. Voorbereiden met CROW 500, de landelijke richtlijnen en de WIBON-adviesbladen. Hoogspanning: 3 tot 5 werkdagen vooraf contact met de KLIC-desk. Doorlooptijden: minimaal 4 weken vrijschakelen, minimaal 26 weken aanpassing infrastructuur. Afwijkende ligging is mogelijk, dus proefsleuven graven. Eis voorzorgsmaatregel (EV). Schadenummers. Functioneel contact van de KLIC-desk (staat op die pagina en wordt in de mail alleen via de link genoemd). |
| Stedin, *Richtlijnen, WIBON en CROW 500* | https://www.stedin.net/zakelijk/techniek/richtlijnen-wibon-crow-500 (kort: https://www.stedin.net/richtlijnen) | Vroeg betrekken in de onderzoeks- en ontwerpfase; WIBON-adviesbladen; landelijke richtlijnen. |

## Landelijk

| Bron | URL | Gebruikt voor |
|---|---|---|
| Kadaster, *KLIC-melding* | https://www.kadaster.nl/zakelijk/producten/graafwerk/klic-melding | Graafmelding wettelijk verplicht bij (laten) graven met een machine. Uiterlijk 3 en op zijn vroegst 20 werkdagen vooraf. Informatie digitaal op de graaflocatie. Maximaal 500 × 500 m. |
| Kadaster, *Oriëntatieverzoek* | https://www.kadaster.nl/zakelijk/producten/graafwerk/orientatieverzoek | Voor de ontwerp- en voorbereidingsfase. Ook voor overheidsorganisaties met een publieke taak. Er mag niet op gegraven worden. Maximaal 2500 × 2500 m. |
| Wibon (BWBR0040728) | https://wetten.overheid.nl/BWBR0040728 | Wettelijke basis voor de graafmelding en het oriëntatieverzoek. |
| Kabel en Leiding Overleg, *De richtlijn CROW 500* | https://www.kabelenleidingoverleg.nl/de-richtlijn-crow-500/ | CROW 500 is de invulling van zorgvuldig grondroeren (Hoge Raad); verantwoordelijkheid van de hele keten, inclusief de opdrachtgever/initiatiefnemer. |
| CROW Kennisbank, *Grondroeren nabij kabels en leidingen* | https://kennisbank.crow.nl/public/gastgebruiker/KABELLEID/Schade_voorkomen_aan_kabels_en_leidingen/Grondroeren_nabij_kabels_en_leidingen/33358 | Risicogebied: 1,00 m links en rechts, en 0,50 m boven de gelokaliseerde kabel. Als er niet gelokaliseerd is, geldt het hele graafprofiel. |

## Bevoegd gezag en adressering

- **Bevoegd gezag** = de uitgever van de bekendmaking (SRU `dcterms:creator`, in de data het veld `uitgever`), met het type afgeleid uit de bron:
  - Gemeenteblad → college van B&W
  - Provinciaal blad → Gedeputeerde Staten
  - Waterschapsblad → dijkgraaf en hoogheemraden / dagelijks bestuur
  - Staatscourant → Rijk (Rijkswaterstaat / minister van IenW)
- **Contactadres**: config/bevoegd_gezag_contact.json, gegenereerd met `scripts/build_bevoegd_gezag.py` uit het Register van Overheidsorganisaties (https://organisaties.overheid.nl/archive/, CC-0). Alleen het algemene adres van de organisatie zelf wordt gebruikt, nooit dat van medewerkers. Is er niets gevonden, dan blijft het veld leeg en vult de gebruiker het zelf in.
- **Publicatietekst** (repository.overheid.nl, CORS open) wordt bij het openen van de mail opgehaald. Daaruit komen:
  - het zaaknummer of kenmerk (voor het onderwerp);
  - een e-mailadres dat in de bekendmaking zelf staat (bijv. het adres van de omgevingsdienst die namens de gemeente beslist), dat dan voorrang krijgt;
  - de trefwoorden voor de variabele alinea's.
