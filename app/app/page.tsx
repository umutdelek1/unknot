import { EmptyState } from "@/components/ui";
import { Masthead } from "@/components/ui/Masthead";

// Product screens (cluster, round, audit) arrive with the chain client. Until then, nothing is invented here.
export default function Home() {
  return (
    <>
      <Masthead clusterName={null} chainTime={null} />
      <main className="mx-auto max-w-page px-6 py-12">
        <EmptyState>No cluster is connected yet.</EmptyState>
      </main>
    </>
  );
}
