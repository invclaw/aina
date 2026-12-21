import { isNonImeKey } from "@bb/shared-ui/lib/ime-keyboard";
import { showSearchHighlights } from "@/components/thread/timeline/search-highlights";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@bb/shared-ui/input";
import {
  experimental_useAppPanel as usePanel,
  experimental_useTabVisible as useVisible,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { sdk } from "@/lib/sdk";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { searchPanels, searchId } from "./thread-search";

const limit = 25;
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const control =
  "cursor-pointer rounded p-2 text-sm hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50";

export default function ConversationSearch({ threadId }: { threadId: string }) {
  return <Results key={threadId} threadId={threadId} />;
}

function Results({ threadId }: { threadId: string }) {
  const panel = usePanel();
  const visible = useVisible();
  const navigate = useBbNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [active, setActive] = useState(-1);
  const [closeFailed, setCloseFailed] = useState(false);
  const revealed = useRef<number | null>(null);
  const query = useDebouncedValue(value.trim(), 150);
  const offset = Math.floor(Math.max(0, active) / limit) * limit;
  const enabled = visible && query !== "" && query === value.trim();
  const result = useQuery({
    queryKey: ["conversation-search", threadId, query, offset],
    enabled,
    queryFn: ({ signal }) =>
      sdk.threads.experimental_searchMessages({
        threadId,
        query,
        limit,
        offset,
        signal,
      }),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (enabled) return showSearchHighlights(threadId, query);
  }, [enabled, threadId, query]);
  const data = enabled ? result.data : undefined;
  const [knownTotal, setKnownTotal] = useState<{
    query: string;
    total: number;
  } | null>(null);
  if (
    data !== undefined &&
    (knownTotal?.query !== query || knownTotal.total !== data.total)
  ) {
    setKnownTotal({ query, total: data.total });
  }
  const total =
    data?.total ??
    (enabled && knownTotal?.query === query ? knownTotal.total : 0);
  const select = useCallback(
    (index: number) => {
      if (index !== active) revealed.current = null;
      setActive(index);
      const match = data?.matches[index - offset];
      if (index === active && match)
        navigate.toThread(threadId, { messageSeq: match.sourceSeq });
    },
    [active, data, offset, navigate, threadId],
  );
  const move = useCallback(
    (direction: 1 | -1) => {
      if (total)
        select(
          active < 0
            ? direction > 0
              ? 0
              : total - 1
            : (active + direction + total) % total,
        );
    },
    [active, total, select],
  );
  useEffect(() => {
    if (!visible) return;
    input.current?.focus();
    input.current?.select();
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    const controller = {
      move,
      focus() {
        input.current?.focus();
        input.current?.select();
      },
    };
    searchPanels.set(threadId, controller);
    return () => {
      if (searchPanels.get(threadId) === controller)
        searchPanels.delete(threadId);
    };
  }, [visible, threadId, move]);
  if (data && !result.isFetching && active >= total) setActive(total - 1);
  useEffect(() => {
    if (!data || result.isFetching) return;
    const match = data.matches[active - offset];
    if (match && revealed.current !== match.sourceSeq) {
      revealed.current = match.sourceSeq;
      navigate.toThread(threadId, { messageSeq: match.sourceSeq });
    }
  }, [data, total, active, offset, navigate, threadId, result.isFetching]);

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2 p-3"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (isNonImeKey(e, "Escape")) {
          e.preventDefault();
          e.stopPropagation();
          const { selectedKey, tabs } = panel.getTabs();
          const tab = tabs.find((t) => t.key === selectedKey);
          if (tab?.detail.kind === "plugin" && tab.detail.pluginId === searchId)
            setCloseFailed(!panel.closeTab(tab.key));
        }
      }}
    >
      <Input
        ref={input}
        type="search"
        aria-label="Find in conversation"
        placeholder="Find in conversation"
        maxLength={1000}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setActive(-1);
          revealed.current = null;
        }}
        onKeyDown={(e) => {
          if (isNonImeKey(e, "Enter")) {
            e.preventDefault();
            move(e.shiftKey ? -1 : 1);
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-1">
        <span role="status" className="mr-auto text-sm">
          {data
            ? total === 0
              ? "No matching messages"
              : active < 0
                ? `${total} matches`
                : `${active + 1} of ${total}`
            : value.trim() && !result.error
              ? "Searching…"
              : ""}
        </span>
        <button
          type="button"
          className={control}
          disabled={!total}
          onClick={() => move(-1)}
        >
          Previous
        </button>
        <button
          type="button"
          className={control}
          disabled={!total}
          onClick={() => move(1)}
        >
          Next
        </button>
        <button
          type="button"
          className={control}
          disabled={!enabled || result.isFetching}
          onClick={() => void result.refetch()}
        >
          Refresh
        </button>
      </div>
      {closeFailed && (
        <p role="alert" className="text-sm text-destructive">
          Cannot close search. Press Escape to retry.
        </p>
      )}
      {enabled && result.error && (
        <p role="alert" className="text-sm text-destructive">
          {result.error.message}
        </p>
      )}
      <ol
        aria-label="Matching messages"
        className="min-h-0 flex-1 space-y-2 overflow-y-auto"
      >
        {data?.matches.map((match, i) => (
          <li key={match.sourceSeq}>
            <button
              type="button"
              className="w-full cursor-pointer rounded-lg border border-border p-3 text-left hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-current:border-primary aria-current:bg-primary/10"
              ref={
                active === offset + i
                  ? (node) => node?.scrollIntoView?.({ block: "nearest" })
                  : undefined
              }
              aria-current={active === offset + i ? "true" : undefined}
              onClick={() => select(offset + i)}
            >
              <span className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-muted-foreground">
                <span>
                  {match.sourceKind === "user_message" ? "You" : "Assistant"}
                </span>
                {match.timestamp !== null && (
                  <time dateTime={new Date(match.timestamp).toISOString()}>
                    {date.format(match.timestamp)}
                  </time>
                )}
              </span>
              <span className="block whitespace-pre-wrap break-words text-sm">
                {match.highlightRanges.map(({ start, end }, j) => (
                  <span key={start}>
                    {match.text.slice(
                      match.highlightRanges[j - 1]?.end ?? 0,
                      start,
                    )}
                    <mark className="rounded bg-primary/20 text-foreground">
                      {match.text.slice(start, end)}
                    </mark>
                  </span>
                ))}
                {match.text.slice(match.highlightRanges.at(-1)?.end ?? 0)}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {total > limit && (
        <div className="flex items-center justify-between text-xs">
          <button
            type="button"
            className={control}
            disabled={!offset}
            onClick={() => select(offset - limit)}
          >
            Previous page
          </button>
          <span>
            {offset + 1}–{Math.min(offset + limit, total)} of {total}
          </span>
          <button
            type="button"
            className={control}
            disabled={offset + limit >= total}
            onClick={() => select(offset + limit)}
          >
            Next page
          </button>
        </div>
      )}
    </div>
  );
}
