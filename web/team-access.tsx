import { useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { folderTree } from "../folders.ts";
import { cloudWorkspaceAction, type CloudTeamState } from "./api.ts";
import { useConfirm } from "./confirm.tsx";
import { useTranslation } from "./i18n.tsx";

/**
 * Team access. One list component serves both directions: the folders one
 * member can reach (Settings → Team) and the people who can reach one folder or
 * profile ("Manage access"). Changes save in the background, one request per
 * grant, without reloading the team or locking the rest of the screen.
 */

export type Permission = "" | "view" | "edit";
type Team = CloudTeamState;
type Member = Team["members"][number];
type Invitation = Team["invitations"][number] & { grants?: Array<{ folderName: string; permission: "view" | "edit" }> };
type FolderGrant = { folderName: string; permission: "view" | "edit" };

export interface AccessRow {
  id: string;
  label: string;
  depth: number;
  ancestors: string[];
  hasChildren: boolean;
  /** The grant set on this row itself. */
  direct: Permission;
  /** The strongest grant that reaches this row from a parent folder. */
  inherited: Permission;
  /** Label of the nearest parent that gives the inherited access. */
  inheritedFrom?: string;
  search: string;
}

/** One row per active folder, in tree order, with the member's own and inherited access. */
export function folderAccessRows(folders: Team["folders"], grants: readonly FolderGrant[]): AccessRow[] {
  const tree = folderTree(folders.filter((folder) => !folder.archivedAt));
  const direct = new Map(grants.map((grant) => [grant.folderName, grant.permission]));
  const labels = new Map(tree.map((folder) => [folder.name, folder.label ?? folder.name]));
  const parents = new Set(tree.flatMap((folder) => folder.ancestors));
  return tree.map((folder) => {
    const givers = folder.ancestors.filter((name) => direct.has(name));
    const inherited: Permission = givers.some((name) => direct.get(name) === "edit") ? "edit" : givers.length ? "view" : "";
    const from = [...givers].reverse().find((name) => direct.get(name) === inherited);
    return {
      id: folder.name, label: folder.label ?? folder.name, depth: folder.depth, ancestors: folder.ancestors,
      hasChildren: parents.has(folder.name), direct: direct.get(folder.name) ?? "", inherited,
      inheritedFrom: from ? labels.get(from) : undefined,
      search: `${folder.label ?? ""} ${folder.name}`.toLowerCase(),
    };
  });
}

/** Rows left after search, the "with access" filter and collapsed parents. A match keeps its parents, so the path stays readable. */
export function visibleAccessRows(rows: readonly AccessRow[], query: string, onlyGranted: boolean, collapsed: ReadonlySet<string>): AccessRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle && !onlyGranted) return rows.filter((row) => !row.ancestors.some((name) => collapsed.has(name)));
  const keep = new Set<string>();
  for (const row of rows) {
    if (needle && !row.search.includes(needle)) continue;
    if (onlyGranted && !row.direct && !row.inherited) continue;
    keep.add(row.id);
    for (const name of row.ancestors) keep.add(name);
  }
  return rows.filter((row) => keep.has(row.id));
}

/** The grant changes that give `to` exactly the folder access of `from`. */
export function copyAccessChanges(from: readonly FolderGrant[], to: readonly FolderGrant[]): Array<{ folderName: string; permission: Permission }> {
  const wanted = new Map(from.map((grant) => [grant.folderName, grant.permission]));
  const current = new Map(to.map((grant) => [grant.folderName, grant.permission]));
  const changes: Array<{ folderName: string; permission: Permission }> = [];
  for (const [folderName, permission] of wanted) if (current.get(folderName) !== permission) changes.push({ folderName, permission });
  for (const folderName of current.keys()) if (!wanted.has(folderName)) changes.push({ folderName, permission: "" });
  return changes;
}

const GLYPHS = {
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  close: <path d="M18 6L6 18M6 6l12 12" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
} as const;
function Glyph({ name }: { name: keyof typeof GLYPHS }) {
  return <svg className="icon sm" viewBox="0 0 24 24" aria-hidden="true">{GLYPHS[name]}</svg>;
}

// ---- Background saving -------------------------------------------------------

export interface GrantChange {
  accountId: string;
  target: { kind: "folder"; folderName: string } | { kind: "profile"; profileId: string };
  permission: Permission;
}
const changeKey = (change: GrantChange) =>
  change.target.kind === "folder" ? `f|${change.accountId}|${change.target.folderName}` : `p|${change.accountId}|${change.target.profileId}`;

function savedPermission(team: Team | null, change: GrantChange): Permission {
  const member = team?.members.find((item) => item.accountId === change.accountId);
  if (!member) return "";
  const target = change.target;
  return target.kind === "folder"
    ? member.grants.find((grant) => grant.folderName === target.folderName)?.permission ?? ""
    : member.profileGrants?.find((grant) => grant.profileId === target.profileId)?.permission ?? "";
}

function withSavedChange(team: Team | null, change: GrantChange): Team | null {
  if (!team) return team;
  const target = change.target;
  return {
    ...team,
    members: team.members.map((member) => {
      if (member.accountId !== change.accountId) return member;
      if (target.kind === "folder") {
        const grants = member.grants.filter((grant) => grant.folderName !== target.folderName);
        if (change.permission) grants.push({ folderName: target.folderName, accountId: member.accountId, permission: change.permission });
        return { ...member, grants };
      }
      const profileGrants = (member.profileGrants ?? []).filter((grant) => grant.profileId !== target.profileId);
      if (change.permission) profileGrants.push({ profileId: target.profileId, accountId: member.accountId, permission: change.permission });
      return { ...member, profileGrants };
    }),
  };
}

const SAVE_WORKERS = 4;

/**
 * The save queue, free of React so it can be tested alone. `wanted` holds the
 * value the user asked for until the server confirms it. Quick repeated clicks
 * on one control collapse into the last value, and one control never has two
 * requests on their way at the same time.
 */
export class GrantQueue {
  readonly wanted = new Map<string, GrantChange>();
  private waiting: string[] = [];
  private active = new Set<string>();
  private failed = false;
  private idle: Array<() => void> = [];

  constructor(private io: {
    /** The permission the server is known to hold for this change's target. */
    saved: (change: GrantChange) => Permission;
    send: (change: GrantChange) => Promise<void>;
    onSaved: (change: GrantChange) => void;
    onError: (error: unknown) => void;
    /** `wanted` changed. */
    onChange: () => void;
    /** Read the server state again; called once the queue is empty after a failure. */
    resync: () => Promise<void>;
  }) {}

  apply(changes: readonly GrantChange[]) {
    for (const change of changes) {
      const key = changeKey(change);
      this.wanted.set(key, change);
      if (!this.active.has(key) && !this.waiting.includes(key)) this.waiting.push(key);
    }
    this.io.onChange();
    this.pump();
  }

  /** Resolves when nothing is waiting or on its way. */
  whenIdle(): Promise<void> {
    return new Promise((resolve) => { this.idle.push(resolve); this.settle(); });
  }

  private pump() {
    while (this.active.size < SAVE_WORKERS && this.waiting.length) {
      const key = this.waiting.shift()!;
      if (this.active.has(key)) continue;
      this.active.add(key);
      void this.save(key);
    }
    this.settle();
  }

  private async save(key: string) {
    const change = this.wanted.get(key);
    try {
      if (change && this.io.saved(change) !== change.permission) {
        await this.io.send(change);
        this.io.onSaved(change);
      }
      // A newer click on the same control arrived while this one was on its way.
      if (this.wanted.get(key) === change) this.wanted.delete(key);
      else this.waiting.push(key);
    } catch (error) {
      // A newer click on the same control still gets its own try.
      if (this.wanted.get(key) === change) this.wanted.delete(key);
      else this.waiting.push(key);
      this.failed = true;
      this.io.onError(error);
    } finally {
      this.active.delete(key);
      this.io.onChange();
      this.pump();
    }
  }

  private settle() {
    if (this.active.size || this.waiting.length || !this.idle.length && !this.failed) return;
    const waiting = this.idle.splice(0);
    const finish = () => waiting.forEach((resolve) => resolve());
    // After a failed save the server state is unknown: read it again.
    if (this.failed) { this.failed = false; void this.io.resync().then(finish, finish); } else finish();
  }
}

/**
 * Sends grant changes in the background. The team state changes only when the
 * server confirms; until then the wanted value is shown from an overlay, so a
 * reload from elsewhere cannot undo what the user just clicked.
 */
export function useAccessSaver(team: Team | null, setTeam: Dispatch<SetStateAction<Team | null>>, reload: () => Promise<void>, flash: (message: string) => void) {
  const { t } = useTranslation();
  const [wanted, setWanted] = useState<ReadonlyMap<string, GrantChange>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The queue outlives renders; it reads the newest team and callbacks through this ref.
  const live = useRef({ team, setTeam, reload, flash, t });
  live.current = { team, setTeam, reload, flash, t };
  const queue = useRef<GrantQueue | null>(null);
  queue.current ??= new GrantQueue({
    saved: (change) => savedPermission(live.current.team, change),
    send: async ({ accountId, target, permission }) => {
      if (target.kind === "folder") await cloudWorkspaceAction(permission ? "grant" : "remove-grant", { folderName: target.folderName, accountId, ...(permission ? { permission } : {}) });
      else await cloudWorkspaceAction(permission ? "profile-grant" : "remove-profile-grant", { profileId: target.profileId, accountId, ...(permission ? { permission } : {}) });
    },
    onSaved: (change) => {
      live.current.team = withSavedChange(live.current.team, change);
      live.current.setTeam((current) => withSavedChange(current, change));
    },
    onError: (cause) => {
      const message = live.current.t("Could not save access: {error}", { error: cause instanceof Error ? cause.message : String(cause) });
      // The dialog may be closed by now; the failure must still reach the user.
      if (mounted.current) setError(message); else live.current.flash(message);
    },
    onChange: () => { if (mounted.current) setWanted(new Map(queue.current!.wanted)); },
    resync: () => live.current.reload(),
  });

  return {
    /** Number of changes not yet confirmed by the server. */
    pending: wanted.size,
    /** A new object each time a wanted value changes: the dependency for anything computed from this saver. */
    wanted,
    error,
    clearError: () => setError(null),
    apply(changes: readonly GrantChange[]) {
      if (!changes.length) return;
      setError(null);
      queue.current!.apply(changes);
    },
    /** The permission to show: the wanted one while it saves, the saved one otherwise. */
    permission(change: Omit<GrantChange, "permission">): Permission {
      const probe = { ...change, permission: "" as Permission };
      return wanted.get(changeKey(probe))?.permission ?? savedPermission(team, probe);
    },
    /** A member's folder grants as they will be once every pending change is saved. */
    folderGrants(member: Member): FolderGrant[] {
      const grants = new Map<string, "view" | "edit">(member.grants.map((grant) => [grant.folderName, grant.permission]));
      for (const change of wanted.values()) {
        if (change.accountId !== member.accountId || change.target.kind !== "folder") continue;
        if (change.permission) grants.set(change.target.folderName, change.permission); else grants.delete(change.target.folderName);
      }
      return [...grants].map(([folderName, permission]) => ({ folderName, permission }));
    },
    whenIdle: () => queue.current!.whenIdle(),
  };
}

// ---- The list ----------------------------------------------------------------

function AccessList({ rows, tree, onChange, labels, toolbar, startCollapsed }: {
  rows: AccessRow[];
  /** Folders nest; people do not. */
  tree: boolean;
  onChange: (ids: string[], permission: Permission) => void;
  labels: { search: string; empty: string; selected: (count: number) => string; rowAccess: (name: string) => string; childGrants?: (count: number) => string };
  toolbar?: ReactNode;
  startCollapsed?: readonly string[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [onlyGranted, setOnlyGranted] = useState(false);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(startCollapsed ?? []));
  const filtering = !!query.trim() || onlyGranted;
  const visible = useMemo(() => visibleAccessRows(rows, query, onlyGranted, collapsed), [rows, query, onlyGranted, collapsed]);
  const visibleChecked = visible.filter((row) => checked.has(row.id));
  const selectAll = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = visibleChecked.length > 0 && visibleChecked.length < visible.length;
  });
  // Own grants hidden inside a collapsed parent, so access is never out of sight.
  const hiddenGrants = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) if (row.direct) for (const name of row.ancestors) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  }, [rows]);
  const name = (value: Permission) => value === "edit" ? t("Edit") : value === "view" ? t("View") : t("None");
  const toggle = (id: string, on: boolean) => setChecked((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  const granted = rows.filter((row) => row.direct || row.inherited).length;

  return <div className="access-list">
    <div className="access-tools">
      <input ref={selectAll} type="checkbox" aria-label={t("Select all shown")} checked={visible.length > 0 && visibleChecked.length === visible.length}
        onChange={(event) => setChecked(event.target.checked ? new Set(visible.map((row) => row.id)) : new Set())} />
      <label className="access-search">
        <Glyph name="search" />
        <input className="input" type="search" placeholder={labels.search} aria-label={labels.search} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <label className="access-filter"><input type="checkbox" checked={onlyGranted} onChange={(event) => setOnlyGranted(event.target.checked)} /><span>{t("With access")} · {granted}</span></label>
      {toolbar}
    </div>
    {checked.size > 0 && <div className="access-bulk" role="status">
      <strong>{labels.selected(checked.size)}</strong>
      <span className="muted">{t("Set access:")}</span>
      {(["", "view", "edit"] as const).map((value) => (
        <button key={value || "none"} type="button" className="btn sm" onClick={() => { onChange([...checked], value); setChecked(new Set()); }}>{value ? name(value) : t("No access")}</button>
      ))}
      <button type="button" className="btn sm ghost" onClick={() => setChecked(new Set())}>{t("Clear selection")}</button>
    </div>}
    <div className="access-rows" role="list">
      {visible.map((row) => {
        const open = !collapsed.has(row.id) || filtering;
        const inside = !open && tree ? hiddenGrants.get(row.id) ?? 0 : 0;
        return <div className={`access-row${checked.has(row.id) ? " checked" : ""}${row.direct || row.inherited ? " granted" : ""}`} role="listitem" key={row.id} style={tree ? { paddingLeft: 12 + row.depth * 20 } : undefined}>
          <input type="checkbox" aria-label={t("Select {name}", { name: row.label })} checked={checked.has(row.id)} onChange={(event) => toggle(row.id, event.target.checked)} />
          {tree && (row.hasChildren
            ? <button type="button" className="access-twist" aria-expanded={open} disabled={filtering} aria-label={open ? t("Collapse {name}", { name: row.label }) : t("Expand {name}", { name: row.label })}
                onClick={() => setCollapsed((current) => { const next = new Set(current); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); return next; })}>
                <Glyph name={open ? "chevronDown" : "chevronRight"} />
              </button>
            : <span className="access-twist" aria-hidden="true" />)}
          <span className="access-name" title={row.id}>{row.label}</span>
          {inside > 0 && labels.childGrants && <span className="access-note">{labels.childGrants(inside)}</span>}
          {row.inherited && <span className={`access-note inherited ${row.inherited}`}>{row.inheritedFrom ? t("{permission} from {folder}", { permission: name(row.inherited), folder: row.inheritedFrom }) : t("{permission} from its folder", { permission: name(row.inherited) })}</span>}
          <span className="access-seg" role="radiogroup" aria-label={labels.rowAccess(row.label)}>
            {(["", "view", "edit"] as const).map((value) => (
              <button key={value || "none"} type="button" role="radio" aria-checked={row.direct === value} className={`${row.direct === value ? "active" : ""}${value && row.direct === value ? ` ${value}` : ""}`}
                onClick={() => { if (row.direct !== value) onChange([row.id], value); }}>
                {value ? name(value) : row.inherited ? t("Inherited") : t("None")}
              </button>
            ))}
          </span>
        </div>;
      })}
      {!visible.length && <p className="access-empty">{labels.empty}</p>}
    </div>
  </div>;
}

function SaveState({ pending, error, onDismiss }: { pending: number; error: string | null; onDismiss: () => void }) {
  const { t } = useTranslation();
  if (error) return <span className="access-state err" role="alert">{error} <button type="button" className="linkbtn" onClick={onDismiss}>{t("Dismiss")}</button></span>;
  if (pending) return <span className="access-state" role="status">{t("Saving {count}…", { count: pending })}</span>;
  return <span className="access-state ok" role="status"><Glyph name="check" />{t("All changes saved")}</span>;
}

// ---- Settings → Team ---------------------------------------------------------

const ROLE_ORDER = { owner: 0, admin: 1, member: 2 } as const;
/** Above this many folders the tree opens with only the parents that hold access expanded. */
const OPEN_TREE_MAX = 40;

export function TeamSettings({ team, setTeam, reload, loading, loadError, viewer, flash }: {
  team: Team | null;
  setTeam: Dispatch<SetStateAction<Team | null>>;
  reload: () => Promise<void>;
  loading: boolean;
  loadError: string | null;
  viewer: { accountId?: string; role: "owner" | "admin" | "member"; workspaceName: string };
  flash: (message: string) => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const saver = useAccessSaver(team, setTeam, reload, flash);
  const canManage = viewer.role !== "member";
  const [selected, setSelected] = useState<string | null>(null);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "member">("member");
  const [inviteGrants, setInviteGrants] = useState<ReadonlyMap<string, "view" | "edit">>(new Map());
  // Counts sent invitations: the folder picker starts fresh (ticks, search) for the next person.
  const [inviteRound, setInviteRound] = useState(0);

  const members = useMemo(() => [...(team?.members ?? [])].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.email.localeCompare(b.email)), [team]);
  const invitations = (team?.invitations ?? []).filter((invite) => !invite.acceptedAt && !invite.revokedAt) as Invitation[];
  const firstMember = members.find((member) => member.role === "member")?.accountId;
  // Open on the first person whose access can be edited; with nobody to edit, on the invitation form.
  const current = selected === "invite" ? "invite" : members.some((member) => member.accountId === selected) ? selected : canManage ? firstMember ?? "invite" : null;
  const member = members.find((item) => item.accountId === current) ?? null;
  const needle = peopleQuery.trim().toLowerCase();
  const shownMembers = needle ? members.filter((item) => item.email.toLowerCase().includes(needle)) : members;

  const run = async (action: string, input: Record<string, unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    setActionError(null);
    try {
      await saver.whenIdle();
      await cloudWorkspaceAction(action, input);
      await reload();
      if (done) flash(done);
      return true;
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (target: Member) => {
    const yes = await confirm({
      title: t("Remove {email}?", { email: target.email }),
      message: t("They lose access to every folder and profile in this workspace, and their open browser sessions end."),
      confirmLabel: t("Remove"), danger: true,
    });
    if (yes && await run("remove-member", { accountId: target.accountId }, t("Removed {email}", { email: target.email }))) setSelected(null);
  };

  const copyAccess = async (target: Member, sourceId: string) => {
    const source = members.find((item) => item.accountId === sourceId);
    if (!source) return;
    const changes = copyAccessChanges(saver.folderGrants(source), saver.folderGrants(target));
    if (!changes.length) { flash(t("{email} already has the same folder access.", { email: target.email })); return; }
    const yes = await confirm({
      title: t("Copy folder access?"),
      message: t("{target} gets exactly the folder access of {source}. {set} folders are granted or changed, {removed} are removed.", {
        target: target.email, source: source.email,
        set: changes.filter((change) => change.permission).length, removed: changes.filter((change) => !change.permission).length,
      }),
      confirmLabel: t("Copy access"),
    });
    if (yes) saver.apply(changes.map((change) => ({ accountId: target.accountId, target: { kind: "folder" as const, folderName: change.folderName }, permission: change.permission })));
  };

  const sendInvite = async () => {
    const email = inviteEmail.trim();
    const grants = inviteRole === "member" ? [...inviteGrants].map(([folderName, permission]) => ({ folderName, permission })) : [];
    setBusy(true);
    setActionError(null);
    try {
      const result = await cloudWorkspaceAction("invite", { email, role: inviteRole, ...(grants.length ? { grants } : {}) });
      await reload();
      flash(result?.grantsSkipped
        ? t("Invitation sent to {email}. Folder access could not be attached; grant it after they join.", { email })
        : t("Invitation sent to {email}", { email }));
      setInviteEmail("");
      setInviteGrants(new Map());
      setInviteRound((round) => round + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const summary = (item: Member) => {
    if (item.role !== "member") return item.role === "owner" ? t("Owner") : t("Admin");
    const folders = saver.folderGrants(item).length, profiles = item.profileGrants?.length ?? 0;
    if (!folders && !profiles) return t("No access");
    return [folders ? t("{count} folders", { count: folders }) : "", profiles ? t("{count} profiles", { count: profiles }) : ""].filter(Boolean).join(" · ");
  };
  const canEditRole = (item: Member) => viewer.role === "owner" && item.role !== "owner" && item.accountId !== viewer.accountId;
  const canRemove = (item: Member) => item.role !== "owner" && item.accountId !== viewer.accountId && (viewer.role === "owner" || (viewer.role === "admin" && item.role === "member"));
  const canReset = (item: Member) => item.role !== "owner" && (viewer.role === "owner" || (viewer.role === "admin" && item.role === "member"));

  const memberRows = useMemo(() => member && team ? folderAccessRows(team.folders, saver.folderGrants(member)) : [], [member, team, saver.wanted]);
  const inviteRows = useMemo(() => team ? folderAccessRows(team.folders, [...inviteGrants].map(([folderName, permission]) => ({ folderName, permission }))) : [], [team, inviteGrants]);
  const startCollapsed = (rows: AccessRow[]) => {
    if (rows.length <= OPEN_TREE_MAX) return [];
    const holdsAccess = new Set(rows.filter((row) => row.direct).flatMap((row) => row.ancestors));
    return rows.filter((row) => row.hasChildren && !holdsAccess.has(row.id)).map((row) => row.id);
  };
  const folderLabels = {
    search: t("Search folders…"),
    empty: t("No folders match."),
    selected: (count: number) => t("{count} folders selected", { count }),
    rowAccess: (name: string) => t("Access to {name}", { name }),
    childGrants: (count: number) => t("{count} inside", { count }),
  };

  return <section className="settings-card team-access">
    <header>
      <h2>{viewer.workspaceName}</h2>
      <span className="team-role">{t("Your role: {role}", { role: t(viewer.role) })}</span>
      {canManage && <button type="button" className={`btn sm${current === "invite" ? " primary" : ""}`} onClick={() => { setSelected("invite"); setActionError(null); }}><Glyph name="plus" />{t("Invite people")}</button>}
    </header>
    {loading && !team && <p className="hint team-loading" role="status">{t("Loading team…")}</p>}
    {loadError && !team && <p className="modal-err" role="alert">{t(loadError)}</p>}
    {team && <div className={`team-panes${canManage ? "" : " single"}`}>
      <div className="team-people">
        {members.length > 8 && <label className="access-search">
          <Glyph name="search" />
          <input className="input" type="search" placeholder={t("Search people…")} aria-label={t("Search people…")} value={peopleQuery} onChange={(event) => setPeopleQuery(event.target.value)} />
        </label>}
        <h3 className="team-subhead">{t("Members")} · {members.length}</h3>
        <div className="team-list" role="list">
          {shownMembers.map((item) => (
            <button type="button" role="listitem" key={item.accountId} className={`team-person${item.accountId === current ? " active" : ""}`} disabled={!canManage} aria-current={item.accountId === current}
              onClick={() => { setSelected(item.accountId); setActionError(null); }}>
              <span className="team-email">{item.email}{item.accountId === viewer.accountId ? ` (${t("you")})` : ""}</span>
              <span className={`team-summary ${item.role}`}>{summary(item)}</span>
            </button>
          ))}
          {!shownMembers.length && <p className="access-empty">{t("No people match.")}</p>}
        </div>
        {canManage && invitations.length > 0 && <>
          <h3 className="team-subhead">{t("Invitations")} · {invitations.length}</h3>
          <div className="team-list">
            {invitations.map((invite) => {
              const statusCode = invite.expiresAt <= Date.now() ? "expired" : "pending";
              const status = t(statusCode === "expired" ? "Expired" : "Pending");
              return <div className="team-invite" key={invite.id}>
                <span className="team-email">{invite.email}</span>
                <span className="team-summary">
                  <span className={`team-tag ${statusCode}`}>{status}</span>
                  {invite.role === "admin" ? ` ${t("Admin")}` : invite.grants?.length ? ` ${t("{count} folders", { count: invite.grants.length })}` : ""}
                </span>
                {(viewer.role === "owner" || invite.role === "member") && <span className="team-invite-actions">
                  <button className="btn xs" type="button" aria-label={t("Resend invitation to {email}", { email: invite.email })} disabled={busy} onClick={() => void run("resend", { id: invite.id }, t("Invitation resent"))}>{t("Resend")}</button>
                  <button className="btn xs danger" type="button" aria-label={t("Revoke invitation for {email}", { email: invite.email })} disabled={busy} onClick={() => void run("revoke", { id: invite.id }, t("Invitation revoked"))}>{t("Revoke")}</button>
                </span>}
              </div>;
            })}
          </div>
        </>}
      </div>

      {canManage && current === "invite" && <form className="team-detail" onSubmit={(event) => { event.preventDefault(); void sendInvite(); }}>
        <div className="team-detail-head">
          <div className="team-who"><strong>{t("Invite people")}</strong><span>{t("The invitation goes to that exact verified email.")}</span></div>
        </div>
        <div className="team-invite-form">
          <input className="input" type="email" required aria-label={t("Invite email")} placeholder={t("Staff email address")} value={inviteEmail} disabled={busy} onChange={(event) => setInviteEmail(event.target.value)} />
          {viewer.role === "owner" && <select className="select" aria-label={t("Invitation role")} value={inviteRole} disabled={busy} onChange={(event) => setInviteRole(event.target.value as "admin" | "member")}><option value="member">{t("Member")}</option><option value="admin">{t("Admin")}</option></select>}
          <button className="btn primary" type="submit" disabled={busy || !inviteEmail.trim()}>{t("Send invite")}</button>
        </div>
        {actionError && <p className="modal-err" role="alert">{t(actionError)}</p>}
        {inviteRole === "admin"
          ? <p className="team-all-access">{t("Owners and admins have access to all folders and profiles.")}</p>
          : <>
            <p className="hint">{inviteGrants.size ? t("They get access to {count} folders when they accept.", { count: inviteGrants.size }) : t("Choose the folders they get when they accept. With none, they see no folders until you grant access.")}</p>
            <AccessList key={`invite:${inviteRound}`} rows={inviteRows} tree labels={folderLabels} startCollapsed={startCollapsed(inviteRows)}
              onChange={(ids, permission) => setInviteGrants((grants) => { const next = new Map(grants); for (const id of ids) { if (permission) next.set(id, permission); else next.delete(id); } return next; })} />
          </>}
      </form>}

      {canManage && member && <div className="team-detail">
        <div className="team-detail-head">
          <div className="team-who"><strong>{member.email}</strong><span>{summary(member)}</span></div>
          {canEditRole(member)
            ? <select className="select" aria-label={t("Role for {email}", { email: member.email })} value={member.role} disabled={busy} onChange={(event) => void run("role", { accountId: member.accountId, role: event.target.value })}>
                <option value="member">{t("Member")}</option><option value="admin">{t("Admin")}</option>
              </select>
            : null}
          {canReset(member) && <button className="btn sm" type="button" aria-label={t("Send password reset to {email}", { email: member.email })} disabled={busy} onClick={() => void run("reset-password", { accountId: member.accountId }, t("Password reset email sent to {email}", { email: member.email }))}>{t("Reset password")}</button>}
          {canRemove(member) && <button className="btn sm danger" type="button" aria-label={t("Remove {email}", { email: member.email })} disabled={busy} onClick={() => void removeMember(member)}>{t("Remove")}</button>}
        </div>
        {actionError && <p className="modal-err" role="alert">{t(actionError)}</p>}
        {member.role !== "member"
          ? <p className="team-all-access">{t("Owners and admins have access to all folders and profiles.")}</p>
          : <>
            <AccessList key={member.accountId} rows={memberRows} tree labels={folderLabels} startCollapsed={startCollapsed(memberRows)}
              onChange={(ids, permission) => saver.apply(ids.map((folderName) => ({ accountId: member.accountId, target: { kind: "folder" as const, folderName }, permission })))}
              toolbar={members.some((item) => item.role === "member" && item.accountId !== member.accountId) && (
                <select className="select access-copy" aria-label={t("Copy access from another member")} value="" onChange={(event) => { if (event.target.value) void copyAccess(member, event.target.value); }}>
                  <option value="">{t("Copy access from…")}</option>
                  {members.filter((item) => item.role === "member" && item.accountId !== member.accountId).map((item) => <option key={item.accountId} value={item.accountId}>{item.email} · {summary(item)}</option>)}
                </select>
              )} />
            <div className="team-detail-foot">
              <span className="team-foot-note">{t("Folder access includes all subfolders. The strongest grant applies.")}</span>
              <SaveState pending={saver.pending} error={saver.error} onDismiss={saver.clearError} />
            </div>
          </>}
      </div>}
    </div>}
  </section>;
}

// ---- "Manage access" for one folder or profile ---------------------------------

export function AccessDialog({ target, team, setTeam, reload, flash, onClose }: {
  target: { kind: "folder" | "profile"; id: string; name: string; folder: string };
  team: Team | null;
  setTeam: Dispatch<SetStateAction<Team | null>>;
  reload: () => Promise<void>;
  flash: (message: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const saver = useAccessSaver(team, setTeam, reload, flash);
  const profile = target.kind === "profile";
  const people = (team?.members ?? []).filter((member) => member.role === "member");
  // People with access come first. The order is fixed when the team arrives, so a row does not jump away under the pointer.
  const order = useRef<string[] | null>(null);
  const rows: AccessRow[] = useMemo(() => {
    if (!team) return [];
    const folderRows = new Map<string, AccessRow[]>();
    const list = people.map((member) => {
      const grants = saver.folderGrants(member);
      const tree = folderAccessRows(team.folders, grants);
      folderRows.set(member.accountId, tree);
      const folderRow = tree.find((row) => row.id === target.folder);
      // A profile inherits from its folder and that folder's parents; a folder only from its parents.
      const inherited: Permission = !folderRow ? "" : profile ? (folderRow.direct === "edit" || folderRow.inherited === "edit" ? "edit" : folderRow.direct || folderRow.inherited) : folderRow.inherited;
      const inheritedFrom = !folderRow ? undefined : profile && folderRow.direct === inherited ? folderRow.label : folderRow.inheritedFrom;
      const direct = profile
        ? saver.permission({ accountId: member.accountId, target: { kind: "profile", profileId: target.id } })
        : grants.find((grant) => grant.folderName === target.id)?.permission ?? "";
      return { id: member.accountId, label: member.email, depth: 0, ancestors: [], hasChildren: false, direct, inherited, inheritedFrom, search: member.email.toLowerCase() } satisfies AccessRow;
    });
    if (!order.current && list.length) {
      order.current = [...list].sort((a, b) => Number(!(a.direct || a.inherited)) - Number(!(b.direct || b.inherited)) || a.label.localeCompare(b.label)).map((row) => row.id);
    }
    const rank = new Map((order.current ?? []).map((id, index) => [id, index]));
    return [...list].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.label.localeCompare(b.label));
  }, [team, saver.wanted, target.id, target.folder, profile]);

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="modal access-dialog" role="dialog" aria-modal="true" aria-labelledby="manage-access-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-head" id="manage-access-title">
        <span>{t("Manage access")} · {target.name}</span>
        <button type="button" className="modal-close" aria-label={t("Close")} onClick={onClose}><Glyph name="close" /></button>
      </div>
      <div className="modal-body">
        <p className="hint">{profile ? t("Profile access shares only this profile and follows it when moved.") : t("Folder access includes all subfolders. The strongest grant applies.")} {t("Owners and admins have access to all folders and profiles.")}</p>
        {!team && <p className="hint" role="status">{t("Loading team…")}</p>}
        {team && (people.length
          ? <AccessList rows={rows} tree={false} onChange={(ids, permission) => saver.apply(ids.map((accountId) => ({
              accountId, permission,
              target: profile ? { kind: "profile" as const, profileId: target.id } : { kind: "folder" as const, folderName: target.id },
            })))}
              labels={{
                search: t("Search people…"), empty: t("No people match."),
                selected: (count) => t("{count} people selected", { count }),
                rowAccess: (name) => t("Access for {name}", { name }),
              }} />
          : <p>{t("Invite members in Settings → Team to share access.")}</p>)}
      </div>
      <div className="modal-foot">
        {team && people.length > 0 && <SaveState pending={saver.pending} error={saver.error} onDismiss={saver.clearError} />}
        <button className="btn" type="button" onClick={onClose}>{t("Close")}</button>
      </div>
    </div>
  </div>;
}
