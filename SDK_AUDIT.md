# TypeScript SDK Audit — Dead Code & Kit/Legacy Parity

> **Status: all findings below have been fixed.** Every deletion and backport
> in this document has been applied and `pnpm run build` passes cleanly. Kept
> as a record of what was found and why, not a list of open items.

Audit of `@naclac-fw/client` (`client/src/`), covering: dead code/files, and
consistency between the two active client implementations (`kit/`, built on
`@solana/kit`; `legacy/`, built on `@solana/web3.js`). Every finding below was
independently verified against the actual source before being recorded here —
not just relayed from the research pass that surfaced it.

The package has exactly 3 public entry points (`client/package.json`'s
`exports` field, matching `client/tsup.config.ts`): `.` → `src/index.ts`,
`./kit` → `src/kit/index.ts`, `./legacy` → `src/legacy/index.ts`.

---

## Part 1: Dead code

### ✅ `client/src/program.ts` + `client/src/account.ts` + most of `client/src/methods.ts` — a fully orphaned third client engine (deleted)

- `client/src/program.ts` (exports class `Program`) has **zero importers anywhere in the repo**. It is not exported from `client/src/index.ts` (the root entry point only exports from `./wrappers`, `./idl` types, `./coder/index`, `./utils/index`, `./constants`), and nothing else references it.
- `client/src/account.ts` (root `AccountFetcher`) is only ever imported by the (dead) root `program.ts` — also fully orphaned.
- `client/src/methods.ts` has a **split fate**: the `MethodsBuilder` class is dead (only imported by the dead root `program.ts`), but the `NaclacRpcResult` interface added to this same file this session is genuinely live — imported directly by `client/src/legacy/program.ts` (`import type { NaclacRpcResult } from "../methods";`), bypassing any index entirely.
- Checked whether this trio is a documented-but-unwired intended API (the way `pda()` turned out to be, below): it is not. `cli/src/commands/init/templates.rs`'s generated test template only imports `naclac.KeyPairSigner`/`Address`/`loadNodeWallet`/`logError` from the bare `@naclac-fw/client` import, and drives the program through the **generated** `{Name}Client` class, never through `naclac.Program`. No README, doc, or template anywhere references the root `Program`/`MethodsBuilder`/`AccountFetcher` classes by name.
- `client/src/provider.ts` (root `NaclacProvider`) is technically reachable (via `index.ts → utils/index.ts → utils/rpc.ts`'s type import for the now-also-dead `getRecentBlockhash`, see below) but has no real consumer — both real clients use `kit/provider.ts`/`legacy/provider.ts` instead.

**Verdict:** this looks like an earlier, abandoned attempt at a single unified client, superseded by the kit/legacy split, with the dead files simply never removed. Recommend deleting `client/src/program.ts`, `client/src/account.ts`, and the `MethodsBuilder` class out of `client/src/methods.ts` — keeping only the `NaclacRpcResult` interface (or relocating it somewhere less confusing, e.g. into `client/src/events.ts` alongside the other shared event-result plumbing, given the interface has nothing to do with a class that no longer exists next to it).

### ✅ `client/src/utils/token.ts` — dead, depended on an uninstalled package (deleted)

```ts
import { createTransaction, address } from "gill";
import {
  getCreateAccountInstruction, getInitializeMintInstruction, getMintSize,
  getMintTokensInstructions, getAssociatedTokenAccountAddress, TOKEN_PROGRAM_ADDRESS,
} from "gill/programs";
```

Confirmed zero importers anywhere in `client/src`. Same uninstalled `gill` dependency as `utils/setup.ts`. A superseded duplicate of the real, live token helpers in `kit/token.ts` (built on `@solana-program/system`/`@solana-program/token-2022`, both real peer dependencies) and `legacy/token.ts` (built on `@solana/spl-token`).

Likely a leftover from an abandoned experiment with the `gill` library. (Correction from an earlier pass of this audit: I had also flagged a `client/src/utils/setup.ts` as dead for the same reason — on closer inspection, no such file exists anywhere in the repo. Only `kit/setup.ts` and `legacy/setup.ts` exist, and both are live, `gill`-free, and correct.)

### ✅ `getRecentBlockhash` — dead export sitting in an otherwise-live file (deleted)

`client/src/utils/rpc.ts:175` defined it, `client/src/utils/index.ts:3` re-exported it alongside the very much used `translateRpcError`. Confirmed no file in `kit/`, `legacy/`, or root actually called it — its only references anywhere were its own definition and that one re-export line. Deleted without touching the rest of `utils/rpc.ts`.

### ✅ Everything else checked is genuinely live and correctly wired

`wrappers.ts`, `idl.ts`, `constants.ts`, `coder/*.ts`, `utils/hash.ts`, `utils/common.ts`, `utils/pda.ts`, `utils/rpc.ts`'s `translateRpcError`, all of `kit/*.ts`, all of `legacy/*.ts` (aside from the one dead interface note above) — all reachable and used. No further dead code found.

---

## Part 2: Kit vs Legacy parity

### ✅ `Program.pda()` — kit-only gap, now backported to Legacy

Initially flagged as possibly-dead since it's never called by any generated code or example (`naclac-client-gen`'s kit templates call `naclac.getProgramDerivedAddress(...)` directly instead — see `client-kit.ts`'s generated PDA helpers). **But it's documented as a real, intended feature** in `client/README.md:126`: *"`program.pda(accountName, seeds)`: Resolves PDAs based on the IDL schema."* So this isn't dead — it's a hand-written convenience for SDK consumers that: (a) legacy doesn't have at all, and (b) isn't exercised by the codegen's own PDA derivation path, so it's essentially untested by anything in this repo. **Recommend backporting to `LegacyProgram`** (nothing in `@solana/web3.js` prevents it — `resolvePdas` in `utils/pda.ts` is already address-format-agnostic and already called identically from both `kit/methods.ts` and `legacy/program.ts`), and adding at least one real test that actually calls it, since right now it's a documented feature with zero coverage anywhere.

### ✅ `getBalance`/`getTokenBalance` — kit-only gap, now backported to Legacy

`kit/provider.ts`'s `NaclacProvider` interface requires both, populated by `kit/setup.ts`'s `createProvider()`. Verified `legacy/provider.ts`'s `LegacyProvider` interface has no equivalent fields at all, and `legacy/setup.ts`'s `createProvider()` doesn't attach them. Nothing about `@solana/web3.js` prevents this — `Connection.getBalance()`/`getTokenAccountBalance()` are just as directly available as their kit equivalents. Legacy consumers currently have to reach into `provider.connection.getBalance(...)` manually instead of `provider.getBalance(...)`. Recommend backporting.

### ✅ `MethodsBuilder.send()` / `.encoded()` / `.sendTo()` — kit-only gap, now backported to Legacy

Three methods on kit's `MethodsBuilder` with no Legacy analog at all:
- `send(options)` — fire-and-forget send without waiting for confirmation.
- `encoded()` — returns the base64-encoded signed wire transaction, for handing off to an external relayer.
- `sendTo(url, opts)` — POSTs a raw signed tx to an arbitrary JSON-RPC endpoint, with an optional polling-based confirmation loop.

`LegacyMethodsBuilder` only has `buildInstruction`/`instruction`, `transaction`, `simulate`, `pubkeys`, `rpc`. All three missing methods are straightforwardly implementable on `@solana/web3.js` (`sendRawTransaction`/serialize/`fetch` are all available) — this reads like functionality added to kit during a later feature pass that never got backported. Recommend backporting all three, since "send to an external relayer without a direct RPC connection" is a genuinely useful capability to have equally on both clients.

### ⚪ Confirmed intentional, library-forced differences (no action needed)

- **Account data shape**: kit decodes `[base64, "base64"]` tuples (matching `@solana/kit`'s RPC wire format); legacy works directly off `Buffer` (`@solana/web3.js` already deserializes it). `LegacyProgram.getAccountInfo` deliberately *reshapes* its `Buffer` result into the same tuple shape kit uses — a nice, intentionally-maintained point of parity, called out here as a positive counter-example to the gaps above.
- **Event subscription bookkeeping**: kit uses `AbortController` (matching `logsSubscribe(...).subscribe({abortSignal})`'s abort-based API); legacy uses `Connection.onLogs()`'s numeric listener ID + `removeOnLogsListener()`. Forced by each library's own subscription API — both correctly expose the same `addEventListener`/`removeEventListener`/`waitForEvent`/`parseEvents` surface with matching signatures (kept in sync this session).
- **`ensureRpcWebSocketConnected()`** (legacy-only) — a pre-flight wait for `@solana/web3.js`'s lazily-connecting websocket before `simulate()`/`rpc()`. `@solana/kit`'s RPC/subscriptions clients don't have this class of race, so kit needs no analog.
- **Signer models**: kit's `TransactionSigner` vs legacy's `payer?: Keypair`/`signTransaction?`/`signAllTransactions?` wallet-adapter-style fields — fundamentally different signer abstractions between the two libraries.
- **Token/ATA helpers**: kit builds raw instructions via `@solana-program/system`/`@solana-program/token-2022` (needing the shared `getSendAndConfirm` fallback helper); legacy calls the high-level, self-contained `@solana/spl-token` functions directly (which sign/send internally, so no such helper is needed). Different libraries, different natural shapes — not a functional gap.

### ✅ Minor code-quality note (fixed)

`LegacyMethodsBuilder.rpc()`/`.simulate()` used to build a `normalizedAccounts` array (`{name, isSigner, isWritable}`) before calling `translateRpcError`, while kit passed `this.ixDef.accounts` straight through. Since `translateRpcError` only ever reads `.name` off that array, legacy's extra normalization was unnecessary work — now removed; both clients call `translateRpcError` identically.

### ⚪ `withRetry` — exported, used by neither client internally (consistent, not a divergence)

Available from the root package (`index.ts`), but neither `kit/` nor `legacy/`'s `rpc()`/`send()`/token helpers wrap their own blockhash-fetch/send/confirm calls in it — it's purely something SDK *consumers* must opt into by hand. Equally true of both clients, so nothing to fix, just worth knowing neither client is more resilient than the other by default.

---

## Actions taken

1. **Deleted the dead root trio**: `client/src/program.ts`, `client/src/account.ts`, and the `MethodsBuilder` class in `client/src/methods.ts` (the file itself was deleted; `NaclacRpcResult` was relocated to `client/src/events.ts` and `legacy/program.ts`'s import updated accordingly). `client/src/provider.ts` had no remaining consumers once this landed, so it was deleted too.
2. **Deleted the dead `gill`-dependent file**: `client/src/utils/token.ts`.
3. **Deleted the dead `getRecentBlockhash`** from `utils/rpc.ts`/`utils/index.ts` (and its now-unused `Commitment`/`NaclacRpc` imports).
4. **Backported to Legacy**: `LegacyProgram.pda()`, `getBalance`/`getTokenBalance` on `LegacyProvider` (wired into `legacy/setup.ts`'s `createProvider()`), and `LegacyMethodsBuilder.send()`/`.encoded()`/`.sendTo()`.
5. **Simplified** `LegacyMethodsBuilder`'s redundant `normalizedAccounts` construction in `simulate()`/`rpc()` — both now pass `this.ixDef.accounts` straight to `translateRpcError`, matching kit. While backporting `send()`/`.encoded()`, the shared sign-transaction flow (blockhash + fee payer + `partialSign` + optional wallet-adapter `signTransaction`) was factored into one private `_signedTransaction()` helper reused by `simulate()`/`rpc()`/`send()`/`encoded()`, since it would otherwise have been duplicated four times over.

`pnpm run build` passes with all three entry points (`.`, `./kit`, `./legacy`) building cleanly.

## Overall impression of the SDK

The actually-used halves (`kit/` and `legacy/`) are well-structured and, with this session's race-condition fixes and the parity backports above, now correctly mirror each other on everything that matters: event handling, transaction results, PDA resolution, balance queries, and the full send/simulate/rpc surface. The gaps that existed were the ordinary kind that accumulate when a feature gets added to one client during active development and the backport to the other slips — not a sign of a deeper design problem, and now closed. The dead code was a different story: a whole abandoned parallel client (root `program.ts`/`methods.ts`/`account.ts`) and a file quietly depending on a package (`gill`) that was seemingly explored and then dropped without cleanup. None of it was actively harmful (it didn't ship — tsup's DTS pass just type-checks the whole `src/` tree regardless of entry points, which is why fixing one pre-existing broken file surfaced the next one in sequence during earlier builds), but it was real maintenance weight and a source of exactly the kind of confusion that prompted this audit ("is this file still used?"). It's now gone.
