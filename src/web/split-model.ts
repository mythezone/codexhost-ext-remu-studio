/**
 * Pure VS Code-style recursive binary split tree reducer + two-level Project/Conversation tabs model.
 * Fully serializable & unit-testable with zero DOM dependencies.
 */

export type SplitDirection = "horizontal" | "vertical";
export type DropZone = "center" | "left" | "right" | "top" | "bottom";
export type LayoutPresetId = "single" | "cols2" | "rows2" | "cols3" | "left1Right2" | "grid2x2";

export interface PaneProjectTab {
  readonly projectKey: string;
  readonly threadIds: readonly string[];
  readonly activeThreadId?: string;
}

export interface PaneLeafNode {
  readonly kind: "leaf";
  readonly id: string;
  readonly projects: readonly PaneProjectTab[];
  readonly activeProjectKey?: string;
}

export interface PaneSplitNode {
  readonly kind: "split";
  readonly id: string;
  readonly withinProject?: { readonly paneId: string; readonly projectKey: string };
  readonly direction: SplitDirection;
  readonly ratio: number;
  readonly first: SplitTreeNode;
  readonly second: SplitTreeNode;
}

export type SplitTreeNode = PaneLeafNode | PaneSplitNode;

export interface WorkspaceSplitState {
  readonly root: SplitTreeNode;
  readonly primaryPaneId: string;
  readonly focusedPaneId: string;
  readonly maximizedPaneId?: string;
  readonly nextSeq: number;
}

export const MAX_SPLIT_LEAVES = 6;
export const MAX_PROJECTS_PER_PANE = 16;
export const MAX_THREADS_PER_PROJECT = 24;
export const MIN_SPLIT_RATIO = 0.18;
export const MAX_SPLIT_RATIO = 0.82;

export function createInitialWorkspaceState(): WorkspaceSplitState {
  return {
    root: {
      kind: "leaf",
      id: "pane-1",
      projects: [],
    },
    primaryPaneId: "pane-1",
    focusedPaneId: "pane-1",
    nextSeq: 2,
  };
}

export function collectLeaves(node: SplitTreeNode): PaneLeafNode[] {
  if (node.kind === "leaf") return [node];
  return [...collectLeaves(node.first), ...collectLeaves(node.second)];
}

export function findLeaf(node: SplitTreeNode, paneId: string): PaneLeafNode | undefined {
  if (node.kind === "leaf") return node.id === paneId ? node : undefined;
  return findLeaf(node.first, paneId) ?? findLeaf(node.second, paneId);
}

// Keep the other conversations mounted in the saved layout while their project is inactive.
export function visibleSplitTree(node: SplitTreeNode): SplitTreeNode {
  if (node.kind === "leaf") return node;
  const first = visibleSplitTree(node.first);
  const second = visibleSplitTree(node.second);
  if (node.withinProject) {
    const { paneId, projectKey } = node.withinProject;
    const ownerFirst = findLeaf(first, paneId);
    const owner = ownerFirst ?? findLeaf(second, paneId);
    const other = ownerFirst ? second : first;
    // A pane that acquired another project needs its own switcher.
    const sameProject = (branch: SplitTreeNode) => branch.kind === "split"
      ? branch.withinProject?.projectKey === projectKey
      : branch.activeProjectKey === projectKey && branch.projects.length === 1;
    const branch = ownerFirst ? first : second;
    if (owner?.projects.some(p => p.projectKey === projectKey) && sameProject(other) &&
        owner.activeProjectKey !== projectKey) return branch;
    if (owner?.activeProjectKey !== projectKey || !sameProject(other) || (branch.kind === "split" && !sameProject(branch))) {
      return { ...node, withinProject: undefined, first, second };
    }
  }
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export function getActiveThreadOfLeaf(leaf: PaneLeafNode | undefined): string | undefined {
  if (!leaf || !leaf.activeProjectKey) return undefined;
  const proj = leaf.projects.find((p) => p.projectKey === leaf.activeProjectKey);
  return proj?.activeThreadId ?? proj?.threadIds[0];
}

function mapTree(node: SplitTreeNode, fn: (n: SplitTreeNode) => SplitTreeNode): SplitTreeNode {
  if (node.kind === "leaf") return fn(node);
  const first = mapTree(node.first, fn);
  const second = mapTree(node.second, fn);
  const next: SplitTreeNode =
    first === node.first && second === node.second ? node : { ...node, first, second };
  return fn(next);
}

function updateLeaf(
  state: WorkspaceSplitState,
  paneId: string,
  updater: (leaf: PaneLeafNode) => PaneLeafNode,
): WorkspaceSplitState {
  const root = mapTree(state.root, (node) =>
    node.kind === "leaf" && node.id === paneId ? updater(node) : node,
  );
  return root === state.root ? state : { ...state, root };
}

export function focusPane(state: WorkspaceSplitState, paneId: string): WorkspaceSplitState {
  if (state.focusedPaneId === paneId) return state;
  if (!findLeaf(state.root, paneId)) return state;
  return { ...state, focusedPaneId: paneId };
}

export function toggleMaximizePane(state: WorkspaceSplitState, paneId: string): WorkspaceSplitState {
  if (collectLeaves(state.root).length <= 1) {
    return state.maximizedPaneId ? { ...state, maximizedPaneId: undefined } : state;
  }
  if (!findLeaf(state.root, paneId)) return state;
  return {
    ...state,
    focusedPaneId: paneId,
    maximizedPaneId: state.maximizedPaneId === paneId ? undefined : paneId,
  };
}

export function openThreadInPane(
  state: WorkspaceSplitState,
  paneId: string,
  target: { readonly projectKey: string; readonly threadId: string },
): WorkspaceSplitState {
  const { projectKey, threadId } = target;
  if (!projectKey || !threadId) return state;
  const updated = updateLeaf(state, paneId, (leaf) => {
    // Deduplicate: ensure `threadId` does not remain simultaneously in another project tab
    // (e.g. `__ungrouped__` or remote fallback "未归类") within the same pane.
    const cleaned: PaneProjectTab[] = [];
    for (const proj of leaf.projects) {
      if (proj.projectKey === projectKey) {
        cleaned.push(proj);
        continue;
      }
      const dupIdx = proj.threadIds.indexOf(threadId);
      if (dupIdx < 0) {
        cleaned.push(proj);
        continue;
      }
      const nextIds = proj.threadIds.filter((id) => id !== threadId);
      if (nextIds.length === 0) continue;
      const nextActive =
        proj.activeThreadId === threadId
          ? nextIds[Math.min(dupIdx, nextIds.length - 1)]
          : proj.activeThreadId;
      cleaned.push({ ...proj, threadIds: nextIds, activeThreadId: nextActive });
    }

    const existingIndex = cleaned.findIndex((p) => p.projectKey === projectKey);
    let projects: PaneProjectTab[];
    if (existingIndex >= 0) {
      const existing = cleaned[existingIndex];
      const threadIds = existing.threadIds.includes(threadId)
        ? existing.threadIds
        : [...existing.threadIds, threadId].slice(-MAX_THREADS_PER_PROJECT);
      const nextProj: PaneProjectTab = {
        projectKey,
        threadIds,
        activeThreadId: threadId,
      };
      projects = cleaned.map((p, i) => (i === existingIndex ? nextProj : p));
    } else {
      const nextProj: PaneProjectTab = {
        projectKey,
        threadIds: [threadId],
        activeThreadId: threadId,
      };
      projects = [...cleaned, nextProj].slice(-MAX_PROJECTS_PER_PANE);
    }
    return {
      ...leaf,
      projects,
      activeProjectKey: projectKey,
    };
  });
  return { ...updated, focusedPaneId: paneId };
}

export function openProjectInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  seedThreadIds: readonly string[] = [],
): WorkspaceSplitState {
  if (!projectKey) return state;
  const updated = updateLeaf(state, paneId, (leaf) => {
    const existing = leaf.projects.find((p) => p.projectKey === projectKey);
    if (existing) {
      if (existing.threadIds.length === 0 && seedThreadIds.length > 0) {
        const nextThread = seedThreadIds[0];
        return {
          ...leaf,
          activeProjectKey: projectKey,
          projects: leaf.projects.map((p) =>
            p.projectKey === projectKey
              ? { ...p, threadIds: [nextThread], activeThreadId: nextThread }
              : p,
          ),
        };
      }
      return { ...leaf, activeProjectKey: projectKey };
    }
    const initialThreads = seedThreadIds.slice(0, 1);
    const nextProj: PaneProjectTab = {
      projectKey,
      threadIds: initialThreads,
      activeThreadId: initialThreads[0],
    };
    return {
      ...leaf,
      projects: [...leaf.projects, nextProj].slice(-MAX_PROJECTS_PER_PANE),
      activeProjectKey: projectKey,
    };
  });
  return { ...updated, focusedPaneId: paneId };
}

export function closeThreadInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  threadId: string,
): WorkspaceSplitState {
  return closeThreadGroupInPane(state, paneId, projectKey, [threadId]);
}

/** A single row-2 tab may contain the root and several open subthreads. */
export function closeThreadGroupInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  threadIds: readonly string[],
  options: { nextThreadId?: string; nextProjectKey?: string; keepProject?: boolean } = {},
): WorkspaceSplitState {
  const closing = new Set(threadIds);
  return updateLeaf(state, paneId, (leaf) => {
    const idx = leaf.projects.findIndex((p) => p.projectKey === projectKey);
    if (idx < 0) return leaf;
    const proj = leaf.projects[idx];
    const tIdx = proj.threadIds.findIndex((id) => closing.has(id));
    if (tIdx < 0) return leaf;

    const nextThreadIds = proj.threadIds.filter((id) => !closing.has(id));
    let nextActive = proj.activeThreadId;
    if (!nextActive || closing.has(nextActive)) {
      nextActive = options.nextThreadId && nextThreadIds.includes(options.nextThreadId)
        ? options.nextThreadId
        : nextThreadIds[Math.min(tIdx, nextThreadIds.length - 1)];
    }

    if (!nextThreadIds.length && leaf.projects.length > 1 && !options.keepProject) {
      return withoutProject(leaf, idx, options.nextProjectKey);
    }

    return {
      ...leaf,
      projects: leaf.projects.map((p, i) =>
        i === idx ? { ...p, threadIds: nextThreadIds, activeThreadId: nextActive } : p,
      ),
    };
  });
}

export function closeOtherThreadsInProject(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  keepThreadId: string,
): WorkspaceSplitState {
  return updateLeaf(state, paneId, (leaf) => ({
    ...leaf,
    projects: leaf.projects.map((p) =>
      p.projectKey === projectKey
        ? { ...p, threadIds: [keepThreadId], activeThreadId: keepThreadId }
        : p,
    ),
    activeProjectKey: projectKey,
  }));
}

export function closeProjectInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  nextProjectKey?: string,
): WorkspaceSplitState {
  const root = mapTree(state.root, (node) => {
    if (node.kind !== "split" || node.withinProject?.paneId !== paneId ||
        node.withinProject.projectKey !== projectKey) return node;
    const ownerFirst = findLeaf(node.first, paneId);
    const other = ownerFirst ? node.second : node.first;
    if (collectLeaves(other).some(l => l.projects.some(p => p.projectKey !== projectKey))) return node;
    return ownerFirst ? node.first : node.second;
  });
  const next = root === state.root ? state : {
    ...state, root,
    focusedPaneId: findLeaf(root, state.focusedPaneId) ? state.focusedPaneId : paneId,
    maximizedPaneId: undefined,
  };
  return updateLeaf(next, paneId, (leaf) => {
    const idx = leaf.projects.findIndex((p) => p.projectKey === projectKey);
    return idx < 0 ? leaf : withoutProject(leaf, idx, nextProjectKey);
  });
}

function withoutProject(leaf: PaneLeafNode, index: number, nextProjectKey?: string): PaneLeafNode {
  const projects = leaf.projects.filter((_, i) => i !== index);
  if (leaf.activeProjectKey !== leaf.projects[index].projectKey) return { ...leaf, projects };
  const neighbor = projects.find((p) => p.projectKey === nextProjectKey) ??
    projects[Math.min(index, projects.length - 1)];
  return { ...leaf, projects, activeProjectKey: neighbor?.projectKey };
}

export function splitPane(
  state: WorkspaceSplitState,
  targetPaneId: string,
  edge: "left" | "right" | "top" | "bottom",
  seed?: { readonly project?: PaneProjectTab; readonly projectKey?: string; readonly threadId?: string },
): { readonly state: WorkspaceSplitState; readonly newPaneId?: string } {
  const leaves = collectLeaves(state.root);
  if (leaves.length >= MAX_SPLIT_LEAVES) return { state };
  if (!findLeaf(state.root, targetPaneId)) return { state };

  const newPaneId = `pane-${state.nextSeq}`;
  const splitId = `split-${state.nextSeq}`;
  const direction: SplitDirection = edge === "left" || edge === "right" ? "horizontal" : "vertical";

  let seedProjects: PaneProjectTab[] = [];
  let activeProjectKey: string | undefined;
  if (seed?.project) {
    seedProjects = [seed.project];
    activeProjectKey = seed.project.projectKey;
  } else if (seed?.projectKey && seed?.threadId) {
    seedProjects = [{ projectKey: seed.projectKey, threadIds: [seed.threadId], activeThreadId: seed.threadId }];
    activeProjectKey = seed.projectKey;
  } else if (seed?.projectKey) {
    seedProjects = [{ projectKey: seed.projectKey, threadIds: [] }];
    activeProjectKey = seed.projectKey;
  }

  const newLeaf: PaneLeafNode = {
    kind: "leaf",
    id: newPaneId,
    projects: seedProjects,
    activeProjectKey,
  };

  const withinProject = seed?.threadId && seed.projectKey && !seed.project &&
    findLeaf(state.root, targetPaneId)?.activeProjectKey === seed.projectKey
      ? { paneId: targetPaneId, projectKey: seed.projectKey } : undefined;
  // A project-level split wraps the whole group, including its conversation panes.
  function insert(node: SplitTreeNode): SplitTreeNode {
    if (node.kind === "split" && (withinProject || node.withinProject?.paneId !== targetPaneId)) {
      return findLeaf(node.first, targetPaneId)
        ? { ...node, first: insert(node.first) }
        : { ...node, second: insert(node.second) };
    }
    const insertBefore = edge === "left" || edge === "top";
    return {
      kind: "split",
      id: splitId,
      withinProject,
      direction,
      ratio: 0.5,
      first: insertBefore ? newLeaf : node,
      second: insertBefore ? node : newLeaf,
    };
  }

  return {
    newPaneId,
    state: {
      ...state,
      root: insert(state.root),
      focusedPaneId: newPaneId,
      maximizedPaneId: undefined,
      nextSeq: state.nextSeq + 1,
    },
  };
}

function removeLeafFromTree(node: SplitTreeNode, paneId: string): SplitTreeNode | null {
  if (node.kind === "leaf") {
    return node.id === paneId ? null : node;
  }
  const nextFirst = removeLeafFromTree(node.first, paneId);
  const nextSecond = removeLeafFromTree(node.second, paneId);
  if (nextFirst === null) return nextSecond;
  if (nextSecond === null) return nextFirst;
  if (nextFirst === node.first && nextSecond === node.second) return node;
  return { ...node, first: nextFirst, second: nextSecond };
}

export function closePane(state: WorkspaceSplitState, paneId: string): WorkspaceSplitState {
  const leaves = collectLeaves(state.root);
  if (leaves.length <= 1) return state;
  // Transfer the shared switcher when its original pane closes, including inactive projects.
  let group = visibleSplitTree(state.root);
  while (group.kind === "split" && group.withinProject?.paneId !== paneId) {
    group = findLeaf(group.first, paneId) ? group.first : group.second;
  }
  const survivor = group.kind === "split" ? collectLeaves(group).find(l => l.id !== paneId) : undefined;
  // Promote in the owner's slot so nested layouts of its other projects stay attached.
  let nextRoot = removeLeafFromTree(state.root, survivor?.id ?? paneId);
  if (!nextRoot) return state;
  if (survivor) {
    nextRoot = mapTree(nextRoot, node => {
      if (node.kind === "split" && node.withinProject?.paneId === paneId) {
        return { ...node, withinProject: { ...node.withinProject, paneId: survivor.id } };
      }
      if (node.kind !== "leaf" || node.id !== paneId) return node;
      const projects = node.projects.map(p => p.projectKey === survivor.activeProjectKey ? survivor.projects[0] : p);
      return { ...survivor, projects };
    });
  }
  const remaining = collectLeaves(nextRoot);
  const fallbackId = survivor?.id ?? remaining[0].id;
  return {
    ...state,
    root: nextRoot,
    primaryPaneId: remaining.some((l) => l.id === state.primaryPaneId) ? state.primaryPaneId : fallbackId,
    focusedPaneId: remaining.some((l) => l.id === state.focusedPaneId) ? state.focusedPaneId : fallbackId,
    maximizedPaneId: state.maximizedPaneId === paneId ? undefined : state.maximizedPaneId,
  };
}

export function resizeSplit(
  state: WorkspaceSplitState,
  splitId: string,
  ratio: number,
): WorkspaceSplitState {
  const clamped = Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
  const root = mapTree(state.root, (node) =>
    node.kind === "split" && node.id === splitId ? { ...node, ratio: clamped } : node,
  );
  return root === state.root ? state : { ...state, root };
}

function countLeavesInDirection(node: SplitTreeNode, dir: SplitDirection): number {
  if (node.kind === "leaf") return 1;
  if (node.direction === dir) {
    return countLeavesInDirection(node.first, dir) + countLeavesInDirection(node.second, dir);
  }
  return 1;
}

export function equalizeTree(state: WorkspaceSplitState): WorkspaceSplitState {
  const root = mapTree(state.root, (node) => {
    if (node.kind !== "split") return node;
    const a = countLeavesInDirection(node.first, node.direction);
    const b = countLeavesInDirection(node.second, node.direction);
    return { ...node, ratio: a / (a + b) };
  });
  return { ...state, root };
}

export function applyLayoutPreset(
  state: WorkspaceSplitState,
  preset: LayoutPresetId,
  extraSeeds: ReadonlyArray<{ readonly projectKey: string; readonly threadId: string }> = [],
): WorkspaceSplitState {
  const existing = collectLeaves(state.root);
  const primary = existing.find((l) => l.id === state.primaryPaneId) ?? existing[0];
  let nextSeq = state.nextSeq;

  const takeOrCreateLeaf = (idx: number): PaneLeafNode => {
    if (idx === 0) return primary;
    const reused = existing.filter((l) => l.id !== primary.id)[idx - 1];
    if (reused) return reused;
    const seed = extraSeeds[idx - 1];
    const id = `pane-${nextSeq++}`;
    return seed
      ? {
          kind: "leaf",
          id,
          projects: [{ projectKey: seed.projectKey, threadIds: [seed.threadId], activeThreadId: seed.threadId }],
          activeProjectKey: seed.projectKey,
        }
      : { kind: "leaf", id, projects: [] };
  };

  const makeSplit = (direction: SplitDirection, ratio: number, first: SplitTreeNode, second: SplitTreeNode): PaneSplitNode => ({
    kind: "split",
    id: `split-${nextSeq++}`,
    direction,
    ratio,
    first,
    second,
  });

  let root: SplitTreeNode;
  switch (preset) {
    case "single":
      root = primary;
      break;
    case "cols2":
      root = makeSplit("horizontal", 0.5, takeOrCreateLeaf(0), takeOrCreateLeaf(1));
      break;
    case "rows2":
      root = makeSplit("vertical", 0.5, takeOrCreateLeaf(0), takeOrCreateLeaf(1));
      break;
    case "cols3":
      root = makeSplit(
        "horizontal",
        1 / 3,
        takeOrCreateLeaf(0),
        makeSplit("horizontal", 0.5, takeOrCreateLeaf(1), takeOrCreateLeaf(2)),
      );
      break;
    case "left1Right2":
      root = makeSplit(
        "horizontal",
        0.5,
        takeOrCreateLeaf(0),
        makeSplit("vertical", 0.5, takeOrCreateLeaf(1), takeOrCreateLeaf(2)),
      );
      break;
    case "grid2x2":
      root = makeSplit(
        "horizontal",
        0.5,
        makeSplit("vertical", 0.5, takeOrCreateLeaf(0), takeOrCreateLeaf(2)),
        makeSplit("vertical", 0.5, takeOrCreateLeaf(1), takeOrCreateLeaf(3)),
      );
      break;
  }

  return {
    root,
    primaryPaneId: primary.id,
    focusedPaneId: primary.id,
    maximizedPaneId: undefined,
    nextSeq,
  };
}

export function resolveDropZone(normX: number, normY: number, edge = 0.22): DropZone {
  const distLeft = normX;
  const distRight = 1 - normX;
  const distTop = normY;
  const distBottom = 1 - normY;
  const minDist = Math.min(distLeft, distRight, distTop, distBottom);
  if (minDist > edge) return "center";
  if (minDist === distLeft) return "left";
  if (minDist === distRight) return "right";
  if (minDist === distTop) return "top";
  return "bottom";
}

function leafHasAnyThread(leaf: PaneLeafNode | undefined): boolean {
  if (!leaf) return false;
  return leaf.projects.some((p) => p.threadIds.length > 0);
}

export function reorderThreadInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  threadId: string,
  targetIndex: number,
): WorkspaceSplitState {
  return updateLeaf(state, paneId, (leaf) => {
    const pIdx = leaf.projects.findIndex((p) => p.projectKey === projectKey);
    if (pIdx < 0) return leaf;
    const proj = leaf.projects[pIdx];
    const fromIdx = proj.threadIds.indexOf(threadId);
    if (fromIdx < 0) return leaf;
    const without = proj.threadIds.filter((id) => id !== threadId);
    const clamped = Math.max(0, Math.min(without.length, targetIndex > fromIdx ? targetIndex - 1 : targetIndex));
    const nextIds = [...without.slice(0, clamped), threadId, ...without.slice(clamped)];
    return {
      ...leaf,
      projects: leaf.projects.map((p, i) => (i === pIdx ? { ...p, threadIds: nextIds } : p)),
    };
  });
}

export function reorderProjectInPane(
  state: WorkspaceSplitState,
  paneId: string,
  projectKey: string,
  targetIndex: number,
): WorkspaceSplitState {
  return updateLeaf(state, paneId, (leaf) => {
    const fromIdx = leaf.projects.findIndex((p) => p.projectKey === projectKey);
    if (fromIdx < 0) return leaf;
    const item = leaf.projects[fromIdx];
    const without = leaf.projects.filter((p) => p.projectKey !== projectKey);
    const clamped = Math.max(0, Math.min(without.length, targetIndex > fromIdx ? targetIndex - 1 : targetIndex));
    const nextProjects = [...without.slice(0, clamped), item, ...without.slice(clamped)];
    return { ...leaf, projects: nextProjects };
  });
}

export function dropTabOntoPane(
  state: WorkspaceSplitState,
  payload:
    | { readonly kind: "thread"; readonly fromPaneId?: string; readonly projectKey: string; readonly threadId: string }
    | { readonly kind: "project"; readonly fromPaneId?: string; readonly projectKey: string; readonly threadIds: readonly string[]; readonly activeThreadId?: string },
  targetPaneId: string,
  zone: DropZone,
  options?: { readonly insertIndex?: number; readonly keepInSource?: boolean },
): { readonly state: WorkspaceSplitState; readonly destinationPaneId: string } {
  let next = state;
  let destinationPaneId = targetPaneId;
  const fromPaneId = payload.fromPaneId;
  const insertIndex = options?.insertIndex;

  if (zone === "center") {
    // Same pane -> reorder tab when insertIndex is given.
    if (fromPaneId && fromPaneId === targetPaneId) {
      if (typeof insertIndex === "number") {
        next =
          payload.kind === "thread"
            ? reorderThreadInPane(next, targetPaneId, payload.projectKey, payload.threadId, insertIndex)
            : reorderProjectInPane(next, targetPaneId, payload.projectKey, insertIndex);
      }
      return { state: next, destinationPaneId };
    }

    // Cross-pane VS Code tab move: dock into target pane, remove from source pane, auto-close empty source pane!
    if (payload.kind === "thread") {
      next = openThreadInPane(next, targetPaneId, {
        projectKey: payload.projectKey,
        threadId: payload.threadId,
      });
      if (typeof insertIndex === "number") {
        next = reorderThreadInPane(next, targetPaneId, payload.projectKey, payload.threadId, insertIndex);
      }
    } else {
      const seedIds = payload.activeThreadId
        ? [payload.activeThreadId, ...payload.threadIds.filter((id) => id !== payload.activeThreadId)]
        : payload.threadIds;
      next = openProjectInPane(next, targetPaneId, payload.projectKey, seedIds);
      if (seedIds.length > 0) {
        for (const tid of seedIds) {
          next = openThreadInPane(next, targetPaneId, { projectKey: payload.projectKey, threadId: tid });
        }
        if (payload.activeThreadId) {
          next = openThreadInPane(next, targetPaneId, {
            projectKey: payload.projectKey,
            threadId: payload.activeThreadId,
          });
        }
      }
      if (typeof insertIndex === "number") {
        next = reorderProjectInPane(next, targetPaneId, payload.projectKey, insertIndex);
      }
    }

    if (fromPaneId && fromPaneId !== targetPaneId && !options?.keepInSource) {
      next =
        payload.kind === "thread"
          ? closeThreadInPane(next, fromPaneId, payload.projectKey, payload.threadId)
          : closeProjectInPane(next, fromPaneId, payload.projectKey);
      if (!leafHasAnyThread(findLeaf(next.root, fromPaneId)) && collectLeaves(next.root).length > 1) {
        next = closePane(next, fromPaneId);
      }
    }
    return { state: next, destinationPaneId };
  }

  // Edge drop -> create a new split pane!
  const seed =
    payload.kind === "thread"
      ? { projectKey: payload.projectKey, threadId: payload.threadId }
      : {
          project: {
            projectKey: payload.projectKey,
            threadIds: [...payload.threadIds],
            activeThreadId: payload.activeThreadId ?? payload.threadIds[0],
          },
        };
  const split = splitPane(next, targetPaneId, zone, seed);
  next = split.state;
  destinationPaneId = split.newPaneId ?? targetPaneId;

  // VS Code split-move: remove from source pane if source pane still has other tabs remaining.
  if (fromPaneId && destinationPaneId !== fromPaneId && !options?.keepInSource) {
    const candidate =
      payload.kind === "thread"
        ? closeThreadInPane(next, fromPaneId, payload.projectKey, payload.threadId)
        : closeProjectInPane(next, fromPaneId, payload.projectKey);
    const source = findLeaf(candidate.root, fromPaneId);
    if (leafHasAnyThread(source) && (payload.kind !== "thread" || fromPaneId !== targetPaneId ||
        source?.activeProjectKey === payload.projectKey)) {
      next = candidate;
    }
  }

  return { state: next, destinationPaneId };
}

export function sanitizeWorkspaceState(raw: unknown): WorkspaceSplitState {
  const fallback = createInitialWorkspaceState();
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Record<string, unknown>;
  const parseNode = (n: unknown): SplitTreeNode | null => {
    if (!n || typeof n !== "object") return null;
    const rec = n as Record<string, unknown>;
    if (rec.kind === "leaf" && typeof rec.id === "string" && rec.id) {
      const rawProjects = Array.isArray(rec.projects) ? rec.projects : [];
      const projects: PaneProjectTab[] = [];
      for (const p of rawProjects) {
        if (!p || typeof p !== "object") continue;
        const pr = p as Record<string, unknown>;
        if (typeof pr.projectKey !== "string" || !pr.projectKey) continue;
        const threadIds = Array.isArray(pr.threadIds)
          ? pr.threadIds.filter((x): x is string => typeof x === "string" && x.length > 0).slice(-MAX_THREADS_PER_PROJECT)
          : [];
        const activeThreadId =
          typeof pr.activeThreadId === "string" && threadIds.includes(pr.activeThreadId)
            ? pr.activeThreadId
            : threadIds[0];
        projects.push({ projectKey: pr.projectKey, threadIds, activeThreadId });
      }
      const activeProjectKey =
        typeof rec.activeProjectKey === "string" && projects.some((p) => p.projectKey === rec.activeProjectKey)
          ? rec.activeProjectKey
          : projects[0]?.projectKey;
      return { kind: "leaf", id: rec.id, projects: projects.slice(-MAX_PROJECTS_PER_PANE), activeProjectKey };
    }
    if (
      rec.kind === "split" &&
      typeof rec.id === "string" &&
      (rec.direction === "horizontal" || rec.direction === "vertical")
    ) {
      const first = parseNode(rec.first);
      const second = parseNode(rec.second);
      if (!first && !second) return null;
      if (!first) return second;
      if (!second) return first;
      const ratio =
        typeof rec.ratio === "number" && Number.isFinite(rec.ratio)
          ? Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, rec.ratio))
          : 0.5;
      const scope = rec.withinProject as Record<string, unknown> | undefined;
      const withinProject = scope && typeof scope.paneId === "string" && typeof scope.projectKey === "string" &&
        (findLeaf(first, scope.paneId) || findLeaf(second, scope.paneId))
          ? { paneId: scope.paneId, projectKey: scope.projectKey } : undefined;
      return { kind: "split", id: rec.id, direction: rec.direction, ratio, first, second, withinProject };
    }
    return null;
  };

  const root = parseNode(obj.root);
  if (!root) return fallback;
  const leaves = collectLeaves(root);
  if (leaves.length === 0) return fallback;
  const primaryPaneId =
    typeof obj.primaryPaneId === "string" && leaves.some((l) => l.id === obj.primaryPaneId)
      ? obj.primaryPaneId
      : leaves[0].id;
  const focusedPaneId =
    typeof obj.focusedPaneId === "string" && leaves.some((l) => l.id === obj.focusedPaneId)
      ? obj.focusedPaneId
      : primaryPaneId;
  const maximizedPaneId =
    typeof obj.maximizedPaneId === "string" &&
    leaves.length > 1 &&
    leaves.some((l) => l.id === obj.maximizedPaneId)
      ? obj.maximizedPaneId
      : undefined;
  const nextSeq =
    typeof obj.nextSeq === "number" && Number.isInteger(obj.nextSeq) && obj.nextSeq > 1
      ? obj.nextSeq
      : leaves.length + 2;

  return { root, primaryPaneId, focusedPaneId, maximizedPaneId, nextSeq };
}

/** Locate the first pane + project tab currently hosting `threadId` (prefers focused -> primary -> others). */
export function findThreadInWorkspace(
  state: WorkspaceSplitState,
  threadId: string,
): { readonly paneId: string; readonly projectKey: string } | null {
  if (!threadId) return null;
  const leaves = collectLeaves(state.root);
  const ordered = [...leaves].sort((a, b) => {
    const rank = (id: string) =>
      id === state.focusedPaneId ? 0 : id === state.primaryPaneId ? 1 : 2;
    return rank(a.id) - rank(b.id);
  });
  for (const leaf of ordered) {
    for (const proj of leaf.projects) {
      if (proj.threadIds.includes(threadId)) {
        return { paneId: leaf.id, projectKey: proj.projectKey };
      }
    }
  }
  return null;
}

/** Count total open thread tabs across all panes. */
export function countTotalOpenThreads(state: WorkspaceSplitState): number {
  let total = 0;
  for (const leaf of collectLeaves(state.root)) {
    for (const proj of leaf.projects) {
      total += proj.threadIds.length;
    }
  }
  return total;
}

/**
 * Automatically migrate already-open threads (e.g. remote sessions initially opened under
 * `__ungrouped__` or remote fallback "未归类" before remote workspaces finished syncing) into their
 * newly resolved authoritative project tabs, AND deduplicate any thread sitting in both a real
 * project tab and an unclassified bucket within the same pane.
 */
export function reclassifyThreadsInState(
  state: WorkspaceSplitState,
  resolveProjectKey: (threadId: string, currentProjectKey: string) => string | undefined,
  isUnclassifiedKey?: (projectKey: string) => boolean,
): WorkspaceSplitState {
  let anyChanged = false;

  const nextRoot = mapTree(state.root, (node) => {
    if (node.kind !== "leaf") return node;

    let leafChanged = false;
    const moves: Array<{ fromKey: string; toKey: string; threadId: string }> = [];

    // Track real project ownership already present inside this pane so duplicates in unclassified
    // tabs are always collapsed into the real project tab even before sidebar indexing catches up.
    const realOwnerInPane = new Map<string, string>();
    if (isUnclassifiedKey) {
      for (const proj of node.projects) {
        if (isUnclassifiedKey(proj.projectKey)) continue;
        for (const tid of proj.threadIds) {
          if (!realOwnerInPane.has(tid)) realOwnerInPane.set(tid, proj.projectKey);
        }
      }
    }

    for (const proj of node.projects) {
      for (const tid of proj.threadIds) {
        const resolved = resolveProjectKey(tid, proj.projectKey);
        if (resolved && resolved !== proj.projectKey) {
          moves.push({ fromKey: proj.projectKey, toKey: resolved, threadId: tid });
        } else if (isUnclassifiedKey?.(proj.projectKey)) {
          const existingReal = realOwnerInPane.get(tid);
          if (existingReal && existingReal !== proj.projectKey) {
            moves.push({ fromKey: proj.projectKey, toKey: existingReal, threadId: tid });
          }
        }
      }
    }
    if (moves.length === 0) return node;

    leafChanged = true;
    anyChanged = true;

    const currentActiveThread = getActiveThreadOfLeaf(node);
    let nextActiveProjectKey = node.activeProjectKey;

    const mutable: Array<{ projectKey: string; threadIds: string[]; activeThreadId?: string }> =
      node.projects.map((p) => ({
        projectKey: p.projectKey,
        threadIds: [...p.threadIds],
        activeThreadId: p.activeThreadId,
      }));
    const drainedKeys = new Set<string>();

    for (const move of moves) {
      const src = mutable.find((p) => p.projectKey === move.fromKey);
      if (src) {
        const idx = src.threadIds.indexOf(move.threadId);
        if (idx >= 0) {
          src.threadIds.splice(idx, 1);
          drainedKeys.add(move.fromKey);
          if (src.activeThreadId === move.threadId) {
            src.activeThreadId = src.threadIds[Math.min(idx, src.threadIds.length - 1)];
          }
        }
      }

      let dst = mutable.find((p) => p.projectKey === move.toKey);
      if (!dst) {
        dst = { projectKey: move.toKey, threadIds: [], activeThreadId: undefined };
        mutable.push(dst);
      }
      if (!dst.threadIds.includes(move.threadId)) {
        dst.threadIds.push(move.threadId);
        if (dst.threadIds.length > MAX_THREADS_PER_PROJECT) {
          dst.threadIds = dst.threadIds.slice(-MAX_THREADS_PER_PROJECT);
        }
      }
      if (!dst.activeThreadId || move.threadId === currentActiveThread) {
        dst.activeThreadId = move.threadId;
      }
      if (move.threadId === currentActiveThread && node.activeProjectKey === move.fromKey) {
        nextActiveProjectKey = move.toKey;
      }
    }

    const filtered = mutable
      .filter((p) => p.threadIds.length > 0 || !drainedKeys.has(p.projectKey))
      .slice(-MAX_PROJECTS_PER_PANE);

    if (nextActiveProjectKey && !filtered.some((p) => p.projectKey === nextActiveProjectKey)) {
      nextActiveProjectKey = filtered[0]?.projectKey;
    }

    return leafChanged
      ? {
          ...node,
          projects: filtered,
          activeProjectKey: nextActiveProjectKey,
        }
      : node;
  });

  return anyChanged ? { ...state, root: nextRoot } : state;
}

/**
 * Remove archived or deleted thread IDs from every pane and project tab in the split tree.
 * - Repairs each surviving project's `activeThreadId` to the nearest unarchived sibling.
 * - Drops project tabs whose conversations were all archived, and shifts `activeProjectKey`
 *   to the nearest surviving project tab so switching tabs never lands on an archived session.
 * - Returns the exact same state reference when no thread was pruned.
 */
export function pruneThreadsFromWorkspaceState(
  state: WorkspaceSplitState,
  shouldRemove: (threadId: string) => boolean,
): WorkspaceSplitState {
  let anyChanged = false;

  const nextRoot = mapTree(state.root, (node) => {
    if (node.kind !== "leaf") return node;

    let leafChanged = false;
    const updatedProjects: PaneProjectTab[] = [];

    for (const proj of node.projects) {
      const hasArchivedThread = proj.threadIds.some(shouldRemove);
      const hasArchivedActive = Boolean(proj.activeThreadId && shouldRemove(proj.activeThreadId));
      if (!hasArchivedThread && !hasArchivedActive) {
        updatedProjects.push(proj);
        continue;
      }

      leafChanged = true;
      const oldActiveIdx = proj.activeThreadId ? proj.threadIds.indexOf(proj.activeThreadId) : 0;
      const nextIds = proj.threadIds.filter((id) => !shouldRemove(id));
      const nextActive =
        proj.activeThreadId && nextIds.includes(proj.activeThreadId)
          ? proj.activeThreadId
          : nextIds[Math.min(Math.max(0, oldActiveIdx), Math.max(0, nextIds.length - 1))];

      updatedProjects.push({
        ...proj,
        threadIds: nextIds,
        activeThreadId: nextActive,
      });
    }

    if (!leafChanged) return node;
    anyChanged = true;

    // Remove project tabs that became empty due to archiving.
    const finalProjects = updatedProjects.filter((p) => p.threadIds.length > 0);
    let nextActiveProjectKey = node.activeProjectKey;
    if (
      !nextActiveProjectKey ||
      !finalProjects.some((p) => p.projectKey === nextActiveProjectKey)
    ) {
      const prevIdx = node.projects.findIndex((p) => p.projectKey === node.activeProjectKey);
      const survivingAtOrAfter =
        prevIdx >= 0
          ? updatedProjects.slice(prevIdx).find((p) => p.threadIds.length > 0)?.projectKey
          : undefined;
      nextActiveProjectKey =
        survivingAtOrAfter ?? finalProjects[finalProjects.length - 1]?.projectKey;
    }

    return {
      ...node,
      projects: finalProjects,
      activeProjectKey: nextActiveProjectKey,
    };
  });

  return anyChanged ? { ...state, root: nextRoot } : state;
}
