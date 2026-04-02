import { execFile } from "child_process";
import { promisify } from "util";
import type { PlatformDriver, RawMessage } from "./types.js";

const exec = promisify(execFile);

function escapeAS(str: string): string {
  return str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function finalizeMessage(
  partial: { texts: string[]; content?: string },
  rowIndex: number
): RawMessage {
  const texts = partial.texts;
  let sender: string | null = null;
  let time: string | null = null;

  for (const t of texts) {
    if (/\d{1,2}:\d{2}\s*(AM|PM)/i.test(t)) {
      time = t;
    } else if (/^\d+$/.test(t)) {
      // read count, skip
    } else {
      sender = t;
    }
  }

  return { rowIndex, sender, time, content: partial.content || "" };
}

function parseAppleScriptOutput(output: string): RawMessage[] {
  const lines = output.split("\n").filter((l) => l.trim());
  const messages: RawMessage[] = [];
  let current: { texts: string[]; content?: string } = { texts: [] };
  let currentRow = -1;

  for (const line of lines) {
    const rowMatch = line.match(/^ROW (\d+) \[(text|msg)\]: (.*)$/);
    if (!rowMatch) continue;

    const rowIndex = parseInt(rowMatch[1]);
    const type = rowMatch[2];
    const value = rowMatch[3];

    if (rowIndex !== currentRow) {
      if (current.content) {
        messages.push(finalizeMessage(current, currentRow));
      }
      current = { texts: [] };
      currentRow = rowIndex;
    }

    if (type === "text") {
      current.texts.push(value);
    } else if (type === "msg") {
      current.content = value.replace(/\\n/g, "\n");
    }
  }

  if (current.content) {
    messages.push(finalizeMessage(current, currentRow));
  }

  return messages;
}

export const mac: PlatformDriver = {
  async readMessages(roomName: string, count: number = 10): Promise<RawMessage[]> {
    const script = `
tell application "System Events"
  tell process "KakaoTalk"
    -- KakaoTalk hides windows from accessibility when not frontmost
    set frontmost to true
    set w to window "${escapeAS(roomName)}"
    set chatArea to scroll area 1 of w
    set chatTable to table 1 of chatArea
    set rowCount to count of rows of chatTable
    set startRow to rowCount - ${count - 1}
    if startRow < 1 then set startRow to 1
    set output to ""
    repeat with i from startRow to rowCount
      try
        set r to row i of chatTable
        set elems to every UI element of UI element 1 of r
        repeat with e in elems
          try
            set cls to class of e
            if cls is static text then
              set output to output & "ROW " & i & " [text]: " & (value of e) & linefeed
            else if cls is text area then
              set val to value of e
              set AppleScript's text item delimiters to linefeed
              set parts to text items of val
              set AppleScript's text item delimiters to "\\\\n"
              set val to parts as text
              set AppleScript's text item delimiters to ""
              set output to output & "ROW " & i & " [msg]: " & val & linefeed
            end if
          end try
        end repeat
      end try
    end repeat
    return output
  end tell
end tell`;

    const { stdout } = await exec("osascript", ["-e", script], { timeout: 30000 });
    return parseAppleScriptOutput(stdout);
  },

  async sendMessage(roomName: string, text: string): Promise<void> {
    const escaped = escapeAS(text);
    const script = `
tell application "System Events"
  tell process "KakaoTalk"
    set w to window "${escapeAS(roomName)}"
    set frontmost to true
    set inputArea to text area 1 of scroll area 2 of w
    set focused of inputArea to true
    set value of inputArea to "${escaped}"
    delay 0.3
    keystroke return
  end tell
end tell`;

    await exec("osascript", ["-e", script], { timeout: 5000 });
  },
};
