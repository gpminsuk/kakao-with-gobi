import { exec as execCb } from "child_process";
import { promisify } from "util";
import type { PlatformDriver, RawMessage } from "./types.js";

const exec = promisify(execCb);

function escapePS(str: string): string {
  // Escape for PowerShell single-quoted strings (double single quotes)
  return str.replace(/'/g, "''");
}

function parseOutput(output: string): RawMessage[] {
  // PowerShell script outputs same ROW format as AppleScript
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

function finalizeMessage(
  partial: { texts: string[]; content?: string },
  rowIndex: number
): RawMessage {
  const texts = partial.texts;
  let sender: string | null = null;
  let time: string | null = null;

  for (const t of texts) {
    if (/\d{1,2}:\d{2}/i.test(t) && t.includes(":")) {
      time = t;
    } else if (/^\d+$/.test(t)) {
      // read count, skip
    } else {
      sender = t;
    }
  }

  return { rowIndex, sender, time, content: partial.content || "" };
}

export const windows: PlatformDriver = {
  async readMessages(roomName: string, count: number = 10): Promise<RawMessage[]> {
    // Uses Windows UI Automation via PowerShell to read KakaoTalk chat messages.
    // KakaoTalk PC (Windows) uses a rich edit control or a list view for chat.
    // The script finds the chat window, enumerates list items, and extracts text.
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::NameProperty,
  '${escapePS(roomName)}'
)
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $win) { Write-Error "Window '${escapePS(roomName)}' not found"; exit 1 }

# Find the chat list (typically a List or custom control containing messages)
$listCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::List
)
$lists = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $listCond)

# KakaoTalk chat list is usually the largest list element
$chatList = $null
$maxChildren = 0
foreach ($list in $lists) {
  $items = $list.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition
  )
  if ($items.Count -gt $maxChildren) {
    $maxChildren = $items.Count
    $chatList = $list
  }
}

if (-not $chatList) { Write-Error "Chat list not found"; exit 1 }

$items = $chatList.FindAll(
  [System.Windows.Automation.TreeScope]::Children,
  [System.Windows.Automation.Condition]::TrueCondition
)

$total = $items.Count
$start = [Math]::Max(0, $total - ${count})

for ($i = $start; $i -lt $total; $i++) {
  $item = $items[$i]
  $row = $i + 1

  # Get all text elements within this list item
  $textCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Text
  )
  $texts = $item.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCond)

  foreach ($t in $texts) {
    $val = $t.Current.Name
    if (-not $val) { continue }
    Write-Output "ROW $row [text]: $val"
  }

  # Try to get the main message content from the item name or value pattern
  $name = $item.Current.Name
  if ($name) {
    # KakaoTalk list items often have the message as the Name property
    # Filter out items that are just metadata (time, sender already captured above)
    $isMetadata = $false
    foreach ($t in $texts) {
      if ($t.Current.Name -eq $name) { $isMetadata = $true; break }
    }
    if (-not $isMetadata -and $name.Length -gt 0) {
      $escaped = $name -replace '\\n', '\\\\n'
      Write-Output "ROW $row [msg]: $escaped"
    }
  }

  # Also check for Edit/Document controls that might contain message text
  $editCond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit
  )
  $edits = $item.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
  foreach ($e in $edits) {
    try {
      $valPattern = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $val = $valPattern.Current.Value
      if ($val) {
        $escaped = $val -replace '\\n', '\\\\n'
        Write-Output "ROW $row [msg]: $escaped"
      }
    } catch {}
  }
}
`;

    const { stdout } = await exec(
      `powershell -NoProfile -ExecutionPolicy Bypass -Command "${script.replace(/"/g, '\\"')}"`,
      { timeout: 30000 }
    );
    return parseOutput(stdout);
  },

  async sendMessage(roomName: string, text: string): Promise<void> {
    // Set text in the input box and press Enter
    const escapedText = text.replace(/'/g, "''").replace(/\n/g, "`n");
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::NameProperty,
  '${escapePS(roomName)}'
)
$win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
if (-not $win) { Write-Error "Window '${escapePS(roomName)}' not found"; exit 1 }

# Find the input edit box (usually an Edit control near the bottom)
$editCond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Edit
)
$edits = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)

# The input box is typically the last Edit control
$inputBox = $null
foreach ($e in $edits) {
  try {
    $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if ($vp) { $inputBox = $e; $valuePattern = $vp }
  } catch {}
}

if (-not $inputBox) { Write-Error "Input box not found"; exit 1 }

# Focus and set text
$inputBox.SetFocus()
$valuePattern.SetValue('${escapedText}')
Start-Sleep -Milliseconds 300

# Press Enter
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
`;

    await exec(
      `powershell -NoProfile -ExecutionPolicy Bypass -Command "${script.replace(/"/g, '\\"')}"`,
      { timeout: 10000 }
    );
  },
};
