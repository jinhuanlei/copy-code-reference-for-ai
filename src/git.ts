import * as vscode from "vscode";

// Minimal subset of the VS Code Git extension public API
interface GitExtension {
  getAPI(version: 1): GitAPI;
}

interface GitAPI {
  readonly state: "uninitialized" | "initialized";
  getRepository(uri: vscode.Uri): GitRepository | null;
}

interface GitRepository {
  readonly rootUri: vscode.Uri;
  readonly state: RepositoryState;
  getBranches(query: {
    remote: true;
    contains: string;
  }): Promise<{ readonly type: number }[]>;
}

interface RepositoryState {
  readonly HEAD: Branch | undefined;
  readonly remotes: Remote[];
  readonly workingTreeChanges: Change[];
  readonly indexChanges: Change[];
  readonly mergeChanges: Change[];
  readonly untrackedChanges?: Change[];
}

interface Change {
  readonly uri: vscode.Uri;
}

interface Branch {
  readonly name: string | undefined;
  readonly commit: string | undefined;
  readonly upstream?: { readonly name: string };
  readonly ahead?: number;
}

interface Remote {
  readonly name: string;
  readonly fetchUrl: string | undefined;
  readonly pushUrl: string | undefined;
}

export interface RepoInfo {
  rootUri: vscode.Uri;
  remoteUrl: string;
  branch: string | undefined;
  commit: string | undefined;
  hasUpstream: boolean;
  ahead: number | undefined;
  fileChanged: boolean;
  commitPushed: boolean | undefined;
}

export type RepoLookupResult =
  | { kind: "ok"; info: RepoInfo }
  | {
      kind: "error";
      reason: "no-extension" | "loading" | "no-repo" | "no-remote";
    };

export async function getRepoInfo(uri: vscode.Uri): Promise<RepoLookupResult> {
  const gitExt = vscode.extensions.getExtension<GitExtension>("vscode.git");
  if (!gitExt) {
    return { kind: "error", reason: "no-extension" };
  }

  let api: GitAPI;
  try {
    api = (await gitExt.activate()).getAPI(1);
  } catch (err) {
    // getAPI throws when "git.enabled" is false
    console.error(err);
    return { kind: "error", reason: "no-extension" };
  }

  const repo = api.getRepository(uri);
  if (!repo) {
    const reason = api.state === "initialized" ? "no-repo" : "loading";
    return { kind: "error", reason };
  }

  const remote = repo.state.remotes[0];
  const remoteUrl = remote?.fetchUrl ?? remote?.pushUrl;
  if (!remoteUrl) {
    return { kind: "error", reason: "no-remote" };
  }

  const { HEAD, workingTreeChanges, indexChanges, mergeChanges } = repo.state;
  const changes = [
    ...workingTreeChanges,
    ...indexChanges,
    ...mergeChanges,
    ...(repo.state.untrackedChanges ?? []),
  ];

  let commitPushed: boolean | undefined;
  if (HEAD?.commit) {
    try {
      const query = { remote: true as const, contains: HEAD.commit };
      // "remote: true" also returns local branches; 1 is RefType.RemoteHead
      const refs = await repo.getBranches(query);
      commitPushed = refs.some((ref) => ref.type === 1);
    } catch (err) {
      // unknown push state only costs the warning, not the link
      console.error(err);
    }
  }

  return {
    kind: "ok",
    info: {
      rootUri: repo.rootUri,
      remoteUrl,
      branch: HEAD?.name,
      commit: HEAD?.commit,
      hasUpstream: !!HEAD?.upstream,
      ahead: HEAD?.ahead,
      fileChanged: changes.some((c) => c.uri.fsPath === uri.fsPath),
      commitPushed,
    },
  };
}
