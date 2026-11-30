import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? value : undefined;
}
function threadView(value) {
    const view = object(object(value)?.view);
    return typeof view?.path === "string" && view.path.startsWith("/") && view.path !== "/root"
        ? view : undefined;
}
/** Reconstruct the latest full snapshot and subsequent deltas on the current branch. */
export function listSubagents(root) {
    try {
        const entries = root.getBranch();
        const deltas = [];
        let base;
        for (let i = entries.length - 1; i >= 0; i--) {
            const entry = entries[i];
            if (entry?.type !== "custom")
                continue;
            if (entry.customType === "pi-subagent:registry-delta:v1") {
                const delta = object(entry.data);
                if (!delta)
                    return [];
                deltas.push(delta);
            }
            else if (entry.customType === "pi-subagent:registry:v1") {
                base = object(entry.data);
                break;
            }
        }
        const rootId = root.getSessionId();
        if (!base || base.version !== 1 || base.rootSessionId !== rootId || !Array.isArray(base.threads))
            return [];
        const views = new Map();
        for (const thread of base.threads) {
            const view = threadView(thread);
            if (!view || views.has(view.path))
                return [];
            views.set(view.path, { ...view });
        }
        for (const delta of deltas.reverse()) {
            if (delta.version !== 1 || delta.rootSessionId !== rootId || !Array.isArray(delta.changes))
                return [];
            for (const raw of delta.changes) {
                const change = object(raw);
                if (!change)
                    return [];
                if ("thread" in change) {
                    const view = threadView(change.thread);
                    if (!view)
                        return [];
                    views.set(view.path, { ...view });
                }
                else {
                    if (typeof change.path !== "string" || !views.has(change.path))
                        return [];
                    const patch = object(change.view);
                    if (!patch || (change.cleared !== undefined && !Array.isArray(change.cleared)))
                        return [];
                    const view = { ...views.get(change.path), ...patch };
                    if (Array.isArray(change.cleared))
                        for (const key of change.cleared) {
                            if (typeof key !== "string")
                                return [];
                            delete view[key];
                        }
                    if (view.path !== change.path)
                        return [];
                    views.set(change.path, view);
                }
            }
        }
        const agents = [];
        for (const view of views.values()) {
            if (view.sessionFile !== undefined && typeof view.sessionFile !== "string")
                return [];
            if (view.sessionLeafId !== undefined && view.sessionLeafId !== null && typeof view.sessionLeafId !== "string")
                return [];
            agents.push({
                path: view.path,
                ...(typeof view.state === "string" ? { state: view.state } : {}),
                ...(typeof view.sessionFile === "string" ? { sessionFile: view.sessionFile } : {}),
                ...(view.sessionLeafId !== undefined ? { sessionLeafId: view.sessionLeafId } : {}),
            });
        }
        return agents;
    }
    catch {
        return [];
    }
}
/** Read the registered checkpoint without opening or mutating a child session. */
export function readSubagentBranch(root, agent) {
    if (!agent.sessionFile || agent.sessionLeafId === null)
        return [];
    try {
        const file = realpathSync(agent.sessionFile);
        const directory = realpathSync(root.getSessionDir());
        const rootId = root.getSessionId();
        let legacy = false;
        if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(rootId)) {
            try {
                const legacyDir = realpathSync(path.join(getAgentDir(), "subagents", rootId));
                const relative = path.relative(legacyDir, file);
                legacy = !!relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
            }
            catch { /* no legacy directory */ }
        }
        if (!file.endsWith(".jsonl") || (path.dirname(file) !== directory && !legacy))
            return [];
        if (!statSync(file).isFile())
            return [];
        const entries = [];
        const byId = new Map();
        for (const line of readFileSync(file, "utf8").split("\n")) {
            if (!line.trim())
                continue;
            let entry;
            try {
                entry = object(JSON.parse(line));
            }
            catch {
                continue;
            }
            if (!entry || entry.type === "session")
                continue;
            if (typeof entry.id !== "string" || typeof entry.type !== "string" ||
                (entry.parentId !== null && typeof entry.parentId !== "string") || byId.has(entry.id))
                return [];
            const typed = entry;
            entries.push(typed);
            byId.set(entry.id, typed);
        }
        const leaf = agent.sessionLeafId ?? entries.at(-1)?.id;
        if (!leaf)
            return [];
        const branch = [];
        const seen = new Set();
        let id = leaf;
        while (id !== null) {
            if (seen.has(id))
                return [];
            seen.add(id);
            const entry = byId.get(id);
            if (!entry)
                return [];
            branch.push(entry);
            id = entry.parentId;
        }
        branch.reverse();
        const ownerIndex = branch.findIndex((entry) => entry.type === "custom" && entry.customType === "pi-subagent:thread:v1");
        const owner = branch[ownerIndex];
        const data = owner?.type === "custom" ? object(owner.data) : undefined;
        if (data?.rootId !== rootId || data?.threadPath !== agent.path)
            return [];
        // Inherited messages can follow ownership, but gauge samples are not among
        // the custom context entries copied into a child by subagent-manager.
        return branch.slice(ownerIndex + 1);
    }
    catch {
        return [];
    }
}
