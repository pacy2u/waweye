# wawEye: analiza czasu odpowiedzi przystanków i odjazdów

Stan na 2026-12-19, ok. 00:45 czasu warszawskiego. Autor: Claude (sesja nocna, bez dostępu do produkcji i do API miasta).
Znaczniki pewności: [Pewne] sprawdzone w kodzie, danych albo logach, [Prawdopodobne] silne przesłanki, [Zgaduję] luka w danych.

## 1. Odpowiedź w skrócie

**Tak, da się dużo szybciej, ale największy zysk nie leży w kodzie aplikacji, tylko w tym, jak czekamy na API miasta.**

- **Główny winowajca to stałe ok. 20 s czekania**, a nie zwykła powolność. Monitoring produkcji (70 zgłoszeń, X–XII 2026) pokazuje dwa tryby i nic pomiędzy: odpowiedź w 0,05–1 s (mediana 0,36–0,65 s) albo w 19,9–23,7 s [Pewne]. Tak wąski przedział to limit czasu: Cloudflare przed serwerem miasta po ok. 20 s zwraca 522, a nasze ponowienie w `lib/warsaw.js` od razu się udaje [Prawdopodobne]. Migawka z widżetu (16.12) dała ok. 20 s dla `/api/odjazdy` [Pewne, `HANDOFF_WIDZETY.md`].
- **Odjazdy są na to szczególnie narażone**, bo otwarcie jednego słupka to 1 + N zapytań do miasta (mediana: 2 linie na słupek, czyli 3 zapytania, 90. percentyl: 6 linii) [Pewne]. Każde z nich może utknąć. Jeśli pojedyncze zapytanie utyka w 5% przypadków, około 14% zimnych otwarć odjazdów trwa ponad 20 s [Zgaduję: 5% to założenie, prawdziwego udziału nie znamy, bo monitoring zapisuje czasy tylko przy awariach].
- **Najbliższe przystanki czekają głównie na GPS.** Aplikacja prosi o świeży odczyt wysokiej dokładności z limitem 20 s, a plik przystanków (685 KB, 104 KB po brotli) zaczyna się pobierać dopiero po dotknięciu „Najbliższe przystanki”. Samo liczenie najbliższych trwa poniżej 1 ms, a parsowanie pliku ok. 30 ms na komputerze [Pewne, zmierzone].

Na gałęzi `claude_ap/gifted-volta-5sr7o0` są cztery prototypy z testami (§5, P1–P4). **Nie są wdrożone.** Szacowany efekt po wdrożeniu (do potwierdzenia skryptem z §7):

| Sytuacja | Dziś | Po P1–P4 |
|---|---|---|
| Odjazdy, zimny cache, API miasta zdrowe | ok. 2 kolejne zapytania do miasta, ~0,8–1,2 s [Prawdopodobne] | 1 zapytanie, ~0,4–0,7 s [Prawdopodobne] |
| Odjazdy, zimny cache, jedno zapytanie utyka | ~20–24 s [Pewne, monitoring] | ~3–3,5 s (zapytanie zapasowe po 2,5 s) [Prawdopodobne] |
| Odjazdy słupka, który ktoś niedawno otwierał | cache CDN tylko 30 min | cache do 03:00 następnego dnia, ~50–150 ms [Prawdopodobne] |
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
| API miasta z tej sesji | 502 po ok. 8,5 s przy każdym zasobie, jak w poprzednich sesjach | [Pewne]; pomiar produkcji musi zrobić właściciel |

Telefon średniej klasy parsuje JSON 3–5 razy wolniej niż serwer, więc plik przystanków to ok. 100–150 ms pracy procesora [Zgaduję]. To nie jest wąskie gardło.

## 4. Wąskie gardła według wpływu

1. **Limit ok. 20 s na 522 z API miasta**, wzmacniany przez 1 + N zapytań na słupek. Dotyczy też pojazdów, parkingów i utrudnień.
2. **Dwa szeregowe etapy w odjazdach**: lista linii, potem odjazdy, choć linie słupka mamy już w `przystanki.json` (z GTFS, 96% słupków).
3. **Krótki cache odjazdów (30 min)** przy danych, które zmieniają się raz na dobę (cały dzień rozkładowy w jednej odpowiedzi).
4. **GPS wysokiej dokładności** jako jedyne źródło pozycji dla listy najbliższych.
5. **Plik przystanków pobierany dopiero na żądanie** (dotknięcie przycisku albo zoom 15).
6. Odjazdy pobierane dopiero po dotknięciu „Odjazdy” przy słupku, bez wstępnego pobrania (§6, R2).

## 5. Prototypy na gałęzi (z testami, niewdrożone)

Wszystkie testy jednostkowe (185/185), progi pokrycia, ESLint i E2E w Chromium (130/130) przechodzą lokalnie [Pewne]. WebKit nie był uruchamiany.

### P1. Zapytanie zapasowe w Workerze (`worker/index.js`, `hedgedFetch`)
- Jeśli API miasta nie odpowie w **2,5 s** (zasoby słupków) albo **5 s** (całe zbiory, np. pojazdy ~1 MB), Worker wysyła drugie identyczne zapytanie, a w razie potrzeby trzecie. Wygrywa pierwsza odpowiedź poniżej 500, pozostałe są przerywane. Przy 5xx następne zapytanie idzie od razu.
- Bezpieczne, bo te endpointy tylko czytają dane (POST bez skutków ubocznych) [Pewne].
- **Zysk:** zawieszenie kosztuje ok. 2,5 s zamiast ok. 20 s, także dla pojazdów, parkingów i utrudnień.
- **Ryzyko:** gdy miasto jest naprawdę wolne (> 2,5 s), wysyłamy do niego do 3 razy więcej zapytań. Zapytania o słupek są małe, a całe zbiory mają próg 5 s. Wymaga wdrożenia Workera: scalenie z `main` wdraża go automatycznie (`waweye-wdrozenie-workera.yml`).

### P2. Cache odjazdów do 03:00 (`lib/handler.js`, `departuresHandler`)
- `s-maxage` liczony do najbliższej 03:00 czasu warszawskiego (co najmniej 30 min), plus `stale-while-revalidate=21600` i `stale-if-error=86400`.
- **Zysk:** popularne słupki (centrum, węzły) obsługuje CDN w dziesiątkach ms i bez zapytań do miasta.
- **Ryzyko:** o której miasto naprawdę zmienia dzień rozkładowy, nie wiadomo [Zgaduję: w nocy]. Gdyby zmieniało w ciągu dnia, wystarczy cofnąć do stałego `s-maxage`. Czy Vercel honoruje `stale-if-error`, nie sprawdziłem [Zgaduję]. Jeśli nie, dyrektywa jest ignorowana i niczego nie psuje.

### P3. Linie z pliku przystanków równolegle z listą miasta (`lib/warsaw.js` i `lib/handler.js`, `fetchStopDepartures` z `knownLines`)
- Funkcja bierze linie słupka z `przystanki.json` (plik i tak jest w paczce dla `/api/przystanki`) i od razu pyta o ich odjazdy. Lista linii miasta idzie równolegle i decyduje o wyniku: linie spoza listy są odrzucane, brakujące dopytywane.
- Gdy lista miasta zawiedzie, wynik powstaje z linii GTFS i ma `linesFrom: "rozkład GTFS"`. Taka odpowiedź nie trafia do cache.
- **Zysk:** jeden etap zamiast dwóch na krytycznej ścieżce (~0,3–0,5 s mniej przy zdrowym API) i jedna okazja do zawieszenia mniej [Prawdopodobne].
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
| R1 | **Odjazdy z GTFS zamiast z API miasta**: nocny cron i tak pobiera i parsuje GTFS (`/api/odswiez-trasy`). Wyliczyć rozkład per zespół na dany dzień i trzymać w R2 albo Vercel Blob, jeden plik na zespół | API miasta znika z krytycznej ścieżki; odjazdy zawsze z CDN, ~50–150 ms | L | Faza 5 potrzebuje **brygady**. Czy GTFS ZTM ją zawiera (np. w `trip_id` albo `block_id`), nie sprawdziłem [Zgaduję]. KV odpada: ok. 2900 zapisów na dobę przekracza darmowy limit [Prawdopodobne]. Strategicznie najlepsze, ale zacząć od sprawdzenia brygady |
| R2 | **Wstępne pobranie odjazdów**: po otwarciu panelu przystanku pobrać od razu słupki zespołu (mediana 2), a po pokazaniu listy najbliższych pierwszy słupek najbliższego zespołu | „Odjazdy” otwierają się natychmiast | S | Sensowne dopiero po P1 i P2, inaczej mnoży zapytania do miasta (darmowy Worker: 100 tys. wywołań na dobę) |
| R3 | **Ulubione przystanki offline**: zapisać ostatnie odjazdy ulubionych w `localStorage` z datą, pokazać od razu, odświeżyć w tle | 0 ms dla najczęstszego przypadku użycia | S | Dane rozkładowe, więc wczorajszy zapis jest bezużyteczny; klucz z datą |
| R4 | **Rozproszenie zapytań w Workerze**: jeden zasób `slupek-wszystko`, Worker sam pyta o linie i odjazdy, a odpowiedzi kesuje Cache API Cloudflare | mniej wywołań Workera (1 zamiast ~3,8), cache współdzielony między regionami Vercel | M | Robić razem z P1 albo zamiast P3, jeśli limit Workera stanie się problemem |
| R5 | **Monitoring czasów zawsze, nie tylko przy awarii**: dopisać czasy do artefaktu albo podsumowania z historią i dodać `/api/odjazdy` do `check-production.js` | prawdziwy udział zawieszeń, dowód skuteczności P1 | S | Dziś czasy z udanych kontroli giną w podsumowaniu przebiegu |
| R6 | `Cache-Control` dla `/data/*` (np. `max-age=3600, stale-while-revalidate=86400`) | brak rewalidacji pliku 104 KB przy każdej wizycie | S | Domyślna polityka Vercela dla plików statycznych wymusza rewalidację [Prawdopodobne] |
| R7 | Odchudzenie `przystanki.json` (np. linie jako indeksy w słowniku) | −30–40% rozmiaru [Zgaduję] | S | Niski priorytet: plik nie jest wąskim gardłem po P4 |

### Czego nie zalecam

- **Używania `/api/przystanki` w aplikacji do listy najbliższych.** Byłoby szybciej przy pierwszym otwarciu (3 KB zamiast 104 KB), ale pozycja użytkownika trafiłaby na serwer i do logów Vercela. Łamie to zasadę „pozycja nie opuszcza przeglądarki” z README. Widżet to inna sprawa: nie ma wyjścia.
- **Wołania Workera bezpośrednio z przeglądarki.** Wymagałoby publicznego Workera bez sekretu i zmiany CSP, a zysk to jeden skok rzędu kilkudziesięciu ms. Problemem jest limit 20 s, nie liczba skoków.
- **Podnoszenia limitu czasu albo dokładania ponowień w `lib/warsaw.js`.** Ponowienie po 20 s już działa. Trzeba skrócić czekanie, a nie dodawać kolejnych prób.

## 7. Plan wdrożenia i weryfikacji

1. **Pomiar „przed”** z Twojego komputera: `node waweye/scripts/pomiar-przystankow.js https://waweye.vercel.app 20`. Zapisz wynik.
2. Przegląd PR i ręczna lista regresji: menu „Przystanki” → „Najbliższe przystanki” na iPhonie i Androidzie, odjazdy 2–3 słupków.
3. Scalenie. Uwaga: zmiana w `worker/` uruchamia automatyczne wdrożenie Workera. Po wdrożeniu `cloudflare-ops.js test-workera` (jak dotąd).
4. **Pomiar „po”** tym samym skryptem po ok. 1 h i po dobie (cache się wypełnia). Oczekiwane: mediana pierwszego wywołania odjazdów wyraźnie niższa, zero wywołań ≥ 15 s, drugie wywołanie z `x-vercel-cache: HIT`.
5. Przez kilka dni obserwuj monitoring: czasy ~20 s dla pojazdów i parkingów powinny zniknąć (P1 działa też tam).
6. Decyzja o R1: najpierw sprawdzić, czy GTFS ZTM zawiera brygadę.

Wycofanie: każdy prototyp to osobny, mały fragment kodu. P1 to jedna funkcja w Workerze (`HEDGE_MS`, `HEDGE_LIST_MS`), P2 to jedna linia nagłówka. Dotychczasowa procedura z `README.md` (rollback Vercela i ręczne wdrożenie Workera) wystarcza.

## 8. Otwarte pytania

- Jaki jest prawdziwy udział zawieszeń na pojedyncze zapytanie? Odpowie R5 albo skrypt z §7.
- Czy drugie zapytanie po 2,5 s naprawdę omija 522? Wnioskuję to z tego, że dzisiejsze ponowienie po 20 s przechodzi szybko [Prawdopodobne]. Potwierdzi pomiar „po”.
- O której miasto zmienia dzień rozkładowy w odjazdach (P2)?
- Usterka zastana, niezwiązana z wydajnością: po północy lista z poprzedniego dnia (pamięć przeglądarki albo cache) podaje poranne kursy tamtego dnia jako dzisiejsze. P2 tego nie pogarsza, bo dzień kończy się o 03:00, ale warto to sprawdzić.
