import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { visibleTabs, type TrayGroup } from "./tray-tabs.ts";

const zh = navigator.language.toLowerCase().startsWith("zh");
const t = (en: string, cn: string) => zh ? cn : en;
const action = (action: string, browserPid?: number) => invoke("tray_panel_action", { action, browserPid });

function Panel() {
  const [groups, setGroups] = useState<TrayGroup[]>([]);
  const [profile, setProfile] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const group = groups.find(item => item.profileId === profile);
  const rows = visibleTabs(groups, group?.profileId, query);

  const menu = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLElement>(null);
  const showResults = Boolean(group || query.trim());
  const hoverTimer = useRef<number | undefined>(undefined);
  const lastPoint = useRef<{ x: number; y: number } | null>(null);

  function clearHover() {
    window.clearTimeout(hoverTimer.current);
  }

  function openProfile(id: string) {
    clearHover();
    setProfile(id);
    setQuery("");
  }

  function hoverProfile(id: string, event: React.MouseEvent) {
    clearHover();
    if (query.trim() || profile === id) return;
    const from = lastPoint.current;
    const box = results.current?.getBoundingClientRect();
    let delay = group ? 0 : 50;
    if (box && from) {
      // Allow a diagonal crossing of a neighbouring row on the way to either submenu edge.
      const edge = document.documentElement.dataset.flip ? box.right : box.left;
      const dx = event.clientX - from.x;
      const distance = edge - from.x;
      if (dx * distance > 0 && Math.abs(dx) < Math.abs(distance)) {
        const projectedY = from.y + (event.clientY - from.y) * distance / dx;
        if (projectedY >= box.top - 20 && projectedY <= box.bottom + 20) delay = 220;
      }
    }
    if (delay) hoverTimer.current = window.setTimeout(() => openProfile(id), delay);
    else openProfile(id);
  }

  useEffect(() => {
    const measure = () => {
      const heights = [menu.current, results.current].map(card => Math.ceil(card?.getBoundingClientRect().height ?? 0));
      void invoke("tray_panel_size", { heights });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (menu.current) observer.observe(menu.current);
    if (results.current) observer.observe(results.current);
    return () => observer.disconnect();
  }, [showResults]);

  async function refresh(message = "") {
    const version = ++generation.current;
    setNotice(message || t("Loading tabs…", "正在读取标签页…"));
    try {
      const response = await fetch("/ui/api/tray/tabs", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (version === generation.current) {
        setGroups(result.groups);
        setNotice(message);
      }
    } catch {
      if (version === generation.current) setNotice(t("Could not load tabs", "无法读取标签页"));
    }
  }
  useEffect(() => {
    const show = () => {
      clearHover();
      lastPoint.current = null;
      setProfile("");
      setQuery("");
      search.current?.focus();
      void refresh();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") void action("hide");
    };
    show();
    window.addEventListener("tray-panel-show", show);
    window.addEventListener("keydown", escape);
    return () => {
      clearHover();
      window.removeEventListener("tray-panel-show", show);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  async function activate({ group, tab }: typeof rows[number]) {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/ui/api/tray/activate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: group.profileId, startedAt: group.startedAt, id: tab.id }),
      });
      if (!response.ok) throw new Error();
      const { browserPid } = await response.json();
      await action("hide", browserPid);
    } catch {
      await refresh(t("Tab unavailable. List refreshed.", "标签页已失效，列表已刷新。"));
    } finally {
      setBusy(false);
    }
  }

  return <main onMouseMove={event => { lastPoint.current = { x: event.clientX, y: event.clientY }; }}>
    <div className="card menu" ref={menu}>
      <input ref={search} type="search" aria-label={t("Search tabs", "搜索标签页")} placeholder={t("Search profiles or tabs", "搜索环境或标签页")}
        value={query} onChange={e => { clearHover(); setProfile(""); setQuery(e.target.value); }} onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && rows[0]) void activate(rows[0]);
        }} />
      {notice && <p role="status">{notice}</p>}
      {!notice && !groups.length && <p>{t("No running profiles", "没有运行中的环境")}</p>}
      <nav aria-label={t("Profiles", "环境")}>{groups.map(item =>
        <button key={item.profileId} aria-expanded={!query && group === item} onMouseEnter={event => hoverProfile(item.profileId, event)}
          onMouseLeave={clearHover} onClick={() => openProfile(item.profileId)}>
          <strong>{item.name}</strong><small>{item.unavailable ? t("Unavailable", "无法连接") : item.tabs.length}</small><span aria-hidden="true">›</span>
        </button>)}</nav>
      <footer><button onClick={() => void action("open")}>{t("Open AliasMode", "打开 AliasMode")}</button>
        <button onClick={() => void action("quit")}>{t("Quit", "退出")}</button></footer>
    </div>
    {showResults && <article onMouseEnter={clearHover} className="card results" ref={results} aria-label={t("Tabs", "标签页")}>
      {!rows.length && <p>{t("No matching tabs", "没有匹配的标签页")}</p>}
      {rows.map(row => <button key={row.group.profileId + "/" + row.tab.id} disabled={busy} onClick={() => void activate(row)}>
        <strong>{row.tab.title}</strong><small>{query.trim() && row.group.name + " · "}{row.tab.domain}</small>
      </button>)}
    </article>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Panel />);
