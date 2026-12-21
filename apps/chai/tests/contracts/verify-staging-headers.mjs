#!/usr/bin/env node
import { readStagingConfig, verifyDeployedHeaders } from "./staging-contract.mjs";

try {
  const config = readStagingConfig(process.env);
  const response = await fetch(new URL("/", config.origin), {
    method: "GET",
    redirect: "manual",
    credentials: "omit",
    cache: "no-store",
    headers: { accept: "text/html" },
  });
  const result = verifyDeployedHeaders(response, config);
  console.log(JSON.stringify(result));
} catch (error) {
  const message = error instanceof Error ? error.message : "Staging header verification failed.";
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}
