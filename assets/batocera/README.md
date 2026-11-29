# Batocera's default theme icons

`icons/*.png`, `gamepad.svg` and `library.svg` are the icon set of **Carbon**, Batocera's default
EmulationStation theme (v2.4, by Rookervik, based on simple by Nils Bonenberger), copied unchanged
from its `art/` folder:

<https://github.com/fabricecaruso/es-theme-carbon>

They are vendored whole rather than one or two at a time so this frontend's chrome — the wordmark,
Manage, Play — wears the same marks as the frontend the library runs under, instead of a web icon
font. `icons/System.png` is a gear, `icons/Controllers.png` a controller; the rest are here for
whatever the screen grows into (Sound, SaveState, Manual, Updates).

The theme's icons are drawn white on transparency (50×50); the SVG marks are drawn black, so the
stylesheet forces both to white with `filter: brightness(0) invert(1)`.

The theme's readme does not state a licence beyond its authorship. Treat these as Carbon's, not
NetShell's, and check with the theme author before redistributing the set anywhere larger than this
program.
