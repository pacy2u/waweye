# wawEye – plan: przystanki (warstwa, panel, odjazdy)

Stan na **2026-12-16**. Fazy 0–5 są w kodzie w pierwszej wersji (tabela w §4). Znaczniki pewności: [Pewne] sprawdzone w repozytorium, [Prawdopodobne] silne przesłanki, [Zgaduję] luka w danych.

## 1. Decyzje właściciela (2026-12-15)

| Decyzja | Skutek |
|---|---|
| **Osobny przycisk „Przystanki”** w kolumnie pod przyciskami zoomu, analogiczny do przycisku „Strefy” (menu rozwijane w lewo) | Chipy Autobusy/Tramwaje/Metro zostają dwustanowe, bez cyklu stanów. Strefy nie zmieniają nazwy. |
| Wykorzystać trzy zbiory miejskie: lokalizacja przystanków, linie dostępne na przystanku, odjazdy linii z przystanku | Patrz sekcja 3. |

Odrzucone: wielostanowe chipy pojazdów (nieodkrywalne, mieszają widoczność pojazdów z widocznością przystanków, `aria-pressed` jest dwustanowy, metro jest już sprzężone z tramwajem). Odrzucone: wspólne menu „Warstwy” z przełącznikiem przystanków (rozrasta się o ulubione i najbliższe).

## 2. Interfejs

**Przycisk „Przystanki”** (`#stops-btn`, kopia wzorca `#zones-btn`: 34×34 px, kolumna po prawej pod zoomem, `aria-expanded`, Esc zamyka, pomarańczowy, gdy warstwa włączona). Ikona: słupek przystanku. Otwarcie jednego menu (Strefy albo Przystanki) zamyka drugie.

Menu „Przystanki” (`#smenu`):
- przełącznik „Pokaż przystanki” (domyślnie włączony, zapamiętany w `localStorage`, klucz `waweye.przystanki`) z przyciskiem „i” (od jakiego zoomu, odjazdy wg rozkładu);
- zakres: „Linie widocznych pojazdów” (domyślnie; przystanki linii z włączonych chipów Autobusy i Tramwaje) albo „Wszystkie”;
- notka „Przystanki widać od zoomu 15” (przy niższym zoomie wiersz pokazuje „przybliż mapę”);
- później: „Najbliższe przystanki” (lokalizacja), „Ulubione”.

**Panel przystanku**: nazwa i zespół, słupki z kierunkiem, plakietki linii (dotknięcie pokazuje trasę linii), lista odjazdów „wg rozkładu” (faza 4), później pojazdy zbliżające się (faza 5). To siódmy panel, więc najpierw wspólny komponent panelu (D5 w ROADMAPIE).

**Panel pojazdu**: „następny przystanek”; przystanki na trasie klikalne (dziś tylko nazwa po najechaniu).

Do sprawdzenia na telefonie w poziomie: wysokość kolumny (zoom + Strefy + Przystanki + lokalizacja) [Zgaduję: może być za wysoka].

## 3. Dane

| Zbiór | Użycie | Sposób |
|---|---|---|
| Lokalizacja przystanków | warstwa na mapie | skrypt `scripts/przystanki.js` (jak `scripts/metro.js` i `scripts/trasy.js`), wynik `public/data/przystanki.json`, grupowanie po zespole, workflow odświeżania jak `waweye-dane-metra.yml`; ładowany dopiero przy zoomie ≥ 14 |
| Linie dostępne na przystanku | plakietki linii, filtr „linie widocznych pojazdów” | **zbiór jest zapytaniem per słupek**, nie plikiem zbiorczym (patrz „Specyfikacja zbiorów”); do pliku statycznego wyliczyć linie z GTFS `stop_times` (odświeżanie i tak je czyta), a zbiór miejski zostawić do panelu na żądanie |
| Odjazdy linii z przystanku | lista odjazdów | na żądanie: Worker `?resource=odjazdy`, `/api/odjazdy?zespol=&slupek=`, cache CDN; zapytania per linia na słupku łączone po stronie serwera |

Ustalenia z kodu [Pewne]:
- Warianty tras mają przystanki tylko jako `[nazwa, lat, lon]` (`scripts/trasy.js:83`), bez identyfikatora. Żeby klik w przystanek na trasie otwierał panel, **dopisać `stop_id` do wariantów** (zmienia hasze ok. 250 linii, jednorazowy zapis całego KV; sprawdzić limit zapisów) albo dopasować po współrzędnych. Plan: `stop_id`.
- Metra nie ma ani w GTFS, ani w tych zbiorach; stacje zostają w panelu metra.

### Specyfikacja zbiorów (z katalogu dane.um.warszawa.pl, wklejona przez właściciela 2026-12-15) [Pewne]

Wszystkie trzy: JSON, aktualizacja codziennie, licencja CC BY, dostawca ZTM. Wywołania `POST https://dane.um.warszawa.pl/api/action/<nazwa>` z nagłówkiem `Authorization: <token>` (surowy token, jak w `lib/warsaw.js`) i `Content-Type: application/json`.

| Zbiór | Endpoint | Parametry | Odpowiedź |
|---|---|---|---|
| Lokalizacja przystanków komunikacji miejskiej | `get_ztm_przystanki_komunikacji_miejskiej` | brak (zbiorczy); strona katalogu wspomina też parametr `apikey` (GUID), a przykład używa `Authorization`, więc dokumentacja jest niespójna | lista rekordów `values`, każdy to pary `key`/`value`: `zespol` („1001”), `slupek` („01”), `nazwa_zespolu`, `id_ulicy`, `szer_geo`, `dlug_geo` (teksty); dokumentacja podaje też `kierunek` i `obowiazuje_od`, ale **próbka ich nie zawiera** (patrz „Wyniki fazy 0”) |
| Linie dostępne na przystanku | `get_ztm_lista_linii_na_przystanku` | `busstopId` (zespół), `busstopNr` (słupek) | lista `{values:[{key:"linia", value:"23"}]}`, jedna linia na element |
| Odjazdy linii z przystanku | `get_ztm_odjazdy_linii_z_przystanku` | `busstopId`, `busstopNr`, `line` | lista rekordów (tablice par `key`/`value`): `czas` („06:46:00”), `brygada`, `kierunek`, `trasa`, `symbol_1`, `symbol_2` |

Skutki dla planu:
- **Linie i odjazdy są tylko per słupek (i per linia dla odjazdów).** Pełny zrzut linii to ok. 8 tys. zapytań, więc statyczną listę linii budujemy z GTFS, a zbiór miejski służy do panelu na żądanie. Lista odjazdów jednego słupka to 1 zapytanie o linie + N zapytań o odjazdy (**N+1 potwierdzone**), więc cache CDN i łączenie po stronie serwera są obowiązkowe.
- Odjazdy nie mają parametru daty ani dnia: nie wiadomo, czy zwracają dziś, czy cały rozkład [Zgaduję: dziś]; sprawdzić na próbce. `czas` może przekraczać 24:00 (kursy nocne) [Zgaduję].
- Pola liczbowe są tekstami. **`zespol`+`slupek` nie jest `stop_id` z GTFS** (wyjaśnione 2026-12-15, patrz „Wyniki uruchomienia na pełnych danych”).
- Zbiór przystanków w próbce nie ma `kierunek`, więc słupki podpisujemy kierunkiem z GTFS; `id_ulicy` jest, ale bez słownika ulic niewiele daje.

### Wyniki fazy 0: próbka z API (właściciel, 2026-12-15) [Pewne]

Zapytania z komputera właściciela z prawdziwym kluczem działają; wcześniejsza „Strona zablokowana” pochodziła z przykładowego tekstu zamiast klucza w nagłówku. Z sesji Claude’a API wciąż zwraca 502, więc zrzut pełnego zbioru i weryfikacja względem GTFS wymagają uruchomienia na komputerze właściciela albo w Workerze.

- **Przystanki:** odpowiedź to tablica `[{"values":[{"key","value"},…]}]` (bez zewnętrznego obiektu). W pierwszych 12 rekordach **brak `kierunek` i `obowiazuje_od`**, choć dokumentacja je podaje; są tylko `zespol`, `slupek`, `nazwa_zespolu`, `id_ulicy`, `szer_geo`, `dlug_geo`. Kolejność rekordów jest dowolna, współrzędne to teksty („52.2103”). Kierunek słupka trzeba więc brać z GTFS (nagłówki kursów), nie ze zbioru.
- **Linie:** `[{"values":[{"key":"linia","value":"20"}]},…]`. Dla zespołu 5070, słupka 03: 20, 23, 24 i 19 (dokumentacja podaje trzy, więc przykład jest nieaktualny). **Brak informacji o rodzaju pojazdu** (autobus/tramwaj), a numery się mieszają, więc rodzaj bierzemy z indeksu tras GTFS.
- **Odjazdy:** `[[{"key","value"},…],…]`, jedna tablica na kurs: `czas` („HH:MM:SS”), `brygada` („015”, „1”, „013”: **niejednolite zera wiodące**), `kierunek`, `trasa`, `symbol_1`, `symbol_2` (w próbce `null`). **Kolejność jest losowa** (08:05, 09:16, 13:41, 05:42, …), więc trzeba sortować. W próbce jest cały dzień od 05:42 do 20:44 i dalej, nie „najbliższe odjazdy”; filtr „od teraz” robimy po naszej stronie. Czy to dziś, czy inny dzień rozkładowy: nie wiadomo (brak parametru daty). Czasów po 24:00 w próbce nie widać (próbka ucięta).
- **Wniosek o dużym znaczeniu:** `brygada` z odjazdów odpowiada polu `Brigade` z API pojazdów, które aplikacja już czyta (`lib/warsaw.js:46`, panel pojazdu). Dopasowanie linia + brygada daje odjazd → konkretny pojazd, czyli **prawdziwe „pojazd jedzie na ten przystanek” i szacowanie opóźnienia** (faza 5 staje się tańsza i dokładniejsza, niż zakładał plan). Do sprawdzenia: zera wiodące i format brygady po obu stronach.

### Wyniki uruchomienia na pełnych danych (właściciel, 2026-12-15) [Pewne]

- Zbiór przystanków: **7004 rekordy, 2932 zespoły, 6980 słupków**; 24 rekordy odrzucone (brak numeru zespołu, słupka albo nazwy); plik `przystanki.json` ma 593 KB przed kompresją. Wcześniejsze szacunki (4,5 tys. zespołów, 8 tys. słupków) były za wysokie.
- Linie przypisano do 6670 z 6980 słupków (96%) z 317 plików tras.
- **`stop_id` w GTFS to zwykły numer porządkowy** (`1`, `2`, `3`…), `stop_code` to numer słupka w zespole (`01`), a numeru zespołu w GTFS nie ma. Pierwotne założenie „zespół_słupek” było błędne. Klucz łączący GTFS ze zbiorem miejskim to **nazwa + numer słupka (`stop_code`) + położenie (do 40 m)**.
- Skutek w kodzie: `scripts/przystanki.js` przyjmuje opcjonalny drugi argument, `stops.txt` z GTFS. Każdy wiersz `stops.txt` jest raz dopasowany do słupka (przy kilku bliskich słupkach o tej samej nazwie wygrywa ten, którego numer równa się `stop_code`), a słupek dostaje listę swoich identyfikatorów GTFS (`g`). Dzięki temu przystanek trasy (4. element: `stop_id`) przechodzi do słupka dokładnie, bez zgadywania po położeniu. Bez `stops.txt` zostaje dopasowanie po nazwie i położeniu.

Nadal otwarte: ile przystanków z `stops.txt` da się dopasować do słupków (raport po uruchomieniu z `stops.txt`), co to za 24 odrzucone rekordy i 75 przystanków tras bez dopasowania, godziny po 24:00 w odjazdach i limity zapytań.

Założenia do zweryfikowania na próbce [Zgaduję]:
- liczby: ok. 4,5 tys. zespołów i 8 tys. słupków; rozmiar pliku po gzip rzędu kilkuset KB;
- limity zapytań i token (to samo API zwraca już błędy 522, `STAN_PRAC_I_OTWARTE_WATKI.md`, wątek 1).

Ryzyka:
- odjazdy ze zbioru to rozkład, nie czas rzeczywisty; panel zawsze mówi „wg rozkładu”;
- dane rozkładowe wygasają (GTFS ok. 10 dni); data ważności jak w panelu trasy;
- pełne odjazdy per słupek w KV odpadają (pula zapisów, rzędu tysięcy kluczy);
- renderowanie kilku tysięcy znaczników: rysować tylko przystanki w widoku, od zoomu 15, jeden znacznik na zespół [Zgaduję: sprawdzić, czy mapa używa renderera canvas].

### Wyniki odjazdów na produkcji (właściciel, 2026-12-15, słupek 5070/03) [Pewne]
- Zbiór zwraca **cały dzień rozkładowy** (tu 04:50–24:05, `sec` do 86700), około 300 kursów dla czterech linii; filtr „od teraz” po stronie aplikacji jest więc potrzebny i działa. Nocne kursy po północy (np. 25:23) wyświetlają się jako 01:23.
- **Błąd 522 z Cloudflare FRA** wystąpił na początku (kilka słupków, telefon i komputer), przy czym to samo wywołanie z komputera właściciela dawało 200 w 0,23 s; później ustąpił samoistnie [Zgaduję: chwilowy kłopot po stronie miasta]. Panel pokazuje powód i przycisk „Spróbuj ponownie”; Worker opisuje błąd czasem, serwerem i początkiem strony (#130).
- **Kierunek `R1(W)`, `R2(P)`, `R5(A)`** przy trasach `TZ-…` to kody zajezdni (zjazdy), nie przystanki docelowe; zwykłe kursy mają `TP-…` i nazwę przystanku. Panel pisze „Zjazd do zajezdni R1” [Zgaduję: znaczenie `TZ-` wnioskowane ze wzorca, nie z dokumentacji ZTM].
- **Brygada w API pojazdów** (próbka z `/api/vehicles`, 2026-12-15): ten sam mieszany zapis co w odjazdach, np. „9”, „30”, „13” obok „035”, „016”, „036” (tramwaje) i „573” (autobus); nigdy nie widać obu zapisów tej samej liczby w jednej linii, więc porównanie liczbowe jest jednoznaczne [Prawdopodobne].
- **Brygada:** w obrębie linii numery 1–N są bez zer wiodących, a kolejne z zerami (linia 24: 1–12 i 013–018; linia 23: 1–9 i 010–012); ta sama liczba nie występuje w obu zapisach. Zdjęcie zer wiodących (porównanie liczbowe) jest więc bezpieczne dla fazy 5 [Prawdopodobne]; format `Brigade` w API pojazdów nadal do sprawdzenia.

## 4. Fazy

| # | Zakres | Rozmiar | Warunek startu |
|---|---|---|---|
| 0 | **Weryfikacja zbiorów na próbce** (pola, klucz do GTFS, liczności, limity) | S – **częściowo zrobione 2026-12-15** (formaty i różnice względem dokumentacji, patrz „Wyniki fazy 0”); reszta (rozmiar, zgodność z GTFS, limity) w raporcie `scripts/przystanki.js` | próbka od właściciela (jest) |
| 1 | `stop_id` w trasach, `scripts/przystanki.js`, `przystanki.json`, testy, workflow odświeżania. **Zrobione w kodzie 2026-12-15** (#123, poprawka dopasowania do GTFS w kolejnym PR); `przystanki.json` powstaje przy uruchomieniu skryptu z kluczem (nie da się z sesji Claude’a): `node waweye/scripts/przystanki.js odpowiedz.json stops.txt`. Wspólny komponent panelu (D5) przeniesiony do fazy 2: klasa `.sheet` już wspólnie obsługuje zwijanie, brakuje wspólnego zamykania pozostałych paneli i wspólnego CSS pozycji, a to najtaniej zrobić razem z panelem przystanku | M | faza 0 |
| 2 | Wspólne zamykanie paneli i wspólny CSS pozycji (reszta D5), przycisk i menu „Przystanki”, warstwa od zoomu 15, panel z liniami (bez odjazdów), klikalne przystanki na trasie, „następny przystanek” w panelu pojazdu | M – **zrobione w kodzie 2026-12-15** (przycisk, menu, warstwa od zoomu 15, panel ze słupkami i liniami, wspólne zamykanie paneli, klikalne przystanki na trasie); **jeszcze nie**: „następny przystanek” w panelu pojazdu i wspólny CSS pozycji paneli (zostały osobne reguły na panel) | M | faza 1 |
| 3 | „Najbliższe przystanki” (lokalizacja) i ulubione (`localStorage`). **Zrobione w kodzie 2026-12-16**: obie listy w menu „Przystanki”, gwiazdka w panelu przystanku, ulubiony to cały zespół | S | faza 2 |
| 4 | Odjazdy wg rozkładu: Worker, `/api/odjazdy`, lista w panelu | M – **zrobione w kodzie 2026-12-15**: Worker `?resource=slupek-linie` i `slupek-odjazdy` (POST z słupkiem do API miasta), `lib/warsaw.js` `fetchStopDepartures` (linie słupka, potem po jednym zapytaniu na linię, scalone i posortowane), `/api/odjazdy?zespol=&slupek=` (cache CDN 30 min, odpowiedź częściowa bez cache), przycisk „Odjazdy” przy każdym słupku w panelu (6 najbliższych od teraz wg czasu warszawskiego, „wg rozkładu, nie na żywo”). **Niezweryfikowane na prawdziwych danych** (API miasta nie odpowiada z sesji Claude’a): czy zbiór zwraca dziś, czy inny dzień rozkładowy; testy na danych w kształcie z próbek | faza 0; kolejność względem 3 dowolna |
| 5 | Pojazdy zbliżające się do przystanku: dopasowanie odjazdu do pojazdu po linii i **brygadzie** (`Brigade` z API pojazdów), uzupełnione rzutowaniem pozycji na kształt trasy (logika z `prognoza.js`); z tego też szacowane opóźnienie | M–L – **pierwsza wersja zrobiona w kodzie 2026-12-15**: przy odjeździe w panelu przycisk „numer pojazdu · odległość”, gdy pojazd tej linii i brygady (porównanie liczbowe, bez zer wiodących) jest na wariancie trasy przechodzącym przez słupek (przystanek trasy z `stop_id` słupka) i jeszcze go nie minął; dotknięcie wybiera pojazd. Odległość wzdłuż trasy, odświeżana z odczytami pojazdów. **Jeszcze nie:** szacowanie opóźnienia; wymaga `stop_id` w trasach z magazynu KV (po nocnym odświeżeniu), pliki lokalne ich nie mają | fazy 2 i 4 |

Każda faza: testy jednostkowe i E2E, wpis w `README.md`, `LISTA_REGRESJI_RECZNEJ.md` i `ROADMAPA.md`.

## 5. Kryteria zakończenia faz 2 i 4

- Faza 2: przystanki widać od zoomu 15, znikają po wyłączeniu w menu, zakres „linie widocznych pojazdów” reaguje na chipy Autobusy/Tramwaje, panel działa na klawiaturze i w czytniku ekranu (axe w E2E bez błędów `serious`/`critical`), menu Strefy i Przystanki nie otwierają się naraz.
- Faza 4: lista odjazdów pokazuje najbliższe kursy z rozkładu i etykietę „wg rozkładu”; błąd API miasta (np. 522) pokazuje komunikat zamiast pustej listy.
