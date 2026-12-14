#!/usr/bin/env node
import { npmPlatforms } from "./npm-platforms.mjs";

if (npmPlatforms.get(process.platform)?.includes(process.arch)) {
  await import("./cli.js");
} else {
  const supported = [...npmPlatforms].flatMap(([platform, architectures]) =>
    architectures.map(architecture => `${platform}-${architecture}`));
  console.error(`PiDone: Unsupported platform ${process.platform}-${process.arch}. Supported platforms are ${supported.join(", ")}.`);
  process.exitCode = 1;
}
