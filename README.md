# fityou.

Dziennik treningowy, analiza formy i osobisty trener. Działa lokalnie: dane leżą w folderze `data` na Twoim komputerze, a serwer odpowiada tylko pod adresem `localhost`.

- **Zegarek Huawei** synchronizuje się przez intervals.icu.
- **Opaska Polar** łączy się bezpośrednio przez Polar AccessLink. Ten sam trening z zegarka i opaski scala się w jeden: trasa z zegarka, tętno z opaski.
- **Strava** wchodzi z archiwum konta, jednym plikiem ZIP.
- **Trener** układa tydzień pod Twój cel, codziennie ocenia gotowość, podpowiada ciężary i komentuje treningi.

## Uruchomienie

Potrzebny jest Node.js 22.13 lub nowszy.

```powershell
npm install
npm run demo   # dane przykładowe, osobna baza
npm start      # Twoje dane
```

Adres: http://localhost:8080. Zatrzymanie: `Ctrl+C`.

Do synchronizacji skopiuj `.env.example` jako `.env` i uzupełnij klucze według opisu poniżej. Po każdej zmianie w `.env` uruchom aplikację ponownie.

## Zegarek Huawei

1. Załóż darmowe konto na [intervals.icu](https://intervals.icu).
2. W **Settings → Connections** połącz HUAWEI Health i zaznacz pobranie ostatniego roku.
3. W aplikacji Huawei Health sprawdź w **Ja → usługi innych firm**, czy Health Service Kit jest połączony.
4. W intervals.icu, w **Settings → Developer Settings**, skopiuj klucz API do `.env` jako `INTERVALS_API_KEY`.
5. Kliknij **Synchronizuj**.

Starszą historię wgrasz z eksportu: w Huawei Health poproś o swoje dane w **Centrum prywatności**, a otrzymany ZIP wgraj w zakładce **Źródła**, podając hasło.

## Opaska Polar

1. Na [admin.polaraccesslink.com](https://admin.polaraccesslink.com) utwórz klienta z adresem przekierowania `http://localhost:8080/api/polar/callback`.
2. Wpisz `POLAR_CLIENT_ID` i `POLAR_CLIENT_SECRET` do `.env`.
3. W zakładce **Źródła** kliknij **Połącz z Polar**.

Polar oddaje tylko treningi wgrane po połączeniu, z ostatnich 30 dni. Starsze wgraj z eksportu konta Polar Flow. Dane pochodzą z Polar Ecosystem.

## Strava

Poproś w ustawieniach konta o archiwum swoich danych i wgraj cały ZIP w zakładce **Źródła**.

Aplikacja celowo nie łączy się z API Stravy. [Zasady API](https://www.strava.com/legal/api_policy) zabraniają używania tych danych z AI, ograniczają analizę i łączenie z innymi źródłami oraz pozwalają przechowywać je najwyżej 7 dni. Archiwum to Twój własny eksport.

## Rozmowa z trenerem (opcjonalna)

Plan, gotowość i uwagi liczą się lokalnie, bez AI. Rozmowa wysyła podsumowanie Twoich danych do Claude i jest wyłączona, dopóki nie wyrazisz zgody w zakładce **Trener**. Korzysta z płatnego API:

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Model to Claude Opus 5.6. Anthropic przechowuje jego zapytania przez 30 dni. Gdy model odmówi odpowiedzi, pytanie może przejąć inny model Claude.

## Jak to liczy

| Co | Jak |
| --- | --- |
| Strefy | Od progu (LTHR), osobno dla biegu, roweru i pływania. Bez pomiaru próg to 90% HRmax i jest oznaczony jako szacunek. LT1 z laboratorium wyznacza górę Z2. |
| Próg | Najmocniejsze równe 30 minut, średnia z ostatnich 20, błąd około ±8 bpm. Obowiązuje dopiero po Twoim zatwierdzeniu. |
| LT1 i LT2 | Zmienność odstępów RR z opaski (DFA α1 = 0,75 i 0,5), tylko z pierwszego narastania tętna i przy najwyżej 3% artefaktów. Błąd u pojedynczej osoby to około ±12 bpm, więc LT1 z opaski nie przesuwa stref. |
| Gotowość | Ankieta 40%, HRV 25% (średnia z 7 dni wobec normy z 28 dni ± pół odchylenia), sen 20%, tętno spoczynkowe 10%, świeżość 5%. |
| Obciążenie | Godzina na progu to 100 pkt. Bez tętna liczy się z RPE. |
| Forma, zmęczenie, świeżość | Średnie wykładnicze obciążenia z 42 i 7 dni oraz ich różnica. |
| Tempa i prognozy | VDOT Danielsa z najlepszego odcinka 3–21 km z ostatnich 120 dni. Maraton także z tygodniowego kilometrażu, z błędem około 15 minut. |
| Plan | Trzy tygodnie budowy i jeden lżejszy. Przed startem 2 tygodnie z mniejszą objętością i krótkimi akcentami, przed maratonem 3. Bieg dłuższy najwyżej o 10% od najdłuższego z 30 dni. |
| Siła | Najpierw powtórzenia, potem ciężar. Biegacze trenujący regularnie dostają cięższe serie i krótkie skoki. |

Źródła, wyniki i ograniczenia każdej reguły są w aplikacji, w zakładce **Badania** (`shared/evidence.ts`).

To narzędzie treningowe, nie medyczne. Przy bólu w klatce, zawrotach głowy, omdleniu albo urazie przerwij trening i skontaktuj się z lekarzem.

## Rozwój

```powershell
npm test
npm run typecheck
```

`server/` to API i analiza, `web/` interfejs, `shared/` wspólne typy. Kopia zapasowa: skopiuj folder `data` przy wyłączonej aplikacji.
