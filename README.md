# NetShell Play

The emulated library, in one program: a fullscreen frontend — one platform ribbon, one shelf of games,
one hero panel, and a pad in your hand — and the few settings the library needs, on a Manage screen
behind it. It starts a game in the emulator that platform is wired to and gets out of the way while it
runs.

It used to be two programs: Play showed the library and NetShell ROMs owned its folders and emulator
wiring. ROMs' window is now Play's Manage screen, and its two files moved with it, so a machine that
was already wired opens its platforms in the same emulators with nothing to set up again.

## What it is, and is not

It owns the library's settings and nothing else. Everything it shows is read from somewhere that
already had it:

| What | From |
| --- | --- |
| Games, platforms, emulator wiring, launching | `vendor/netshell-core` |
| The games folder, drive pools and emulators folder | the shell's shared settings in `%APPDATA%\netshell\gaming.json`, changed here or in Settings → Advanced |
| Which emulator opens a platform | its own registry, `%APPDATA%\NetShell ROMs\emulators.json` |
| Emulator paths picked by hand | its own `%APPDATA%\NetShell ROMs\roms.json` |
| Box art, where it exists | the launcher's metadata cache, `%APPDATA%\netshell\metadata.json` |
| The accent colour | the shell's `%APPDATA%\netshell\settings.json` |

Both files keep NetShell ROMs' folder on purpose: they are the wiring that program wrote, and the
merge is not a migration. A platform with no emulator set says so, Play is disabled for it, and Manage
is where one gets chosen.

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

| Action | Pad | Keyboard |
| --- | --- | --- |
| Change platform | D-pad / left stick left and right | `←` `→` |
| Change game | D-pad / left stick up and down | `↑` `↓` |
| Play | A | `Enter` or `Space` |
| Manage the library | Start | `M` |
| Close Manage, or back to NetShell | B or Back | `Esc` |

Manage holds what NetShell ROMs' window held: the games folder, a rescan, and one row per platform
showing which emulator it opens in, with **Set emulator…** / **Change…** and **Use default** for the
ones wired by hand. While it is open the shelf does not move — the screen is a place, not an overlay
you can drive both at once.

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
main.js       library scan, launch, Manage's folder picker and emulator registry, pad polling,
              the fullscreen window, --smoke
pad.js        the launcher's pad feed, with SDL3 as the fallback: direction with repeat, edge-detected A/B/Back/Start
preload.js    the channels the page may call
renderer.js   the selection, the ribbon/shelf/hero drawn from it, and the Manage screen
paths.js      the family's shared folders, read the way every other program reads them
vendor/       netshell-core, SDL3.dll, the controller database
```
