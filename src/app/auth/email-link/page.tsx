import { Suspense } from "react";
import type { Metadata } from "next";

import EmailLinkClient from "@/components/client/Auth/EmailLinkClient";

export const metadata: Metadata = {
  title: "Signing you in",
  robots: { index: false, follow: false },
};

export default function EmailLinkPage() {
  return (
    <Suspense fallback={null}>
      <EmailLinkClient />
    </Suspense>
  );
}
