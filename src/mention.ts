import type { ChatMessage } from "./parser.js";

export interface MentionedMessage {
  message: ChatMessage;
  question: string; // the text after the @mention
}

/**
 * Filter messages that contain @botName and extract the question part.
 */
export function detectMentions(
  messages: ChatMessage[],
  botName: string
): MentionedMessage[] {
  const results: MentionedMessage[] = [];

  for (const msg of messages) {
    const idx = msg.content.indexOf(botName);
    if (idx === -1) continue;

    results.push({ message: msg, question: msg.content.trim() });
  }

  return results;
}
