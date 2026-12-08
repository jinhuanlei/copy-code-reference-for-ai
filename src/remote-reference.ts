export type RemoteHost = "github" | "gitlab" | "bitbucket";

export interface ParsedRemote {
  host: RemoteHost;
  owner: string;
  repo: string;
}

const HOST_MAP: Record<string, RemoteHost> = {
  "github.com": "github",
  "gitlab.com": "gitlab",
  "bitbucket.org": "bitbucket",
  "ssh.bitbucket.org": "bitbucket",
};

export function parseRemoteUrl(url: string): ParsedRemote | null {
  let host: string;
  let repoPath: string;

  // scp form only: ssh:// goes through URL, which keeps the port out of the path
  const scpMatch = url.match(/^git@([^:/]+):(.+)$/);
  if (scpMatch) {
    [, host, repoPath] = scpMatch;
  } else {
    try {
      ({ hostname: host, pathname: repoPath } = new URL(url));
    } catch {
      return null;
    }
  }

  const remoteHost = HOST_MAP[host];
  if (!remoteHost) {
    return null;
  }

  const segments = repoPath
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .split("/")
    .filter(Boolean);
  const repo = segments.pop();
  if (!repo || segments.length === 0) {
    return null;
  }

  // everything before the repo, so GitLab subgroups survive
  return { host: remoteHost, owner: segments.join("/"), repo };
}

export function redactCredentials(url: string): string {
  return url.replace(/\/\/[^/]*@/, "//");
}

export function permalinkWarning(state: {
  fileChanged: boolean;
  useCommit: boolean;
  commitPushed: boolean | undefined;
  branch: string | undefined;
  hasUpstream: boolean;
  ahead: number | undefined;
}): string | undefined {
  const warnings: string[] = [];
  if (state.fileChanged) {
    warnings.push("File has uncommitted changes: line numbers may not match.");
  }
  // a commit link only needs the commit on a remote; a branch link needs the branch
  if (state.useCommit || !state.branch) {
    if (state.commitPushed === false) {
      warnings.push("Commit is not pushed: the link may 404.");
    }
  } else if (!state.hasUpstream || (state.ahead ?? 0) > 0) {
    warnings.push("Branch has unpushed work: the link may 404.");
  }
  return warnings.length ? warnings.join(" ") : undefined;
}

// encodeURI keeps "#" and "?", which would cut the path short
function encodePath(value: string): string {
  return encodeURI(value).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

export function buildRemoteUrl(
  remote: ParsedRemote,
  filePath: string,
  startLine: number | undefined,
  endLine: number | undefined,
  ref: string,
): string {
  const { host, owner, repo } = remote;
  const hasLines = startLine !== undefined && endLine !== undefined;
  const isSingleLine = hasLines && startLine === endLine;
  const target = `${encodePath(ref)}/${encodePath(filePath)}`;

  switch (host) {
    case "github": {
      const anchor = !hasLines
        ? ""
        : isSingleLine
          ? `#L${startLine}`
          : `#L${startLine}-L${endLine}`;
      return `https://github.com/${owner}/${repo}/blob/${target}${anchor}`;
    }
    case "gitlab": {
      const anchor = !hasLines
        ? ""
        : isSingleLine
          ? `#L${startLine}`
          : `#L${startLine}-${endLine}`;
      return `https://gitlab.com/${owner}/${repo}/-/blob/${target}${anchor}`;
    }
    case "bitbucket": {
      const anchor = !hasLines
        ? ""
        : isSingleLine
          ? `#lines-${startLine}`
          : `#lines-${startLine}:${endLine}`;
      return `https://bitbucket.org/${owner}/${repo}/src/${target}${anchor}`;
    }
  }
}
