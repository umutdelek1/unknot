# Devnet run: real Circle devnet EURC, two rounds at 1/1000 scale

Date: 2026-11-28 (UTC). Cluster: devnet. All figures are a simulation: fictional companies, demo invoices divided by 1000.

- Mint: [`HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr`](https://explorer.solana.com/address/HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr?cluster=devnet) (Circle devnet EURC; address from Circle's EURC contract address page, Solana Devnet)
- Token program: SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`), 6 decimals, mint account 82 bytes: no extensions. The program accepts it. Circle holds the mint and freeze authority (`DuYQKfdunafuUqS7h6gugadrAiprxwtwBZFZLAMk4A99`); the freeze risk is out of scope in SPEC (each round has its own short-lived vault).
- Program: [`EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`](https://explorer.solana.com/address/EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k?cluster=devnet)
- Cluster: [`FtxXuzFzDY4xfkwNfTtp2sKb94AnCZdFHodqgDnFuDcw`](https://explorer.solana.com/address/FtxXuzFzDY4xfkwNfTtp2sKb94AnCZdFHodqgDnFuDcw?cluster=devnet); round 1 [`796VD7YgFq5PbqFgroZjFfMXp2nyU3cQHLMhBNToErJ3`](https://explorer.solana.com/address/796VD7YgFq5PbqFgroZjFfMXp2nyU3cQHLMhBNToErJ3?cluster=devnet); round 2 [`13tRKaDcSEaKpGSBAJnZQbTi5q1V7VRjMEUEvDVjSCZv`](https://explorer.solana.com/address/13tRKaDcSEaKpGSBAJnZQbTi5q1V7VRjMEUEvDVjSCZv?cluster=devnet)
- Scale: 1/1000. Fixtures: `packages/ubl/fixtures/demo-scale-1-1000` (generated with `node scripts/gen-ubl-fixtures.ts --scale 1/1000`). Every amount is a whole number of cents.

## Starting balances of the funding wallets

| Wallet | EURC before | EURC after |
|---|---|---|
| [`Dt4THQxa2W4BW1GGAgxLpuqEkdeXqttLYKQrtxtJeWsX`](https://explorer.solana.com/address/Dt4THQxa2W4BW1GGAgxLpuqEkdeXqttLYKQrtxtJeWsX?cluster=devnet) | 20.00 | 26.90 |
| [`BJLHPHi8bE9PynsmerMApQPKvK4sJXzhbPd2CuQpsMEK`](https://explorer.solana.com/address/BJLHPHi8bE9PynsmerMApQPKvK4sJXzhbPd2CuQpsMEK?cluster=devnet) | 20.00 | 13.10 |

## Results (read from the settle response and from chain accounts)

| Round | Budgets M / S1 / S2 / L / D | Debt closed | Cash used | Payouts |
|---|---|---|---|---|
| 1 | none | 33.00 | 0.00 | none |
| 2 | 8.50 / 1.20 / 0.45 / 0.00 / 6.45 (total 16.60) | 37.90 | 15.40 | S1 3.10; L 13.50; vault ends at 0.00 |

Each result equals `reference-models/demo_expected.json` divided by the scale (asserted by the script). The rows under "sweep" only move the payouts, which landed at throwaway sandbox keys, back to the deployer wallet.

## Transactions

| # | Phase | Step | Explorer |
|---|---|---|---|
| 1 | setup | init_cluster (mint = EURC) | [s3pTJLNn…](https://explorer.solana.com/tx/s3pTJLNnqbdGiRhtiA5B2Y2W7CS3xGZ66WK5DJfYHqTE2MZTsdxNRWAfctuuknNTRR1Hb6vetmQbAByKXqUYvoY?cluster=devnet) |
| 2 | setup | add_member M | [WdCQx1Tu…](https://explorer.solana.com/tx/WdCQx1TuWTMxzAWpQVuQHhgU3EnMKqs3gSMdmYAMNHDiSLvhDFg5UBwZC6Cx3hx3KAM4bEgHMX5NtivBa8Gre3Z?cluster=devnet) |
| 3 | setup | add_member S1 | [4ffhZ1VS…](https://explorer.solana.com/tx/4ffhZ1VSQYkhYNLBz2EzoDyUfcM5XD2sKjhZMo5kuEwvz4f3CfZyaZaYwYufLThVwDMpor5Hwf6UVvatLUge2XMu?cluster=devnet) |
| 4 | setup | add_member S2 | [5RyfKP3t…](https://explorer.solana.com/tx/5RyfKP3tFdWnvG66QreaHvZfwgQdbRRWrHqjDNUaQ6S6A8ZC8EPwRxJrMHYfH6N9YjDfSgSRY3gYAm4XyL4DEG3M?cluster=devnet) |
| 5 | setup | add_member L | [2GcjWpnR…](https://explorer.solana.com/tx/2GcjWpnRC4LLzPgmx1mVcYZmGqXhbjrLKrg1yLYyxQPck3Wuw63KaZyA2cC7YYfdVVnZisfGwvQ4HwehXKrgHf87?cluster=devnet) |
| 6 | setup | add_member D | [2RgY4LYg…](https://explorer.solana.com/tx/2RgY4LYgijnesXzyByF3wZE6kahqKDwuhbso58268LZzqdw3i4wXYobnGYP9FLxLM1BiGJRqXmRAwFREmMPjNyGN?cluster=devnet) |
| 7 | setup | create_invoice + accept_invoice RST-2026-1000 | [3TzXtS7R…](https://explorer.solana.com/tx/3TzXtS7RDpzSvKfPjo5xH35fryW6i6eaovszzQHEP7npryKTqMJHDVTX3pj7xyfhMm56KutUP6x84xzwkNCxWMtG?cluster=devnet) |
| 8 | setup | create_invoice + accept_invoice OKS-2026-1001 | [5tNhcgV7…](https://explorer.solana.com/tx/5tNhcgV7ZGqvdQRyRR762cfCrwxivU5mpejHaJfQz6s7ZK44YdkzQhezAG6R2Rhz5tRGTsRmtZ3r1LqQ3aQqKUST?cluster=devnet) |
| 9 | setup | create_invoice + accept_invoice KMB-2026-1002 | [4A1dNQZo…](https://explorer.solana.com/tx/4A1dNQZotvK2izjUVEDhsVdmtMhbrmoenZtnUD32cNAejQqBCZx2fUxK9qLKm1KXe5AAXZryQtAQG2UeWJ7iVHZW?cluster=devnet) |
| 10 | setup | create_invoice + accept_invoice LLG-2026-1003 | [2BxdukAS…](https://explorer.solana.com/tx/2BxdukASWFcEeATvMr3BEBBmrd4dWQAe9Ufmmj6xYrK1cZGT6vGoE4gf3kwTHLw69LQvJxtuTy2VeyRBxNU7PBF3?cluster=devnet) |
| 11 | setup | create_invoice + accept_invoice LLG-2026-1004 | [2DFcgT3S…](https://explorer.solana.com/tx/2DFcgT3SThhtkhCnC7v9DaJf3tXo7RXCSucn2wUioKutNoHD6qUrynpftxunw9Px9kWoq4VKJTAJ7zHQRd3WgxrF?cluster=devnet) |
| 12 | setup | create_invoice + accept_invoice OKS-2026-1005 | [2hpbLQn9…](https://explorer.solana.com/tx/2hpbLQn94jWfE4SfdM9icfFUNYxiPWbk8YBbVEmjUHuibx9io4ojDuSPAbbEeDVDeZVXg1jJb1Gsj3scG6PNgjrX?cluster=devnet) |
| 13 | setup | create_invoice + accept_invoice LLG-2026-1006 | [27C24fsK…](https://explorer.solana.com/tx/27C24fsKe5HoLGgZH8PyqQGjSWqM2mHK3qLNwX2e7b3AShos7NcrDi2qRCunjtvP5ooN6tFT9dTAmc1JM55jEttf?cluster=devnet) |
| 14 | setup | create_invoice + accept_invoice KMB-2026-1007 | [5ZAQ2vJ2…](https://explorer.solana.com/tx/5ZAQ2vJ2kQkHzPeoQj7ucsAZstpQQAFfgUdTn8VAJY3rd6YEGJuQFTdfp7mapi9oUCrBsZWNHX5qEoD1jjHZNfuZ?cluster=devnet) |
| 15 | setup | create_invoice + accept_invoice LLG-2026-1008 | [3XSDMTXp…](https://explorer.solana.com/tx/3XSDMTXpecbdT9DeR1XMLCoeedJaL3aRGHBAnWogFfBeU4aAmzmJ3jvjC8yLF7ZyBASvNPhqf8ZPNbABx9kAbMXh?cluster=devnet) |
| 16 | setup | create_invoice + accept_invoice ZDB-2026-1009 | [5TVhFMJc…](https://explorer.solana.com/tx/5TVhFMJcvNsqLViZZho1Lpuy9Miz5LyT7xSUrJYy9j5ckG4Vaq5mxG7FDypUvHJ4m9an6B7U4rtd5Bw4QM19k7sd?cluster=devnet) |
| 17 | round 1 | open_round | [5aqbj1Fk…](https://explorer.solana.com/tx/5aqbj1Fk3S8KojFKB3w2m5UdAwo3sWPXXLZx2hsBgr2JYjaG9TvC4ohg9ykGT9Rk88FvpiCBQpPsF6xhmUJYV1dh?cluster=devnet) |
| 18 | round 1 | deposit_budget M 0.00 | [4jgKx6oK…](https://explorer.solana.com/tx/4jgKx6oKSR9bXwR51ZyB57c6tQwUVwoAtEVSYEYzYvwrGUZ2RQu5jijUveFsBJh9VF7TK2F92S4YdKb21QbECwSz?cluster=devnet) |
| 19 | round 1 | deposit_budget S1 0.00 | [cbheiPMf…](https://explorer.solana.com/tx/cbheiPMfnSFXk11ewRCwCUcWvWLoLzjrawnh4qEqdfBWHrPWHMSWvXjYfSvizAB6DdV6ULdmTAFPbwAmjdKkcdR?cluster=devnet) |
| 20 | round 1 | deposit_budget S2 0.00 | [4oQynVwt…](https://explorer.solana.com/tx/4oQynVwtVwbmHWr4hhPBitdyC6w3kPo9yjRoo2ZBxkH4Z8JVacHgzwQCDHkYJhcyy6Eu97bg9MHMrcGuexzezSFy?cluster=devnet) |
| 21 | round 1 | deposit_budget L 0.00 | [3UhM3NvJ…](https://explorer.solana.com/tx/3UhM3NvJikmcckSKM2gz4Swdy6nAaWsCcr361QqWfWJjnYuH98WsLeqrEnNBoGiR4bPRfdzUgJDbzyUdPwQUjfRd?cluster=devnet) |
| 22 | round 1 | deposit_budget D 0.00 | [2TUBRd5e…](https://explorer.solana.com/tx/2TUBRd5eLYRPwRmWvoWBRu6SzoswFNHvBdHNawvg3AAwib9yBdqpZBKjPuUsEwGc3UCFJKLY1bAC6RSZrABCpL2Q?cluster=devnet) |
| 23 | round 1 | settle_round | [A1y8YGKc…](https://explorer.solana.com/tx/A1y8YGKc7FhAr4YtSxjjYtdXK5SdhK16gSxiUmhvXCwY9FiYtxvpSVPYJduqxyhkup7h9RMNvXQh98fv9j3XHQ1?cluster=devnet) |
| 24 | round 1 claims | claim M | [3kLPBmig…](https://explorer.solana.com/tx/3kLPBmigW91FMAGXiccnHK7mtfcQKVQev9vstNqgLfz4Y5ofbHuxEEG7yBaxQ3FrJCbmB7yzN4NXPsxn2sqkJqzD?cluster=devnet) |
| 25 | round 1 claims | claim S1 | [4ZMN46ap…](https://explorer.solana.com/tx/4ZMN46ap2BJn1zCPvAoUMWFiXYcCfgpXjRaqaNAbckqoZky4Wmdx3S2tWaDQg3sadNwjRatZf7fkXvewWf471rua?cluster=devnet) |
| 26 | round 1 claims | claim S2 | [EX9igApt…](https://explorer.solana.com/tx/EX9igAptjdgJ9aXJPTXRxYfRvEv3TWopRK7CsxhAf8ToCT2cqFkdZdmiC8BKoaN7n196oezy184YBPfrUK79kyh?cluster=devnet) |
| 27 | round 1 claims | claim L | [3UtoiKNv…](https://explorer.solana.com/tx/3UtoiKNvhXoWXpsD6a7egaDp59UM5kvqwnmoiBQuPoLe7pLF4R9AKwqCR3iSTKuHqpUcWUZsp8td8TSqszZ3hqp8?cluster=devnet) |
| 28 | round 1 claims | claim D | [4oXdR6a1…](https://explorer.solana.com/tx/4oXdR6a1FVpQBUxMsZsjERAa5WrZzPjBCbCE1XeiPkM4UwdoeTHxoV9UaYzwhLrKfKCjMFEoKfKGPULezFNdQBMd?cluster=devnet) |
| 29 | round 2 funding | transfer 8.50 EURC to ops account of M | [5c1uWmfh…](https://explorer.solana.com/tx/5c1uWmfhRhRcUHFTJjtVrghwT52i9ccPrZEYQgduVGBGr9zZrMTSJB263irorrYL9Jc1piQiKH1iwXdQT5Lmv3DZ?cluster=devnet) |
| 30 | round 2 funding | transfer 1.20 EURC to ops account of S1 | [5vWqpCVC…](https://explorer.solana.com/tx/5vWqpCVCePCtzymPTPKsvuC1ykUcmDofPt4AskEykvEMD3b1NwU4rSVqryr7wZpKfeJ4YEgXAERiPxBUwL5ne6GG?cluster=devnet) |
| 31 | round 2 funding | transfer 0.45 EURC to ops account of S2 | [3k8AwVAe…](https://explorer.solana.com/tx/3k8AwVAeWRVTu52KaftzsJT8APm3qJNUzifjYkMFD82Wvd6eca5gzm9BZ13XnvRJEYXw1trwnb4m3udhDvZ4TTSo?cluster=devnet) |
| 32 | round 2 funding | transfer 6.45 EURC to ops account of D | [54sZzDBk…](https://explorer.solana.com/tx/54sZzDBkokUFmvePiwzVauyzMS1LeKfQ2Xbqm5xnMiZWFR3W1SZ6u9BtdTiZJLULhGpnBK5kooKmV83h6Q3iHyMD?cluster=devnet) |
| 33 | round 2 | open_round | [5Vu4Aaw8…](https://explorer.solana.com/tx/5Vu4Aaw8sqAyD1Ns6Uc8hzK5MsGJj7EQwA2o8DaqRemDsr2HR7hoGNUJvuTAn9px6m5DKYEGew3FDJjAKLw75Lq4?cluster=devnet) |
| 34 | round 2 | deposit_budget M 8.50 | [5HjoT4ra…](https://explorer.solana.com/tx/5HjoT4ra4DZLDKHsT7DytA2E16VL88x2h4iWTQvBjcX6sqzmGc5L7i3hRCz2gY3HGgiszHfNEynT3nNKp4zorT9k?cluster=devnet) |
| 35 | round 2 | deposit_budget S1 1.20 | [u5FWtP98…](https://explorer.solana.com/tx/u5FWtP983dM16W3ETfeDHbqe8UcVPMZYRxtq8JZz9AJ84ZKaezFXH5iFq5cyz5dohK891Tarqbn7SWG9ZWy6Nxo?cluster=devnet) |
| 36 | round 2 | deposit_budget S2 0.45 | [2Se7VpK9…](https://explorer.solana.com/tx/2Se7VpK9KZhp4Ja7yVfaWAkbZ42eGmMNdBjE3bSLctm4XJ9uHJM39mbFtW6M9zCCD3qJVJ76U3QcDsoJ8yukgokF?cluster=devnet) |
| 37 | round 2 | deposit_budget L 0.00 | [4uA79PpC…](https://explorer.solana.com/tx/4uA79PpCxbZkf8d36MWqpbXHL259ARKxuY6SQxa8Nvefycm7jj1Mkm1Q5X9dbC5KWrvDHxzkVDZqWEFrk7Xj6VgX?cluster=devnet) |
| 38 | round 2 | deposit_budget D 6.45 | [4Zn7EAVZ…](https://explorer.solana.com/tx/4Zn7EAVZq4G2319oxakzD2KCBcoGiq9noxTNA4Pg1nWQiFDcgN76T3WkAXcoJoJxamuKTPPSpB3d4eQ4hkhv3Uyg?cluster=devnet) |
| 39 | round 2 | settle_round | [F9FG1sVq…](https://explorer.solana.com/tx/F9FG1sVqxZKHRFMQUTgZ6tSYxDRfyNp1A33nSbpRnq3ipXq6C6q8kqDSHxPZ8ZFK2s4dQxTgAM4pEmWbUqsV4Qn?cluster=devnet) |
| 40 | round 2 claims | claim M | [2zv7BzJv…](https://explorer.solana.com/tx/2zv7BzJvaJYx2D6jsXviZPRoWGUPcAcSEgtKQVoK92AF1qnerWV3ooSnd12BP7HnSML8JNmbVgvDToqnxho939uQ?cluster=devnet) |
| 41 | round 2 claims | claim S1 | [3hi7aZMr…](https://explorer.solana.com/tx/3hi7aZMrreSSvhPbnNjiR9aUQ72iW59oSw8kjQpZwKBWfFPBVpYQi8c5g4qdqhKSG14ZoX7EsWhrVdGYG18z68Y?cluster=devnet) |
| 42 | round 2 claims | claim S2 | [Xb7gaH7X…](https://explorer.solana.com/tx/Xb7gaH7XuiRJoiTBHMAHaNhfBvEexZXsXvCmsHknCKmd6gSp429bxPpbnvnP2Fhxgi5ER1gVfCyyxH6uvMMU1Sa?cluster=devnet) |
| 43 | round 2 claims | claim L | [3CEgtX6n…](https://explorer.solana.com/tx/3CEgtX6nM5qpJ1TxHQngwf16Qa3cxCFPu27MenbSLCYnAjijaxSRjbhc94XV4uCtkHWJnGkUmALqqrHnXedQgah6?cluster=devnet) |
| 44 | round 2 claims | claim D | [4wd5PRnK…](https://explorer.solana.com/tx/4wd5PRnK24DPUbgU6uMt5RRGb5YAh6x2FLsnhyeTKTHpCv6LxY77sGgKMuE17YApiiD5Tz7LeU5phVFgfsaaPb3g?cluster=devnet) |
| 45 | sweep (not part of the protocol) | return 3.10 EURC from payout of S1 to the deployer wallet | [MQuf8ARH…](https://explorer.solana.com/tx/MQuf8ARH7eZuBEXsLcZuKwYQ3edNdUefsdGLojdkFGoxFXP1Cb9qaGGMgAyXgm5oHWCLGPLqAcRWbcD3MogFsMY?cluster=devnet) |
| 46 | sweep (not part of the protocol) | return 13.50 EURC from payout of L to the deployer wallet | [3nbb87QV…](https://explorer.solana.com/tx/3nbb87QVVEFDz1Vi7YDtnnsC5DsYLJZW8wCeVzhRtedDotHDnM8AWrXavcsE6XnWbDxg5vWGdE4Pr7i33TgTVuuL?cluster=devnet) |

Full signatures:

1. `s3pTJLNnqbdGiRhtiA5B2Y2W7CS3xGZ66WK5DJfYHqTE2MZTsdxNRWAfctuuknNTRR1Hb6vetmQbAByKXqUYvoY`
2. `WdCQx1TuWTMxzAWpQVuQHhgU3EnMKqs3gSMdmYAMNHDiSLvhDFg5UBwZC6Cx3hx3KAM4bEgHMX5NtivBa8Gre3Z`
3. `4ffhZ1VSQYkhYNLBz2EzoDyUfcM5XD2sKjhZMo5kuEwvz4f3CfZyaZaYwYufLThVwDMpor5Hwf6UVvatLUge2XMu`
4. `5RyfKP3tFdWnvG66QreaHvZfwgQdbRRWrHqjDNUaQ6S6A8ZC8EPwRxJrMHYfH6N9YjDfSgSRY3gYAm4XyL4DEG3M`
5. `2GcjWpnRC4LLzPgmx1mVcYZmGqXhbjrLKrg1yLYyxQPck3Wuw63KaZyA2cC7YYfdVVnZisfGwvQ4HwehXKrgHf87`
6. `2RgY4LYgijnesXzyByF3wZE6kahqKDwuhbso58268LZzqdw3i4wXYobnGYP9FLxLM1BiGJRqXmRAwFREmMPjNyGN`
7. `3TzXtS7RDpzSvKfPjo5xH35fryW6i6eaovszzQHEP7npryKTqMJHDVTX3pj7xyfhMm56KutUP6x84xzwkNCxWMtG`
8. `5tNhcgV7ZGqvdQRyRR762cfCrwxivU5mpejHaJfQz6s7ZK44YdkzQhezAG6R2Rhz5tRGTsRmtZ3r1LqQ3aQqKUST`
9. `4A1dNQZotvK2izjUVEDhsVdmtMhbrmoenZtnUD32cNAejQqBCZx2fUxK9qLKm1KXe5AAXZryQtAQG2UeWJ7iVHZW`
10. `2BxdukASWFcEeATvMr3BEBBmrd4dWQAe9Ufmmj6xYrK1cZGT6vGoE4gf3kwTHLw69LQvJxtuTy2VeyRBxNU7PBF3`
11. `2DFcgT3SThhtkhCnC7v9DaJf3tXo7RXCSucn2wUioKutNoHD6qUrynpftxunw9Px9kWoq4VKJTAJ7zHQRd3WgxrF`
12. `2hpbLQn94jWfE4SfdM9icfFUNYxiPWbk8YBbVEmjUHuibx9io4ojDuSPAbbEeDVDeZVXg1jJb1Gsj3scG6PNgjrX`
13. `27C24fsKe5HoLGgZH8PyqQGjSWqM2mHK3qLNwX2e7b3AShos7NcrDi2qRCunjtvP5ooN6tFT9dTAmc1JM55jEttf`
14. `5ZAQ2vJ2kQkHzPeoQj7ucsAZstpQQAFfgUdTn8VAJY3rd6YEGJuQFTdfp7mapi9oUCrBsZWNHX5qEoD1jjHZNfuZ`
15. `3XSDMTXpecbdT9DeR1XMLCoeedJaL3aRGHBAnWogFfBeU4aAmzmJ3jvjC8yLF7ZyBASvNPhqf8ZPNbABx9kAbMXh`
16. `5TVhFMJcvNsqLViZZho1Lpuy9Miz5LyT7xSUrJYy9j5ckG4Vaq5mxG7FDypUvHJ4m9an6B7U4rtd5Bw4QM19k7sd`
17. `5aqbj1Fk3S8KojFKB3w2m5UdAwo3sWPXXLZx2hsBgr2JYjaG9TvC4ohg9ykGT9Rk88FvpiCBQpPsF6xhmUJYV1dh`
18. `4jgKx6oKSR9bXwR51ZyB57c6tQwUVwoAtEVSYEYzYvwrGUZ2RQu5jijUveFsBJh9VF7TK2F92S4YdKb21QbECwSz`
19. `cbheiPMfnSFXk11ewRCwCUcWvWLoLzjrawnh4qEqdfBWHrPWHMSWvXjYfSvizAB6DdV6ULdmTAFPbwAmjdKkcdR`
20. `4oQynVwtVwbmHWr4hhPBitdyC6w3kPo9yjRoo2ZBxkH4Z8JVacHgzwQCDHkYJhcyy6Eu97bg9MHMrcGuexzezSFy`
21. `3UhM3NvJikmcckSKM2gz4Swdy6nAaWsCcr361QqWfWJjnYuH98WsLeqrEnNBoGiR4bPRfdzUgJDbzyUdPwQUjfRd`
22. `2TUBRd5eLYRPwRmWvoWBRu6SzoswFNHvBdHNawvg3AAwib9yBdqpZBKjPuUsEwGc3UCFJKLY1bAC6RSZrABCpL2Q`
23. `A1y8YGKc7FhAr4YtSxjjYtdXK5SdhK16gSxiUmhvXCwY9FiYtxvpSVPYJduqxyhkup7h9RMNvXQh98fv9j3XHQ1`
24. `3kLPBmigW91FMAGXiccnHK7mtfcQKVQev9vstNqgLfz4Y5ofbHuxEEG7yBaxQ3FrJCbmB7yzN4NXPsxn2sqkJqzD`
25. `4ZMN46ap2BJn1zCPvAoUMWFiXYcCfgpXjRaqaNAbckqoZky4Wmdx3S2tWaDQg3sadNwjRatZf7fkXvewWf471rua`
26. `EX9igAptjdgJ9aXJPTXRxYfRvEv3TWopRK7CsxhAf8ToCT2cqFkdZdmiC8BKoaN7n196oezy184YBPfrUK79kyh`
27. `3UtoiKNvhXoWXpsD6a7egaDp59UM5kvqwnmoiBQuPoLe7pLF4R9AKwqCR3iSTKuHqpUcWUZsp8td8TSqszZ3hqp8`
28. `4oXdR6a1FVpQBUxMsZsjERAa5WrZzPjBCbCE1XeiPkM4UwdoeTHxoV9UaYzwhLrKfKCjMFEoKfKGPULezFNdQBMd`
29. `5c1uWmfhRhRcUHFTJjtVrghwT52i9ccPrZEYQgduVGBGr9zZrMTSJB263irorrYL9Jc1piQiKH1iwXdQT5Lmv3DZ`
30. `5vWqpCVCePCtzymPTPKsvuC1ykUcmDofPt4AskEykvEMD3b1NwU4rSVqryr7wZpKfeJ4YEgXAERiPxBUwL5ne6GG`
31. `3k8AwVAeWRVTu52KaftzsJT8APm3qJNUzifjYkMFD82Wvd6eca5gzm9BZ13XnvRJEYXw1trwnb4m3udhDvZ4TTSo`
32. `54sZzDBkokUFmvePiwzVauyzMS1LeKfQ2Xbqm5xnMiZWFR3W1SZ6u9BtdTiZJLULhGpnBK5kooKmV83h6Q3iHyMD`
33. `5Vu4Aaw8sqAyD1Ns6Uc8hzK5MsGJj7EQwA2o8DaqRemDsr2HR7hoGNUJvuTAn9px6m5DKYEGew3FDJjAKLw75Lq4`
34. `5HjoT4ra4DZLDKHsT7DytA2E16VL88x2h4iWTQvBjcX6sqzmGc5L7i3hRCz2gY3HGgiszHfNEynT3nNKp4zorT9k`
35. `u5FWtP983dM16W3ETfeDHbqe8UcVPMZYRxtq8JZz9AJ84ZKaezFXH5iFq5cyz5dohK891Tarqbn7SWG9ZWy6Nxo`
36. `2Se7VpK9KZhp4Ja7yVfaWAkbZ42eGmMNdBjE3bSLctm4XJ9uHJM39mbFtW6M9zCCD3qJVJ76U3QcDsoJ8yukgokF`
37. `4uA79PpCxbZkf8d36MWqpbXHL259ARKxuY6SQxa8Nvefycm7jj1Mkm1Q5X9dbC5KWrvDHxzkVDZqWEFrk7Xj6VgX`
38. `4Zn7EAVZq4G2319oxakzD2KCBcoGiq9noxTNA4Pg1nWQiFDcgN76T3WkAXcoJoJxamuKTPPSpB3d4eQ4hkhv3Uyg`
39. `F9FG1sVqxZKHRFMQUTgZ6tSYxDRfyNp1A33nSbpRnq3ipXq6C6q8kqDSHxPZ8ZFK2s4dQxTgAM4pEmWbUqsV4Qn`
40. `2zv7BzJvaJYx2D6jsXviZPRoWGUPcAcSEgtKQVoK92AF1qnerWV3ooSnd12BP7HnSML8JNmbVgvDToqnxho939uQ`
41. `3hi7aZMrreSSvhPbnNjiR9aUQ72iW59oSw8kjQpZwKBWfFPBVpYQi8c5g4qdqhKSG14ZoX7EsWhrVdGYG18z68Y`
42. `Xb7gaH7XuiRJoiTBHMAHaNhfBvEexZXsXvCmsHknCKmd6gSp429bxPpbnvnP2Fhxgi5ER1gVfCyyxH6uvMMU1Sa`
43. `3CEgtX6nM5qpJ1TxHQngwf16Qa3cxCFPu27MenbSLCYnAjijaxSRjbhc94XV4uCtkHWJnGkUmALqqrHnXedQgah6`
44. `4wd5PRnK24DPUbgU6uMt5RRGb5YAh6x2FLsnhyeTKTHpCv6LxY77sGgKMuE17YApiiD5Tz7LeU5phVFgfsaaPb3g`
45. `MQuf8ARH7eZuBEXsLcZuKwYQ3edNdUefsdGLojdkFGoxFXP1Cb9qaGGMgAyXgm5oHWCLGPLqAcRWbcD3MogFsMY`
46. `3nbb87QVVEFDz1Vi7YDtnnsC5DsYLJZW8wCeVzhRtedDotHDnM8AWrXavcsE6XnWbDxg5vWGdE4Pr7i33TgTVuuL`
