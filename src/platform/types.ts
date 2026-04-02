export interface RawMessage {
  rowIndex: number;
  sender: string | null;
  time: string | null;
  content: string;
}

export interface PlatformDriver {
  readMessages(roomName: string, count: number): Promise<RawMessage[]>;
  sendMessage(roomName: string, text: string): Promise<void>;
}
