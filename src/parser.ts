import type { RawMessage } from "./kakaotalk.js";

export interface ChatMessage {
  sender: string;
  time: string | null;
  content: string;
}

/**
 * Convert raw AppleScript messages into ChatMessages with sender propagation.
 * KakaoTalk only shows the sender name on the first message of a consecutive group.
 */
export function parseMessages(raw: RawMessage[]): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let lastSender = "unknown";

  for (const msg of raw) {
    if (!msg.content.trim()) continue;

    if (msg.sender) {
      lastSender = msg.sender;
    }

    messages.push({
      sender: lastSender,
      time: msg.time,
      content: msg.content,
    });
  }

  return messages;
}

/**
 * Snapshot-based tracker.
 * Compares last message snapshot with current to find genuinely new messages.
 * Handles duplicate content, row index shifts, and identical repeated messages.
 */
export class MessageTracker {
  private lastSnapshot: string[] = [];
  private initialized = false;

  /**
   * Returns only the new messages appended since last poll.
   * Uses the content of the last known message as an anchor point.
   */
  getNewMessages(current: ChatMessage[]): ChatMessage[] {
    const currentFingerprints = current.map((m) => `${m.sender}\t${m.content}`);

    if (!this.initialized) {
      this.lastSnapshot = currentFingerprints;
      this.initialized = true;
      return [];
    }

    if (this.lastSnapshot.length === 0) {
      this.lastSnapshot = currentFingerprints;
      return current;
    }

    // Find where the old snapshot's last message appears in the current list.
    // Search from the end for the best match.
    const anchor = this.lastSnapshot[this.lastSnapshot.length - 1];
    let anchorIdx = -1;
    for (let i = currentFingerprints.length - 1; i >= 0; i--) {
      if (currentFingerprints[i] === anchor) {
        anchorIdx = i;
        break;
      }
    }

    this.lastSnapshot = currentFingerprints;

    if (anchorIdx === -1) {
      // Anchor not found - too many new messages pushed it out.
      // Return all current messages as potentially new (safe fallback).
      return current;
    }

    // Everything after the anchor is new
    return current.slice(anchorIdx + 1);
  }
}
