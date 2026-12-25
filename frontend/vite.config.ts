import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const https =
  process.env.CUBECAM_HTTPS === "1"
    ? {
        cert: readFileSync(fileURLToPath(new URL("../certs/dev-cert.pem", import.meta.url))),
        key: readFileSync(fileURLToPath(new URL("../certs/dev-key.pem", import.meta.url))),
      }
    : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    https,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  worker: { format: "es" },
});
