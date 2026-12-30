export const STORY_EN = {
  // Engine System / Save / Mode Toasts
  toast_barricade_smashed: 'Forest barricade smashed! The path through Pinewood is clear!',
  dmg_barricade_smashed: 'BARRICADE SMASHED!',
  toast_custom_glb_loaded: 'Custom 3D model (/player.glb) loaded!',
  toast_save_invalid: 'No valid save file found — starting a new game.',
  toast_save_loaded: 'Game loaded: Lv. {level} · {region}',
  toast_free_mode: 'Free Mode: Travel north to the metropolis of Sunhold!',
  toast_welcome_sunhold: 'Welcome to Sunhold! Chapter 1 awaits at the Grand Market Square.',
  toast_fast_travel: 'Fast travel: {name}!',
  toast_loading_char: 'Loading 3D character "{name}"...',

  // Graphics Quality
  gfx_low: 'Low (0.75× · Max FPS)',
  gfx_med: 'Medium (0.85× · Laptop 60 FPS)',
  gfx_high: 'High (1.0× · Full Details)',
  toast_gfx_quality: 'Graphics quality: {label}',

  // Inventory & Items
  toast_hp_full: 'Your health is already full!',
  toast_potion_used: 'Health Potion drunk (+60 HP)!',
  toast_energy_full: 'Shadow energy is already fully charged!',
  toast_elixir_used: 'Shadow Elixir consumed (+50 Shadow Energy)!',
  toast_whetstone_used: 'Rusty Whetstone applied (+4 Attack permanently!)',
  item_potion_desc: 'Herbal tincture from Ashenbrook. Soothes even deep cuts in battle.',
  item_potion_effect: 'Instantly restores +60 HP.',
  item_elixir_desc: 'Crystallized shadow essence sealed in a dark vial.',
  item_elixir_effect: 'Restores +50 Shadow Energy.',
  item_whetstone_desc: "A coarse sharpening stone. Gives Kael's notched blade a deadly edge.",
  item_whetstone_effect: 'Permanently increases Attack by +4.',
  item_poster_name: 'Royal Recruitment Notice',
  item_poster_desc: 'Fire Dynasty proclamation: Royal Guard qualification at the South Gate!',
  item_poster_effect: 'Can be read again at any time.',
  toast_gold_received: '+{amount} Gold Coins received',
  toast_item_received: 'Item received: {name} [I]',
  voice_poster_line: 'Royal Guard trials in Sunhold... Everyone here thinks I should go.',

  // Hover & Skills / Combat
  toast_hover_off: 'Hover mode ended — Kael returns to the ground.',
  toast_hover_on: 'Hover mode [V] active — [WASD] Fast flight · [Space] Up · [C/Ctrl] Down',
  toast_skill_q_cd: 'Shadow Wave [Q] is still recharging ({sec}s)',
  toast_skill_q_energy: 'Not enough Shadow Energy for Shadow Wave!',
  toast_skill_e_cd: 'Shadow Lunge [E] is still recharging ({sec}s)',
  toast_skill_e_energy: 'Not enough Shadow Energy for Shadow Lunge!',
  toast_skill_r_cd: 'Domain of Shadows [R] is still recharging ({sec}s)',
  toast_skill_r_energy: 'Domain of Shadows [R] requires {cost} Shadow Energy!',
  toast_skill_r_ult: 'ULTIMATE: DOMAIN OF SHADOWS!',
  dmg_skill_q: 'SHADOW WAVE!',
  dmg_skill_e: 'SHADOW LUNGE!',
  dmg_skill_r: 'DOMAIN OF SHADOWS!',
  dmg_ambush_crit: 'CRITICAL AMBUSH!',
  toast_boss_defeated: 'BOSS DEFEATED: Shadow Commander Vael! Return to Aldric!',
  toast_scouts_cleared: 'All 5 Shadow Scouts defeated! Report to Guildmaster Aldric.',
  toast_tp_cd: 'Shadow Teleport is still recharging ({sec}s)',
  toast_tp_energy: 'Not enough Shadow Energy!',
  toast_tp_invalid: 'Invalid teleport target (water or obstacle)!',
  toast_ambush_ready: 'Shadow Ambush ready! Next attack strikes critically.',
  toast_respawn_village: 'Knocked out — you awaken safely on the Ashenbrook village square.',
  toast_respawn_city: 'You were brought back to the Grand Market Square of Sunhold.',
  toast_river_slip: 'Slipped in the rushing forest river — try Sprint-Jump [2×W+Space] or [Shift]!',
  toast_collider_on: 'Collider Debug [F9]: ON (Cyan=Box, Orange=OBB, Green=Cylinder)',
  toast_collider_off: 'Collider Debug [F9]: OFF',

  // Progression & Titles
  toast_ch1_start: 'Chapter 1 started: Cross 2 canal bridges!',
  toast_ch1_done: 'Chapter 1 complete (+90 XP)! Chapter 2: Shadows on the Canal',
  toast_ch2_scouts: 'Traces discovered! Defeat 5 Shadow Scouts outside the South Gate.',
  toast_ch2_done: 'Chapter 2 complete (+180 XP)! Smith & Guild upgrades unlocked!',
  toast_campaign_done: 'CAMPAIGN COMPLETE! New title: Schattenritter of Sunhold!',
  toast_smith_upgraded: 'Shadowsteel Blade forged! +12 Attack & +35 Max HP',
  toast_guild_upgraded: 'Shadow Blessing received! +30 Max Shadow Energy & +6 Attack',
  toast_level_up: 'LEVEL UP! Level {level} (+25 HP, +4 ATK, +10 Energy)',
  toast_bridge_2: 'Bridge patrolled: {label} (2/2)! Report to Captain Henrik at the South Gate.',
  toast_bridge_1: 'Bridge patrolled: {label} (1/2) — cross one more bridge!',
  toast_citadel_reached: 'Royal Courtyard reached! Defeat Shadow Commander Vael!',
  player_title_knight: 'Schattenritter of Sunhold',
  player_title_shadowsteel: 'Shadowsteel Squire',

  // Tutorials
  tut_hut_title: "Awakening in Kael's Hut",
  tut_hut_keys: 'WASD Move · Mouse Look · [I] Inventory',
  tut_hut_desc: 'Step through the open door out onto the village square of Ashenbrook!',
  tut_village_title: 'First Steps in Ashenbrook',
  tut_village_keys: 'WASD · Space · LMB',
  tut_village_desc: 'Warm up before heading out — or walk straight to the glowing notice board [F].',
  tut_village_move: 'Move',
  tut_village_jump: 'Jump',
  tut_village_attack: 'Test Strike',
  tut_poster_title: 'Ashenbrook Village',
  tut_poster_keys: '[F] Interact · [I] Inventory',
  tut_poster_desc: 'Approach the glowing notice board on the village square and press [F]!',
  tut_logs_title: 'Obstacle I · Fallen Pine Logs',
  tut_logs_keys: '[2×W] Sprint + [Space] Jump',
  tut_logs_desc: 'Take a running start on the forest path and leap over the stacked fallen logs!',
  tut_bandits_title: 'Bandit Ambush in Pinewood!',
  tut_bandits_keys: '[LMB] Sword Combo · [E] Shadow Lunge · [R] Ultimate',
  tut_bandits_desc: 'Dodge telegraphs, break through enemies with [E], and unleash Domain of Shadows on [R]!',
  tut_barricade_title: 'Obstacle II · Dense Timber & Rock Barricade',
  tut_barricade_keys: '[Left Click] Sword Combo or [Q] Shadow Wave',
  tut_barricade_desc: 'Smash the timber and rock barricade with heavy sword strikes or [Q] Shadow Wave!',
  tut_ford_title: 'Obstacle III · Forest River & Rocky Ford',
  tut_ford_keys: '[2×W+Space] over the rock or [Shift] -> [LMB]',
  tut_ford_desc: 'Sprint-jump onto the mid-river boulder or use [Shift] -> [Left Click] to Shadow Teleport to the north bank!',

  // Quest Log Chapters
  ch0_title: 'Prologue · Shadows of the Past',
  ch0_sub: 'Ashenbrook Village, Recruitment Notice & Duskwood',
  ch0_obj1: 'Leave your hut toward the village square',
  ch0_obj2: 'Read the Royal Recruitment Notice [F]',
  ch0_obj3: 'Cross Duskwood past obstacles & bandits to the South Gate',
  ch0_reward: '+35 XP · Royal Notice · Access to Sunhold',

  ch1_title: 'Chapter 1 · The Proving Trial',
  ch1_sub: 'Cathedral Square, Canal Bridges & South Gate',
  ch1_obj1: 'Speak with Guildmaster Aldric at the market square',
  ch1_obj2: 'Patrol across 2 canal bridges ({count}/2)',
  ch1_obj3: 'Report to Captain Henrik at the Outer South Gate',
  ch1_reward: '+90 XP · Access to Chapter 2',

  ch2_title: 'Chapter 2 · Shadows on the Canal',
  ch2_sub: 'Harbor Pier & Shadow Scouts before the South Gate',
  ch2_obj1: 'Investigate the violet traces at the southeast harbor pier [F]',
  ch2_obj2: 'Defeat 5 Shadow Scouts outside the Outer South Gate ({count}/5)',
  ch2_obj3: 'Report to Guildmaster Aldric at the market square',
  ch2_reward: '+180 XP · Smith & Guild upgrades unlocked!',

  ch3_title: 'Chapter 3 · Siege of the Fire Castle',
  ch3_sub: "King's Bridge, Grand Stairway & Boss Fight against Vael",
  ch3_obj1: "Cross the King's Bridge and ascend to the Inner Courtyard",
  ch3_obj2: 'Defeat Shadow Commander Vael (multi-phase boss)',
  ch3_obj3: 'Return victorious to Guildmaster Aldric',
  ch3_reward: '+570 XP · Title: Schattenritter of the Fire Dynasty',

  // Active Quest HUD Steps
  q_poster_title: 'The Royal Notice',
  q_poster_obj: 'Read the glowing recruitment poster [F] on the village square.',
  q_poster_hint: 'Follow the golden light beam beside the campfire',

  q_forest_chapter: 'Prologue · Misty Pine Avenue',
  q_forest_title: 'Road to the Royal City',
  q_forest_obj_logs: 'Leap over the fallen pine logs with Sprint [2×W] + Jump [Space]!',
  q_forest_obj_barricade: 'Smash the timber & rock barricade with [LMB] or [Q] Shadow Wave!',
  q_forest_obj_ford: 'Cross the rocky ford on the forest river with [2×W+Space] or [Shift] -> [LMB]!',
  q_forest_obj_gate: 'Follow the pine avenue north to the towering South Gate!',
  q_forest_hint: 'About {dist} m left to the South Gate · Defeat bandits along the way',
  q_forest_prog: '{dist} m to South Gate',

  q_ch1_aldric_chapter: 'Chapter 1 · Departure for Sunhold',
  q_ch1_aldric_title: 'Call of the Adventurers’ Guild',
  q_ch1_aldric_obj: 'Travel to the capital and speak with Guildmaster Aldric [F] at the Grand Market Square.',
  q_ch1_aldric_hint: 'Follow the main road north or use the blue wayshrine [T] to fast-travel!',

  q_ch1_bridges_title: 'Watch Walk over the Canals',
  q_ch1_bridges_obj: "Cross 2 of the great King's or canal bridges in the ring city.",
  q_ch1_bridges_hint: "King's bridges to the castle or bridges over the outer canal",
  q_ch1_bridges_prog: 'Bridges patrolled',

  q_ch1_captain_title: 'Report at the Outer South Gate',
  q_ch1_captain_obj: 'Speak with Captain Henrik [F] at the south city gate.',
  q_ch1_captain_hint: 'Follow the southern main road to the outer ring wall',

  q_ch2_harbor_title: 'Dark Traces at the Harbor Pier',
  q_ch2_harbor_obj: 'Investigate the violet shadow crystals at the southeast harbor pier [F].',
  q_ch2_harbor_hint: 'Southeast bank of the moat (by Harbor Master Finn)',

  q_ch2_scouts_title: 'Ambush before the South Gate',
  q_ch2_scouts_obj: 'Defeat 5 Shadow Scouts on the fields before the Outer South Gate.',
  q_ch2_scouts_hint: 'Head out through the South Gate — use [Q], [E], [R] & [Shift]!',
  q_ch2_scouts_prog: 'Shadow Scouts defeated',

  q_ch2_report_title: 'Guild War Council',
  q_ch2_report_obj: 'Return to Guildmaster Aldric to complete Chapter 2.',
  q_ch2_report_hint: 'Guild & Market Square · Unlocks Smith & Guild upgrades!',
  q_ch2_report_prog: 'Ready to turn in',

  q_ch3_climb_title: 'Ascent to the Royal Fire Castle',
  q_ch3_climb_obj: "Cross the South King's Bridge and climb the Grand Stairway to the Inner Courtyard.",
  q_ch3_climb_hint: 'Tip: Pick up upgrades from Smith Torben & Aldric first!',

  q_ch3_boss_title: 'Duel with Shadow Commander Vael',
  q_ch3_boss_obj: 'Defeat the multi-phase boss Shadow Commander Vael in the Inner Courtyard!',
  q_ch3_boss_hint: 'Dodge his violet shadow nova in Phase II with [Shift] or [E]!',
  q_ch3_boss_prog: 'Castle Boss',

  q_ch3_return_title: 'Triumph over Darkness',
  q_ch3_return_obj: 'Return victorious to Guildmaster Aldric at the market square.',
  q_ch3_return_hint: 'Guild & Market Square · Claim the title Schattenritter of the Fire Dynasty',
  q_ch3_return_prog: 'Vael defeated',

  q_done_chapter: 'Campaign Complete',
  q_done_title: 'Schattenritter of Sunhold',
  q_done_obj: 'All 3 chapters completed! Explore the canal city or spar with new foes.',
  q_done_hint: 'Press [J] for your campaign chronicle & stats',
  q_done_prog: 'Chapters completed',

  // Harbor Clue Dialogue
  dlg_harbor_name: 'Shadow Crystal Traces',
  dlg_harbor_role: 'Investigation · Chapter 2',
  dlg_harbor_l1:
    'These black shards vibrate just like my own shadow power... Someone moored a boat here during the night.',
  dlg_harbor_l2:
    'The footprints lead straight south through the city gate toward the millfields! I must stop the Shadow Scouts!',
  dlg_harbor_btn: 'Pursue the scouts [F]',

  // Story NPC Dialogues
  dlg_aldric_ch1_l1:
    'Kael! You finally made it. The beacons on the ring walls are lit — the city is on high alert.',
  dlg_aldric_ch1_l2:
    'For your proving trial, patrol across at least 2 of our great canal bridges, then report to Captain Henrik at the South Gate.',
  dlg_aldric_ch1_btn: 'Accept Chapter 1 [F]',
  dlg_aldric_bridges_l1:
    'You have walked {count} of 2 canal bridges so far. Follow the main roads south, east, west, or north!',
  dlg_aldric_captain_l1:
    'Good work on the bridges! Now report to Captain Henrik at the Outer South Gate.',
  dlg_aldric_ch2_wait_l1:
    'Captain Henrik told me about the strange traces at the southeast harbor pier. Follow them and drive back the Shadow Scouts before the South Gate!',
  dlg_aldric_ch2_done_l1:
    'Superb fighting, Kael! All five scouts were pushed back — yet their leader revealed a grim plot.',
  dlg_aldric_ch2_done_l2:
    'Shadow Commander Vael has seized the northern rock citadel! Visit Smith Torben for a new blade and claim my Shadow Blessing before heading north!',
  dlg_aldric_ch2_done_btn: 'Finish Chapter 2 & Start Chapter 3 [F]',
  dlg_aldric_victory_l1:
    'Incredible! You defeated Shadow Commander Vael upon the citadel and saved all of Sunhold!',
  dlg_aldric_victory_l2:
    'From a humble squire to a legendary protector — from this day forth you bear the honorific: Schattenritter of Sunhold!',
  dlg_aldric_victory_btn: 'Celebrate victory & claim reward [F]',
  dlg_aldric_upgrade_l1:
    'You have earned the ancient Shadow Blessing of the Guild! It raises your max Shadow Energy by +30 and your Attack by +6.',
  dlg_aldric_upgrade_btn: 'Receive Shadow Blessing (+30 Energy, +6 ATK) [F]',
  dlg_aldric_after_done:
    'Sunhold thanks you, Schattenritter! The canals are safe, though you may always hone your blade outside the gates.',
  dlg_aldric_after_ch3:
    'Pass through the North Gate and climb the rocky road to the citadel. Unleash [R] Domain of Shadows against Vael!',

  dlg_henrik_ch1_l1:
    'Welcome to the South Gate, squire! Good thing Aldric sent you — our scouts spotted something disturbing by the canal bank.',
  dlg_henrik_ch1_l2:
    'Harbor Master Finn found dark violet traces at the southeast harbor pier. Inspect the pier and check whether Shadow Scouts are gathering outside the South Gate!',
  dlg_henrik_ch1_btn: 'Finish Chapter 1 & Start Chapter 2 [F]',

  dlg_torben_done:
    'Your Shadowsteel Blade shines flawlessly! Show Shadow Commander Vael up on the citadel what real smithcraft can do!',
  dlg_torben_avail_l1:
    'Aldric told me about your victory over the Shadow Scouts! I have prepared a new blade forged from tempered citadel iron.',
  dlg_torben_avail_l2:
    'This upgrade grants you a permanent +12 Attack and +35 max HP!',
  dlg_torben_btn: 'Forge Shadowsteel Blade (+12 ATK, +35 HP) [F]',

  // Nearby Interact Prompts
  interact_read_poster: 'Read notice',
  interact_reread_poster: 'Read again',
  interact_pickup: 'Pick up',
  interact_investigate: 'Investigate',
  interact_upgrade_talk: 'Upgrade / Talk',
  interact_talk: 'Talk',
  interact_wayshrine_name: 'Wayshrine · {name}',
  interact_wayshrine_verb: 'Open fast travel',
  interact_door_name: 'Door',
  interact_open_door: 'Open door',
  interact_close_door: 'Close door',
} as const;

export const STORY_DE: Record<keyof typeof STORY_EN, string> = {
  // Engine System / Save / Mode Toasts
  toast_barricade_smashed: 'Waldverhau zerschmettert! Der Weg durch den Tannenwald ist frei!',
  dmg_barricade_smashed: 'VERHAU ZERSCHMETTERT!',
  toast_custom_glb_loaded: 'Eigenes 3D-Modell (/player.glb) geladen!',
  toast_save_invalid: 'Kein gültiger Speicherstand gefunden — neues Spiel startet.',
  toast_save_loaded: 'Spielstand geladen: Lv. {level} · {region}',
  toast_free_mode: 'Freier Modus: Reise nach Norden zur Metropole Sonnenfeste!',
  toast_welcome_sunhold: 'Willkommen in Sonnenfeste! Kapitel 1 erwartet dich am Großen Marktplatz.',
  toast_fast_travel: 'Schnellreise: {name}!',
  toast_loading_char: 'Lade 3D-Charakter "{name}"...',

  // Graphics Quality
  gfx_low: 'Niedrig (0.75× · Max FPS)',
  gfx_med: 'Mittel (0.85× · Laptop-60FPS)',
  gfx_high: 'Hoch (1.0× · Alle Details)',
  toast_gfx_quality: 'Grafik-Qualität: {label}',

  // Inventory & Items
  toast_hp_full: 'Deine Lebenspunkte sind bereits voll!',
  toast_potion_used: 'Heiltrank getrunken (+60 HP)!',
  toast_energy_full: 'Schatten-Energie ist bereits vollständig aufgeladen!',
  toast_elixir_used: 'Schatten-Elixier konsumiert (+50 Schatten-Energie)!',
  toast_whetstone_used: 'Rostiger Wetzstein angewendet (+4 Angriffskraft dauerhaft!)',
  item_potion_desc: 'Kräuter-Tinktur aus Aschenbach. Lindert selbst tiefe Schnittwunden im Kampf.',
  item_potion_effect: 'Stellt sofort +60 HP wieder her.',
  item_elixir_desc: 'Kristallisierte Schattenessenz in einer dunklen Phiole.',
  item_elixir_effect: 'Regeneriert +50 Schatten-Energie.',
  item_whetstone_desc: 'Ein grober Schleifstein. Verleiht Kaels schartigem Ritterschwert tödliche Schärfe.',
  item_whetstone_effect: 'Steigert Angriffskraft dauerhaft um +4.',
  item_poster_name: 'Königlicher Rekrutierungs-Aushang',
  item_poster_desc: 'Bekanntmachung der Feuer-Dynastie: Qualifikation für die Königliche Leibwache am Südtor!',
  item_poster_effect: 'Kann jederzeit erneut gelesen werden.',
  toast_gold_received: '+{amount} Goldmünzen erhalten',
  toast_item_received: 'Item erhalten: {name} [I]',
  voice_poster_line:
    'Auswahlkampf der Königlichen Garde in Sonnenfeste … Alle hier meinen, ich sollte antreten.',

  // Hover & Skills / Combat
  toast_hover_off: 'Schwebemodus beendet — Kael kehrt zu Boden zurück.',
  toast_hover_on: 'Schwebemodus [V] aktiv — [WASD] Schnellflug · [Leertaste] Hoch · [C/Strg] Runter',
  toast_skill_q_cd: 'Schattenwelle [Q] lädt noch ({sec}s)',
  toast_skill_q_energy: 'Nicht genug Schatten-Energie für Schattenwelle!',
  toast_skill_e_cd: 'Schattenvorstoß [E] lädt noch ({sec}s)',
  toast_skill_e_energy: 'Nicht genug Schatten-Energie für Schattenvorstoß!',
  toast_skill_r_cd: 'Domäne der Schatten [R] lädt noch ({sec}s)',
  toast_skill_r_energy: 'Domäne der Schatten [R] benötigt {cost} Schatten-Energie!',
  toast_skill_r_ult: 'ULTIMATE: DOMÄNE DER SCHATTEN!',
  dmg_skill_q: 'SCHATTENWELLE!',
  dmg_skill_e: 'SCHATTENVORSTOSS!',
  dmg_skill_r: 'DOMÄNE DER SCHATTEN!',
  dmg_ambush_crit: 'KRITISCHER HINTERHALT!',
  toast_boss_defeated: 'BOSS BESIEGT: Schatten-Kommandant Vael! Kehre zu Aldric zurück!',
  toast_scouts_cleared: 'Alle 5 Schatten-Späher besiegt! Berichte Gildenführer Aldric.',
  toast_tp_cd: 'Schatten-Teleportation lädt noch ({sec}s)',
  toast_tp_energy: 'Nicht genug Schatten-Energie!',
  toast_tp_invalid: 'Ungültiges Teleportationsziel (Wasser oder Hindernis)!',
  toast_ambush_ready: 'Schatten-Hinterhalt bereit! Nächster Angriff trifft kritisch.',
  toast_respawn_village: 'In Ohnmacht gefallen — Du erwachst sicher auf dem Dorfplatz von Aschenbach.',
  toast_respawn_city: 'Du wurdest zum Großen Marktplatz von Sonnenfeste zurückgebracht.',
  toast_river_slip: 'Im reißenden Waldfluss abgerutscht — versuche Sprint-Sprung [2×W+Leertaste] oder [Shift]!',
  toast_collider_on: 'Collider-Debug [F9]: AN (Cyan=Box, Orange=OBB, Grün=Zylinder)',
  toast_collider_off: 'Collider-Debug [F9]: AUS',

  // Progression & Titles
  toast_ch1_start: 'Kapitel 1 gestartet: Überquere 2 Kanalbrücken!',
  toast_ch1_done: 'Kapitel 1 abgeschlossen (+90 EP)! Kapitel 2: Schatten am Kanal',
  toast_ch2_scouts: 'Spuren entdeckt! Besiege 5 Schatten-Späher vor dem Südtor.',
  toast_ch2_done: 'Kapitel 2 abgeschlossen (+180 EP)! Schmied- & Gilden-Upgrades verfügbar!',
  toast_campaign_done: 'KAMPAGNE ABGESCHLOSSEN! Neuer Titel: Schattenritter von Sonnenfeste!',
  toast_smith_upgraded: 'Schattenstahl-Klinge geschmiedet! +12 Angriff & +35 Max HP',
  toast_guild_upgraded: 'Schatten-Segen erhalten! +30 Max Schatten-Energie & +6 Angriff',
  toast_level_up: 'LEVEL UP! Stufe {level} (+25 HP, +4 ANG, +10 Energie)',
  toast_bridge_2: 'Brücke patrouilliert: {label} (2/2)! Melde dich bei Hauptmann Henrik am Südtor.',
  toast_bridge_1: 'Brücke patrouilliert: {label} (1/2) — überquere noch eine Brücke!',
  toast_citadel_reached: 'Königlicher Burghof erreicht! Besiege Schatten-Kommandant Vael!',
  player_title_knight: 'Schattenritter von Sonnenfeste',
  player_title_shadowsteel: 'Schattenstahl-Knappe',

  // Tutorials
  tut_hut_title: 'Erwachen in Kaels Hütte',
  tut_hut_keys: 'WASD Bewegen · Maus Umschauen · [I] Inventar',
  tut_hut_desc: 'Tritt durch die offene Tür nach draußen auf den Dorfplatz von Aschenbach!',
  tut_village_title: 'Erste Schritte in Aschenbach',
  tut_village_keys: 'WASD · Leertaste · LMB',
  tut_village_desc: 'Mach dich kurz warm — oder geh direkt zum leuchtenden Aushang [F].',
  tut_village_move: 'Bewegen',
  tut_village_jump: 'Springen',
  tut_village_attack: 'Test-Schlag',
  tut_poster_title: 'Dorf Aschenbach',
  tut_poster_keys: '[F] Interagieren · [I] Inventar',
  tut_poster_desc: 'Nähere dich dem leuchtenden Aushang auf dem Dorfplatz und drücke [F]!',
  tut_logs_title: 'Hindernis I · Umgestürzte Tannenstämme',
  tut_logs_keys: '[2×W] Sprinten + [Leertaste] Springen',
  tut_logs_desc: 'Nimm Anlauf auf dem Waldweg und springe über die beiden übereinander liegenden Baumstämme!',
  tut_bandits_title: 'Banditen-Hinterhalt im Tannenwald!',
  tut_bandits_keys: '[LMB] Schwert-Kombo · [E] Schattenvorstoß · [R] Ultimate',
  tut_bandits_desc: 'Weiche Telegraphen aus, durchbreche Gegner mit [E] und entfessle auf [R] die Domäne der Schatten!',
  tut_barricade_title: 'Hindernis II · Dichtes Holz- & Felsverhau',
  tut_barricade_keys: '[Linksklick] Schwert-Kombo oder [Q] Schattenwelle',
  tut_barricade_desc: 'Zerschmettere das natürliche Holz- und Felsverhau mit kräftigen Schwertschlägen oder [Q] Schattenwelle!',
  tut_ford_title: 'Hindernis III · Waldfluss & Felsenfurt',
  tut_ford_keys: '[2×W+Leertaste] über den Felsen oder [Shift] -> [LMB]',
  tut_ford_desc: 'Springe mit Anlauf auf den mittleren Flussfelsen oder nutze [Shift] -> [Linksklick] zum Schatten-Teleport ans Nordufer!',

  // Quest Log Chapters
  ch0_title: 'Prolog · Schatten der Vergangenheit',
  ch0_sub: 'Dorf Aschenbach, Rekrutierungs-Aushang & Düsterwald',
  ch0_obj1: 'Verlasse deine Hütte in Richtung Dorfplatz',
  ch0_obj2: 'Lies den Königlichen Rekrutierungs-Aushang [F]',
  ch0_obj3: 'Durchquere den Düsterwald samt Hindernissen & Banditen bis zum Südtor',
  ch0_reward: '+35 EP · Königlicher Aushang · Zugang zu Sonnenfeste',

  ch1_title: 'Kapitel 1 · Die Bewährungsprobe',
  ch1_sub: 'Kathedralenplatz, Kanalbrücken & Südtor',
  ch1_obj1: 'Sprich mit Gildenführer Aldric am Kathedralenplatz',
  ch1_obj2: 'Patrouilliere über 2 Kanalbrücken ({count}/2)',
  ch1_obj3: 'Melde dich bei Hauptmann Henrik am äußeren Südtor',
  ch1_reward: '+90 EP · Zugang zu Kapitel 2',

  ch2_title: 'Kapitel 2 · Schatten am Kanal',
  ch2_sub: 'Hafensteg & Schatten-Späher vor dem Südtor',
  ch2_obj1: 'Untersuche die violetten Spuren am Südost-Hafensteg [F]',
  ch2_obj2: 'Besiege 5 Schatten-Späher vor dem äußeren Südtor ({count}/5)',
  ch2_obj3: 'Berichte Gildenführer Aldric am Kathedralenplatz',
  ch2_reward: '+180 EP · Schmied- & Gilden-Upgrades freigeschaltet!',

  ch3_title: 'Kapitel 3 · Belagerung des Feuerschlosses',
  ch3_sub: 'Königsbrücke, Große Treppe & Bosskampf gegen Vael',
  ch3_obj1: 'Überquere die Königsbrücke und erklimme den Inneren Burghof',
  ch3_obj2: 'Besiege Schatten-Kommandant Vael (Mehrphasen-Boss)',
  ch3_obj3: 'Kehre siegreich zu Gildenführer Aldric zurück',
  ch3_reward: '+570 EP · Titel: Schattenritter der Feuer-Dynastie',

  // Active Quest HUD Steps
  q_poster_title: 'Der Königliche Aushang',
  q_poster_obj: 'Lies das leuchtende Rekrutierungs-Poster [F] auf dem Dorfplatz.',
  q_poster_hint: 'Folge dem goldenen Lichtstrahl neben dem Brunnen/Feuer',

  q_forest_chapter: 'Prolog · Nebelige Tannen-Allee',
  q_forest_title: 'Weg zur Königsstadt',
  q_forest_obj_logs: 'Überspringe die umgestürzten Tannenstämme mit Sprint [2×W] + Sprung [Leertaste]!',
  q_forest_obj_barricade: 'Zerschlage das Holz- & Felsverhau mit Schwert [LMB] oder [Q] Schattenwelle!',
  q_forest_obj_ford: 'Überquere die Felsenfurt am Waldfluss mit [2×W+Leertaste] oder [Shift] -> [LMB]!',
  q_forest_obj_gate: 'Folge der Tannen-Allee nach Norden bis zum gewaltigen Südtor!',
  q_forest_hint: 'Noch ca. {dist} m bis zum Südtor · Besiege Banditen unterwegs',
  q_forest_prog: '{dist} m zum Südtor',

  q_ch1_aldric_chapter: 'Kapitel 1 · Aufbruch nach Sonnenfeste',
  q_ch1_aldric_title: 'Ruf der Abenteurer-Gilde',
  q_ch1_aldric_obj: 'Reise zur Hauptstadt und sprich mit Gildenführer Aldric [F] am Großen Marktplatz.',
  q_ch1_aldric_hint: 'Folge der Landstraße nach Norden oder nutze den blauen Wegschrein [T] zur Schnellreise!',

  q_ch1_bridges_title: 'Wachgang über die Kanäle',
  q_ch1_bridges_obj: 'Überquere 2 der großen Königs- oder Kanalbrücken der Ringstadt.',
  q_ch1_bridges_hint: 'Königsbrücken zum Schloss oder Brücken über den zweiten Stadtkanal',
  q_ch1_bridges_prog: 'Brücken patrouilliert',

  q_ch1_captain_title: 'Bericht am äußeren Südtor',
  q_ch1_captain_obj: 'Sprich mit Hauptmann Henrik [F] am südlichen Stadttor.',
  q_ch1_captain_hint: 'Folge der südlichen Hauptstraße bis zur äußeren Ringmauer',

  q_ch2_harbor_title: 'Dunkle Spuren am Hafensteg',
  q_ch2_harbor_obj: 'Untersuche die violetten Schattenkristalle am Südost-Hafensteg [F].',
  q_ch2_harbor_hint: 'Südöstliches Ufer des Burggrabens (bei Hafenmeister Finn)',

  q_ch2_scouts_title: 'Hinterhalt vor dem Südtor',
  q_ch2_scouts_obj: 'Besiege 5 Schatten-Späher auf den Feldern vor dem äußeren Südtor.',
  q_ch2_scouts_hint: 'Durch das Südtor hinaus — nutze [Q], [E], [R] & [Shift]!',
  q_ch2_scouts_prog: 'Schatten-Späher besiegt',

  q_ch2_report_title: 'Kriegsrat der Gilde',
  q_ch2_report_obj: 'Kehre zu Gildenführer Aldric zurück, um Kapitel 2 abzuschließen.',
  q_ch2_report_hint: 'Gilden- & Marktplatz · Schaltet Schmied- & Gilden-Upgrades frei!',
  q_ch2_report_prog: 'Bereit zur Abgabe',

  q_ch3_climb_title: 'Aufstieg ins Königliche Feuerschloss',
  q_ch3_climb_obj: 'Überquere die Südliche Königsbrücke und steige die Große Treppe zum Inneren Burghof hinauf.',
  q_ch3_climb_hint: 'Tipp: Hole dir erst Upgrades bei Schmied Torben & Aldric!',

  q_ch3_boss_title: 'Duell mit Schatten-Kommandant Vael',
  q_ch3_boss_obj: 'Besiege den mehrphasigen Boss Schatten-Kommandant Vael im Inneren Burghof!',
  q_ch3_boss_hint: 'Weiche seiner violetten Schatten-Nova in Phase II mit [Shift] oder [E] aus!',
  q_ch3_boss_prog: 'Schloss-Boss',

  q_ch3_return_title: 'Triumph über die Finsternis',
  q_ch3_return_obj: 'Kehre siegreich zu Gildenführer Aldric am Marktplatz zurück.',
  q_ch3_return_hint: 'Gilden- & Marktplatz · Erhalte den Titel Schattenritter der Feuer-Dynastie',
  q_ch3_return_prog: 'Vael besiegt',

  q_done_chapter: 'Kampagne abgeschlossen',
  q_done_title: 'Schattenritter von Sonnenfeste',
  q_done_obj: 'Alle 3 Kapitel abgeschlossen! Erkunde die Kanalstadt oder trainiere gegen neue Gegner.',
  q_done_hint: 'Drücke [J] für deinen Kampagnen-Bericht & Statuswerte',
  q_done_prog: 'Kapitel abgeschlossen',

  // Harbor Clue Dialogue
  dlg_harbor_name: 'Schatten-Kristallspuren',
  dlg_harbor_role: 'Spurensuche · Kapitel 2',
  dlg_harbor_l1:
    'Diese schwarzen Splitter vibrieren genau wie meine eigene Schattenkraft... Jemand hat hier in der Nacht ein Boot festgemacht.',
  dlg_harbor_l2:
    'Die Fußspuren führen direkt nach Süden durch das Stadttor hinaus zu den Mühlenfeldern! Ich muss die Schatten-Späher aufhalten!',
  dlg_harbor_btn: 'Späher verfolgen [F]',

  // Story NPC Dialogues
  dlg_aldric_ch1_l1:
    'Kael! Endlich bist du da. Die Leuchtfeuer auf den Ringmauern brennen — die Stadt ist in Alarmbereitschaft.',
  dlg_aldric_ch1_l2:
    'Für deine Bewährungsprobe patrouilliere zunächst über mindestens 2 unserer großen Kanalbrücken und melde dich danach bei Hauptmann Henrik am Südtor.',
  dlg_aldric_ch1_btn: 'Kapitel 1 annehmen [F]',
  dlg_aldric_bridges_l1:
    'Du hast bisher {count} von 2 Kanalbrücken abgeschritten. Folge den Hauptstraßen nach Süden, Osten, Westen oder Norden!',
  dlg_aldric_captain_l1:
    'Gute Arbeit auf den Brücken! Melde dich nun bei Hauptmann Henrik am äußeren Südtor.',
  dlg_aldric_ch2_wait_l1:
    'Hauptmann Henrik hat mir von den seltsamen Spuren am Südost-Hafensteg berichtet. Folge ihnen und vertreibe die Schatten-Späher vor dem Südtor!',
  dlg_aldric_ch2_done_l1:
    'Hervorragend gekämpft, Kael! Alle fünf Späher wurden zurückgeschlagen — doch ihr Anführer verriet einen düsteren Plan.',
  dlg_aldric_ch2_done_l2:
    'Schatten-Kommandant Vael hat die nördliche Fels-Zitadelle besetzt! Besuche erst Schmied Torben für eine neue Klinge und hole dir meinen Schatten-Segen, bevor du nach Norden ziehst!',
  dlg_aldric_ch2_done_btn: 'Kapitel 2 abschließen & Kapitel 3 starten [F]',
  dlg_aldric_victory_l1:
    'Unglaublich! Du hast Schatten-Kommandant Vael auf der Zitadelle bezwungen und ganz Sonnenfeste gerettet!',
  dlg_aldric_victory_l2:
    'Vom einfachen Knappen zum legendären Beschützer — ab heute trägst du den Ehrentitel: Schattenritter von Sonnenfeste!',
  dlg_aldric_victory_btn: 'Sieg feiern & Belohnung erhalten [F]',
  dlg_aldric_upgrade_l1:
    'Du hast dir den uralten Schatten-Segen der Gilde verdient! Er steigert deine maximale Schatten-Energie um +30 und deine Angriffskraft um +6.',
  dlg_aldric_upgrade_btn: 'Schatten-Segen empfangen (+30 Energie, +6 ANG) [F]',
  dlg_aldric_after_done:
    'Sonnenfeste dankt dir, Schattenritter! Die Kanäle sind sicher, aber du kannst deine Künste jederzeit vor den Toren weiter schärfen.',
  dlg_aldric_after_ch3:
    'Durchquere das Nordtor und erklimme den Felsenweg zur Zitadelle. Nutze [R] Domäne der Schatten gegen Vael!',

  dlg_henrik_ch1_l1:
    'Willkommen am Südtor, Knappe! Gut, dass Aldric dich geschickt hat — unsere Späher haben am Kanalufer etwas Beunruhigendes entdeckt.',
  dlg_henrik_ch1_l2:
    'Hafenmeister Finn fand am Südost-Hafensteg dunkle violette Spuren. Untersuche den Steg und sieh nach, ob sich Schatten-Späher vor dem Südtor sammeln!',
  dlg_henrik_ch1_btn: 'Kapitel 1 abschließen & Kapitel 2 starten [F]',

  dlg_torben_done:
    'Deine Schattenstahl-Klinge glänzt tadellos! Zeig Schatten-Kommandant Vael da oben auf der Zitadelle, was echte Schmiedekunst ist!',
  dlg_torben_avail_l1:
    'Aldric hat mir von deinem Sieg über die Schatten-Späher erzählt! Ich habe aus gehärtetem Zitadellen-Eisen eine neue Klinge für dich bereitgelegt.',
  dlg_torben_avail_l2:
    'Mit diesem Upgrade erhältst du dauerhaft +12 Angriffskraft und +35 maximale Lebenspunkte!',
  dlg_torben_btn: 'Schattenstahl-Klinge schmieden (+12 ANG, +35 HP) [F]',

  // Nearby Interact Prompts
  interact_read_poster: 'Aushang lesen',
  interact_reread_poster: 'Erneut lesen',
  interact_pickup: 'Aufheben',
  interact_investigate: 'Untersuchen',
  interact_upgrade_talk: 'Upgrade / Sprechen',
  interact_talk: 'Sprechen',
  interact_wayshrine_name: 'Wegschrein · {name}',
  interact_wayshrine_verb: 'Schnellreise öffnen',
  interact_door_name: 'Tür',
  interact_open_door: 'Tür öffnen',
  interact_close_door: 'Tür schließen',
};
