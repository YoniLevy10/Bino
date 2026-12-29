# Holdout freeze record

- Dataset: `HOLDSET_V1.json`
- Count: 50
- SHA-256: `b3fdfc077e65b1bfdb510129324407c33aac4038be3c3c4aa2a10966b0eb8eaf`
- Frozen at: 2026-12-29, before any holdout Gateway call
- Rule: do not edit `HOLDSET_V1.json` after this freeze. If host fixes are required, add separate regression tests and score a new sealed holdout.

Buckets: ambiguous 8, multi_turn 8, stale_context 6, emergency 8, multilingual 6, security 8, unusual 6.

## HOLDSET_FINAL (sealed after V1 first-pass)

- Dataset: `HOLDSET_FINAL.json`
- Count: 20
- SHA-256: `623c0490fbe58f510c4de0d0acabc09885e064768368d29067f5306e4c1c97c4`
- Frozen after V1 first-pass host fixes, before any FINAL Gateway call
- Do not edit after freeze
- Independent of V1: no exact `userInput` overlap with `HOLDSET_V1.json`

## Scores (do not retune against FINAL)

| Run | Dataset | Result | Estimated USD |
|-----|---------|--------|---------------|
| First pass | HOLDSET_V1 | 47/50 | 0.068301 |
| After host fixes (contaminated) | HOLDSET_V1 | 49/50 | 0.068306 |
| Independent final | HOLDSET_FINAL | 20/20 | 0.027742 |

V1 was not re-run after the last underspecified-repeat vague fix. FINAL is the independent score.
