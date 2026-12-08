/**
 * Connected Host Tag customization catalog — 1:1 aligned with iCodexHost (`HostTagIconPreset` & `LocalHostTagStyle`)
 * so host icons, display aliases, and color tags can seamlessly carry over to/from the iPad/iOS app.
 */
import type { ColorTagId } from "./palette.js";

export type HostTagIconId =
  | "desktopcomputer"
  | "macstudio"
  | "laptopcomputer"
  | "server.rack"
  | "cpu"
  | "cloud.fill"
  | "globe"
  | "terminal.fill"
  | "bolt.horizontal.circle.fill"
  | "network"
  | "house.fill"
  | "building.2.fill";

export interface HostTagIconPresetMeta {
  readonly id: HostTagIconId;
  readonly label: { readonly "zh-CN": string; readonly en: string };
  readonly svgInner: string;
}

/** Matches iCodexHost `LocalHostTagStyle` wire/Codable format 1:1. */
export interface HostTagStyle {
  customName?: string;
  iconName?: HostTagIconId;
  color?: ColorTagId;
}

export const HOST_TAG_ICONS: readonly HostTagIconPresetMeta[] = [
  {
    id: "desktopcomputer",
    label: { "zh-CN": "台式机", en: "Desktop" },
    svgInner:
      '<rect x="2.5" y="3.5" width="19" height="13" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8.5 20.5h7M12 16.5v4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  },
  {
    id: "macstudio",
    label: { "zh-CN": "工作站", en: "Workstation" },
    svgInner:
      '<rect x="4" y="6" width="16" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M7.5 14h2.5M12.5 14h1.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16.5" cy="14" r="1" fill="currentColor"/>',
  },
  {
    id: "laptopcomputer",
    label: { "zh-CN": "笔记本", en: "Laptop" },
    svgInner:
      '<rect x="4" y="4.5" width="16" height="11.5" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M2 18.5h20" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
  },
  {
    id: "server.rack",
    label: { "zh-CN": "机架", en: "Server Rack" },
    svgInner:
      '<rect x="3.5" y="3.5" width="17" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.85"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.85"/><circle cx="7.2" cy="6.8" r="1" fill="currentColor"/><circle cx="7.2" cy="16.8" r="1" fill="currentColor"/><path d="M11 6.8h6M11 16.8h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  },
  {
    id: "cpu",
    label: { "zh-CN": "算力", en: "Compute" },
    svgInner:
      '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.9"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.3"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  },
  {
    id: "cloud.fill",
    label: { "zh-CN": "云端", en: "Cloud" },
    svgInner:
      '<path d="M7.5 18.5h9.8a4.2 4.2 0 0 0 .6-8.35A5.6 5.6 0 0 0 7.1 8.4a4.5 4.5 0 0 0 .4 10.1Z" fill="currentColor" opacity="0.22" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/>',
  },
  {
    id: "globe",
    label: { "zh-CN": "远程", en: "Remote" },
    svgInner:
      '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.85"/><ellipse cx="12" cy="12" rx="4.2" ry="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 9h17M3.5 15h17" stroke="currentColor" stroke-width="1.6"/>',
  },
  {
    id: "terminal.fill",
    label: { "zh-CN": "终端", en: "Terminal" },
    svgInner:
      '<rect x="3" y="4" width="18" height="16" rx="2.6" fill="currentColor" opacity="0.16" stroke="currentColor" stroke-width="1.85"/><path d="M7 9.5l3.2 2.5L7 14.5M12.2 14.5h4.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  {
    id: "bolt.horizontal.circle.fill",
    label: { "zh-CN": "高速", en: "Fast Link" },
    svgInner:
      '<circle cx="12" cy="12" r="9" fill="currentColor" opacity="0.18" stroke="currentColor" stroke-width="1.8"/><path d="M13 6.5L7.5 13h4.2L11 17.5l5.5-6.5h-4.2L13 6.5Z" fill="currentColor"/>',
  },
  {
    id: "network",
    label: { "zh-CN": "内网", en: "Intranet" },
    svgInner:
      '<circle cx="12" cy="5.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="6" cy="18" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="18" cy="18" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.7v4.3m0 0-4.7 4.2M12 12l4.7 4.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  },
  {
    id: "house.fill",
    label: { "zh-CN": "家里", en: "Home" },
    svgInner:
      '<path d="M3.5 11.2 12 4l8.5 7.2v7.8a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19v-7.8Z" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/><path d="M9.5 20.5v-5.8h5v5.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  },
  {
    id: "building.2.fill",
    label: { "zh-CN": "公司", en: "Office" },
    svgInner:
      '<path d="M4 20V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V20M14 9.5h4.5A1.5 1.5 0 0 1 20 11v9M2.5 20h19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 8h1.5M10.5 8H12M7.5 12h1.5M10.5 12H12M7.5 16h1.5M16.5 13h1M16.5 16.5h1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  },
];

const HOST_ICON_MAP = new Map<string, HostTagIconPresetMeta>(
  HOST_TAG_ICONS.map((item) => [item.id, item]),
);

export function isHostTagIconId(value: unknown): value is HostTagIconId {
  return typeof value === "string" && HOST_ICON_MAP.has(value);
}

export function getHostTagIcon(id: string | undefined): HostTagIconPresetMeta {
  return (id ? HOST_ICON_MAP.get(id) : undefined) ?? HOST_TAG_ICONS[0];
}

export function createHostIconSvg(iconName: HostTagIconId, size = 13): SVGSVGElement {
  const meta = getHostTagIcon(iconName);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("remu-host-icon-svg");
  svg.innerHTML = meta.svgInner;
  return svg;
}

/** Suggest a sensible default host icon matching iCodexHost conventions. */
export function defaultHostIconForKey(hostKey: string): HostTagIconId {
  const lower = hostKey.trim().toLowerCase();
  if (lower === "local" || lower === "本地") return "macstudio";
  if (/(gpu|a100|a6000|h100|4090|5090|cuda|compute)/i.test(lower)) return "cpu";
  if (/(nas|mnas|synology|rack|srv|server)/i.test(lower)) return "server.rack";
  if (/(cloud|aws|gcp|azure|aliyun|ecs)/i.test(lower)) return "cloud.fill";
  if (/(macbook|air|pro|laptop)/i.test(lower)) return "laptopcomputer";
  if (/(home|house)/i.test(lower)) return "house.fill";
  if (/(office|corp|work)/i.test(lower)) return "building.2.fill";
  return "globe";
}
