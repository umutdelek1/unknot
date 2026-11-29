# Devnet run: tEURC, two rounds

Date: 2026-11-28 (UTC). Cluster: devnet. Mint: tEURC `BszfTaSy6Ler4ootNp41mTibhXNVLjfu8di3ojnZfAJ4` (6 decimals, classic SPL Token, no extensions). Amounts are a simulation on a test token.

- Program id: `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`
- `unknot.so` sha256: `399eefdafaee5c3a5b6852266b3cf4fb74143c2d1835ae88c6f601a3749030be` (the local build equals the bytes in the on-chain ProgramData account; checked 2026-11-28)

## Submission check of the deployed program (2026-11-29)

Result: **match**. On 2026-11-29 (04:48 UTC) the program bytes in the on-chain ProgramData account hash to
`399eefdafaee5c3a5b6852266b3cf4fb74143c2d1835ae88c6f601a3749030be`, the hash above. No key was used.

Method (public RPC `https://api.devnet.solana.com`, read only):

1. `getAccountInfo` on the program `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`: owner
   `BPFLoaderUpgradeab1e11111111111111111111111`, executable, ProgramData `CDZ5xSyfEy1xHVM8VYwtFePpro9snUxexKQYUip7iJZz`.
2. `getAccountInfo` on that ProgramData account with `"encoding": "base64"` (read at slot 527472207): 323,221 bytes.
   Its leading 45 bytes are the loader header (4-byte tag 3 = ProgramData, 8-byte last deploy slot 527158354, 1-byte
   option + 32-byte upgrade authority `HuNjr1WzeNbDGhTXfSx9F4HqydSykhMNHKuPp83zxpJ`).
3. sha256 of the remaining 323,176 bytes, taken as they are (the account was deployed with exactly the size of
   `unknot.so`, so there is no extra padding to cut): `399eefda…749030be`.

The ELF itself ends in zero bytes, so a tool that strips trailing zeros from both sides before hashing (as
`solana-verify` does) prints a different number for the same bytes: `60ad6178f0797fc1cac31cee63f507c7093ed9e6cd8f6263be307c4981d8a5d6`.

## Results (read from chain by the end-to-end run)

| Round | Budgets | Debt closed | Cash used | Payouts |
|---|---|---|---|---|
| 1 | none | 33,000 | 0 | none, vault 0 |
| 2 | 8,500 / 1,200 / 450 / 0 / 6,450 (total 16,600) | 37,900 | 15,400 | S1 3,100; L 13,500; vault ends at 0 |

## Transactions

| # | Phase | Kind | Explorer |
|---|---|---|---|
| 1 | setup | init_cluster | [5sTak7gW…](https://explorer.solana.com/tx/5sTak7gWiYdgeiFrtCPfU65jG7rszhYtGSzCLESK85HvHNrb4ASpPRC5ummMFUPM5zd5zjshU6Fv1TrdvoyofFAt?cluster=devnet) |
| 2 | setup | add_member | [4VN3ddzc…](https://explorer.solana.com/tx/4VN3ddzci4oGsyrBmFwcMfJfMq2fHz1eYkwwuFoh1arMMG9MFaGD3n1SfdAGqLnMPoJ98ydQfBy38FBuHeXwkFgg?cluster=devnet) |
| 3 | setup | add_member | [3dH6H8in…](https://explorer.solana.com/tx/3dH6H8inDbBVhKTBeuvpa3uDSCgjZf8F6pi6YtZveCpK5DakFEZnZxNXz2uR36CdzfWEF69W4tFnmoJEq2vLG2JW?cluster=devnet) |
| 4 | setup | add_member | [SZ5mLLvG…](https://explorer.solana.com/tx/SZ5mLLvGU5VxEnJrdNdjTF2kWxxWgyTTReTXqSbPyWxYRW1MG4sFh3xasa1Sd3JTffRAvFr6j7rFRPtEfVa7pgN?cluster=devnet) |
| 5 | setup | add_member | [4qdKzgYk…](https://explorer.solana.com/tx/4qdKzgYkkZQXyQPqWYuLoCi2qiaLvcCdSjsHxXi6DKRZMBvf6faNi92qh5XftVuTXu9WdJBQy2mmToyKCiWomkFm?cluster=devnet) |
| 6 | setup | add_member | [27ceRJ9C…](https://explorer.solana.com/tx/27ceRJ9CV8DuuHGXckNweHuiPcw71DfAuSMWFgGYHv2SfzppeLRrWv5hF5FmhpPy758ac7zto4AvWGewyFr5gqSb?cluster=devnet) |
| 7 | setup | create_invoice+accept_invoice | [4j6LG4Ap…](https://explorer.solana.com/tx/4j6LG4ApQUYZrFd8ZmEkS1xUqNTkNpNu7q4uZ5GRJXRdaXAvrN7bvoMNwv54QnRZGuGd78MAHXvzZYHRfThYwP9y?cluster=devnet) |
| 8 | setup | create_invoice+accept_invoice | [3xbVzTKy…](https://explorer.solana.com/tx/3xbVzTKy2cgSRjH65iSLr9iSVvWUryD9SxXWWuYkHmDBFSkxyzEUFkrBMSnPTUVmsph5pLgV6Q3kZN34ARoiP3RF?cluster=devnet) |
| 9 | setup | create_invoice+accept_invoice | [54Ks5165…](https://explorer.solana.com/tx/54Ks5165wXwBBLyQ2BTVDUm7HsbqkxEn56hr2nGtQ8Z8cU8mP8DVAxyYW7rGMeTTWMc3K8RYKfXwzTesEX1PrZVc?cluster=devnet) |
| 10 | setup | create_invoice+accept_invoice | [2ACpjHjQ…](https://explorer.solana.com/tx/2ACpjHjQeiKi44QZkGUxHVptEJ7VnKxATUJLytqwQvUac3P9stgruqYoSo75Rm2urnMKYUSs3KoRNC7BAensiRrj?cluster=devnet) |
| 11 | setup | create_invoice+accept_invoice | [4bfY34uH…](https://explorer.solana.com/tx/4bfY34uHv2ghPhQUASyGwk5pHHHA2GzzVfRiLr1BgBL3ae9iRSWprkFNmS9umCcZ2SUyUnm8Vs2LjxH8FEofY2MZ?cluster=devnet) |
| 12 | setup | create_invoice+accept_invoice | [4YGuzpQc…](https://explorer.solana.com/tx/4YGuzpQc7m2AovkDLe6mJFHx9WpLTNVmKeNosvN8ZWnRN3sYZquPX63F41ReVWWMhNVf4udiMVuS3SGKvX5AE5LE?cluster=devnet) |
| 13 | setup | create_invoice+accept_invoice | [3Gdos5gP…](https://explorer.solana.com/tx/3Gdos5gPdfgkBeqE3FnunAyiRECtUcmcGQkrNbmDR4brMWQfTGSuMXrGAqeras87XkcjywXZhxsnwDPtBDgqciG9?cluster=devnet) |
| 14 | setup | create_invoice+accept_invoice | [3JcqxzQ4…](https://explorer.solana.com/tx/3JcqxzQ4DC3Ma642uAWWD7dKXsk2C1Pgde7j1Z4obZsFzVgYkVs5qSahthwbxLXXYCm5LdHyDQPjLhUd5YL4adXo?cluster=devnet) |
| 15 | setup | create_invoice+accept_invoice | [3Xz5MgvQ…](https://explorer.solana.com/tx/3Xz5MgvQpWwXoHBNifxbiEu3ZW1BSdcioZZihgPZRQpgheY3kix4d3YbZfop2DzXGS3qdWibxBtTvBd8AhyfqqJA?cluster=devnet) |
| 16 | setup | create_invoice+accept_invoice | [bQxme7cM…](https://explorer.solana.com/tx/bQxme7cMfs2rQfri5k4sjbwQt6u5CvPUXG7fn6NPn8rAUQjPoLmWpg78isn5xmzUwkNFtAgkvnuVatVTijgNdtk?cluster=devnet) |
| 17 | round 1 | open_round | [4RwbAaBr…](https://explorer.solana.com/tx/4RwbAaBrYJDKeDuPpVbsXt1bMtyS9FF23nkdBhi2r5LMxqAvUrAApNQbkRDASAdzQa1sRy7Rsnt1C9qeWDLpML5C?cluster=devnet) |
| 18 | round 1 | deposit_budget | [3TDvqPVx…](https://explorer.solana.com/tx/3TDvqPVx7rCbXAtDjFBkht3EC6rHLnKacu6KggosCUsFc51wM8ziSE6Chh1Po4GBjNbwHgakNuiMFAxRDzfW67MN?cluster=devnet) |
| 19 | round 1 | deposit_budget | [2ZDJYp7n…](https://explorer.solana.com/tx/2ZDJYp7nGifK3Qbntk5bSPKuC2SyubrRhfp5CsKJBQGLuyXXhpfr61c8vSHKCu7hufd1i89uEH6wQHVjyfytMg8X?cluster=devnet) |
| 20 | round 1 | deposit_budget | [2rU14Beb…](https://explorer.solana.com/tx/2rU14BebuBWopUq5MKu9FCxfDS7Q92mcwsJuVh27YQJoscCnKFyR8Hn2TE6uvtrysH9njW1jUvjAEYExsaNAJQvn?cluster=devnet) |
| 21 | round 1 | deposit_budget | [2q72vyLo…](https://explorer.solana.com/tx/2q72vyLox5cz9jpCmMrifZmj9XxH9ZFDrhQ31cNsC2SU5qpyx9tjHDoox7c2cx7mTX5y7G78T4Do59EV4omTQzQQ?cluster=devnet) |
| 22 | round 1 | deposit_budget | [2CVJ6bYj…](https://explorer.solana.com/tx/2CVJ6bYjshChuN99ZefVj5t17K9koqfpnpy2a7ap8RD3gnRCQ5cvpvMZ4J2VUnVcXQ1BdXytmgR7yaEZutEzCa6Z?cluster=devnet) |
| 23 | round 1 | 2× ComputeBudget + settle_round | [7bTf8q9d…](https://explorer.solana.com/tx/7bTf8q9d7d28CBn49mu9nQdg1npExSdMejsP1W6QAXoQAq8GK5p3wYA5iRpm4ga7JibSRK19uRmwQ7N32Q8Deq2?cluster=devnet) |
| 24 | round 1 claims | claim | [VHzLxfkV…](https://explorer.solana.com/tx/VHzLxfkVY3MWBmz6HHteEfH9n66A5WPTxqvTn9D8jBWUUJH3h3PQMd5CijQMYHLbBqJqzcEj7d4s358woorhaXD?cluster=devnet) |
| 25 | round 1 claims | claim | [xR7joDWN…](https://explorer.solana.com/tx/xR7joDWNKkWedMrZmRnHxcPx8uugcvnszA7Cz4gAYuiX5gGvAG6vF9gdQqsr5Jg91S6ctyyU6nHmH5uni1EZ7am?cluster=devnet) |
| 26 | round 1 claims | claim | [cpB8suMD…](https://explorer.solana.com/tx/cpB8suMDpGYTY4UuwD1CoksrEQgKGCvfWKyS3kTR8r3imRVDFWvXafQDKaBkxdaet7cSi3NWCMtfok1yuZ3NX7H?cluster=devnet) |
| 27 | round 1 claims | claim | [9mQyqioN…](https://explorer.solana.com/tx/9mQyqioN75A3avYwQJUETLoDZBtJHzdvhv5nzHMmA1GEEZ6s514a1476nF238rBVsM8ymFbFdthhZBU2Bdn1VWy?cluster=devnet) |
| 28 | round 1 claims | claim | [4FZ7bt5U…](https://explorer.solana.com/tx/4FZ7bt5U3ABhy6vzxPRANtJPkSG2owdLXArevP3VQHiDVvWz6kJfBJtAX9VGXaASpnmSBgEzxyecnzXw3iU5Cs4z?cluster=devnet) |
| 29 | round 2 funding | create ATA + SPL Token transfer (funding member wallet) | [4NAG2335…](https://explorer.solana.com/tx/4NAG23358nNzBcQzkfwfLwKHQ3VPgHQUjcaZ4ZTVGG6YvefUtB6B8icvkeTMV37dbYVvYq37arrbSCrtei1LdvTS?cluster=devnet) |
| 30 | round 2 funding | create ATA + SPL Token transfer (funding member wallet) | [5xUMbw4L…](https://explorer.solana.com/tx/5xUMbw4LGmxqUUbzUG4R4sBhSQ5PqBoM9NJuCv6Ys4pWFo3FHPq1hmHCZ85EAp5AyZiHMRTruqJ23MCH3y5k46Ry?cluster=devnet) |
| 31 | round 2 funding | create ATA + SPL Token transfer (funding member wallet) | [2h3FNey6…](https://explorer.solana.com/tx/2h3FNey6v9mJzcaZDZ58Xdfd6fBqxtc23KHBC5oMWBAKgiZHznW2SPDFA5TsprarH7KC4iWhTW7DpBNYGdZH4Seg?cluster=devnet) |
| 32 | round 2 funding | create ATA + SPL Token transfer (funding member wallet) | [4kZKKy2B…](https://explorer.solana.com/tx/4kZKKy2BhBS55sVURrF6FWptdiY33ouy6mDGRyNQJCrA2J9XJd9MgeXwt5F8jyphSy5r1PHhTikuwZk6EiHaqbNm?cluster=devnet) |
| 33 | round 2 | open_round | [QE2j9qEY…](https://explorer.solana.com/tx/QE2j9qEYdFMwgEemGdfKDpCmWHzDomLYf7nhbgNrNj8ZGK7XLWw8pRUB2rj4Fix5f3CfGGNffVaTi3pNBWPMkdo?cluster=devnet) |
| 34 | round 2 | deposit_budget | [3izaGhVA…](https://explorer.solana.com/tx/3izaGhVAKT9BaqSHcCj8heVttAiE9RvGpsxLBiUf87HpfSrceVRRs5wWT7g94NkM1pgpt64N2vxosyHrKmdgtqsH?cluster=devnet) |
| 35 | round 2 | deposit_budget | [3USHiwh7…](https://explorer.solana.com/tx/3USHiwh7wkPErHtyu9vZLt1mELBiQg7Agov3yVrgctSbwZAKQv9ZbJ1YgZvLb413qexo5VHHnt7H1fC7UN8NKsDB?cluster=devnet) |
| 36 | round 2 | deposit_budget | [SRikNsAv…](https://explorer.solana.com/tx/SRikNsAvZGMKSvPzGqnc8Zy2GF1VyjDHmJxQDprnULn8Dqax17krAQhbjWPFsc1cDq6bD7jg5dBThejNNrHiL84?cluster=devnet) |
| 37 | round 2 | deposit_budget | [3yAc1oRt…](https://explorer.solana.com/tx/3yAc1oRtPCw3FikQtpHj4MM9EAFcHTtbayqA4yZWv9FCVCvMtZBt9QHjiwkV2PKpBUNfbQtBAwPAEAFCGdJVNDd8?cluster=devnet) |
| 38 | round 2 | deposit_budget | [CgRLX5NP…](https://explorer.solana.com/tx/CgRLX5NPtALnjUB257MAmKyPuP4TvigDbxsyyJxtKfAqGyYwnbRBGC8DbmmWvXhZYovKeLh1S6ketkHvFrcfXEe?cluster=devnet) |
| 39 | round 2 | 2× ComputeBudget + settle_round | [4rXLBSxB…](https://explorer.solana.com/tx/4rXLBSxBPY4s1AKgdhGqMFyJbRFeyPcQz21VVfN1BgsDM8KRnJ6C2XpfYQkkdE5CzwtjgssXKcqJjiNsz5zz2XgX?cluster=devnet) |
| 40 | round 2 claims | claim | [PfvqYCJ2…](https://explorer.solana.com/tx/PfvqYCJ27qSjT98oRPrMGkHH9RXTeaqMDhTxaP37ErNrxhuPmMQg5jxiaXh1NPqvTNnnKAme9Cwqfg1DPf6LoEP?cluster=devnet) |
| 41 | round 2 claims | claim | [58MvPhFM…](https://explorer.solana.com/tx/58MvPhFMgiib75FDbjNZ4LjEkkWrqvEP26ihL426RYdo4eZMSavQBMeQoVHXeLrNKu1VtVb8uQT2bmA4NP8D7HHV?cluster=devnet) |
| 42 | round 2 claims | claim | [5cLH6Hxh…](https://explorer.solana.com/tx/5cLH6HxhuzhwEUNsc62cJiGRXYeCS69zHq4eMQbXTmypfHso2tpB2YoAaNi8MtBxo5RRRCyb6tWyCUcvfM7HWvKr?cluster=devnet) |
| 43 | round 2 claims | claim | [4WZPG3QA…](https://explorer.solana.com/tx/4WZPG3QAvS3c791auKSvMz5g5TEeBxuCUDmKwGPBn5BsL9oRDbewPQYDKMNRZrJzYyUaG4ND8nMu76irFpWd33ZN?cluster=devnet) |
| 44 | round 2 claims | claim | [4kUnBxJf…](https://explorer.solana.com/tx/4kUnBxJfRSKQjx1A2uQzQY6zoQfmw43Q9SbVQaHD4pvRPf1HgRAuwdF1XXdYsf72H5veMzpkMMKGJDKL89gtkngV?cluster=devnet) |

44 transactions, all confirmed without error.
