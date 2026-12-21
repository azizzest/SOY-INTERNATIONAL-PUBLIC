import { defineConfig, devices } from "@playwright/test";
import { readStagingConfig } from "./staging-contract.mjs";

const staging = readStagingConfig(process.env, { authenticated: true });

export default defineConfig({
  testDir: ".",
  testMatch: ["staging.auth.spec.ts"],
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: staging.origin,
    trace: "off",
    screenshot: "off",
    video: "off",
    ignoreHTTPSErrors: false,
  },
});
