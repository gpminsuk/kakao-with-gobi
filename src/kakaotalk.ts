import { getDriver } from "./platform/index.js";
export type { RawMessage } from "./platform/index.js";

export async function readMessages(roomName: string, count: number = 10) {
  const driver = await getDriver();
  return driver.readMessages(roomName, count);
}

export async function sendMessage(roomName: string, text: string) {
  const driver = await getDriver();
  return driver.sendMessage(roomName, text);
}
