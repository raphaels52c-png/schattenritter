Schattenritter — Drop-In Audio-Dateien (.mp3 oder .ogg)
=========================================================

Dieser Ordner ermöglicht das einfache Nachrüsten eigener Musik- und Sprachdateien.
Der AudioManager prüft beim Zonenwechsel bzw. Dialogstart automatisch zuerst, ob
passende Dateien hier in `public/audio/` liegen (zuerst `.mp3`, danach `.ogg`).
Fehlt eine Datei, fällt das Spiel nahtlos auf das eingebaute Dark-Fantasy-Ambient-Soundbett
(bzw. dezente RPG-Untertitel-Signaltöne) zurück.

Unterstützte Hintergrundmusik (BGM):
------------------------------------
- bgm_menu.mp3 / .ogg           -> Titelbildschirm
- bgm_village.mp3 / .ogg        -> Startdorf & ruhige Dorfatmosphäre
- bgm_forest.mp3 / .ogg         -> Nebeliger Tannenwald / Düsterwald
- bgm_combat.mp3 / .ogg         -> Kampfmusik bei aktiven Gefechten
- bgm_city.mp3 / .ogg           -> Königsstadt Sonnenfeste & Schlossbereich

Optionale Szenen-BGM (nutzen sonst die oben genannten Fallbacks):
- bgm_intro_village.mp3 / .ogg  -> Intro Akt 1 (Fallback: bgm_village)
- bgm_storm.mp3 / .ogg          -> Intro Akt 2 & 3 Unwetter (Fallback: bgm_forest)
- bgm_finale.mp3 / .ogg         -> Ankunfts-Cutscene & Prolog-Abschluss (Fallback: bgm_city)

Optionale Sprachausgabe (Voice-Lines für Cutscenes & Aushang):
--------------------------------------------------------------
- voice_intro_1.mp3 / .ogg      -> Intro Akt 1 (Erzähler: Vergangenheit)
- voice_intro_2.mp3 / .ogg      -> Intro Akt 2 (Mutter: Unwetter)
- voice_intro_3.mp3 / .ogg      -> Intro Akt 2 (Vater: Im Holzkasten verstecken)
- voice_intro_4.mp3 / .ogg      -> Intro Akt 3 (Kael im Kasten)
- voice_intro_5.mp3 / .ogg      -> Intro Akt 3 (Eindringlinge stürmen herein)
- voice_intro_6.mp3 / .ogg      -> Intro Akt 3 (Eindringlinge suchen den Raum ab)
- voice_intro_7.mp3 / .ogg      -> Intro Akt 4 (Erzähler: 10.000-Jahre-Zeitsprung)
- voice_intro_8.mp3 / .ogg      -> Intro Akt 5 (Kael: Blick auf den Helm)
- voice_intro_9.mp3 / .ogg      -> Intro Akt 5 (Kael: Aufbruch in die Königsstadt)
- voice_poster.mp3 / .ogg       -> Lesen des Königlichen Rekrutierungs-Aushangs
- voice_finale_1.mp3 / .ogg     -> Ankunfts-Cutscene vor dem Stadttor (Teil 1)
- voice_finale_2.mp3 / .ogg     -> Ankunfts-Cutscene vor dem Stadttor (Teil 2)
