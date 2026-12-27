import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

// Base44 sandbox: the preview proxy forwards a public origin to the dev server,
// which Next gates by ORIGIN for dev assets/HMR. Only applied in preview mode.
const previewDevOrigin =
  process.env.BASE44_PREVIEW_MODE === '1' && process.env.BASE44_PUBLIC_HOST_SUFFIX
    ? [`3000-${process.env.BASE44_PUBLIC_HOST_SUFFIX}`]
    : undefined;

const nextConfig: NextConfig = {
  // Keep web-push as a Node require. Bundling it makes Node 24 treat
  // its legacy url.parse() as app code and print DEP0169 on the WhatsApp webhook.
  serverExternalPackages: ['web-push'],
  ...(previewDevOrigin ? { allowedDevOrigins: previewDevOrigin } : {}),
};

export default withSentryConfig(nextConfig, {
  // Sentry organization and project (set via env or Sentry wizard)
  silent: true, // suppress build output noise

  // Upload source maps only in CI / production builds
  widenClientFileUpload: true,

  // Tree-shake Sentry logger statements
  disableLogger: true,
});
