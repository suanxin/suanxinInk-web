// SPDX-License-Identifier: Apache-2.0

import { mountExp1Input } from "./exp1-input.js";
import { mountExp2Bands } from "./exp2-bands.js";
import { mountExp3Split } from "./exp3-split.js";
import { mountExp4ToolsUrl } from "./exp4-tools-url.js";

const TABS = [
  { id: "exp1", label: "实验 1 · GAOMON M6 输入诊断", mount: mountExp1Input },
  { id: "exp2", label: "实验 2 · 长页分段透明批注", mount: mountExp2Bands },
  { id: "exp3", label: "实验 3 · 左右分屏对齐对比", mount: mountExp3Split },
  { id: "exp4", label: "实验 4 · 荧光笔·整笔橡皮·URL持久化", mount: mountExp4ToolsUrl }
];

export function initP3Lab() {
  const navEl = document.getElementById("p3-tabs");
  const stageEl = document.getElementById("p3-stage");
  const statusEl = document.getElementById("p3-status");

  let activeTabId = null;
  let activeHandle = null;

  function activateTab(tabId) {
    const tab = TABS.find((t) => t.id === tabId) || TABS[0];
    if (activeHandle && typeof activeHandle.destroy === "function") {
      activeHandle.destroy();
    }
    stageEl.innerHTML = "";
    activeTabId = tab.id;

    navEl.querySelectorAll(".p3-tab-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.tabId === tab.id);
    });

    activeHandle = tab.mount(stageEl);
    statusEl.textContent = `当前模块：${tab.label} · DPR ${window.devicePixelRatio || 1}`;
    return activeHandle;
  }

  navEl.innerHTML = TABS.map(
    (t) => `<button class="p3-tab-btn" data-tab-id="${t.id}">${t.label}</button>`
  ).join("");

  navEl.querySelectorAll(".p3-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tabId));
  });

  const params = new URLSearchParams(window.location.search);
  const initialTab = params.get("tabExp") || (params.has("problem") ? "exp4" : "exp1");
  activateTab(initialTab);

  const api = {
    activateTab,
    getActiveTab: () => activeTabId,
    getActiveHandle: () => activeHandle
  };
  window.__P3_LAB__ = api;
  return api;
}
