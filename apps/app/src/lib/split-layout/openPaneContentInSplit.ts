import type { Atom } from "jotai";
import { recentFocusedPaneIdsAtom, splitLayoutAtom } from "./atoms";
import { notifyAllPanesPinned } from "./pinnedNotice";
import {
  countPanes,
  findPaneByContent,
  findReplaceablePane,
  MAX_PANES,
  replacePaneContent,
  setFocus,
  splitPane,
  type PaneContent,
  type SplitLayout,
} from "./index";

interface SplitLayoutStore {
  get<Value>(atom: Atom<Value>): Value;
  set(atom: typeof splitLayoutAtom, value: SplitLayout): void;
}

export interface OpenPaneContentInSplitArgs {
  store: SplitLayoutStore;
  navigate: (
    route: string,
    options?: { replace?: boolean },
  ) => void | Promise<void>;
  content: PaneContent;
  route: string;
  enabled: boolean;
}

export function openPaneContentInSplit({
  store,
  navigate,
  content,
  route,
  enabled,
}: OpenPaneContentInSplitArgs): void {
  const layout = store.get(splitLayoutAtom);
  if (!enabled || layout === null) {
    void navigate(route);
    return;
  }
  const placed = placePaneContentInSplit(layout, content, {
    recentPaneIds: store.get(recentFocusedPaneIdsAtom),
  });
  if (placed.blockedByPinned) {
    notifyAllPanesPinned();
    return;
  }
  if (placed.layout !== layout) store.set(splitLayoutAtom, placed.layout);
  void navigate(route, placed.alreadyOpen ? { replace: true } : undefined);
}

export function placePaneContentInSplit(
  layout: SplitLayout,
  content: PaneContent,
  options?: { recentPaneIds?: readonly string[] },
): { layout: SplitLayout; alreadyOpen: boolean; blockedByPinned: boolean } {
  const existing = findPaneByContent(layout.root, content);
  if (existing !== null) {
    return {
      layout:
        layout.focusedPaneId === existing.paneId
          ? layout
          : setFocus(layout, existing.paneId),
      alreadyOpen: true,
      blockedByPinned: false,
    };
  }
  if (countPanes(layout.root) >= MAX_PANES) {
    const target = findReplaceablePane(layout, options?.recentPaneIds);
    if (target === null) {
      return { layout, alreadyOpen: false, blockedByPinned: true };
    }
    return {
      layout: replacePaneContent(layout, target.paneId, content),
      alreadyOpen: false,
      blockedByPinned: false,
    };
  }
  return {
    layout: splitPane(layout, layout.focusedPaneId, "right", content),
    alreadyOpen: false,
    blockedByPinned: false,
  };
}

export function holdsPluginDetailPane(
  layout: SplitLayout | null,
  pluginId: string,
): boolean {
  if (layout === null) return false;
  return (
    findPaneByContent(layout.root, { kind: "plugin-detail", pluginId }) !== null
  );
}
