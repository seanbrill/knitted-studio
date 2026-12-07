import { Suspense } from "react";
import { ReviewView } from "@/components/ReviewView";

export const metadata = { title: "Review" };

/** Everything waiting for review, in every project. */
export default function Page() {
  return <div className="page"><Suspense><ReviewView /></Suspense></div>;
}
