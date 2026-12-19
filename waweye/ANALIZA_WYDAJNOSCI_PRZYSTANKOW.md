# wawEye: analiza czasu odpowiedzi przystanków i odjazdów

Stan na 2026-12-19, ok. 14:00 czasu warszawskiego (analiza w nocy, pomiar „przed” o 12:06–12:15, wdrożenie P1–P4 w PR #140 o 13:37, pomiar „po” o 13:49). Autor: Claude. API miasta nadal niedostępne z sesji.
Znaczniki pewności: [Pewne] sprawdzone w kodzie, danych albo logach, [Prawdopodobne] silne przesłanki, [Zgaduję] luka w danych.

## 1. Odpowiedź w skrócie

**Tak, da się dużo szybciej, ale największy zysk nie leży w kodzie aplikacji, tylko w tym, jak czekamy na API miasta.**

- **Główny winowajca to stałe ok. 20 s czekania**, a nie zwykła powolność. Monitoring produkcji (70 zgłoszeń, X–XII 2026) pokazuje dwa tryby i nic pomiędzy: odpowiedź w 0,05–1 s (mediana 0,36–0,65 s) albo w 19,9–23,7 s [Pewne]. Tak wąski przedział to limit czasu: Cloudflare przed serwerem miasta po ok. 20 s zwraca 522, a nasze ponowienie w `lib/warsaw.js` od razu się udaje [Prawdopodobne]. Migawka z widżetu (16.12) dała ok. 20 s dla `/api/odjazdy` [Pewne, `HANDOFF_WIDZETY.md`].
- **Odjazdy są na to szczególnie narażone**, bo otwarcie jednego słupka to 1 + N zapytań do miasta (mediana: 2 linie na słupek, czyli 3 zapytania, 90. percentyl: 6 linii) [Pewne]. Każde z nich może utknąć.
- **Potwierdzone na produkcji (2026-12-19, 12:06–12:15, 45 losowych słupków):** 40 zimnych otwarć odjazdów trwało 0,27–0,55 s (mediana 0,31 s), a **5 z 45 (11%) trwało 19,7–39 s**. Jedno trafiło na dwa zawieszenia z rzędu. Powtórka z cache CDN: mediana 0,045 s [Pewne]. Co dziewiąte otwarcie odjazdów nowego słupka każe więc użytkownikowi czekać co najmniej 20 s.
- **Najbliższe przystanki czekają głównie na GPS.** Aplikacja prosi o świeży odczyt wysokiej dokładności z limitem 20 s, a plik przystanków (685 KB, 104 KB po brotli) zaczyna się pobierać dopiero po dotknięciu „Najbliższe przystanki”. Samo liczenie najbliższych trwa poniżej 1 ms, a parsowanie pliku ok. 30 ms na komputerze [Pewne, zmierzone].

**Wynik po wdrożeniu (PR #140, produkcja od 2026-12-19 13:37):** zawieszenia odjazdów zniknęły z próbki. Szczegóły w §7a, surowe dane w §9.

| Odjazdy, pierwsze otwarcie słupka (45 losowych słupków) | Przed (12:06–12:15) | Po (13:49) |
|---|---|---|
| Otwarcia trwające ≥ 15 s | **5 z 45** (19,7–39 s) | **0 z 45** |
| Najwolniejsze otwarcie | 39 s | 1,8 s |
| Mediana | 0,31 s | 0,24 s |
| Ponowne otwarcie (cache CDN) | 0,045 s | 0,042 s |

Szacunki sprzed wdrożenia, dla porównania:

| Sytuacja | Dziś | Po P1–P4 |
|---|---|---|
| Odjazdy, zimny cache, API miasta zdrowe | mediana 0,31 s, maks. 0,55 s [Pewne, pomiar] | ok. 0,2–0,3 s, bo jeden etap mniej [Prawdopodobne]. Mały zysk |
| Odjazdy, zimny cache, zapytanie utyka (11% otwarć) | 19,7–39 s [Pewne, pomiar] | ok. 1,8–2 s (zapytanie zapasowe po 1,5 s) [Prawdopodobne] |
| Odjazdy słupka, który ktoś niedawno otwierał | 0,04–0,05 s, ale cache tylko 30 min | to samo, cache do 03:00 następnego dnia, więc trafień dużo więcej [Prawdopodobne] |
| Najbliższe przystanki, telefon z Wi‑Fi albo niedawną pozycją | czeka na świeży GPS, często 3–15 s [Zgaduję: typowe wartości dla przeglądarek] | przybliżony odczyt zwykle poniżej 1 s, plik już pobrany [Prawdopodobne] |

## 2. Jak dziś płyną dane

### 2.1. „Najbliższe przystanki” (menu Przystanki)

1. Dotknięcie przycisku: `currentPosition()` (`public/app.js`) wywołuje `getCurrentPosition` z `enableHighAccuracy: true, maximumAge: 10000, timeout: 20000`. Jeśli niebieska kropka już jest, pozycja jest natychmiast.
2. Równolegle `loadStops()` pobiera `/data/przystanki.json`. Plik nie jest pobierany wcześniej, chyba że mapa jest na zoomie ≥ 15 albo są ulubione.
3. `wawPrzystanki.nearest()` przegląda 2932 zespoły, poniżej 1 ms [Pewne].

Na krytycznej ścieżce jest więc zawsze GPS, a przy pierwszym otwarciu także plik.

### 2.2. „Odjazdy” słupka

```
przeglądarka → Vercel CDN (cache 30 min na słupek)
  → funkcja /api/odjazdy (fra1)
     → Worker → API miasta: linie słupka              ← 1. etap, szeregowo
     → Worker → API miasta: odjazdy linii × N          ← 2. etap, równolegle, czeka na najwolniejszą
```

- Liczby słupków: 6980, w tym 6670 z liniami [Pewne]. Przy cache 30 min większość otwarć trafia w zimny cache [Prawdopodobne].
- Odpowiedź z liniami, które się nie pobrały (`failed > 0`), nie trafia do cache. Słupek z jedną kapryśną linią odpytuje więc miasto przy każdym otwarciu [Pewne].
- Pamięć przeglądarki: 10 min w obiekcie JS, bez `max-age`, więc po przeładowaniu strony wszystko od nowa [Pewne].
- Liczba wywołań Workera na jedno zimne otwarcie: 1 + N, średnio ok. 3,8 [Pewne, z pliku przystanków].

### 2.3. Gdzie jest limit 20 s

Worker (`callWarsaw`) wysyła zapytanie do miasta bez limitu czasu. Jeśli Cloudflare miasta nie połączy się z jego serwerem, odpowiada 522 po ok. 20 s. Funkcja Vercel (`requestList`) ponawia przy 5xx i ponowienie zwykle przechodzi szybko. Stąd czasy 19,9–23,7 s przy statusie „OK” w monitoringu [Prawdopodobne: mechanizm wynika z kodu i danych, nie był obserwowany na pojedynczym zapytaniu].

## 3. Dowody i pomiary

| Źródło | Co pokazuje | Pewność |
|---|---|---|
| Zgłoszenia `[monitoring]` (70, 2026-10-07 do 2026-12-13), czasy z `check-production.js` | pojazdy: 19 próbek, 7 ≥ 15 s; parkingi: 29/4; utrudnienia: 26/6; tabor: 27/1. Szybkie mediany 363–654 ms. Wolne: 19,9–23,7 s | [Pewne] co do liczb; próbka zawyża udział wolnych, bo zgłoszenia powstają przy awariach |
| `HANDOFF_WIDZETY.md` (16.12) | `/api/odjazdy`, `/api/sport`, `/api/toalety`, `/api/fleet` ~20 s; `/api/vehicles` ~21 s | [Pewne] |
| `public/data/przystanki.json` | 684 706 B, gzip 138 214 B, brotli 104 102 B; parse + indeks 31 ms (Node na serwerze); `nearest()` 0,6 ms | [Pewne] |
| Statystyka słupków | linie na słupek: mediana 2, p90 6, maks. 26; słupki w zespole: mediana 2 | [Pewne] |
| API miasta z tej sesji | 502 po ok. 8,5 s przy każdym zasobie, jak w poprzednich sesjach | [Pewne] |
| **Pomiar produkcji** `scripts/pomiar-przystankow.js` (2026-12-19 12:06 i 12:10, z sesji Claude'a w chmurze) | `/data/przystanki.json` 0,56 s (MISS, czyli plik jest rewalidowany i nie leży w cache brzegowym); `/api/przystanki` 0,78 s (MISS). Odjazdy, 45 słupków: zimno mediana 313–317 ms, 40/45 poniżej 0,55 s, **5/45 w 19,7–39 s**; z cache (HIT) mediana 42–47 ms | [Pewne]; sesja działa w USA, więc z Polski czasy zimne są pewnie o ~100 ms krótsze [Zgaduję] |

Telefon średniej klasy parsuje JSON 3–5 razy wolniej niż serwer, więc plik przystanków to ok. 100–150 ms pracy procesora [Zgaduję]. To nie jest wąskie gardło.

## 4. Wąskie gardła według wpływu

1. **Limit ok. 20 s na 522 z API miasta**, wzmacniany przez 1 + N zapytań na słupek. Dotyczy też pojazdów, parkingów i utrudnień.
2. **Dwa szeregowe etapy w odjazdach**: lista linii, potem odjazdy, choć linie słupka mamy już w `przystanki.json` (z GTFS, 96% słupków).
3. **Krótki cache odjazdów (30 min)** przy danych, które zmieniają się raz na dobę (cały dzień rozkładowy w jednej odpowiedzi).
4. **GPS wysokiej dokładności** jako jedyne źródło pozycji dla listy najbliższych.
5. **Plik przystanków pobierany dopiero na żądanie** (dotknięcie przycisku albo zoom 15).
6. Odjazdy pobierane dopiero po dotknięciu „Odjazdy” przy słupku, bez wstępnego pobrania (§6, R2).

## 5. Zmiany P1–P4 (wdrożone w PR #140 2026-12-19)

Wszystkie testy jednostkowe (185/185), progi pokrycia, ESLint i E2E w Chromium (130/130) przechodzą lokalnie [Pewne]. WebKit nie był uruchamiany.

### P1. Zapytanie zapasowe w Workerze (`worker/index.js`, `hedgedFetch`)
- Jeśli API miasta nie odpowie w **1,5 s** (zasoby słupków; w pomiarze najwolniejsza zdrowa odpowiedź z całą drogą przez Vercel trwała 0,55 s) albo **5 s** (całe zbiory, np. pojazdy ~1 MB), Worker wysyła drugie identyczne zapytanie, a w razie potrzeby trzecie. Wygrywa pierwsza odpowiedź poniżej 500, pozostałe są przerywane. Przy 5xx następne zapytanie idzie od razu.
- Bezpieczne, bo te endpointy tylko czytają dane (POST bez skutków ubocznych) [Pewne].
- **Zysk:** zawieszenie kosztuje ok. 1,5–2 s zamiast 20–39 s (dla pojazdów, parkingów i utrudnień ok. 5 s zamiast ok. 20 s).
- **Ryzyko:** gdy miasto jest naprawdę wolne (> 1,5 s), wysyłamy do niego do 3 razy więcej zapytań. Zapytania o słupek są małe, a całe zbiory mają próg 5 s. Wymaga wdrożenia Workera: scalenie z `main` wdraża go automatycznie (`waweye-wdrozenie-workera.yml`).

### P2. Cache odjazdów do 03:00 (`lib/handler.js`, `departuresHandler`)
- `s-maxage` liczony do najbliższej 03:00 czasu warszawskiego (co najmniej 30 min), plus `stale-while-revalidate=21600` i `stale-if-error=86400`.
- **Zysk:** popularne słupki (centrum, węzły) obsługuje CDN w dziesiątkach ms i bez zapytań do miasta.
- **Ryzyko:** o której miasto naprawdę zmienia dzień rozkładowy, nie wiadomo [Zgaduję: w nocy]. Gdyby zmieniało w ciągu dnia, wystarczy cofnąć do stałego `s-maxage`. Czy Vercel honoruje `stale-if-error`, nie sprawdziłem [Zgaduję]. Jeśli nie, dyrektywa jest ignorowana i niczego nie psuje.

### P3. Linie z pliku przystanków równolegle z listą miasta (`lib/warsaw.js` i `lib/handler.js`, `fetchStopDepartures` z `knownLines`)
- Funkcja bierze linie słupka z `przystanki.json` (plik i tak jest w paczce dla `/api/przystanki`) i od razu pyta o ich odjazdy. Lista linii miasta idzie równolegle i decyduje o wyniku: linie spoza listy są odrzucane, brakujące dopytywane.
- Gdy lista miasta zawiedzie, wynik powstaje z linii GTFS i ma `linesFrom: "rozkład GTFS"`. Taka odpowiedź nie trafia do cache.
- **Zysk:** jeden etap zamiast dwóch na krytycznej ścieżce. Pomiar pokazał, że cała zdrowa odpowiedź to ~0,3 s, więc to ok. 0,1 s mniej, plus jedno zapytanie mniej narażone na zawieszenie. **Najmniej wartościowy z czterech prototypów**: można go odłożyć, jeśli przegląd uzna go za zbyt skomplikowany.
- **Ryzyko:** linia znana z GTFS, której miasto nie ma na słupku, kosztuje jedno zbędne zapytanie. Zimny start funkcji jest dłuższy o parsowanie pliku (~30 ms).

### P4. Szybsza lokalizacja i wcześniejszy plik (`public/app.js`)
- `currentPosition()` najpierw prosi o odczyt przybliżony (`enableHighAccuracy: false`, `maximumAge` 5 min, limit 3 s). Używa go, jeśli dokładność ≤ 250 m, a w przeciwnym razie robi dotychczasowy odczyt GPS. Niebieską kropkę i tak doprecyzowuje `watchPosition`.
- Otwarcie menu „Przystanki” od razu zaczyna pobierać plik przystanków.
- **Zysk:** lista najbliższych zwykle w ułamku sekundy po dotknięciu [Prawdopodobne]. Wartość warto potwierdzić na iPhonie i Androidzie (lista regresji ręcznej).
- **Ryzyko:** odczyt ±250 m może zamienić kolejność dwóch bardzo bliskich przystanków. Pozycja nadal nie opuszcza przeglądarki.

### Narzędzie: `scripts/pomiar-przystankow.js`
Mierzy plik przystanków, `/api/przystanki` i `/api/odjazdy` dla losowych słupków (dwa razy: zimno i z cache), z nagłówkiem `x-vercel-cache`. Do uruchomienia przed wdrożeniem i po nim (§7).

## 6. Dalsze rekomendacje (niezakodowane)

| # | Działanie | Zysk | Koszt | Uwagi |
|---|---|---|---|---|
| R1 | **Odjazdy z GTFS zamiast z API miasta**: nocny cron i tak pobiera i parsuje GTFS (`/api/odswiez-trasy`). Wyliczyć rozkład per zespół na dany dzień i trzymać w R2 albo Vercel Blob, jeden plik na zespół | API miasta znika z krytycznej ścieżki; odjazdy zawsze z CDN, ~50–150 ms | L | **Sprawdzone 2026-12-19** na pliku z `gtfs.ztm.waw.pl/last` (wydanie z 18.12, pobrane przez właściciela): oficjalny GTFS ZTM **nie zawiera brygady** [Prawdopodobne]. `trips.txt` ma tylko `route_id, service_id, trip_id, trip_headsign, direction_id, shape_id`, bez `block_id`. `trip_id` (np. `0_5_7667994`) to `service_id` i rosnący numer kursu, a nie brygada. W archiwum jest 9 standardowych plików, bez dodatkowego pliku z brygadami. Niesprawdzony został tylko nagłówek `stop_times.txt`. Skutek: z samego GTFS da się podać godziny odjazdów, ale nie dopasowanie „ten pojazd jedzie na ten przystanek”. Po wdrożeniu PR #140 (0 zawieszeń z 45, mediana 0,24 s) R1 traci priorytet. Wrócić do niego tylko wtedy, gdy monitoring pokaże, że API miasta nadal często zawodzi, i to w wariancie hybrydowym: godziny z GTFS, a brygady z API miasta tylko dla kilku najbliższych odjazdów. KV odpada: ok. 2900 zapisów na dobę przekracza darmowy limit [Prawdopodobne] |
| R2 | **Wstępne pobranie odjazdów**: po otwarciu panelu przystanku pobrać od razu słupki zespołu (mediana 2), a po pokazaniu listy najbliższych pierwszy słupek najbliższego zespołu | „Odjazdy” otwierają się natychmiast | S | Sensowne dopiero po P1 i P2, inaczej mnoży zapytania do miasta (darmowy Worker: 100 tys. wywołań na dobę) |
| R3 | **Ulubione przystanki offline**: zapisać ostatnie odjazdy ulubionych w `localStorage` z datą, pokazać od razu, odświeżyć w tle | 0 ms dla najczęstszego przypadku użycia | S | Dane rozkładowe, więc wczorajszy zapis jest bezużyteczny; klucz z datą |
| R4 | **Rozproszenie zapytań w Workerze**: jeden zasób `slupek-wszystko`, Worker sam pyta o linie i odjazdy, a odpowiedzi kesuje Cache API Cloudflare | mniej wywołań Workera (1 zamiast ~3,8), cache współdzielony między regionami Vercel | M | Robić razem z P1 albo zamiast P3, jeśli limit Workera stanie się problemem |
| R5 | **Monitoring czasów zawsze, nie tylko przy awarii**: dopisać czasy do artefaktu albo podsumowania z historią i dodać `/api/odjazdy` do `check-production.js` | prawdziwy udział zawieszeń, dowód skuteczności P1 | S | Dziś czasy z udanych kontroli giną w podsumowaniu przebiegu |
| R6 | `Cache-Control` dla `/data/*` (np. `max-age=3600, stale-while-revalidate=86400`) | brak rewalidacji pliku 104 KB przy każdej wizycie | S | Pomiar: plik przyszedł jako MISS w 0,56 s [Pewne]. Domyślna polityka Vercela dla plików statycznych wymusza rewalidację [Prawdopodobne] |
| R7 | Odchudzenie `przystanki.json` (np. linie jako indeksy w słowniku) | −30–40% rozmiaru [Zgaduję] | S | Niski priorytet: plik nie jest wąskim gardłem po P4 |

### Czego nie zalecam

- **Używania `/api/przystanki` w aplikacji do listy najbliższych.** Byłoby szybciej przy pierwszym otwarciu (3 KB zamiast 104 KB), ale pozycja użytkownika trafiłaby na serwer i do logów Vercela. Łamie to zasadę „pozycja nie opuszcza przeglądarki” z README. Widżet to inna sprawa: nie ma wyjścia.
- **Wołania Workera bezpośrednio z przeglądarki.** Wymagałoby publicznego Workera bez sekretu i zmiany CSP, a zysk to jeden skok rzędu kilkudziesięciu ms. Problemem jest limit 20 s, nie liczba skoków.
- **Podnoszenia limitu czasu albo dokładania ponowień w `lib/warsaw.js`.** Ponowienie po 20 s już działa. Trzeba skrócić czekanie, a nie dodawać kolejnych prób.

## 7. Plan wdrożenia i weryfikacji

1. **Pomiar „przed”** zrobiony (§3). Dla porównania z Polski: `node waweye/scripts/pomiar-przystankow.js https://waweye.vercel.app 30` (za proxy: `NODE_USE_ENV_PROXY=1`).
2. Przegląd PR i ręczna lista regresji: menu „Przystanki” → „Najbliższe przystanki” na iPhonie i Androidzie, odjazdy 2–3 słupków.
3. Scalenie. Uwaga: zmiana w `worker/` uruchamia automatyczne wdrożenie Workera. Po wdrożeniu `cloudflare-ops.js test-workera` (jak dotąd).
4. **Pomiar „po”** tym samym skryptem po ok. 1 h i po dobie (cache się wypełnia). Oczekiwane: mediana pierwszego wywołania odjazdów wyraźnie niższa, zero wywołań ≥ 15 s, drugie wywołanie z `x-vercel-cache: HIT`.
5. Przez kilka dni obserwuj monitoring: czasy ~20 s dla pojazdów i parkingów powinny zniknąć (P1 działa też tam).
6. Brygada w GTFS sprawdzona 2026-12-19: brak (§6, R1). R1 odłożone.

Wycofanie: każdy prototyp to osobny, mały fragment kodu. P1 to jedna funkcja w Workerze (`HEDGE_MS`, `HEDGE_LIST_MS`), P2 to jedna linia nagłówka. Dotychczasowa procedura z `README.md` (rollback Vercela i ręczne wdrożenie Workera) wystarcza.

## 7a. Wynik wdrożenia (2026-12-19)

- PR #140 scalony 2026-12-19 ok. 13:34. Worker wdrożony automatycznie o 13:36, testy na `main` przeszły, produkcja Vercel gotowa o 13:37 [Pewne].
- Pomiar „po” o 13:49 tym samym skryptem i na tej samej liczbie losowych słupków (45) co rano, z sesji Claude'a w chmurze [Pewne]:
  - **0 z 45** pierwszych otwarć odjazdów trwało ≥ 15 s (rano 5 z 45, czyli 11%);
  - mediana 0,24 s (rano 0,31 s), 43 z 45 poniżej 0,55 s;
  - najwolniejsze 1,8 s. To najpewniej zadziałało zapytanie zapasowe Workera po 1,5 s: czas pasuje do 1,5 s + zdrowej odpowiedzi ~0,3 s [Prawdopodobne, bez logu Workera];
  - żadna odpowiedź nie była częściowa ani zbudowana z linii GTFS (`linesFrom`).
- Pomiar nie obejmuje P4 („Najbliższe przystanki”), który zależy od przeglądarki i lokalizacji telefonu: do sprawdzenia ręcznie na iPhonie i Androidzie.
- Ograniczenia: po jednej próbce przed i po, w ciągu dnia. Zawieszenia zdarzały się w 11% otwarć, więc szansa, że 45 otwarć bez poprawki przeszłoby bez żadnego, wynosi ok. 0,5% (0,89^45) [Prawdopodobne, przy założeniu stałego udziału]. Wynik jest więc mocny, ale warto powtórzyć pomiar po dobie i obserwować monitoring (punkty 4–5 wyżej).

## 8. Otwarte pytania

- Udział zawieszeń: 11% otwarć odjazdów w jednej próbce w południe (45 słupków), czyli ok. 3% na pojedyncze zapytanie [Prawdopodobne]. Zmienność w ciągu doby nieznana; odpowie R5.
- Czy drugie zapytanie po 1,5 s naprawdę omija 522? Pomiar „po” to potwierdza pośrednio: 0 zawieszeń z 45 i jedno otwarcie w 1,8 s (§7a) [Prawdopodobne]. Bezpośredni dowód dałby log Workera (`wrangler tail`).
- O której miasto zmienia dzień rozkładowy w odjazdach (P2)?
- Usterka zastana, niezwiązana z wydajnością: po północy lista z poprzedniego dnia (pamięć przeglądarki albo cache) podaje poranne kursy tamtego dnia jako dzisiejsze. P2 tego nie pogarsza, bo dzień kończy się o 03:00, ale warto to sprawdzić.

## 9. Załącznik: surowe wyniki pomiaru produkcji (2026-12-19)

Uruchomione z sesji Claude'a w chmurze, poprzez proxy. Kolumna „uwagi” podaje liczbę linii słupka wg pliku przystanków.

Pomiar https://waweye.vercel.app, 19.12.2026, 12:06:34 (czas warszawski)

| adres | status | TTFB ms | razem ms | bajty | x-vercel-cache | uwagi |
|---|---|---|---|---|---|---|
| /data/przystanki.json | 200 | 506 | 563 | 683004 | MISS |  |
| /api/przystanki?lat=52.2297&lon=21.0122&limit=5 | 200 | 774 | 775 | 3164 | MISS |  |
| /api/odjazdy?zespol=1149&slupek=01 | 200 | 20664 | 20665 | 8675 | MISS | 1. 3 linii wg pliku, 79 odjazdów |
| /api/odjazdy?zespol=1149&slupek=01 | 200 | 91 | 91 | 8675 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1289&slupek=01 | 200 | 19707 | 19709 | 7772 | MISS | 1. 4 linii wg pliku, 75 odjazdów |
| /api/odjazdy?zespol=1289&slupek=01 | 200 | 49 | 53 | 7772 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6055&slupek=03 | 200 | 316 | 317 | 4422 | MISS | 1. 1 linii wg pliku, 39 odjazdów |
| /api/odjazdy?zespol=6055&slupek=03 | 200 | 45 | 47 | 4422 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6016&slupek=02 | 200 | 387 | 389 | 23817 | MISS | 1. 10 linii wg pliku, 224 odjazdów |
| /api/odjazdy?zespol=6016&slupek=02 | 200 | 47 | 48 | 23817 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1147&slupek=01 | 200 | 306 | 307 | 6810 | MISS | 1. 2 linii wg pliku, 64 odjazdów |
| /api/odjazdy?zespol=1147&slupek=01 | 200 | 41 | 43 | 6810 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5087&slupek=02 | 200 | 19717 | 19718 | 8431 | MISS | 1. 3 linii wg pliku, 81 odjazdów |
| /api/odjazdy?zespol=5087&slupek=02 | 200 | 47 | 48 | 8431 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1777&slupek=02 | 200 | 275 | 276 | 1548 | MISS | 1. 1 linii wg pliku, 14 odjazdów |
| /api/odjazdy?zespol=1777&slupek=02 | 200 | 47 | 47 | 1548 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3239&slupek=06 | 200 | 338 | 339 | 14924 | MISS | 1. 3 linii wg pliku, 144 odjazdów |
| /api/odjazdy?zespol=3239&slupek=06 | 200 | 40 | 41 | 14924 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1028&slupek=02 | 200 | 391 | 392 | 23631 | MISS | 1. 3 linii wg pliku, 223 odjazdów |
| /api/odjazdy?zespol=1028&slupek=02 | 200 | 39 | 40 | 23631 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5188&slupek=01 | 200 | 269 | 270 | 929 | MISS | 1. 1 linii wg pliku, 8 odjazdów |
| /api/odjazdy?zespol=5188&slupek=01 | 200 | 348 | 348 | 929 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3385&slupek=05 | 200 | 289 | 290 | 14588 | MISS | 1. 2 linii wg pliku, 146 odjazdów |
| /api/odjazdy?zespol=3385&slupek=05 | 200 | 42 | 43 | 14588 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6035&slupek=02 | 200 | 299 | 301 | 4884 | MISS | 1. 2 linii wg pliku, 42 odjazdów |
| /api/odjazdy?zespol=6035&slupek=02 | 200 | 43 | 45 | 4884 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3198&slupek=02 | 200 | 296 | 297 | 7919 | MISS | 1. 2 linii wg pliku, 75 odjazdów |
| /api/odjazdy?zespol=3198&slupek=02 | 200 | 45 | 46 | 7919 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1179&slupek=02 | 200 | 362 | 363 | 30502 | MISS | 1. 7 linii wg pliku, 311 odjazdów |
| /api/odjazdy?zespol=1179&slupek=02 | 200 | 50 | 50 | 30502 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3477&slupek=02 | 200 | 296 | 297 | 1443 | MISS | 1. 1 linii wg pliku, 14 odjazdów |
| /api/odjazdy?zespol=3477&slupek=02 | 200 | 44 | 45 | 1443 | HIT | 2. (powtórka) |

Odjazdy: mediana 1. wywołania 317 ms, 2. wywołania 47 ms; 1. wywołań ≥ 15 s: 3 z 15.

Pomiar https://waweye.vercel.app, 19.12.2026, 12:07:53 (czas warszawski)

| adres | status | TTFB ms | razem ms | bajty | x-vercel-cache | uwagi |
|---|---|---|---|---|---|---|
| /data/przystanki.json | 200 | 387 | 452 | 683004 | HIT |  |
| /api/przystanki?lat=52.2297&lon=21.0122&limit=5 | 200 | 55 | 56 | 3164 | HIT |  |
| /api/odjazdy?zespol=3421&slupek=02 | 200 | 38991 | 38992 | 11859 | MISS | 1. 4 linii wg pliku, 118 odjazdów |
| /api/odjazdy?zespol=3421&slupek=02 | 200 | 47 | 47 | 11859 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6047&slupek=03 | 200 | 330 | 338 | 15836 | MISS | 1. 3 linii wg pliku, 158 odjazdów |
| /api/odjazdy?zespol=6047&slupek=03 | 200 | 36 | 36 | 15836 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1152&slupek=07 | 502 | 300 | 301 | 116 | MISS | 1. 1 linii wg pliku, 0 odjazdów |
| /api/odjazdy?zespol=1152&slupek=07 | 502 | 584 | 584 | 116 | MISS | 2. (powtórka) |
| /api/odjazdy?zespol=1847&slupek=01 | 200 | 290 | 291 | 742 | MISS | 1. 1 linii wg pliku, 6 odjazdów |
| /api/odjazdy?zespol=1847&slupek=01 | 200 | 56 | 56 | 742 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1761&slupek=02 | 200 | 291 | 291 | 905 | MISS | 1. 1 linii wg pliku, 8 odjazdów |
| /api/odjazdy?zespol=1761&slupek=02 | 200 | 48 | 48 | 905 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2088&slupek=01 | 200 | 326 | 327 | 23368 | MISS | 1. 5 linii wg pliku, 228 odjazdów |
| /api/odjazdy?zespol=2088&slupek=01 | 200 | 42 | 42 | 23368 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1086&slupek=05 | 200 | 286 | 287 | 3989 | MISS | 1. 2 linii wg pliku, 38 odjazdów |
| /api/odjazdy?zespol=1086&slupek=05 | 200 | 37 | 38 | 3989 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2168&slupek=02 | 200 | 540 | 541 | 7237 | MISS | 1. 3 linii wg pliku, 74 odjazdów |
| /api/odjazdy?zespol=2168&slupek=02 | 200 | 53 | 54 | 7237 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6080&slupek=02 | 200 | 19831 | 19832 | 7262 | MISS | 1. 1 linii wg pliku, 72 odjazdów |
| /api/odjazdy?zespol=6080&slupek=02 | 200 | 53 | 53 | 7262 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3254&slupek=01 | 200 | 308 | 310 | 17295 | MISS | 1. 4 linii wg pliku, 179 odjazdów |
| /api/odjazdy?zespol=3254&slupek=01 | 200 | 41 | 42 | 17295 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6153&slupek=02 | 200 | 312 | 313 | 3961 | MISS | 1. 2 linii wg pliku, 40 odjazdów |
| /api/odjazdy?zespol=6153&slupek=02 | 200 | 42 | 42 | 3961 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5017&slupek=01 | 200 | 533 | 534 | 4103 | MISS | 1. 2 linii wg pliku, 39 odjazdów |
| /api/odjazdy?zespol=5017&slupek=01 | 200 | 40 | 41 | 4103 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1302&slupek=03 | 200 | 327 | 328 | 9955 | MISS | 1. 6 linii wg pliku, 98 odjazdów |
| /api/odjazdy?zespol=1302&slupek=03 | 200 | 42 | 42 | 9955 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2032&slupek=04 | 502 | 449 | 449 | 116 | MISS | 1. 1 linii wg pliku, 0 odjazdów |
| /api/odjazdy?zespol=2032&slupek=04 | 502 | 567 | 567 | 116 | MISS | 2. (powtórka) |
| /api/odjazdy?zespol=1298&slupek=02 | 200 | 332 | 333 | 19789 | MISS | 1. 6 linii wg pliku, 204 odjazdów |
| /api/odjazdy?zespol=1298&slupek=02 | 200 | 37 | 37 | 19789 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1055&slupek=04 | 200 | 297 | 298 | 11691 | MISS | 1. 5 linii wg pliku, 118 odjazdów |
| /api/odjazdy?zespol=1055&slupek=04 | 200 | 38 | 39 | 11691 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1862&slupek=01 | 200 | 281 | 282 | 1131 | MISS | 1. 1 linii wg pliku, 10 odjazdów |
| /api/odjazdy?zespol=1862&slupek=01 | 200 | 41 | 42 | 1131 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1537&slupek=01 | 200 | 306 | 307 | 2119 | MISS | 1. 2 linii wg pliku, 20 odjazdów |
| /api/odjazdy?zespol=1537&slupek=01 | 200 | 43 | 43 | 2119 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1038&slupek=01 | 200 | 315 | 316 | 5494 | MISS | 1. 1 linii wg pliku, 55 odjazdów |
| /api/odjazdy?zespol=1038&slupek=01 | 200 | 40 | 41 | 5494 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3413&slupek=01 | 200 | 319 | 321 | 3832 | MISS | 1. 1 linii wg pliku, 37 odjazdów |
| /api/odjazdy?zespol=3413&slupek=01 | 200 | 42 | 43 | 3832 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=4369&slupek=01 | 200 | 298 | 299 | 3927 | MISS | 1. 1 linii wg pliku, 37 odjazdów |
| /api/odjazdy?zespol=4369&slupek=01 | 200 | 65 | 66 | 3927 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=4124&slupek=02 | 200 | 304 | 305 | 5396 | MISS | 1. 1 linii wg pliku, 53 odjazdów |
| /api/odjazdy?zespol=4124&slupek=02 | 200 | 37 | 37 | 5396 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3424&slupek=01 | 200 | 328 | 330 | 5922 | MISS | 1. 4 linii wg pliku, 57 odjazdów |
| /api/odjazdy?zespol=3424&slupek=01 | 200 | 45 | 46 | 5922 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1746&slupek=01 | 200 | 280 | 281 | 876 | MISS | 1. 1 linii wg pliku, 7 odjazdów |
| /api/odjazdy?zespol=1746&slupek=01 | 200 | 37 | 37 | 876 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1010&slupek=04 | 200 | 312 | 313 | 13862 | MISS | 1. 2 linii wg pliku, 143 odjazdów |
| /api/odjazdy?zespol=1010&slupek=04 | 200 | 46 | 47 | 13862 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3058&slupek=02 | 200 | 420 | 421 | 46727 | MISS | 1. 10 linii wg pliku, 461 odjazdów |
| /api/odjazdy?zespol=3058&slupek=02 | 200 | 37 | 38 | 46727 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3478&slupek=02 | 200 | 276 | 276 | 950 | MISS | 1. 1 linii wg pliku, 9 odjazdów |
| /api/odjazdy?zespol=3478&slupek=02 | 200 | 40 | 40 | 950 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5205&slupek=02 | 200 | 284 | 285 | 7774 | MISS | 1. 1 linii wg pliku, 75 odjazdów |
| /api/odjazdy?zespol=5205&slupek=02 | 200 | 38 | 38 | 7774 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1474&slupek=03 | 200 | 291 | 292 | 7751 | MISS | 1. 1 linii wg pliku, 76 odjazdów |
| /api/odjazdy?zespol=1474&slupek=03 | 200 | 37 | 38 | 7751 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3745&slupek=01 | 200 | 286 | 287 | 1601 | MISS | 1. 1 linii wg pliku, 16 odjazdów |
| /api/odjazdy?zespol=3745&slupek=01 | 200 | 37 | 38 | 1601 | HIT | 2. (powtórka) |

Odjazdy: mediana 1. wywołania 313 ms, 2. wywołania 42 ms; 1. wywołań ≥ 15 s: 2 z 30.

### Pomiar „po” wdrożeniu (PR #140)

Pomiar https://waweye.vercel.app, 19.12.2026, 13:49:10 (czas warszawski)

| adres | status | TTFB ms | razem ms | bajty | x-vercel-cache | uwagi |
|---|---|---|---|---|---|---|
| /data/przystanki.json | 200 | 320 | 386 | 683004 | MISS |  |
| /api/przystanki?lat=52.2297&lon=21.0122&limit=5 | 200 | 711 | 712 | 3164 | MISS |  |
| /api/odjazdy?zespol=1981&slupek=01 | 200 | 229 | 232 | 1374 | MISS | 1. 1 linii wg pliku, 13 odjazdów |
| /api/odjazdy?zespol=1981&slupek=01 | 200 | 46 | 47 | 1374 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=4029&slupek=04 | 200 | 307 | 309 | 27404 | MISS | 1. 4 linii wg pliku, 268 odjazdów |
| /api/odjazdy?zespol=4029&slupek=04 | 200 | 37 | 38 | 27404 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6121&slupek=01 | 200 | 234 | 235 | 5891 | MISS | 1. 2 linii wg pliku, 57 odjazdów |
| /api/odjazdy?zespol=6121&slupek=01 | 200 | 42 | 43 | 5891 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2106&slupek=01 | 200 | 268 | 269 | 17823 | MISS | 1. 3 linii wg pliku, 172 odjazdów |
| /api/odjazdy?zespol=2106&slupek=01 | 200 | 40 | 41 | 17823 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2220&slupek=03 | 200 | 242 | 243 | 7903 | MISS | 1. 1 linii wg pliku, 78 odjazdów |
| /api/odjazdy?zespol=2220&slupek=03 | 200 | 53 | 54 | 7903 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1947&slupek=07 | 200 | 530 | 530 | 14724 | MISS | 1. 5 linii wg pliku, 152 odjazdów |
| /api/odjazdy?zespol=1947&slupek=07 | 200 | 44 | 45 | 14724 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1231&slupek=03 | 200 | 231 | 233 | 10563 | MISS | 1. 1 linii wg pliku, 100 odjazdów |
| /api/odjazdy?zespol=1231&slupek=03 | 200 | 41 | 42 | 10563 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3185&slupek=02 | 200 | 239 | 240 | 1022 | MISS | 1. 4 linii wg pliku, 9 odjazdów |
| /api/odjazdy?zespol=3185&slupek=02 | 200 | 40 | 41 | 1022 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5211&slupek=01 | 200 | 221 | 222 | 5939 | MISS | 1. 1 linii wg pliku, 52 odjazdów |
| /api/odjazdy?zespol=5211&slupek=01 | 200 | 45 | 45 | 5939 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6651&slupek=01 | 200 | 224 | 224 | 1864 | MISS | 1. 1 linii wg pliku, 17 odjazdów |
| /api/odjazdy?zespol=6651&slupek=01 | 200 | 41 | 42 | 1864 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2147&slupek=01 | 200 | 270 | 271 | 14828 | MISS | 1. 7 linii wg pliku, 148 odjazdów |
| /api/odjazdy?zespol=2147&slupek=01 | 200 | 48 | 49 | 14828 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3282&slupek=04 | 200 | 344 | 345 | 13980 | MISS | 1. 3 linii wg pliku, 137 odjazdów |
| /api/odjazdy?zespol=3282&slupek=04 | 200 | 36 | 36 | 13980 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1277&slupek=07 | 200 | 340 | 341 | 21151 | MISS | 1. 2 linii wg pliku, 215 odjazdów |
| /api/odjazdy?zespol=1277&slupek=07 | 200 | 45 | 46 | 21151 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3258&slupek=01 | 200 | 306 | 307 | 33979 | MISS | 1. 9 linii wg pliku, 337 odjazdów |
| /api/odjazdy?zespol=3258&slupek=01 | 200 | 37 | 38 | 33979 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3206&slupek=01 | 200 | 242 | 244 | 17143 | MISS | 1. 3 linii wg pliku, 167 odjazdów |
| /api/odjazdy?zespol=3206&slupek=01 | 200 | 53 | 53 | 17143 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3397&slupek=01 | 200 | 240 | 241 | 3896 | MISS | 1. 3 linii wg pliku, 37 odjazdów |
| /api/odjazdy?zespol=3397&slupek=01 | 200 | 38 | 39 | 3896 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2028&slupek=01 | 200 | 301 | 302 | 21047 | MISS | 1. 6 linii wg pliku, 194 odjazdów |
| /api/odjazdy?zespol=2028&slupek=01 | 200 | 38 | 40 | 21047 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6217&slupek=02 | 200 | 235 | 236 | 2053 | MISS | 1. 1 linii wg pliku, 19 odjazdów |
| /api/odjazdy?zespol=6217&slupek=02 | 200 | 83 | 85 | 2053 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1854&slupek=02 | 200 | 216 | 217 | 1513 | MISS | 1. 1 linii wg pliku, 14 odjazdów |
| /api/odjazdy?zespol=1854&slupek=02 | 200 | 37 | 38 | 1513 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3403&slupek=02 | 200 | 235 | 236 | 12474 | MISS | 1. 2 linii wg pliku, 122 odjazdów |
| /api/odjazdy?zespol=3403&slupek=02 | 200 | 38 | 39 | 12474 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3073&slupek=02 | 200 | 216 | 217 | 5573 | MISS | 1. 1 linii wg pliku, 52 odjazdów |
| /api/odjazdy?zespol=3073&slupek=02 | 200 | 47 | 48 | 5573 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2077&slupek=02 | 200 | 219 | 220 | 5354 | MISS | 1. 1 linii wg pliku, 54 odjazdów |
| /api/odjazdy?zespol=2077&slupek=02 | 200 | 46 | 46 | 5354 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1089&slupek=03 | 200 | 268 | 269 | 6902 | MISS | 1. 2 linii wg pliku, 73 odjazdów |
| /api/odjazdy?zespol=1089&slupek=03 | 200 | 89 | 89 | 6902 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1684&slupek=02 | 200 | 222 | 223 | 4488 | MISS | 1. 1 linii wg pliku, 43 odjazdów |
| /api/odjazdy?zespol=1684&slupek=02 | 200 | 39 | 40 | 4488 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1981&slupek=01 | 200 | 42 | 43 | 1374 | HIT | 1. 1 linii wg pliku, 13 odjazdów |
| /api/odjazdy?zespol=1981&slupek=01 | 200 | 40 | 41 | 1374 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=5072&slupek=01 | 200 | 271 | 271 | 13663 | MISS | 1. 5 linii wg pliku, 129 odjazdów |
| /api/odjazdy?zespol=5072&slupek=01 | 200 | 38 | 38 | 13663 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1775&slupek=01 | 200 | 244 | 244 | 1548 | MISS | 1. 1 linii wg pliku, 14 odjazdów |
| /api/odjazdy?zespol=1775&slupek=01 | 200 | 38 | 38 | 1548 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1416&slupek=01 | 200 | 223 | 224 | 1404 | MISS | 1. 2 linii wg pliku, 13 odjazdów |
| /api/odjazdy?zespol=1416&slupek=01 | 200 | 43 | 44 | 1404 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1023&slupek=03 | 200 | 228 | 229 | 5382 | MISS | 1. 2 linii wg pliku, 54 odjazdów |
| /api/odjazdy?zespol=1023&slupek=03 | 200 | 41 | 41 | 5382 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3079&slupek=01 | 200 | 230 | 230 | 5011 | MISS | 1. 1 linii wg pliku, 52 odjazdów |
| /api/odjazdy?zespol=3079&slupek=01 | 200 | 38 | 39 | 5011 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3420&slupek=01 | 200 | 310 | 310 | 15819 | MISS | 1. 7 linii wg pliku, 155 odjazdów |
| /api/odjazdy?zespol=3420&slupek=01 | 200 | 42 | 42 | 15819 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3296&slupek=02 | 200 | 230 | 231 | 3649 | MISS | 1. 1 linii wg pliku, 36 odjazdów |
| /api/odjazdy?zespol=3296&slupek=02 | 200 | 39 | 39 | 3649 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1672&slupek=01 | 200 | 235 | 236 | 528 | MISS | 1. 1 linii wg pliku, 4 odjazdów |
| /api/odjazdy?zespol=1672&slupek=01 | 200 | 345 | 345 | 528 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3978&slupek=01 | 200 | 216 | 217 | 950 | MISS | 1. 1 linii wg pliku, 9 odjazdów |
| /api/odjazdy?zespol=3978&slupek=01 | 200 | 42 | 43 | 950 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3215&slupek=02 | 200 | 264 | 265 | 4090 | MISS | 1. 3 linii wg pliku, 39 odjazdów |
| /api/odjazdy?zespol=3215&slupek=02 | 200 | 36 | 37 | 4090 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1506&slupek=01 | 200 | 254 | 255 | 14198 | MISS | 1. 4 linii wg pliku, 132 odjazdów |
| /api/odjazdy?zespol=1506&slupek=01 | 200 | 52 | 53 | 14198 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3344&slupek=02 | 200 | 224 | 225 | 4529 | MISS | 1. 1 linii wg pliku, 41 odjazdów |
| /api/odjazdy?zespol=3344&slupek=02 | 200 | 56 | 56 | 4529 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6002&slupek=03 | 200 | 1823 | 1824 | 14738 | MISS | 1. 2 linii wg pliku, 147 odjazdów |
| /api/odjazdy?zespol=6002&slupek=03 | 200 | 44 | 45 | 14738 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=4129&slupek=02 | 200 | 244 | 245 | 11265 | MISS | 1. 2 linii wg pliku, 110 odjazdów |
| /api/odjazdy?zespol=4129&slupek=02 | 200 | 38 | 39 | 11265 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=3357&slupek=02 | 200 | 228 | 229 | 1239 | MISS | 1. 1 linii wg pliku, 11 odjazdów |
| /api/odjazdy?zespol=3357&slupek=02 | 200 | 40 | 40 | 1239 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=6186&slupek=01 | 200 | 216 | 217 | 1994 | MISS | 1. 1 linii wg pliku, 20 odjazdów |
| /api/odjazdy?zespol=6186&slupek=01 | 200 | 41 | 42 | 1994 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=4222&slupek=02 | 200 | 246 | 247 | 10893 | MISS | 1. 3 linii wg pliku, 108 odjazdów |
| /api/odjazdy?zespol=4222&slupek=02 | 200 | 45 | 47 | 10893 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=7013&slupek=03 | 200 | 400 | 401 | 7295 | MISS | 1. 5 linii wg pliku, 70 odjazdów |
| /api/odjazdy?zespol=7013&slupek=03 | 200 | 38 | 38 | 7295 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=1013&slupek=07 | 200 | 251 | 252 | 14012 | MISS | 1. 1 linii wg pliku, 142 odjazdów |
| /api/odjazdy?zespol=1013&slupek=07 | 200 | 38 | 39 | 14012 | HIT | 2. (powtórka) |
| /api/odjazdy?zespol=2348&slupek=01 | 200 | 257 | 259 | 18916 | MISS | 1. 5 linii wg pliku, 171 odjazdów |
| /api/odjazdy?zespol=2348&slupek=01 | 200 | 44 | 44 | 18916 | HIT | 2. (powtórka) |

Odjazdy: mediana 1. wywołania 241 ms, 2. wywołania 42 ms; 1. wywołań ≥ 15 s: 0 z 45.
