# Roadmap – Wartungsliste

Lebendes Dokument: Funde kommen am selben Tag hinein, Erledigtes wird mit Beleg abgehakt.

## Kompass (aktuelle Schwerpunkte)

1. Eingabe am PC muss ohne Maus flüssig gehen.
2. Oberfläche so einfach, dass ein Kollege sie ohne Erklärung bedient.
3. Ausdruck bleibt immer genau eine DIN-A4-Seite.

## Offen

- [ ] Rückmeldung vom Kollegen zur neuen Tastaturbedienung einholen.
      Abnahme: Er füllt eine komplette Liste nur mit Tastatur aus, ohne nachzufragen.
- [ ] Klickflächen der Zeilen-Knöpfe am Handy (aktuell 30 px) auf 44 px bringen.
      Abnahme: Messung im Test bei 412 px, kleinste Fläche ≥ 44 px, kein Querscrollen.
- [ ] Mehrere Listen speichern (z. B. je Schicht) statt nur einer.
      Abnahme: Liste benennen, wechseln, löschen; Test für Persistenz.
- [ ] Mehrstufiges Rückgängig (Strg+Z außerhalb von Textfeldern).
      Abnahme: drei Aktionen nacheinander rückgängig, Test vorhanden.

## Erledigt

- [x] 2026-12-05 – Tab sprang von „Station“ erst über drei Knöpfe, Enter tat nichts, Fokus ging nach
      „Zeile hinzufügen“/Verschieben verloren. Beleg: Tests „Tab …“, „Enter …“, „Fokus bleibt …“ in `npm test`.
- [x] 2026-12-05 – Datum wird vereinheitlicht (`5.12.26` → `05.12.2026`). Beleg: Test „Datum …“.
- [x] 2026-12-05 – `**fett**` am Zeilenanfang verlor ein Sternchen in der Vorschau. Beleg: Test „Strg+B: fett“.
- [x] 2026-12-05 – Aufzählungspunkte hingen von der Position des Abschnitts ab (nur Abschnitt 1 und 2).
      Jetzt: mehrere Zeilen = Aufzählung, eine Zeile = Fließtext.
- [x] 2026-12-05 – Seitenprüfung meldete am Handy immer „passt“, weil die Vorschau ausgeblendet war.
      Beleg: Test „Mobil 412 px …“.
- [x] 2026-12-05 – Import verwarf die ganze Datei, wenn in einer Zeile ein Feld fehlte. Beleg: Test „Import: unvollständige …“.
- [x] 2026-12-05 – Oberfläche hell und reduziert: eine Akzentfarbe, beschriftete Knöpfe, größere Schrift.

## Genom (was wir gelernt haben – wird nie gelöscht)

- Wird der Editor per `innerHTML` neu aufgebaut, ist der Fokus weg. Jede Aktion muss sagen, welches Feld
  danach den Fokus hat (`pendingFocus`), sonst merkt man es nur mit der Tastatur.
- Knöpfe zwischen zwei Eingabefeldern gehören nicht in die Tab-Reihenfolge; sie brauchen dafür ein Tastenkürzel.
- Was mit `display: none` versteckt ist, lässt sich nicht messen. Für Prüfungen aus dem Bild schieben statt ausblenden.
- Formatierung darf nie von der Position eines Elements abhängen, nur von seinem Inhalt.
- Tastaturverhalten nur mit echten Tastendrücken testen (Playwright `keyboard.press`), nicht mit Funktionsaufrufen.
