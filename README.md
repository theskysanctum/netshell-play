# NetShell Play

The emulated library, in one program: a fullscreen frontend — one platform ribbon, one shelf of games,
one hero panel, and a pad in your hand — and everything the library needs set up, on a Manage screen
behind it. It starts a game in the emulator that platform is wired to and gets out of the way while it
runs.

It used to be three programs. Play showed the library, NetShell ROMs owned its folders and emulator
wiring, and NetShell Config created the platform folders, detected emulators, and wired BIOS and
RetroAchievements. Both windows are Play's Manage screen now, and their files moved with them, so a
machine that was already set up opens its platforms in the same emulators with nothing to do again.

## What it is, and is not

It owns the library's settings and nothing else. Everything it shows is read from somewhere that
already had it:

| What | From |
| --- | --- |
| Games, platforms, emulator wiring, launching | `vendor/netshell-core` |
| The games folder, drive pools and emulators folder | the shell's shared settings in `%APPDATA%\netshell\gaming.json`, changed here or in Settings → Advanced |
| Which emulator opens a platform | its own registry, `%APPDATA%\NetShell ROMs\emulators.json` |
| Emulator paths picked by hand | `%APPDATA%\NetShell Setup\setup.json` (and `NetShell ROMs\roms.json`, kept for an older wiring) |
| The BIOS folder and the RetroAchievements username | the same `%APPDATA%\NetShell Setup\setup.json` |
| The RetroAchievements API key | the shell's Settings → Credentials, `%APPDATA%\netshell\api.json` — typed there, never here |
| Box art, where it exists | the launcher's metadata cache, `%APPDATA%\netshell\metadata.json` |
| The accent colour | the shell's `%APPDATA%\netshell\settings.json` |

Those files keep the folder names the old programs used on purpose: they are the wiring those
programs wrote, and the merge is not a migration. A platform with no emulator set says so, Play is
disabled for it, and Manage is where one gets chosen.

## Running it

NetShell's rail starts it on the launcher's own Electron. By hand:

```sh
../node_modules/electron/dist/electron.exe .      # from this folder, beside a NetShell checkout
npm install                                      # koffi, and Electron for the two npm scripts below
npm start                                        # with this folder's own Electron installed
npm run smoke                                    # hidden window, reports the shelf and Manage, plus the pad
```

NetShell's rail starts Play without this step, because it lends its own Electron and its own
modules. A checkout started any other way needs its own `npm install`: the SDL fallback reads the
pad through koffi, and without it the program will not start.

## Controls

Play is controller only, and it does not open without one: the launcher's tile says what to connect,
and started from this folder it shows the same message and quits. `--smoke` is the only exception,
because the check runs without a pad on purpose.

| Action | Pad |
| --- | --- |
| Change platform | L1 / R1 |
| Change game | D-pad / left stick up and down |
| Jump to a letter | L2 / R2 (LT / RT), the rail's only control |
| Play | A |
| Open the start menu | Start |
| Move through the start menu | D-pad / left stick |
| Choose a start-menu row | A |
| Close the start menu, back to the shelf | B or Back |
| Move through Manage, choosing a control | D-pad / left stick |
| Choose the focused control in Manage | A |
| Type the RetroAchievements username or token | A on the field, then D-pad picks a key and A types it; Del deletes; Back or Start closes |
| Close Manage, or leave the letter rail (Back never exits) | B or Back |

Start opens a small card over the shelf rather than dropping straight into Manage: **Resume**,
**Manage the library**, **Exit to NetShell**. Exit closes Play and leaves you at the shell, and it is
the only way out: the window has no frame, `Alt`+`F4` and any other request to close it are turned
down, and a renderer that has crashed takes the window down itself rather than leaving no menu to
leave by. Back is not one of the ways out either: B closes the start menu, the Manage screen or the
letter rail, and on the bare shelf it does nothing at all. Windows signing out is allowed through as well. While Play is up, NetShell's bar stays
down and its Windows-key launcher does not come up over the shelf, so the start menu is also the
only door back to the shell.

Platforms wire themselves. `data/batocera-systems.json` is Batocera's own `es_systems.yml` (branch 39)
turned into a table by `tools/build-batocera-table.js`: for each platform, the emulators Batocera lists
in its order of preference and the cores each one names. A platform uses the first of those that is
already installed here — a libretro core that is on disk, or a standalone this program knows — and
picks up the core `RetroArch` needs on its own. When nothing for that platform is installed yet, the
core Batocera names first is fetched from libretro's buildbot into RetroArch's `cores` folder the first
time one of its games is played, so a fresh machine plays on the first press of Play rather than
opening a dialog. A RetroArch installed from NetShell Store arrives with the buildbot's all-cores
archive already unpacked beside it, so only a core that archive does not carry is fetched later.
Batocera's own names for a core are matched to the names Windows publishes it under
(`genesisplusgx` is `genesis_plus_gx`), and when Windows has no build of the core Batocera lists
first (`pocketsnes`), Play moves down its list to the next one. The per-platform **Change…** in Manage is now an override for the odd case, not a
step in setting the library up.

A standalone emulator is launched the way GridShell launched it, not with a bare ROM path: PCSX2 gets
`-fullscreen`, Dolphin `-b -e … -C Dolphin.Display.Fullscreen=True`, MAME `-nowindow`, melonDS `-f`,
RPCS3 `--no-gui --fullscreen`, Cemu `-f -g`, xemu `-full-screen -dvd_path`, Xenia
`--fullscreen=true`, PPSSPP `--fullscreen`, and so on — the same table across the seventeen emulators
Manage lists (RetroArch, PCSX2, DuckStation, melonDS, MAME, Dolphin, RPCS3, shadPS4, Cemu, Vita3K,
xemu, Xenia, Ruffle, Azahar, PPSSPP, Supermodel, Visual Pinball). A template edited by hand is never
replaced — only the untouched default is.

Manage is the whole subsystem in five sections:

| Section | What it does |
| --- | --- |
| Folders | the games folder and the BIOS folder, **Create platform folders** — one `<slug>` folder per platform in the games folder and every drive pool — and **Rescan**, third control on the screen rather than something below the last platform row |
| Platforms | one row per platform with games, showing the emulator and core it opens in (`RetroArch · stella`), with **Change…** to override that by hand and **Use default** to go back to Batocera's choice |
| Emulators | every emulator the core knows, installed or not, with **Locate…** / **Change…** for one installed somewhere else and **Forget path** to drop a hand-picked location |
| RetroAchievements | a username, applied to RetroArch, Dolphin and PCSX2 with the API key the shell saved in Settings → Credentials; the pane says whether a key is there instead of asking for one, and A on either field opens the keys so the pad types the username and token itself |
| Activity | what the last actions did, one line each |

While it is open the shelf does not move — the screen is a place, not an overlay you can drive both at
once. The username and token fields are the pad's own keys: A on a field opens them, the d-pad
picks one and A types it, Del deletes, and Back or Start puts them away, so a couch never needs a
keyboard. The grid itself is the one every program shows — `vendor/netshell-core/src/keyboard` — the
same page the launcher's keyboard does, with Play's own window and preload around it.

The screen is the pad's: focus is the pointer, the d-pad moves it control by control in the order the
sections are read, and the body scrolls to keep the focused control on screen — the pad has no scroll
gesture, so nothing may depend on one. It is also sized for the sofa rather than the desk: a platform
name is 21px, a button's label 15–18px, nothing is smaller than 16px, and the dim grey is lifted so
it reads as quiet rather than disabled at ten feet. The shelf is sized the same way — 20px game
titles, 16px chips and hints — and its left rail is 0-9 and A-Z in two columns of eighteen, with the
list jumping to the first title under a letter. L2 and R2 (LT and RT) step the letters, wrapping at
both ends and skipping empty bins, and they are the rail's only control: the d-pad walks the titles
and no longer steps into the letters at all. A rail letter can still be clicked with the mouse. The platform chips carry the artwork RGSX downloaded for that folder (its
`catalog.json` names each platform's `artwork/<id>.png`). Those files are the console's logo, wide and
on white, so a chip is the white mark itself at 30px and drops the name it would otherwise repeat;
the name stays as the tab's label and tooltip, and as the chip's text where a platform has no
artwork. Those marks are greyscale rather than flat white, so a logo keeps its own shading: each file's page
colour is keyed out of the alpha channel and every pixel is painted as its inverted luminance, which
also crops the mark to what it actually draws (V.Smile's file is a 4:3 page with the logo in its
middle third, and drawn whole it was a white box with a smudge in it). The
chrome's marks are Batocera's too — the wordmark's controller, Manage's gear and Play's controller
come from the default theme's icon set (`assets/batocera/`, with its source noted there), not from a
web icon font. A d-pad press scrolls the list and the platform
strip in place, never the window under them. When it has to scroll, it scrolls one centred
column instead of stretching rows from edge to edge. When the five sections do not fit — a long platform list, a
window narrower than 1536, a short screen — the two columns fold into one so that order is also the
page order, and a list is walked downwards instead of jumping back to the top of a second column.

The pad comes from NetShell, which is the process that actually holds it: SDL3 there keeps the
controller open, and HidHide can hide it from every other program, so a second process lists no pads
at all. NetShell publishes the samples it reads on a loopback socket and this program navigates from
those — fixed 33 ms samples, a held direction repeating after 400 ms and then every 120 ms, and
A/B/Back/Start taken as edges so holding a button presses it once. The port and token are read from
`%APPDATA%\netshell\pad-feed.json`, which the launcher writes while it runs. SDL3 (`vendor/SDL3.dll`
plus the controller database) is kept as the fallback for a frontend started with no NetShell running
beside it.

## Layout

```
main.js       library scan, launch, Manage's folders and registry, platform folders, BIOS and
              RetroAchievements wiring, pad polling, the fullscreen window, --smoke
pad.js        the launcher's pad feed, with SDL3 as the fallback: direction with repeat, edge-detected A/B/Back/Start
preload.js    the channels the page may call
renderer.js   the selection, the ribbon/shelf/hero drawn from it, and the Manage screen
paths.js      the family's shared folders, read the way every other program reads them
vendor/       netshell-core, SDL3.dll, the controller database
```
