import type { SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
/** Persisted by pi-subagent-manager on the root session branch. */
export interface Subagent {
    path: string;
    state?: string;
    sessionFile?: string;
    sessionLeafId?: string | null;
}
type RegistryRoot = Pick<SessionManager, "getBranch" | "getSessionId">;
type SessionRoot = Pick<SessionManager, "getSessionId" | "getSessionDir">;
/** Reconstruct the latest full snapshot and subsequent deltas on the current branch. */
export declare function listSubagents(root: RegistryRoot): Subagent[];
/** Read the registered checkpoint without opening or mutating a child session. */
export declare function readSubagentBranch(root: SessionRoot, agent: Subagent): SessionEntry[];
export {};
