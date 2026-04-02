import { platform } from "os";
import type { PlatformDriver } from "./types.js";

export type { RawMessage, PlatformDriver } from "./types.js";

let driver: PlatformDriver | null = null;

export async function getDriver(): Promise<PlatformDriver> {
  if (driver) return driver;

  const os = platform();
  if (os === "darwin") {
    const { mac } = await import("./mac.js");
    driver = mac;
  } else if (os === "win32") {
    const { windows } = await import("./windows.js");
    driver = windows;
  } else {
    throw new Error(`Unsupported platform: ${os}. Only macOS and Windows are supported.`);
  }

  return driver;
}
