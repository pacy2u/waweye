# Widżety wawEye na iPhone'a: historia i przekazanie

Stan na 18 grudnia 2026, 17:45 (czas warszawski); pierwsza wersja notatki 16:05. Notatka dla sesji Claude Code nad repozytorium `pacy2u/waweye`.
Powstała w czacie Claude (aplikacja mobilna), w którym zbudowano dwa widżety ekranu głównego i ekranu blokady oraz API `/api/przystanki`.

## W skrócie

| Widżet | Co pokazuje | Źródło danych | Artefakt w Claude | Kod w repo |
| --- | --- | --- | --- | --- |
| **wawEye status** | Ile z 6 części aplikacji odpowiada, czasy odpowiedzi, części niedziałające | GET na `waweye.vercel.app` (6 adresów) | https://claude.ai/artifact/BsgzHt2uHmmyZf9ZfJ12dP | `widgety/status/` (wersja 1797613825-11ae) |
| **Odjazdy wawEye** | Najbliższe przystanki i odjazdy z wybranego, w stylu lotniskowej tablicy odlotów | `/api/przystanki` (nowe, PR #137) i `/api/odjazdy` | https://claude.ai/artifact/UJhAfki4egRsLvioBSo9Nm | `widgety/odjazdy/` (wersja 1797613824-9d28) |

Linki do artefaktów działają tylko dla właściciela (Andrzej). Kod w `widgety/` to kopia wersji z artefaktów z chwili przekazania;
źródłem prawdy dla telefonu jest artefakt, nie repozytorium. Katalog `widgety/` jest wyłączony z ESLint i z wdrożenia na Vercel.

## Jak działają widżety Claude (to, czego nauczyła ta sesja)

- Widżet to artefakt typu „iPhone widget” w Claude: pliki `widget.js`, `widget.json`, `preview.json`. Działa w aplikacji Claude na iOS 26.4+.
  Kod uruchamia JavaScriptCore na telefonie (ES2022, bez DOM i Node); `render()` zwraca drzewo węzłów (VStack, List, Text…), które rysuje SwiftUI/WidgetKit.
- Budowa i zmiany idą przez umiejętność **iphone-widget-builder** w czacie Claude (jej `check.mjs` sprawdza układ, robi zrzuty i `preview.json`).
  [Przypuszczenie] Sesja Claude Code nie ma tej umiejętności ani narzędzi do artefaktów, więc zmiany w widżetach najlepiej zlecać w czacie Claude,
  a tu w Code zmieniać API, z którego widżety korzystają.
- Ograniczenia, które wpłynęły na projekt:
  - jedno `fetch()` może zwrócić najwyżej **512 KB**, cały przebieg `load()` ma **20 s**;
  - przy instalacji iPhone wysyła każdy GET widżetu; **odpowiedź 4xx (poza 429) albo powyżej 512 KB = iPhone odrzuca cały widżet**;
  - położenie z `location.current()` jest zaokrąglane do ~1 km, dopóki użytkownik nie włączy „Dokładnego położenia”;
  - widżet odświeża się co `refreshMinutes` (tu 15–30 min), ale to iOS decyduje kiedy; odliczanie (`Text` z `style: "timer"`) liczy sam iOS.

## Historia

### 1. „wawEye status” (ok. 13:30–13:40)

- Prośba: widżet jak przykładowy „Sprint status” (śliwkowy, wykres-zbocze, lista ryzyk), pokazujący stan wawEye na Vercelu.
- Konektor Vercel nie był podłączony; Andrzej wybrał wersję **bez konektora**. Adres i części aplikacji wzięte z artefaktów „Komunikat prasowy wawEye”
  i „Stan systemu wawEye” (dashboard ze zbiorem `komponenty`).
- Widżet odpytuje równolegle: `/`, `/api/vehicles`, `/api/parking`, `/api/incidents`, `/api/wydarzenia`, `/api/trasa?meta=1`.
  Limit 8 s na adres (od 17:00: 15 s, żeby pokazać prawdziwy czas); powyżej 5 s = „Slow”, błąd HTTP lub brak odpowiedzi = „Down”, lista pusta = „No data”.
- Pominięte (w migawce z 16.12 odpowiadały ~20 s): `/api/sport`, `/api/toalety`, `/api/odjazdy`, `/api/fleet`.
  **Ryzyko:** `/api/vehicles` odpowiadało wtedy ~21 s, więc w widżecie może często być „Slow”.
- Wygląd zachowany z przykładu: śliwkowe tło, różowe zbocze = mediana czasu odpowiedzi z ostatnich 24 kontroli, morelowy kolor dla problemów.
- Język widżetu: angielski (prośba była po angielsku).

### 2. „Odjazdy wawEye”, wersja 1 (ok. 15:28–15:42)

- Prośba (z zrzutami ekranu wawEye: panel przystanku Korsaka i „Najbliższe przystanki”): najbliższe przystanki i odjazdy w stylu tablicy odlotów z lotniska.
- Problem: `public/data/przystanki.json` ma 684 KB, a widżet pobierze najwyżej 512 KB. Obejście: w kod wbudowano 328 zespołów
  w promieniu 4 km od Korsaki i 3 km od Marszałkowskiej; poza tym obszarem widżet pokazywał Korsakę jako ulubiony.
- Odjazdy: `/api/odjazdy?zespol=…&slupek=…` dla do 4 słupków zespołu, scalone i posortowane; czas odjazdu liczony z `sec` (sekundy od północy w Warszawie).
- Wygląd był żółtym szyldem z czarnym tekstem. **Andrzej ocenił, że nie przypomina wzoru tablicy** (zdjęcie: grafitowa tablica, komórki split-flap, litery LED, żółty kafelek z samolotem).

### 3. API `/api/przystanki` (ok. 15:47–15:55), PR #137

- Prośba: API do najbliższych przystanków w całym mieście, żeby widżet nie potrzebował wbudowanej listy.
- Gałąź `funkcja/api-pobliskie-przystanki`, PR https://github.com/pacy2u/waweye/pull/137:
  - `lib/handler.js`: `nearStopsHandler` (korzysta z `index` i `nearest` z `public/przystanki.js`),
  - `api/przystanki.js`, trasa w `dev-server.js`,
  - `test/przystanki-api.test.js` (4 testy; cały `npm test` 182/182), dopisany do `npm test` i `test:coverage`.
- Kontrakt: `GET /api/przystanki?lat=52.2557&lon=21.0493[&limit=5][&maxM=1500]`
  → `{generated, at:{lat,lon}, stops:[{id, name, metres, lat, lon, lines, poles:[{n, lat, lon, metres, lines}]}]}`.
  `limit` 1–10, `maxM` 50–5000; punkt poza Warszawą (bbox 51.9–52.6 / 20.5–21.6) lub złe parametry → 400; zapis → 405.
  Punkt zaokrąglany do 4 miejsc (~10 m), `Cache-Control: s-maxage=86400, stale-while-revalidate=604800`. Słupki bez linii pominięte.
- Podgląd Vercela (`waweye-git-funkcja-api-pobliskie-przystanki-ampm10.vercel.app`) zwrócił poprawny JSON (Korsaka 84 m, słupki 02 i 01).
  CI: bramka, testy, testy-webkit, zmiany: success. Stan PR: `mergeable_state: clean`.
- **Scalenie zablokował auto mode Claude** (wdrożenie produkcji); czeka na Andrzeja.

### 4. „Odjazdy wawEye”, wersja 2 (ok. 15:56–16:00)

- Ten sam artefakt, nowa wersja: wygląd tablicy ze zdjęcia — grafitowy panel `#1F1F21`, czarne komórki `#050505`,
  litery LED `#F2DE45` (monospace, wielkie litery), żółty kafelek `#FFE135` z autobusem, rozstrzelone „O D J A Z D Y”,
  nagłówki kolumn Czas · Linia · Kierunek, w nagłówku odliczanie do najbliższego odjazdu („170 za 13:04”).
- Najbliższe przystanki z `/api/przystanki` (`limit=4`); poza Warszawą lub bez przystanku w 1,5 km — Korsaka (zespół 1033, słupki 01, 02).
- Duży rozmiar: kafelki 3 najbliższych przystanków (stuknięcie = wybór), średni: przycisk „następny przystanek”.
  Bardzo duży: dodatkowo „Najbliższy kurs linii”. iPad (extraWide): dwie kolumny. Ekran blokady: linia i godzina.
- Odjazdy są **z rozkładu, nie na żywo** (bez dopasowania pojazdów z `/api/vehicles`, bo za wolne dla widżetu).

### 5. „Odjazdy wawEye”, wersja LED (ok. 16:30–17:00)

- Prośba: graficznie odwzorować tablicę z pikselami jak na zdjęciu. Po mockupie: „nie widzę efektu macierzy LED o obniżonej rozdzielczości”.
- Wersja 3: własna czcionka 5×7 (`GLYPHS`: cyfry, A–Z, polskie litery), każde pole to węzeł `Dots` (kropki zapalone `#F2DE45`, zgaszone `#2E2C1C`),
  tytuł „ODJAZDY” żółtymi kropkami. Mały i średni: czas, linia i kierunek (14 znaków) w kropkach.

### 6. Poprawki po testach na telefonie (ok. 17:00–17:40)

- **Status:** `countOf` brał pierwszą tablicę odpowiedzi; `/api/vehicles` zaczyna się od pustego `errors`, więc widżet pokazywał „Vehicles: No data · 0 items”.
  Teraz liczy najdłuższą tablicę (na telefonie: 1926 pojazdów). Limit oczekiwania podniesiony z 8 do 15 s.
- **Status, obserwacja:** o 16:47 Vehicles, Parking i Road works nie odpowiedziały w 8 s, a strona mapy w 263 ms — [Prawdopodobne] realne spowolnienie endpointów
  zależnych od API miasta (cache/zimny start), nie błąd widżetu.
- **Odjazdy:** przy 24 odjazdach drzewo widżetu z 7 obrazkami osi czasu miało ponad 400 000 znaków (limit pamięci iPhone'a). Teraz `KEEP = 12`, oś czasu 4 wpisy.
- **Odjazdy, duży i bardzo duży — NIEROZWIĄZANE:** na ekranie głównym pokazują tylko szary szkielet (placeholder), choć w aplikacji Claude rysują się poprawnie.
  Wykluczone kolejno: limit 400 tys. znaków, liczba kropek (duże rozmiary mają już tekst zamiast kropek, ~300 kropek w tytule), ponowne pobieranie położenia
  przez klawisze przystanków (`pick`/`next` wołają teraz tylko `widget.board()`, bez `location.current`). Mały i średni działają.
  Elementy, które mają tylko duże rozmiary: odliczanie na żywo `Text({date, style: "timer"})`, trzy przyciski przystanków z `border`, przycisk odświeżania.
  Andrzej przerwał dalsze próby; zalecenie: używać średniego.

- **18:10 — linki:** ikona i tytuł „Odjazdy” oraz tytuł z licznikiem w „wawEye status” otwierają https://waweye.vercel.app/ (`Link(APP, …)`, cel min. 32 pt).
  Przewijana nazwa przystanku i mrugający dwukropek są niemożliwe w WidgetKit (brak ciągłej animacji); Andrzej zdecydował nic nie zmieniać.

## Otwarte sprawy

1. Duży i bardzo duży „Odjazdy wawEye” nie renderują się na ekranie głównym (szczegóły w punkcie 6 historii). Następna próba, jeśli w ogóle:
   jedna wersja bez odliczania na żywo i bez przycisków przystanków; jeśli nie pomoże — zgłosić jako błąd aplikacji Claude.
   (PR #137 z `/api/przystanki` scalony i wdrożony 18.12 ok. 16:16.)
2. [Prawdopodobne] Widżet statusu może często pokazywać „Vehicles: Slow” — warto przyspieszyć `/api/vehicles` (cache?) albo dodać lekki
   endpoint zdrowia (np. `/api/health` z wiekiem danych bez pobierania całej listy), który widżet mógłby odpytywać.
3. Odjazdy na żywo w widżecie wymagałyby endpointu, który po stronie serwera łączy rozkład słupka z pojazdami (`approaching` z `public/przystanki.js`)
   i zwraca gotową, krótką listę — widżet nie zdąży sam pobrać `/api/vehicles`.
4. `/api/odjazdy` w migawce z 16.12 odpowiadało do ~20 s dla 6 słupków naraz; widżet czeka 8 s na słupek. Jeśli na telefonie często brak odjazdów — przyjrzeć się czasom.
5. Niedziałający jeszcze w widżetach: linki z wierszy do wawEye (aplikacja nie ma adresów do konkretnego przystanku/odjazdu).

## Pliki tej zmiany

- `HANDOFF_WIDZETY.md` — ta notatka.
- `widgety/status/widget.js`, `widget.json` — kod widżetu „wawEye status”.
- `widgety/odjazdy/widget.js`, `widget.json` — kod widżetu „Odjazdy wawEye” (wersja LED z poprawkami z 17:34).
- `eslint.config.js` (ignoruje `widgety/**`), `.vercelignore` (pomija `widgety`).
