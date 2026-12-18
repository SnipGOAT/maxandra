import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Bubble } from "./ChatParts";
import type { BubbleProps } from "./ChatParts";
import type { MessageRow } from "../lib/db";

const message: MessageRow = {
  id: "m1",
  chat_id: "c1",
  sender_id: "u1",
  kind: "text",
  text: "Привет, MAXandra",
  file_name: null,
  file_mime: null,
  file_data: null,
  file_ref: null,
  created_at: 1_700_000_000_000,
  reply_to: null,
  edited: 0,
  forwarded_from: null,
  extra: null,
  send_at: 0,
  ttl: 0,
};

const replyMessage: MessageRow = {
  ...message,
  id: "m0",
  text: "Исходное сообщение",
};

function makeProps(overrides: Partial<BubbleProps> = {}): BubbleProps {
  return {
    m: message,
    mine: false,
    showSender: false,
    senderName: "Алиса",
    read: false,
    delivered: false,
    reactions: [],
    meId: "me",
    highlighted: false,
    replyToMsg: null,
    replyToSender: null,
    votes: [],
    onVote: vi.fn(),
    pinned: false,
    sendState: null,
    onRetry: vi.fn(),
    pickerOpen: false,
    onTogglePicker: vi.fn(),
    onReact: vi.fn(),
    onImage: vi.fn(),
    onContextMenu: vi.fn(),
    onDelete: vi.fn(),
    onOpenVideoModal: vi.fn(),
    autoLoadMedia: true,
    vibration: false,
    ...overrides,
  };
}

describe("Bubble", () => {
  it("renders the message text and invokes reply callback from the quote button", () => {
    const onReplyClick = vi.fn();
    render(
      <Bubble
        {...makeProps({
          replyToMsg: replyMessage,
          replyToSender: "Алиса",
          onReplyClick,
        })}
      />,
    );

    expect(screen.getByText("Привет, MAXandra")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Исходное сообщение/ }));
    expect(onReplyClick).toHaveBeenCalledTimes(1);
  });

  it("invokes reaction callback from the picker", () => {
    const onReact = vi.fn();
    const onTogglePicker = vi.fn();
    render(<Bubble {...makeProps({ pickerOpen: true, onReact, onTogglePicker })} />);

    fireEvent.click(screen.getByRole("button", { name: "👍" }));
    expect(onReact).toHaveBeenCalledWith("👍");
    expect(onTogglePicker).toHaveBeenCalledTimes(1);
  });
});
