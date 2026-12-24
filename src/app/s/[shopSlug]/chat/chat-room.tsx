"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AppointmentCard, Bubble, Event } from "@/components/chat-messages";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { greeting, LONGEST_MESSAGE, type ChatMessage, type ChatProblem, type ChatView } from "@/core/chat";
import { ENQUIRIES } from "@/core/suggestions";

const problems: Record<ChatProblem | "failed", string> = {
  too_many: "That's a lot of messages. Please wait a while, or use the booking form.",
  busy: "Still answering your last message. Try again in a moment.",
  closed: "The assistant isn't available just now. Please use the booking form.",
  no_chat: "This chat has ended. Press \"Start again\" for a new one.",
  wrong_code: "That code didn't work. Check it, or ask for a new one.",
  failed: "That didn't send. Check your connection and try again.",
};
const agree = { book: "Yes, book it", move: "Yes, move it", cancel: "Yes, cancel it" };

type Body = { type: "message"; text: string } | { type: "code"; code: string } | { type: "person" } | { type: "new" };

export function ChatRoom({ slug, shopName, firstView }: { slug: string; shopName: string; firstView: ChatView | null }) {
  const [view, setView] = useState(firstView);
  /** What the client just sent, shown before the server has answered. */
  const [sending, setSending] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<keyof typeof problems | null>(null);
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const url = `/s/${slug}/chat`;

  const messages = view?.messages ?? [];
  const last = messages.at(-1);
  const answering = sending !== null || (view?.answering ?? false);
  const suggestions = answering ? [] : view?.suggestions ?? ENQUIRIES;

  useEffect(() => {
    if (messages.length > 0 || sending) end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, sending, problem]);

  const refresh = useCallback(async () => {
    if (inFlight.current || document.visibilityState !== "visible") return;
    try {
      const response = await fetch(url);
      if (!response.ok || inFlight.current) return;
      const { view: latest } = (await response.json()) as { view: ChatView | null };
      if (latest) setView(latest);
    } catch {
      // The next try will catch up.
    }
  }, [url]);

  // Looks for a person's replies, or an answer that was on its way before a reload.
  const every = view?.paused ? 5000 : view?.answering ? 2000 : null;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(refresh, every);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [every, refresh]);

  async function post(body: Body): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setWorking(true);
    setProblem(null);
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const answer = (await response.json()) as { view: ChatView | null } | { error: string };
      if ("view" in answer) {
        setView(answer.view);
        return true;
      }
      setProblem(answer.error in problems ? (answer.error as ChatProblem) : "failed");
    } catch {
      setProblem("failed");
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
    return false;
  }

  async function say(text: string) {
    setSending(text);
    const sent = await post({ type: "message", text });
    setSending(null);
    if (!sent) {
      setDraft((current) => current || text);
      // It may have arrived even though the answer didn't come back.
      void refresh();
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || answering || working) return;
    setDraft("");
    void say(text);
  }

  async function startAgain() {
    if (messages.length > 0 && !window.confirm("Start a new chat? You won't see this one again.")) return;
    await post({ type: "new" });
    setDraft("");
  }

  return (
    <main className="-mb-16 flex min-h-[calc(100dvh-6rem)] flex-col">
      <h1 className="sr-only">Chat with {shopName}</h1>
      <div role="log" aria-label="Messages" className="flex flex-1 flex-col gap-4 py-6">
        <Bubble mine={false} from="AI assistant">{greeting(shopName)}</Bubble>
        {messages.map((message) => (
          <Fragment key={message.id}>
            <Message message={message} shopName={shopName} />
            {message.cards.map((card, index) => {
              const current = message === last && !sending;
              switch (card.kind) {
                case "proposal":
                  return (
                    <AppointmentCard key={index} card={card}>
                      {current && !view?.paused && (
                        <Button size="lg" className="w-full" disabled={working} onClick={() => void say(agree[card.action])}>
                          {agree[card.action]}
                        </Button>
                      )}
                    </AppointmentCard>
                  );
                case "done":
                  return (
                    <AppointmentCard key={index} card={card}>
                      {card.link && (
                        <Button asChild variant="outline"><Link href={card.link}>Open and save this booking</Link></Button>
                      )}
                    </AppointmentCard>
                  );
                case "code":
                  return current && !view?.verified && !view?.paused
                    ? <CodeForm key={index} disabled={working} onCode={async (code) => {
                      if (await post({ type: "code", code })) void say("I've entered my code");
                    }} />
                    : null;
                case "form":
                  return <Button key={index} asChild variant="outline" className="self-start"><Link href={`/s/${slug}/book`}>Open the booking form</Link></Button>;
              }
            })}
          </Fragment>
        ))}
        {sending && <Bubble mine>{sending}</Bubble>}
        {answering && !view?.paused && <Bubble mine={false}><span className="text-muted-foreground">Typing…</span></Bubble>}
        {suggestions.length > 0 && (
          <div role="group" aria-label="Suggested replies" className="flex flex-wrap gap-2">
            {suggestions.map((text) => (
              <Button key={text} variant="outline" className="rounded-full" disabled={working} onClick={() => void say(text)}>{text}</Button>
            ))}
          </div>
        )}
      </div>

      <div className="sticky bottom-0 border-t bg-background pt-3 pb-4">
        <p role="alert" className="mb-3 text-sm font-medium text-destructive empty:hidden">{problem && problems[problem]}</p>
        <form onSubmit={submit} className="flex items-end gap-2">
          <label htmlFor="message" className="sr-only">Your message</label>
          <textarea
            id="message" rows={1} value={draft} maxLength={LONGEST_MESSAGE} enterKeyHint="send"
            placeholder={view?.paused ? `Message ${shopName}` : "Type a message"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
            }}
            className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-input bg-card px-3 py-2.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <Button type="submit" disabled={answering || working || !draft.trim()}>Send</Button>
        </form>
        <div className="mt-1 -mb-2 flex flex-wrap gap-x-5 text-sm">
          <Link href={`/s/${slug}/book`} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">Booking form</Link>
          {messages.length > 0 && !view?.paused && (
            <TextButton disabled={working} onClick={() => void post({ type: "person" })}>Ask for a person</TextButton>
          )}
          {messages.length > 0 && <TextButton disabled={working} onClick={() => void startAgain()}>Start again</TextButton>}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Answered by AI and saved for the shop. Please don&apos;t share card details.</p>
      </div>
      <div ref={end} />
    </main>
  );
}

function Message({ message, shopName }: { message: ChatMessage; shopName: string }) {
  if (!message.text) return null;
  if (message.author === "system") return <Event>{message.text}</Event>;
  const from = { client: undefined, ai: "AI assistant", staff: shopName }[message.author];
  return <Bubble mine={message.author === "client"} from={from}>{message.text}</Bubble>;
}

/** Separate from the chat, so the AI never sees the code. */
function CodeForm({ disabled, onCode }: { disabled: boolean; onCode: (code: string) => Promise<void> }) {
  const [code, setCode] = useState("");
  return (
    <form
      className="w-full self-start rounded-lg border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (code.length === 6) void onCode(code).then(() => setCode(""));
      }}
    >
      <label htmlFor="code" className="font-semibold">Code from your email</label>
      <p id="code-help" className="mt-1 text-sm text-muted-foreground">6 numbers. It lasts 10 minutes.</p>
      <div className="mt-3 flex gap-2">
        <Input
          id="code" value={code} inputMode="numeric" autoComplete="one-time-code" aria-describedby="code-help"
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          className="text-xl tracking-[0.3em] tabular-nums"
        />
        <Button type="submit" disabled={disabled || code.length < 6}>Check code</Button>
      </div>
    </form>
  );
}

const TextButton = ({ children, ...button }: { children: string; disabled: boolean; onClick: () => void }) => (
  <button type="button" {...button} className="min-h-11 rounded font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60">
    {children}
  </button>
);
