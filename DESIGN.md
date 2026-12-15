# Design: "Day and night"

The ops center works around the clock, so the interface follows the sky over the north: a night-indigo shell,
sun amber for "now" and "today", and a light appearance by day that turns dark after sunset.

## Principles

- **Seconds to orientation.** The current shift, the time left in it and its operators are visible from every screen
  (top bar) and on the board (amber outline, "עכשיו · נותרו").
- **Color only where it means something.** Operator colors identify people (always paired with a name and initials);
  amber marks now/today; orange-amber is a warning; red is reserved for critical states.
- **Calm for a 12-hour shift.** Cool tinted greys, no decorative gradients on content, no motion except feedback.

## Appearance

- `auto` (default): light between sunrise and sunset in the Galilee, dark otherwise (`frontend/src/sun.ts`, computed
  locally, no network). Users can pin light or dark on a workstation (top bar, sun/moon menu, stored in localStorage).
- The shell (top bar + navigation) is the night sky in both appearances.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--mb-ground` | `#eceff6` | `#0d1022` | page background |
| `--mb-surface` | `#ffffff` | `#151933` | cards, board |
| `--mb-bar` | `#1c2350` | `#090c1c` | top bar, navigation, login |
| `--mb-sun` | `#ef9f2b` | `#f3b34f` | now, today, active nav, focus ring |
| `--mb-dawn` / `--mb-day` / `--mb-dusk` / `--mb-night` | | | time-of-day: daylight bar, row strips |
| primary (`night`) | shade 7 `#3a46ad` | shade 3 `#929ce2` | buttons, links |

Mantine palettes (`night`, `sun`, cool `gray`, indigo `dark`) live in `frontend/src/theme.ts`; shell and board tokens in
`frontend/src/global.css`.

## Type

- **Rubik** 500–700: headings, navigation, numbers, times (`.tabular`).
- **Assistant** 400–700: text, tables, forms.
- Both bundled with `@fontsource` (Hebrew + Latin subsets). Never load fonts from the network.

## Signature: the daylight bar

Every day column on the shift board carries a thin bar of its 24 hours from the day's first shift: day, dusk, night,
dawn, placed by the real sunset and sunrise. Today's bar shows a "now" mark and the sunset/sunrise times. Shift rows carry
a matching time-of-day strip on their edge (morning: dawn→day, afternoon: day→dusk, night: dusk→night).

## Components

- **Operator block**: 34px, radius 8, operator color mixed into the surface (16% light / 26% dark) with a filled initials
  avatar. Fixed height, so a third operator grows the row instead of overflowing.
- **Now cell**: 2px inset amber outline + "עכשיו · נותרו H:MM".
- **Past shifts**: desaturated and dimmed, still clickable.
- **Unassigned shift**: dashed amber block "שיבוץ".
- **Cards / board**: radius 12, 1px `--mb-line` border, one soft shadow.
