# Dust Threshold Guide

> **Audience:** Template authors, stream creators, and integrators configuring Fluxora payment streams.
>
> **Scope:** How to choose a safe `withdraw_dust_threshold` (the minimum withdrawal amount enforced by the Soroban streaming contract), with worked USDC examples and a validation table.

---

## What is the dust threshold?

The `withdraw_dust_threshold` field in the Soroban `Stream` struct sets the **minimum amount that can be withdrawn in a single call**. Any withdrawal attempt for less than this value is rejected by the contract.

It is expressed in the token's **smallest indivisible unit** (stroops for XLM, or the equivalent for other tokens). For USDC on Stellar, which uses **7 decimal places**, `1` unit = `0.0000001 USDC`.

---

## Why it matters

| Threshold too low | Threshold too high |
|---|---|
| Spam withdrawals — recipients can call `withdraw` every second, burning transaction fees for negligible amounts | Funds locked — the stream balance may never reach the threshold, making the deposit permanently unclaimable |
| Increased indexer load from high-frequency on-chain events | Poor UX — recipients must wait a long time before their first withdrawal |

The threshold must be **reachable** within a reasonable time given the stream's `ratePerSecond` and total `depositAmount`.

---

## Formula

```
min_safe_threshold = ratePerSecond × min_withdrawal_interval_seconds
max_safe_threshold = depositAmount
```

Where:
- `ratePerSecond` and `depositAmount` are the decimal-string values from the API (e.g. `"0.0000116"`, `"1000.0000000"`).
- `min_withdrawal_interval_seconds` is the shortest interval you want to allow between withdrawals (e.g. 3600 for hourly).
- All values are in the token's base unit (7 decimal places for USDC).

**Hard constraint:**

```
threshold < depositAmount
```

If `threshold >= depositAmount`, the recipient can never withdraw — the stream balance starts at `depositAmount` and only decreases, so it will never reach a threshold set at or above the initial deposit.

**Practical constraint:**

```
threshold ≤ ratePerSecond × stream_duration_seconds
```

Where `stream_duration_seconds = endTime - startTime` (or the expected runtime for indefinite streams). If the threshold exceeds the total amount that will ever stream, no withdrawal is possible.

---

## USDC examples (7 decimal places)

USDC on Stellar uses 7 decimal places. The API accepts amounts as decimal strings; the contract stores them in base units (multiply by `10^7`).

### Example 1 — Hourly salary stream

| Parameter | Value |
|---|---|
| `depositAmount` | `"2592000.0000000"` (30 days × $1/s) |
| `ratePerSecond` | `"1.0000000"` |
| Stream duration | 30 days = 2 592 000 seconds |
| Desired min withdrawal interval | 1 hour = 3 600 seconds |

```
min_safe_threshold = 1.0000000 × 3600 = 3600.0000000 USDC
max_safe_threshold < 2592000.0000000 USDC
```

**Recommended threshold:** `"3600.0000000"` — recipients can withdraw once per hour.

### Example 2 — Micro-payment stream

| Parameter | Value |
|---|---|
| `depositAmount` | `"10.0000000"` |
| `ratePerSecond` | `"0.0000116"` (~$1/day) |
| Stream duration | ~10 days |

```
min_safe_threshold = 0.0000116 × 3600 = 0.0417600 USDC  (hourly)
min_safe_threshold = 0.0000116 × 86400 = 1.0022400 USDC  (daily)
max_safe_threshold < 10.0000000 USDC
```

**Recommended threshold:** `"1.0000000"` — daily withdrawals, well below the deposit.

### Example 3 — Short-duration stream (danger zone)

| Parameter | Value |
|---|---|
| `depositAmount` | `"0.0100000"` |
| `ratePerSecond` | `"0.0000001"` |
| Stream duration | 100 seconds |

```
total_streamed = 0.0000001 × 100 = 0.0000100 USDC
```

**Warning:** Any threshold above `0.0000100` means the recipient can never withdraw. For very short streams, set the threshold to `1` base unit (`"0.0000001"`) or consider whether a stream is the right primitive.

---

## Validation table

The table below shows threshold vs. deposit combinations and the expected contract behavior.

| `depositAmount` | `ratePerSecond` | Duration (s) | `threshold` | Outcome |
|---|---|---|---|---|
| `"1000.0000000"` | `"0.0000116"` | 86 206 896 | `"1.0000000"` | ✅ Valid — threshold reachable in ~24 h |
| `"1000.0000000"` | `"0.0000116"` | 86 206 896 | `"0.0000001"` | ⚠️ Spam risk — withdrawal possible every ~9 s |
| `"1000.0000000"` | `"0.0000116"` | 86 206 896 | `"1000.0000000"` | ❌ Locked — threshold equals deposit; never reachable |
| `"1000.0000000"` | `"0.0000116"` | 86 206 896 | `"1001.0000000"` | ❌ Locked — threshold exceeds deposit |
| `"0.0100000"` | `"0.0000001"` | 100 | `"0.0000001"` | ✅ Valid — threshold equals minimum unit |
| `"0.0100000"` | `"0.0000001"` | 100 | `"0.0200000"` | ❌ Locked — threshold exceeds total streamed amount |
| `"100.0000000"` | `"1.0000000"` | 100 | `"10.0000000"` | ✅ Valid — threshold reachable in 10 s |
| `"100.0000000"` | `"1.0000000"` | 100 | `"100.0000000"` | ❌ Locked — threshold equals deposit |

---

## API representation

The Fluxora API accepts `depositAmount` and `ratePerSecond` as **decimal strings** (see [Decimal String Serialization Policy](../README.md#decimal-string-serialization-policy)). The dust threshold is a contract-level parameter set at stream creation and is not directly exposed as an API field in the current HTTP surface — it is embedded in the Soroban transaction parameters.

When constructing a stream creation transaction, pass the threshold in the token's base unit as an integer. For USDC:

```
threshold_base_units = Math.round(threshold_decimal * 1e7)
```

Example: a threshold of `1.0000000 USDC` → `10000000` base units.

---

## Guidance for template authors

1. **Always compute the threshold from `ratePerSecond`**, not as a fixed constant. A threshold that is safe for a $1/s stream is spam-prone for a $0.001/s stream.

2. **Enforce `threshold < depositAmount`** before submitting the transaction. The contract will reject streams where this is violated, but catching it client-side gives a better error message.

3. **For indefinite streams** (`endTime = 0`), use a time-based formula with a conservative interval (e.g. daily):
   ```
   threshold = ratePerSecond × 86400
   ```

4. **For fixed-duration streams**, cap the threshold at half the total deposit to guarantee at least one withdrawal is possible:
   ```
   threshold = min(ratePerSecond × desired_interval, depositAmount / 2)
   ```

5. **Minimum threshold floor:** Never set the threshold below `1` base unit (`"0.0000001"` for USDC). The contract enforces this, but templates should validate it explicitly.

6. **Token decimals vary.** USDC uses 7 decimals on Stellar. If your stream uses a different token, adjust the base-unit multiplier accordingly. See [Token Assumptions](../docs/ABI_STABILITY.md) for the decimal-string contract.

---

## Security considerations

- A threshold of `0` or `1` base unit allows withdrawal of any accrued amount, including sub-cent values. This is safe for the recipient but increases on-chain transaction volume. Rate-limit your withdrawal UI accordingly.
- Setting the threshold above the stream balance at any point in time effectively freezes funds. Always validate `threshold < depositAmount` and `threshold ≤ ratePerSecond × duration` before submission.
- The threshold is immutable after stream creation. Choose carefully — there is no update path.

---

## Related documentation

- [STREAMS.md](./STREAMS.md) — stream lifecycle, API endpoints, and decimal-string invariant
- [ABI_STABILITY.md](./ABI_STABILITY.md) — serialization contract and versioning policy
- [README.md — Decimal String Serialization Policy](../README.md#decimal-string-serialization-policy)
