import { readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import "dotenv/config";

export interface Credentials {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: {
    id: number;
    email: string;
    name: string;
    pictureUrl: string | null;
  };
}

const CREDENTIALS_PATH = join(homedir(), ".gobi", "credentials.json");

export function loadCredentials(): Credentials {
  try {
    const raw = readFileSync(CREDENTIALS_PATH, "utf-8");
    return JSON.parse(raw) as Credentials;
  } catch {
    throw new Error(
      `gobi credentials not found at ${CREDENTIALS_PATH}. Run 'gobi auth login' first.`
    );
  }
}

export const config = {
  botName: process.env.BOT_NAME || "@gobi",
  chatRooms: (process.env.CHAT_ROOMS || process.env.CHAT_ROOM || "CMDS X AI4PKM")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean),
  chatUuids: (process.env.CHAT_UUIDS || "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean),
  spaceSlugs: (process.env.SPACE_SLUGS || "")
    .split(",")
    .map((r) => r.trim()),
  baseUrl: process.env.GOBI_BASE_URL || "https://api.joingobi.com",
  pollInterval: Number(process.env.POLL_INTERVAL) || 2000,
  replyDelayMin: Number(process.env.REPLY_DELAY_MIN) || 1000,
  replyDelayMax: Number(process.env.REPLY_DELAY_MAX) || 3000,
};
