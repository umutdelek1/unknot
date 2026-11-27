// Sandbox parameters (plan section 6d, decision P8). Server only.

/** eligibility_delay_s of every sandbox cluster: the SPEC minimum. */
export const ELIGIBILITY_DELAY_S = 15n;
/** min_window_s of every sandbox cluster. */
export const MIN_WINDOW_S = 15n;
/** Funding window of a sandbox round: five deposits run in parallel in a few seconds. */
export const FUNDING_WINDOW_S = 30n;
/** Settle window: room for two recorded attacks and the honest settle; the operator can abort earlier. */
export const SETTLE_WINDOW_S = 600n;
/** Members of a sandbox cluster (M, S1, S2, L, D). */
export const SANDBOX_MEMBER_COUNT = 5;
/** Priority fee of server transactions, micro-lamports per CU (same as the program tests). */
export const SERVER_CU_PRICE = 10_000n;
