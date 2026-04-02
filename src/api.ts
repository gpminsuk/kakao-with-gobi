import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import { createHash, randomUUID } from "crypto";
import { config, type Credentials } from "./config.js";

const CREDENTIALS_PATH = join(homedir(), ".gobi", "credentials.json");
const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;

let credentials: Credentials | null = null;

function loadCreds(): Credentials {
  if (credentials) return credentials;
  try {
    const raw = readFileSync(CREDENTIALS_PATH, "utf-8");
    credentials = JSON.parse(raw) as Credentials;
    return credentials;
  } catch {
    throw new Error(
      `gobi credentials not found. Run 'gobi auth login' first.`
    );
  }
}

async function refreshToken(creds: Credentials): Promise<Credentials> {
  const res = await fetch(`${config.baseUrl}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: creds.refreshToken }),
  });

  if (!res.ok) {
    throw new Error(`Token refresh failed: HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  };

  const updated: Credentials = {
    ...creds,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    expiresAt: Date.now() + data.expiresIn * 1000,
  };

  mkdirSync(join(homedir(), ".gobi"), { recursive: true, mode: 0o700 });
  writeFileSync(CREDENTIALS_PATH, JSON.stringify(updated, null, 2), {
    mode: 0o600,
  });
  credentials = updated;
  return updated;
}

async function getValidToken(): Promise<string> {
  let creds = loadCreds();

  if (Date.now() >= creds.expiresAt - TOKEN_REFRESH_BUFFER_MS) {
    creds = await refreshToken(creds);
  }

  return creds.accessToken;
}

// Map room name → session UUID and spaceSlug from parallel env arrays
const roomSessionMap = new Map<string, string>();
const roomSpaceMap = new Map<string, string>();
config.chatRooms.forEach((room, i) => {
  roomSessionMap.set(room, config.chatUuids[i] || randomUUID());
  if (config.spaceSlugs[i]) roomSpaceMap.set(room, config.spaceSlugs[i]);
});

function getSessionId(room: string): string {
  return roomSessionMap.get(room) || randomUUID();
}

/**
 * Send a question to gobi-backend via generate endpoint (SSE).
 * Uses a consistent session ID per chat room.
 * Routes to space agent if SPACE_SLUGS is configured for the room.
 */
export async function generateReply(room: string, question: string): Promise<string> {
  const sessionId = getSessionId(room);
  const token = await getValidToken();

  const body: Record<string, string> = { content: question };
  const spaceSlug = roomSpaceMap.get(room);
  if (spaceSlug) body.spaceSlug = spaceSlug;

  const res = await fetch(
    `${config.baseUrl}/chat/${sessionId}/message/generate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    throw new Error(`Generate failed: HTTP ${res.status}`);
  }

  // Parse SSE stream - look for message_complete which has the full response
  const text = await res.text();
  const lines = text.split("\n");

  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === "event: message_complete") {
      const dataLine = lines[i + 1];
      if (dataLine?.startsWith("data: ")) {
        try {
          const data = JSON.parse(dataLine.slice(6));
          if (data.content) return data.content;
        } catch {
          // fall through
        }
      }
    }
  }

  return "[응답 생성 실패]";
}
