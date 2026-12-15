# Evacuation Navigator (teacher app, build 1)

Offline-first React Native (Expo) app for the KVS G+2 school. A teacher picks a scenario and a room, follows
step-by-step directions drawn on the floor plans, and taps **Path blocked ahead**; the whole school is re-planned
on the phone, with no network.

## Run

```bash
npm install
npm test            # parity tests: TypeScript router vs the Python engine (tests/golden.json)
npm run typecheck
npm run web         # browser preview
npx expo start      # then scan the QR code with Expo Go on a phone
```

## Layout

| Path | What it is |
|---|---|
| `src/router/router.ts` | TypeScript port of `evac_router.py`: scenarios, congestion-aware plan, blocking, re-routing from mid-route, directions, bottlenecks |
| `src/data/kvs_school.json` | The school model (from `build_kvs_school.py` in the Python project) |
| `src/plans.ts` | The three floor-plan images and their pixel calibration |
| `App.tsx` | Teacher screen |
| `tests/parity.test.ts` + `tests/golden.json` | Proves the port matches Python (routes, loads, bottleneck times, directions) |
| `tests/features.test.ts` | Roll-call and QR-waypoint logic |
| `src/rollcall/`, `src/waypoints.ts`, `scripts/make_qr_sheet.ts` | Roll-call model and storage, QR payloads and position fixes, printable QR sheet |

After changing the school model or rules in Python: rebuild the GeoJSON, copy it to `src/data/kvs_school.json`,
run `python export_golden.py`, then `npm test`.

## Build 2 additions

- **Roll-call** (`src/rollcall/`): per-class checklist at the assembly point. Pupils start as *unchecked*, never assumed safe;
  tap cycles unchecked, present, missing. Paste a real roster (one name per line), mark the rest present, share a text report.
  Stored on the phone (survives restart, needs no network).
- **QR waypoints** (`src/waypoints.ts`): codes read `evac1:<place id>`. `npm run qr` writes `qr_sheet.html`, a printable sheet of
  26 cards (stairs, stair doors, passages, exits, assembly points). "Where am I?" does what a scan does: sets the position, or
  re-plans if the teacher is off the planned route. All 26 codes were decoded back from the rendered sheet to check them.

## Not built yet

- Camera scanning inside the app (the scan handler is `locate()`; the "Where am I?" list calls the same code). Needs `expo-camera` on a real phone.
- GPS for the outdoor leg
- Syncing blocked paths and roll-calls between phones and an admin dashboard (everything lives only on this phone for now)
- The live-mode cost function (crowd penalty, unknown-zone penalty, 15% route-change threshold)
- Auto-scroll of the zoomed plan to the teacher's position

## Placeholders to replace before real use

Assembly points, outside paths, stair and door widths, occupancies, walking speeds and flow values are assumptions;
see the Python project's `build_kvs_school.py`. The numbers in the app are only as good as those inputs.
