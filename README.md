# NetShell Play

A fullscreen frontend for the emulated library: one platform ribbon, one shelf of games, one hero
panel, and a pad in your hand. It starts a game in the emulator that platform is wired to and gets out
of the way while it runs.

## What it is, and is not

It owns no data. Everything it shows is read from somewhere that already had it:

| What | From |
| --- | --- |
| Games, platforms, emulator wiring, launching | `vendor/netshell-core` — the same code NetShell ROMs runs |
| The games folder, drive pools and emulators folder | the shell's shared settings in `%APPDATA%\netshell\gaming.json` |
| Which emulator opens a platform | NetShell ROMs' registry, `%APPDATA%\NetShell ROMs\emulators.json` |
| Box art, where it exists | the launcher's metadata cache, `%APPDATA%\netshell\metadata.json` |
| The accent colour | the shell's `%APPDATA%\netshell\settings.json` |

Because the emulator comes from NetShell ROMs' registry, a platform opens in the emulator chosen
there — the two programs cannot disagree. A platform with no emulator set says so and Play is
disabled for it.

## Running it

NetShell's rail starts it on the launcher's own Electron. By hand:

```sh
../node_modules/electron/dist/electron.exe .      # from this folder, beside a NetShell checkout
npm install                                      # koffi, and Electron for the two npm scripts below
npm start                                        # with this folder's own Electron installed
npm run smoke                                    # hidden window, reports what rendered and what the pad says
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
| Back to NetShell | B or Back | `Esc` |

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
main.js       library scan, launch, pad polling, the fullscreen window, --smoke
pad.js        the launcher's pad feed, with SDL3 as the fallback: direction with repeat, edge-detected A/B/Back/Start
preload.js    the four channels the page may call
renderer.js   the selection, and the ribbon, shelf, hero and hints drawn from it
paths.js      the family's shared folders, read the way every other program reads them
vendor/       netshell-core, SDL3.dll, the controller database
```
