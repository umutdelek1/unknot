// Runs in the browser before the app becomes interactive (Next.js client instrumentation).
// Analytics stays off unless NEXT_PUBLIC_POSTHOG_KEY and NEXT_PUBLIC_POSTHOG_HOST are set.
import { initAnalytics } from "@/lib/analytics";

initAnalytics();
