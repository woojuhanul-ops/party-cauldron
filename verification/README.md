# Verification — Party Cauldron audit harness

The published verification figures (1,000 simulated party journeys, 596,722
assertions, zero failures) were produced by the audit harness in this folder.
It is included so any reviewer can re-run the audit against the exact files
that ship.

## Contents

- `audit3.js` — the audit harness: 20 persona types × N journeys. It loads
  the app in jsdom, drives the real UI, and cross-checks results against an
  independent oracle — including the Brew Plan oracle, which re-derives every
  brew plan from scratch and checks that no expired ingredient is ever
  scheduled.
- `regress.js` — the 45-case regression suite (quantity thresholds,
  expired-stock exclusion, English-name input, unit conversion).
- `verify_n123.js` — targeted checks for the numbered findings of earlier
  review rounds.
- `app/` — byte-identical copies of the four shipping files
  (`index.html`, `app.js`, `data.js`, `style.css`) that the harness audits.

## How to run

Requires Node.js and the `jsdom` package (`npm install jsdom`).

```sh
cd verification
JOURNEYS_PER=50 node audit3.js   # 20 personas × 50 = 1,000 journeys
node regress.js                  # 45-case regression suite
```

`JOURNEYS_PER=1` runs a 20-journey smoke pass. A clean run ends with
`ORACLE_FAIL 0` and `PAGEERR 0`.
