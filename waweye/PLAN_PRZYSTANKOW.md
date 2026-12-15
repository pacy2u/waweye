# wawEye – plan: przystanki (warstwa, panel, odjazdy)

Stan na **2026-12-15**. Dokument planistyczny; kodu jeszcze nie ma. Znaczniki pewności: [Pewne] sprawdzone w repozytorium, [Prawdopodobne] silne przesłanki, [Zgaduję] luka w danych.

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
| Linie dostępne na przystanku | plakietki linii, filtr „linie widocznych pojazdów” | w tym samym pliku (statycznie); alternatywnie wyliczone z GTFS `stop_times`, które odświeżanie i tak czyta |
| Odjazdy linii z przystanku | lista odjazdów | na żądanie: Worker `?resource=odjazdy`, `/api/odjazdy?zespol=&slupek=`, cache CDN; zapytania per linia na słupku łączone po stronie serwera |

Ustalenia z kodu [Pewne]:
- Warianty tras mają przystanki tylko jako `[nazwa, lat, lon]` (`scripts/trasy.js:83`), bez identyfikatora. Żeby klik w przystanek na trasie otwierał panel, **dopisać `stop_id` do wariantów** (zmienia hasze ok. 250 linii, jednorazowy zapis całego KV; sprawdzić limit zapisów) albo dopasować po współrzędnych. Plan: `stop_id`.
- Metra nie ma ani w GTFS, ani w tych zbiorach; stacje zostają w panelu metra.

Założenia do zweryfikowania na próbce [Zgaduję]:
- nazwy pól i format odpowiedzi trzech zbiorów (stary interfejs `dbtimetable_get`, nowy `get_…`);
- klucz przystanku „zespół_słupek” zgodny z `stop_id` w GTFS;
- liczby: ok. 4,5 tys. zespołów i 8 tys. słupków; rozmiar pliku po gzip rzędu kilkuset KB;
- odjazdy wymagają osobnego zapytania na każdą linię słupka (N+1);
- limity zapytań i token (to samo API zwraca już błędy 522, `STAN_PRAC_I_OTWARTE_WATKI.md`, wątek 1).

Ryzyka:
- odjazdy ze zbioru to rozkład, nie czas rzeczywisty; panel zawsze mówi „wg rozkładu”;
- dane rozkładowe wygasają (GTFS ok. 10 dni); data ważności jak w panelu trasy;
- pełne odjazdy per słupek w KV odpadają (pula zapisów, rzędu tysięcy kluczy);
- renderowanie kilku tysięcy znaczników: rysować tylko przystanki w widoku, od zoomu 15, jeden znacznik na zespół [Zgaduję: sprawdzić, czy mapa używa renderera canvas].

## 4. Fazy

| # | Zakres | Rozmiar | Warunek startu |
|---|---|---|---|
| 0 | **Weryfikacja zbiorów na próbce** (pola, klucz do GTFS, liczności, limity) | S | dostęp do `dane.um.warszawa.pl` z kluczem (nowa sesja albo próbka wklejona przez właściciela) |
| 1 | Wspólny komponent panelu (D5), potem `scripts/przystanki.js`, `przystanki.json`, testy, workflow odświeżania, `stop_id` w trasach | M | faza 0 |
| 2 | Przycisk i menu „Przystanki”, warstwa od zoomu 15, panel z liniami (bez odjazdów), klikalne przystanki na trasie, „następny przystanek” w panelu pojazdu | M | faza 1 |
| 3 | „Najbliższe przystanki” (lokalizacja) i ulubione (`localStorage`) | S | faza 2 |
| 4 | Odjazdy wg rozkładu: Worker, `/api/odjazdy`, lista w panelu | M | faza 0; kolejność względem 3 dowolna |
| 5 | Pojazdy zbliżające się do przystanku (rzutowanie pozycji na kształt trasy, logika z `prognoza.js`) | L | fazy 2 i 4 |

Każda faza: testy jednostkowe i E2E, wpis w `README.md`, `LISTA_REGRESJI_RECZNEJ.md` i `ROADMAPA.md`.

## 5. Kryteria zakończenia faz 2 i 4

- Faza 2: przystanki widać od zoomu 15, znikają po wyłączeniu w menu, zakres „linie widocznych pojazdów” reaguje na chipy Autobusy/Tramwaje, panel działa na klawiaturze i w czytniku ekranu (axe w E2E bez błędów `serious`/`critical`), menu Strefy i Przystanki nie otwierają się naraz.
- Faza 4: lista odjazdów pokazuje najbliższe kursy z rozkładu i etykietę „wg rozkładu”; błąd API miasta (np. 522) pokazuje komunikat zamiast pustej listy.
