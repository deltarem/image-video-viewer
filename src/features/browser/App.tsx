"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ClientApiError } from "./api";
import { MediaDashboard } from "./MediaDashboard";

export function App() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Client errors (4xx) are answers, not glitches: do not retry them.
            retry: (count, err) =>
              !(err instanceof ClientApiError && err.status < 500) && count < 2,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <MediaDashboard />
    </QueryClientProvider>
  );
}
