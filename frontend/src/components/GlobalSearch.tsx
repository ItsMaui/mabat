import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Kbd, Loader, Modal, TextInput, UnstyledButton } from "@mantine/core";
import { useDebouncedValue, useHotkeys } from "@mantine/hooks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconAntenna,
  IconAddressBook,
  IconBuilding,
  IconBuildingBroadcastTower,
  IconDiamond,
  IconFileText,
  IconRouter,
  IconSearch,
  IconTool,
  IconUser,
} from "@tabler/icons-react";
import { api, type SearchKind, type SearchResponse } from "../api";
import { he } from "../he";
import classes from "./GlobalSearch.module.css";

const KINDS: Record<SearchKind, { icon: typeof IconSearch; href: (id: string) => string }> = {
  works: { icon: IconTool, href: (id) => `/works?open=${id}` },
  incidents: { icon: IconAlertTriangle, href: (id) => `/incidents?open=${id}` },
  orders: { icon: IconFileText, href: (id) => `/orders/${id}` },
  people: { icon: IconUser, href: (id) => `/descriptors/people?open=${id}` },
  contacts: { icon: IconAddressBook, href: (id) => `/descriptors/contacts?open=${id}` },
  sites: { icon: IconBuildingBroadcastTower, href: (id) => `/descriptors/sites?open=${id}` },
  equipment: { icon: IconRouter, href: (id) => `/descriptors/equipment?open=${id}` },
  supernova: { icon: IconAntenna, href: (id) => `/descriptors/supernova?open=${id}` },
  luxury: { icon: IconDiamond, href: (id) => `/descriptors/luxury?open=${id}` },
  units: { icon: IconBuilding, href: (id) => `/descriptors/units?open=${id}` },
};

const T = he.search;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The search field in the top bar; opens a dialog that finds any record (Ctrl+K or /). */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  useHotkeys([
    ["mod+K", () => setOpen(true)],
    ["/", () => setOpen(true)],
  ]);
  return (
    <>
      <UnstyledButton className={classes.trigger} onClick={() => setOpen(true)} aria-label={T.open}>
        <IconSearch size={16} stroke={1.8} />
        <span className={classes.triggerText}>{T.placeholder}</span>
        <Kbd size="xs" className={classes.kbd}>{isMac ? "⌘K" : "Ctrl K"}</Kbd>
      </UnstyledButton>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        withCloseButton={false}
        size={640}
        yOffset="10vh"
        transitionProps={{ duration: 80 }}
        padding={0}
        radius="md"
        aria-label={T.open}
        classNames={{ body: classes.body }}
      >
        {open && <SearchDialog onDone={() => setOpen(false)} />}
      </Modal>
    </>
  );
}

function SearchDialog({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [debounced] = useDebouncedValue(q.trim(), 200);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const { data, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => api<SearchResponse>(`/search?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
  const groups = debounced.length >= 2 ? data?.groups ?? [] : [];
  const flat = useMemo(() => groups.flatMap((g) => g.hits.map((h) => ({ kind: g.kind, hit: h }))), [groups]);

  useEffect(() => setActive(0), [debounced]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (i: number) => {
    const item = flat[i];
    if (!item) return;
    navigate(KINDS[item.kind].href(item.hit.id));
    onDone();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, flat.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(active);
    }
  };

  let index = -1;
  return (
    <div onKeyDown={onKey}>
      <TextInput
        data-autofocus
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
        placeholder={T.inputPlaceholder}
        size="lg"
        variant="unstyled"
        leftSection={<IconSearch size={20} stroke={1.7} />}
        rightSection={isFetching ? <Loader size="xs" /> : null}
        classNames={{ wrapper: classes.inputWrap }}
        aria-controls="search-results"
        aria-activedescendant={flat.length ? `search-hit-${active}` : undefined}
      />
      <div className={classes.results} ref={listRef} id="search-results" role="listbox" aria-label={T.results}
           data-stale={isFetching || undefined}>
        {debounced.length < 2 ? (
          <div className={classes.hint}>{T.hint}</div>
        ) : data && !groups.length && !isFetching ? (
          <div className={classes.hint}>{T.none(debounced)}</div>
        ) : (
          groups.map((g) => {
            const Icon = KINDS[g.kind].icon;
            return (
              <div key={g.kind} role="group" aria-label={T.kinds[g.kind]}>
                <div className={classes.groupTitle}>{T.kinds[g.kind]}</div>
                {g.hits.map((h) => {
                  index += 1;
                  const i = index;
                  return (
                    <UnstyledButton
                      key={h.id}
                      id={`search-hit-${i}`}
                      role="option"
                      aria-selected={i === active}
                      data-index={i}
                      data-active={i === active || undefined}
                      className={classes.hit}
                      onMouseMove={() => setActive(i)}
                      onClick={() => go(i)}
                    >
                      <Icon size={18} stroke={1.6} className={classes.hitIcon} />
                      <span className={classes.hitText}>
                        <span className={classes.hitTitle}>{h.title}</span>
                        {h.subtitle && <span className={classes.hitSub}>{h.subtitle}</span>}
                      </span>
                      {h.status && (
                        <span className={classes.status} data-status={h.status}>
                          {h.status === "inactive" ? T.inactive : he.enums.status[h.status as keyof typeof he.enums.status] ?? h.status}
                        </span>
                      )}
                    </UnstyledButton>
                  );
                })}
                {g.more && <div className={classes.more}>{T.more}</div>}
              </div>
            );
          })
        )}
      </div>
      <div className={classes.footer}>
        <span><Kbd size="xs">↵</Kbd> {T.keyOpen}</span>
        <span><Kbd size="xs">↑</Kbd> <Kbd size="xs">↓</Kbd> {T.keyMove}</span>
        <span><Kbd size="xs">Esc</Kbd> {T.keyClose}</span>
      </div>
    </div>
  );
}
