import { notFound } from "next/navigation";
import { Styleguide } from "@/components/styleguide/Styleguide";

export const metadata = { title: "Styleguide — Unknot" };

// Development only: the styleguide shows made-up sample data and does not ship.
export default function StyleguidePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Styleguide />;
}
