import { Suspense } from "react";
import { ReviewView } from "@/components/ReviewView";

export const metadata = { title: "Review" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><ReviewView projectId={(await params).id} /></Suspense>;
}
