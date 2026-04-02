import { config } from "./config.js";
import { readMessages, sendMessage } from "./kakaotalk.js";
import { parseMessages, MessageTracker } from "./parser.js";
import { detectMentions } from "./mention.js";
import { generateReply } from "./api.js";

const MAX_MESSAGE_LENGTH = 5000;

// Per-room state
interface RoomState {
  tracker: MessageTracker;
  sentReplies: Set<string>;
  processing: boolean;
  windowMissing: boolean;
}

const rooms = new Map<string, RoomState>();

function getRoomState(room: string): RoomState {
  let state = rooms.get(room);
  if (!state) {
    state = { tracker: new MessageTracker(), sentReplies: new Set(), processing: false, windowMissing: false };
    rooms.set(room, state);
  }
  return state;
}

function randomDelay(): Promise<void> {
  const ms =
    config.replyDelayMin +
    Math.random() * (config.replyDelayMax - config.replyDelayMin);
  return new Promise((r) => setTimeout(r, ms));
}

function contentHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return hash.toString(36);
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 20) + "\n\n...(답변이 잘렸습니다)";
}

async function pollRoom(room: string): Promise<void> {
  const state = getRoomState(room);
  if (state.processing) return;

  try {
    const raw = await readMessages(room, 10);
    if (state.windowMissing) {
      // Window just came back - reset tracker entirely so old messages are ignored
      console.log(`[${room}] Window found again - re-initializing`);
      state.windowMissing = false;
      state.tracker = new MessageTracker();
      const messages = parseMessages(raw);
      state.tracker.getNewMessages(messages); // sets initial snapshot, returns []
      return;
    }
    const messages = parseMessages(raw);
    const newMessages = state.tracker.getNewMessages(messages);

    if (newMessages.length === 0) return;

    const externalMessages = newMessages.filter(
      (m) => !state.sentReplies.has(contentHash(m.content))
    );

    const mentions = detectMentions(externalMessages, config.botName);
    if (mentions.length === 0) return;

    state.processing = true;
    try {
      for (const { message, question } of mentions) {
        console.log(`[${room}] [mention] ${message.sender}: "${question}"`);

        const reply = truncate(await generateReply(room, question), MAX_MESSAGE_LENGTH);
        console.log(`[${room}] [reply] ${reply.slice(0, 100)}...`);

        state.sentReplies.add(contentHash(reply));

        if (state.sentReplies.size > 200) {
          const first = state.sentReplies.values().next().value!;
          state.sentReplies.delete(first);
        }

        await randomDelay();
        await sendMessage(room, reply);
        console.log(`[${room}] [sent] Reply delivered`);
      }
    } finally {
      state.processing = false;
    }
  } catch (err: any) {
    state.processing = false;
    const msg = err?.stderr || err?.message || String(err);
    // Window not found = chat window is closed, log once then stay quiet
    if (msg.includes("-1728") || msg.includes("Can't get window")) {
      if (!state.windowMissing) {
        console.warn(`[${room}] Window not found - waiting for it to open...`);
        state.windowMissing = true;
      }
    } else if (msg.includes("SIGTERM")) {
      // AppleScript timeout - too many messages or slow UI
      console.warn(`[${room}] AppleScript timeout - retrying next poll`);
    } else {
      console.error(`[${room}] [error]`, msg);
    }
  }
}

async function main(): Promise<void> {
  console.log(`
=== KakaoTalk Bot ===
  Rooms:    ${config.chatRooms.join(", ")}
  Bot Name: ${config.botName}
  API:      ${config.baseUrl}
  Poll:     ${config.pollInterval}ms
======================
`);

  // Initialize snapshots for all rooms
  for (const room of config.chatRooms) {
    try {
      const raw = await readMessages(room, 10);
      const messages = parseMessages(raw);
      getRoomState(room).tracker.getNewMessages(messages);
      console.log(`[${room}] Initialized (${messages.length} messages)`);
    } catch {
      console.warn(`[${room}] Init failed - window not open, waiting...`);
      getRoomState(room).windowMissing = true;
    }
  }

  while (true) {
    // Poll all rooms in parallel
    await Promise.all(config.chatRooms.map((room) => pollRoom(room)));
    await new Promise((r) => setTimeout(r, config.pollInterval));
  }
}

main().catch(console.error);
