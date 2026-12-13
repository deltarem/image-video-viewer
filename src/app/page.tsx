import { connection } from "next/server";
import { App } from "@/features/browser/App";

export default async function HomePage() {
  // Rendered for each request: its scripts carry the nonce from src/proxy.ts.
  await connection();
  return <App />;
}
