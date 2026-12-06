# Launch Survival

A live dashboard that answers one question: of the Solana tokens launched each day, by launchpad, how many still have real liquidity after 1, 7 and 30 days?

It covers pump.fun, LetsBonk, Raydium LaunchLab (other platforms), Meteora DBC, Bags and Moonit, the launchpads that CoinGecko's onchain data shows launches for.

Built from 1 Dec 2026 for the Long Tail hackathon.

![Dashboard top](docs/screenshots/01-headline.png)

## Who it is for

- Traders who want a base rate before buying a fresh launch: "how often does a token from this launchpad still trade a week later?"
- Launchpad teams and researchers comparing launchpads like for like.
- Writers and analysts who want a chart or a weekly card they can embed or post, with the method one click away.

## What it shows

- **A clear rule for "real liquidity"**, with toggles: total liquidity across the token's pools of at least $1,000 / $5,000 / $20,000, and at least 1 / 10 / 100 trades (buys plus sells) in the last 24 hours.
- **Headline per launchpad**: alive per 1,000 launches, with the sample size and a 95% interval, and the other ages underneath. The headline age is the same for every card so they compare like for like. It is 7 days once every launchpad in the headline has at least 30 observations at 7 days; until then it is 1 day, and the page says which. In the first week of snapshots only the onchain pump.fun sample has 7-day observations, because launches found young need a week of daily snapshots to reach day 7, so for now the page leads with 1 day.
- **Survival at 1, 7 or 30 days** as a bar chart, and **survival by age** (day 0 to 30) as small multiples, one per launchpad.
- **What this means this week**: short sentences filled in from the computed numbers by fixed templates (no AI model writes them).
- **Backfilled activity**: for older launches, the share that still traded at least $1,000 on day 1, 7 and 30, from hourly OHLCV. This is shown separately and never mixed with the observed liquidity numbers.
- **Cohort leaderboard**: one row per launchpad and launch day, sortable.
- **Check a token**: paste a mint, get its onchain mint state, the creation transaction and the launchpad program it called, and its current liquidity.
- **Your wallet's survivors**: connect a wallet (read only) or paste an address to see which of its tokens are alive.
- **Sharing**: every chart has an iframe embed snippet and a PNG export. A 1200 x 675 weekly card for X can be downloaded.
- **Methodology** on the page, with sample sizes, onchain check results, fetch dates and caveats.

![Survival curves](docs/screenshots/02-curves.png)

## How it works

1. `scripts/ingest.mjs discover` samples young launches. For each launchpad it calls the CoinGecko megafilter endpoint with that launchpad's DEX id, sorted by pool creation time, one time slice at a time, and keeps the newest launches in each slice. Busy launchpads are sampled; quiet ones are close to complete.
2. `discover-chain` samples older pump.fun launches from Solana itself. Every pump.fun create transaction passes the program's mint-authority account (`TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM`) and no other instruction does, so that account's signature history is the list of launches. For each past day it jumps to six times of day (`getBlock` for a cursor signature), reads the creates before it (`getSignaturesForAddress`), and opens them (`getTransaction`) to get the mint.
3. `snapshot` checks every sampled token younger than 31 days with the multi-token endpoint: total liquidity, buys + sells in 24h on its top pools, and whether it graduated from its bonding curve. A token that migrated to an AMM pool is the same token.
4. `backfill` reads hourly OHLCV of the launch pool (and the pool it migrated to) for up to 30 tokens per launchpad and launch day, and records the USD volume in the 24 hours starting 1, 7 and 30 days after launch.
5. `verify` checks a sample per launchpad on Solana: it pages back through the mint's transactions to the first one and checks which launchpad program it called.
6. `build` computes everything in `lib/survival.js` (unit tested) and writes `public/data/summary.json`, which the static page loads.

### Why two sources

![Sampling bias chart](docs/screenshots/03-bias.png)

We measured that CoinGecko's megafilter index holds close to every new launchpad pool for about a week (around 37 pump.fun pools a minute, the same rate we count on chain), then drops pools that died: an hour of pump.fun launches from 20 days ago returns about 15 pools instead of about 2,000. Sampling old launches from the index would mostly pick survivors. So we only keep megafilter launches found when at most 6 days old, and use the onchain sample for older pump.fun launches. The page shows the size of the bias in its own chart.

"Alive at N days" uses the snapshot taken when the token was between N and N+1 days old. Each daily snapshot catches every cohort at its current age. The first snapshot (5 Dec 2026) already gives 7 and 30 day numbers for the onchain pump.fun sample; launches found young reach day 7 and day 30 in later snapshots, so other launchpads fill in over time.

Raw data is committed in `data/raw/` (tokens, gzipped daily snapshots, backfill, onchain checks, a run log with API call counts), so every number on the page can be traced back to a fetch.

## Setup

Requires Node 20. No npm dependencies.

```bash
cp .env.example .env          # add COINGECKO_API_KEY (pro / Analyst key)
npm test                      # survival math tests
npm run ingest                # daily job: discover, snapshot, backfill, verify, build
npm run dev                   # http://localhost:5173 (static page + api routes)
```

Without a key the client falls back to the keyless public endpoints (`api.geckoterminal.com/api/v2` and `api.coingecko.com/api/v3`). Megafilter is pro only, so keyless discovery uses `/new_pools` instead, which only sees the last few minutes of launches.

Run the ingest once a day. It caches every CoinGecko response under `.cache/`, so a rerun in the same hour makes no new calls. `.github/workflows/ingest.yml` runs it daily on GitHub Actions once the repo has a `COINGECKO_API_KEY` secret.

Deploy: `vercel deploy --prod`. Set the key with `vercel env add COINGECKO_API_KEY` (used by the check-token and wallet routes). The key never reaches the browser.

## How CoinGecko API is used

All calls go through `lib/cg.js`, which switches between `https://pro-api.coingecko.com/api/v3` (header `x-cg-pro-api-key`) and the keyless fallback.

| Endpoint | Used for |
|---|---|
| `GET /onchain/pools/megafilter?networks=solana&dexes=<launchpad>&sort=pool_created_at_desc&pool_created_hour_min&pool_created_hour_max&page` | Sampling launches per launchpad in 4-hour slices (ingest) |
| `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Daily snapshot of liquidity, 24h trades and graduation for 30 tokens per call (ingest); live state in Check a token and wallet routes |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit&before_timestamp` | Backfilled trading activity on day 1, 7 and 30 (ingest) |
| `GET /onchain/networks/solana/new_pools` | Keyless fallback for discovery only |
| `GET /onchain/networks/solana/dexes` | Used once to find the launchpad DEX ids |

Every page that shows CoinGecko data links "Data by CoinGecko API" to https://www.coingecko.com/en/api.

## How Solana is used

![Check a token](docs/screenshots/04-check.png)

- **Unbiased pump.fun sample from chain.** See step 2 above: `getBlock`, `getSignaturesForAddress` on the pump.fun mint-authority account, `getTransaction`.
- **Launchpad checked on chain.** For a sample per launchpad, `lib/rpc.js` calls `getSignaturesForAddress` on the mint back to its first transaction, then `getTransaction`, and checks which launchpad program it invoked: pump.fun `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`, Raydium LaunchLab `LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj` (LetsBonk is told apart by its platform config account `FfYek5vEz23cMkWsdJwG2oa6EphsvXSHrGpdALN4g6W1`), Meteora DBC `dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN` (Meteora DBC and Bags), Moonit `MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG`. Results and example signatures are on the page.
- **Check a token** (`/api/check`) reads the mint account with `getAccountInfo` (token program, supply, decimals, mint and freeze authority) and runs the creation check live.
- **Wallet survivors** (`/api/wallet`) lists balances with `getTokenAccountsByOwner` for both SPL Token and Token-2022, then checks them against the liquidity rule. Connecting a wallet only reads the public key; nothing is signed.

Mainnet reads use `SOLANA_RPC_URL` or the public `https://api.mainnet-beta.solana.com`.

## Limits and caveats

- It is a sample, not a census. Intervals are 95% Wilson intervals.
- For busy launchpads the sample is the newest launches in each time slice, so it clusters in short bursts.
- Before 5 Dec 2026 only pump.fun has an onchain sample. Other launchpads get 7 and 30 day numbers as our daily snapshots age.
- Liquidity is CoinGecko's figure. An untouched bonding curve still shows some liquidity on paper, which is why the rule also needs recent trades.
- Backfill can only see trades, not past liquidity.
- Launches made directly on an AMM, and launchpads with no launches in CoinGecko's data, are not covered.

## Project layout

```
api/            serverless routes: check.js, wallet.js
lib/            cg.js (CoinGecko client), rpc.js (Solana), launchpads.js, survival.js, summary.js
scripts/        ingest.mjs (the job), dev.mjs (local server)
public/         index.html, embed.html, js/, css/, data/summary.json
data/raw/       committed raw data from each fetch
test/           node:test unit tests
```
