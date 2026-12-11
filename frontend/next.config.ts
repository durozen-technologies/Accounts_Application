import { loadEnvConfig } from "@next/env";
import { resolve } from "node:path";
import type { NextConfig } from "next";

loadEnvConfig(resolve(__dirname, ".."), undefined, undefined, true);

const apiUrl = process.env.NEXT_PUBLIC_API_URL;
const sessionIdleTimeout = process.env.NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS;

if (!apiUrl || !sessionIdleTimeout) {
  throw new Error(
    'NEXT_PUBLIC_API_URL and NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS must be configured in the repository root .env.',
  );
}

const idleTimeoutSeconds = Number(sessionIdleTimeout);
if (!Number.isSafeInteger(idleTimeoutSeconds) || idleTimeoutSeconds <= 0) {
  throw new Error(
    'NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS must be a positive integer.',
  );
}

const internalBackendUrl = process.env.INTERNAL_BACKEND_URL?.replace(/\/+$/, '');

const nextConfig: NextConfig = {
  /* config options here */
  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
    NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS: sessionIdleTimeout,
  },
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    if (!internalBackendUrl) {
      return [];
    }

    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalBackendUrl}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
