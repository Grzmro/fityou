/** Badania, na których stoją reguły aplikacji. Zmieniasz regułę w kodzie, zmień też wpis tutaj. */
export interface Paper {
  label: string;
  title: string;
  url: string;
}
export interface Evidence {
  id: string;
  topic: string;
  /** Uproszczona ocena: ile można na tym oprzeć. */
  certainty: 'mocne' | 'średnie' | 'słabe';
  rule: string;
  finding: string;
  limits: string;
  papers: Paper[];
}
const doi = (label: string, title: string, id: string): Paper => ({ label, title, url: `https://doi.org/${id}` });

export const EVIDENCE: Evidence[] = [
  {
    id: 'dlugosc', topic: 'Długość biegów', certainty: 'średnie',
    rule: 'Plan nie wydłuża biegu o więcej niż 10% względem najdłuższego z 30 dni. Po większym skoku dostajesz ostrzeżenie.',
    finding: 'U 5205 biegaczy pojedynczy bieg dłuższy o 10–30% wiązał się z ryzykiem kontuzji większym o 64%, a ponad dwukrotnie dłuższy z większym o 128%. Porównywanie tygodni ze sobą niczego takiego nie pokazało.',
    limits: 'To obserwacja, nie eksperyment. Powtarzane co tydzień skoki o 10% też mogą być za duże.',
    papers: [doi('Frandsen i in. 2025', 'How much running is too much? Identifying high-risk running sessions in a 5200-person cohort study', '10.1136/bjsports-2024-109380')],
  },
  {
    id: 'taper', topic: 'Odpuszczanie przed startem', certainty: 'mocne',
    rule: 'Dwa tygodnie przed startem, trzy przed maratonem. Objętość spada średnio o około połowę, a krótkie akcenty i liczba treningów zostają.',
    finding: 'Najlepiej wypadają około 2 tygodnie z objętością mniejszą o 41–60% i bez zmiany intensywności oraz częstotliwości. Wśród 158 tysięcy maratończyków amatorów najlepszy wynik miało zdyscyplinowane 3-tygodniowe odpuszczanie: około 5,5 minuty.',
    limits: 'Metaanalizy opierają się głównie na zawodnikach. Dane z maratonów pokazują związek, nie przyczynę.',
    papers: [
      doi('Bosquet i in. 2007', 'Effects of tapering on performance: a meta-analysis', '10.1249/MSS.0B013E31806010E0'),
      doi('Wang i in. 2023', 'Effects of tapering on performance in endurance athletes: a systematic review and meta-analysis', '10.1371/journal.pone.0282838'),
      doi('Smyth i Lawlor 2021', 'Longer disciplined tapers improve marathon performance for recreational runners', '10.3389/fspor.2021.735220'),
    ],
  },
  {
    id: 'gotowosc', topic: 'Samopoczucie i HRV', certainty: 'średnie',
    rule: 'Poranna ankieta waży w gotowości najwięcej. HRV to średnia z 7 dni porównana z Twoją normą z 28 dni; poniżej normy zdejmuję akcent, chyba że czujesz się wyraźnie dobrze.',
    finding: 'W przeglądzie 56 badań własna ocena samopoczucia reagowała na obciążenie czulej i bardziej spójnie niż pomiary. Trening sterowany HRV daje małą przewagę nad stałym planem.',
    limits: 'Dokładne wagi składników gotowości są moim wyborem, nie wynikiem badania.',
    papers: [
      doi('Saw i in. 2015', 'Monitoring the athlete training response: subjective self-reported measures trump commonly used objective measures', '10.1136/bjsports-2015-094758'),
      doi('Manresa-Rocamora i in. 2021', 'Heart rate variability-guided training for enhancing cardiac-vagal modulation, aerobic fitness, and endurance performance', '10.3390/ijerph181910299'),
    ],
  },
  {
    id: 'sen', topic: 'Sen', certainty: 'średnie',
    rule: 'Noc do 6 godzin wyraźnie obniża gotowość, a aplikacja radzi odłożyć testy i rekordy.',
    finding: 'Po nocy do 6 godzin wyniki sportowe spadały średnio o 7,6%, a w wysiłkach wytrzymałościowych o 5,6%.',
    limits: 'Badania dotyczą pojedynczych nocy, a różnice między ludźmi są duże.',
    papers: [doi('Craven i in. 2022', 'Effects of acute sleep loss on physical performance: a systematic and meta-analytical review', '10.1007/s40279-022-01706-y')],
  },
  {
    id: 'strefy', topic: 'Strefy tętna i test 30 minut', certainty: 'mocne',
    rule: 'Strefy liczę od zmierzonego progu, a szacunek z HRmax jest tylko na start. LT1 z laboratorium wyznacza górę Z2. Przy teście pokazuję błąd ±8 bpm.',
    finding: 'U 100 osób drugi próg wypadał między 75 a 97% HRmax, a pierwszy między 60 a 90%, więc stały procent wielu osobom nie pasuje. Test 30 minut trafia w tętno progowe biegaczy z błędem około 8 bpm.',
    limits: 'Na rowerze ten test zawyżał próg o 6–7 bpm. Akcenty rowerowe zaczynaj od dołu strefy.',
    papers: [
      doi('Iannetta i in. 2020', 'A critical evaluation of current methods for exercise prescription in women and men', '10.1249/MSS.0000000000002147'),
      doi('McGehee i in. 2005', 'A comparison of methods for estimating the lactate threshold', '10.1519/15444.1'),
      doi('Partridge i in. 2016', 'Field test for estimation of lactate threshold heart rate: the 30-minute cycling time trial', '10.1249/01.mss.0000487116.92752.21'),
    ],
  },
  {
    id: 'dfa', topic: 'Progi z opaski (DFA α1)', certainty: 'słabe',
    rule: 'Szukam ich tylko w pierwszym narastającym wysiłku i przy najwyżej 3% błędnych uderzeń. LT1 z opaski jest orientacją i nie przesuwa stref. LT2 zastępuje dopiero szacunek z HRmax.',
    finding: 'Średnio metoda zgadza się z laboratorium, ale u pojedynczej osoby różnica sięga około 12 bpm. Po wcześniejszym zmęczeniu zaniżała próg średnio o 12 bpm.',
    limits: 'Wynik zależy od opaski, artefaktów i protokołu.',
    papers: [
      doi('Van Hooren i in. 2023', 'Correlation properties of heart rate variability to assess the first ventilatory threshold and fatigue in runners', '10.1080/02640414.2023.2277034'),
      doi('Rogers i in. 2021', 'Influence of artefact correction and recording device type on the practical application of a non-linear heart rate variability biomarker', '10.3390/s21030821'),
      doi('Kaufmann i in. 2023', 'Heart rate variability-derived thresholds for exercise intensity prescription in endurance sports', '10.1186/s40798-023-00607-2'),
      doi('Tanner i in. 2024', 'Agreement between heart rate variability-derived vs. ventilatory and lactate thresholds', '10.1186/s40798-024-00768-8'),
    ],
  },
  {
    id: 'hrmax', topic: 'HRmax z wieku', certainty: 'mocne',
    rule: 'Bez pomiaru liczę 208 − 0,7 × wiek i pokazuję błąd ±11 bpm. Wpisana wartość lub szczyt z treningów ma pierwszeństwo.',
    finding: 'Wzór powstał z 351 badań. W osobnej próbie 3320 osób wiek przewidywał HRmax z błędem około 11 bpm, a ten wzór zaniżał je średnio o 6.',
    limits: 'Zostawiam ostrożniejszy wzór: zaniżone strefy są bezpieczniejsze niż zawyżone.',
    papers: [
      doi('Tanaka i in. 2001', 'Age-predicted maximal heart rate revisited', '10.1016/S0735-1097(00)01054-8'),
      doi('Nes i in. 2011', 'Age-predicted maximal heart rate in 3320 healthy subjects; the HUNT Fitness Study', '10.1249/01.MSS.0000401736.29252.38'),
    ],
  },
  {
    id: 'intensywnosc', topic: 'Rozkład intensywności', certainty: 'średnie',
    rule: 'Około 80% czasu spokojnie. Przez większość sezonu więcej pracy na progu niż na VO₂max, a u zaawansowanych przed krótkim startem odwrotnie.',
    finding: 'Model piramidalny i spolaryzowany dają w sumie podobne efekty; amatorom częściej służy pierwszy, zawodnikom drugi. U dobrze wytrenowanych biegaczy najwięcej dała kolejność: najpierw piramida, potem polaryzacja.',
    limits: 'Badanie kolejności objęło 60 mężczyzn, a wiele zmian mieściło się w błędzie pomiaru.',
    papers: [
      doi('Rosenblat i in. 2025', 'Which training intensity distribution intervention will produce the greatest improvements in maximal oxygen uptake and time-trial performance in endurance athletes?', '10.1007/s40279-024-02149-3'),
      doi('Filipas i in. 2021', 'Effects of 16 weeks of pyramidal and polarized training intensity distributions in well-trained endurance runners', '10.1111/sms.14101'),
    ],
  },
  {
    id: 'interwaly', topic: 'Interwały VO₂max', certainty: 'średnie',
    rule: 'Powtórzenia po 3 minuty. Zwykle 5 lub więcej, czyli od 15 minut pracy; mniej, gdy trening musi być krótki albo zbliża się start.',
    finding: 'W 53 badaniach najwięcej dawały powtórzenia od 2 minut, co najmniej 15 minut pracy w treningu i minimum 4 tygodnie regularności.',
    limits: 'Efekt był większy u osób niewytrenowanych niż u sportowców.',
    papers: [doi('Wen i in. 2019', 'Effects of different protocols of high intensity interval training for VO2max improvements in adults', '10.1016/j.jsams.2019.01.013')],
  },
  {
    id: 'maraton', topic: 'Prognoza maratonu', certainty: 'średnie',
    rule: 'Poza krótszym wynikiem liczy się Twój tygodniowy kilometraż. Typowy błąd to około 15 minut.',
    finding: 'U 2303 amatorów klasyczny przelicznik działał do półmaratonu, a w maratonie mniej więcej połowie osób obiecywał czas lepszy o co najmniej 10 minut. Kilometraż poprawiał prognozę.',
    limits: 'Wzór powstał z ankiet. Upał, trasa i jedzenie w biegu potrafią zmienić więcej niż on sam.',
    papers: [
      doi('Vickers i Vertosick 2016', 'An empirical study of race times in recreational endurance runners', '10.1186/s13102-016-0052-y'),
      { label: 'Dracopoulos 2017', title: 'A better predictor of marathon race times based on neural networks (wzór i błąd na danych testowych)', url: 'https://ddracopo.github.io/papers/sgai2017_marathon_prediction.pdf' },
    ],
  },
  {
    id: 'sila', topic: 'Siła dla biegaczy', certainty: 'średnie',
    rule: 'Trenujący regularnie biegacze dostają cięższe serie po 3–6 powtórzeń i krótkie skoki. Początkujący najpierw uczą się ruchu na lżejszym ciężarze.',
    finding: 'Ciężka siła, od około 80% maksimum, umiarkowanie poprawiała wyniki biegaczy. Łączenie metod, między innymi z plyometrią, dawało większy efekt, ale pewność tego wyniku jest bardzo niska.',
    limits: 'Programy trwały najczęściej 6–11 tygodni, 2–4 razy w tygodniu.',
    papers: [doi('Llanos-Lagos i in. 2024', 'The effect of strength training methods on middle-distance and long-distance runners’ athletic performance', '10.1007/s40279-024-02018-z')],
  },
  {
    id: 'kolejnosc', topic: 'Siła i bieganie jednego dnia', certainty: 'średnie',
    rule: 'Przy jednej wspólnej sesji najpierw siła, potem spokojny bieg. W dniu akcentu najpierw bieganie, a siła co najmniej 3 godziny później.',
    finding: 'Siła przed wytrzymałością dawała o 7 punktów procentowych większy przyrost siły nóg, a VO₂max rosło tak samo. Łączenie obu nie szkodziło mięśniom; tracić mogła tylko siła eksplozywna, gdy obie były w jednej sesji.',
    limits: 'Badania dotyczą głównie osób aktywnych rekreacyjnie. Pierwszeństwo biegania w dniu akcentu to reguła trenerska.',
    papers: [
      doi('Eddens i in. 2017', 'The role of intra-session exercise sequence in the interference effect', '10.1007/s40279-017-0784-1'),
      doi('Schumann i in. 2021', 'Compatibility of concurrent aerobic and strength training for skeletal muscle size and function (preprint)', '10.31236/osf.io/e7tvr'),
    ],
  },
  {
    id: 'progresja', topic: 'Dokładanie ciężaru', certainty: 'średnie',
    rule: 'Najpierw dobijasz powtórzenia, potem kilogramy, zwykle z 2 powtórzeniami zapasu.',
    finding: 'Dokładanie powtórzeń i dokładanie ciężaru budowało mięśnie i siłę podobnie. Siła rosła tak samo bez dochodzenia do upadku mięśniowego; masa mięśni rosła bardziej, gdy serie kończyły się bliżej niego.',
    limits: 'Zapas powtórzeń w wielu pracach był szacowany, nie mierzony.',
    papers: [
      doi('Plotkin i in. 2022', 'Progressive overload without progressing load? The effects of load or repetition progression on muscular adaptations', '10.7717/peerj.14142'),
      doi('Robinson i in. 2024', 'Exploring the dose–response relationship between estimated resistance training proximity to failure, strength gain, and muscle hypertrophy', '10.1007/s40279-024-02069-2'),
    ],
  },
];

/** Reguły z praktyki trenerskiej, których badania nie potwierdziły na tyle, żeby na nich polegać. */
export const RULES_OF_THUMB: { title: string; text: string; papers: Paper[] }[] = [
  {
    title: 'Forma, zmęczenie i świeżość (CTL, ATL, TSB)',
    text: 'Wygodny skrót historii treningów, ale takie wskaźniki nie zostały potwierdzone jako miara dawki treningu. Dlatego waży w gotowości tylko 5% i nie służy do ostrzegania przed kontuzją.',
    papers: [doi('Passfield i in. 2022', 'Validity of the training-load concept', '10.1123/ijspp.2021-0536')],
  },
  {
    title: 'Dryf tętna poniżej 5%',
    text: 'Tę granicę podają trenerzy. U 82 303 maratończyków mniejszy i późniejszy dryf szedł w parze z lepszym wynikiem, ale badanie nie wyznaczyło progu 5%.',
    papers: [doi('Smyth i in. 2022', 'Decoupling of internal and external workload during a marathon', '10.1007/s40279-022-01680-5')],
  },
  { title: 'Trzy tygodnie budowy, jeden lżejszy', text: 'Praktyczny rytm planu. Nie znalazłem badania, które wskazuje akurat ten układ jako najlepszy.', papers: [] },
];
