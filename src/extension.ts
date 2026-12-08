import * as path from "path";
import * as vscode from "vscode";
import {
  buildReference,
  normalizeLineRange,
  FormatterConfig,
} from "./reference";
import { getRepoInfo } from "./git";
import {
  parseRemoteUrl,
  buildRemoteUrl,
  permalinkWarning,
  redactCredentials,
} from "./remote-reference";
import { resolveFormatConfig } from "./formats";

const CONFIG_NS = "copyCodeRefForAi";
const DEFAULT_FORMAT = "claude-code";

type Mode = "relative" | "absolute";

interface ResolvedSelection {
  path: string;
  startLine: number;
  endLine: number;
  fellBack: boolean;
}

type RemoteUrlResult =
  | { kind: "ok"; url: string; warning?: string }
  | { kind: "error"; message: string };

let warnedIgnoredSettings = false;

export function activate(context: vscode.ExtensionContext) {
  const register = (name: string, run: () => Promise<void>) =>
    vscode.commands.registerCommand(`${CONFIG_NS}.${name}`, async () => {
      try {
        await run();
      } catch (err) {
        console.error(err);
        const reason = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Copy Code Reference failed: ${reason}`);
      }
    });

  context.subscriptions.push(
    register("copyRelativeReference", () => copyReference("relative")),
    register("copyAbsoluteReference", () => copyReference("absolute")),
    register("copyRemoteReference", copyRemoteReference),
    register("copyAs", copyAs),
  );
}

export function deactivate() {}

function resolveSelection(mode: Mode): ResolvedSelection | string {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return "Copy Code Reference: no active editor.";
  }

  const doc = editor.document;
  if (doc.isUntitled) {
    return "Copy Code Reference: save the file first.";
  }
  if (doc.uri.scheme !== "file") {
    return `Copy Code Reference: unsupported URI scheme "${doc.uri.scheme}".`;
  }

  const selection = editor.selection;
  const { startLine, endLine } = normalizeLineRange(
    selection.start.line,
    selection.end.line,
    selection.start.character,
    selection.end.character,
  );

  const fsPath = doc.uri.fsPath;
  // AI agents universally expect POSIX-style paths. Normalize Windows backslashes
  // in the absolute branch; relative paths from asRelativePath are already forward-slashed.
  const absolutePath = fsPath.replace(/\\/g, "/");
  // Multi-root: include the folder name, otherwise src/app.ts is ambiguous
  // across roots. Single-root output is unchanged.
  const asRel = vscode.workspace.asRelativePath(
    doc.uri,
    (vscode.workspace.workspaceFolders?.length ?? 0) > 1,
  );
  const hasRelative = asRel !== fsPath;

  let path: string;
  let fellBack = false;
  if (mode === "absolute") {
    path = absolutePath;
  } else if (hasRelative) {
    path = asRel;
  } else {
    path = absolutePath;
    fellBack = true;
  }

  return { path, startLine, endLine, fellBack };
}

function getFormat(): { formatSetting: string; config: FormatterConfig } {
  const cfg = vscode.workspace.getConfiguration(CONFIG_NS);
  const formatSetting = cfg.get<string>("format", DEFAULT_FORMAT);
  warnIfCustomSettingsIgnored(cfg);
  return {
    formatSetting,
    config: resolveFormatConfig(formatSetting, {
      prefix: cfg.get<string>("prefix", "@"),
      pathLineSeparator: cfg.get<string>("pathLineSeparator", ":"),
      lineRangeSeparator: cfg.get<string>("lineRangeSeparator", "-"),
    }),
  };
}

function warnIfCustomSettingsIgnored(cfg: vscode.WorkspaceConfiguration): void {
  const isSet = (key: string) => {
    const i = cfg.inspect(key);
    return (
      (i?.globalValue ?? i?.workspaceValue ?? i?.workspaceFolderValue) !==
      undefined
    );
  };
  // an explicit "format" is a deliberate choice, so only warn without one
  const ignored = ["prefix", "pathLineSeparator", "lineRangeSeparator"];
  if (warnedIgnoredSettings || isSet("format") || !ignored.some(isSet)) {
    return;
  }
  warnedIgnoredSettings = true;

  const action = "Open Settings";
  void vscode.window
    .showWarningMessage(
      `Your prefix/separator settings are ignored unless "${CONFIG_NS}.format" is "custom".`,
      action,
    )
    .then((answer) => {
      if (answer === action) {
        return vscode.commands.executeCommand(
          "workbench.action.openSettings",
          `${CONFIG_NS}.format`,
        );
      }
    });
}

async function resolveRemoteUrl(
  doc: vscode.TextDocument,
  startLine: number | undefined,
  endLine: number | undefined,
): Promise<RemoteUrlResult> {
  const repoResult = await getRepoInfo(doc.uri);
  if (repoResult.kind === "error") {
    const messages = {
      "no-extension": "Git extension is disabled or not available.",
      loading: "Git is still loading. Try again in a moment.",
      "no-repo": "File is not inside a git repository.",
      "no-remote": "No remote found for this repository.",
    } as const;
    return { kind: "error", message: messages[repoResult.reason] };
  }

  const { info } = repoResult;
  const parsed = parseRemoteUrl(info.remoteUrl);
  if (!parsed) {
    return {
      kind: "error",
      message: `Unsupported remote "${redactCredentials(info.remoteUrl)}". Supported: github.com, gitlab.com, bitbucket.org.`,
    };
  }

  const cfg = vscode.workspace.getConfiguration(CONFIG_NS);
  const useCommit = cfg.get<string>("remoteRef", "commit") === "commit";
  const ref =
    (useCommit ? info.commit : info.branch) ?? info.commit ?? info.branch;
  if (!ref) {
    return { kind: "error", message: "Could not determine git ref." };
  }

  const relativePath = path
    .relative(info.rootUri.fsPath, doc.uri.fsPath)
    .replace(/\\/g, "/");
  if (relativePath.startsWith("../") || path.isAbsolute(relativePath)) {
    return {
      kind: "error",
      message: `File is outside the repository root "${info.rootUri.fsPath}".`,
    };
  }

  return {
    kind: "ok",
    url: buildRemoteUrl(parsed, relativePath, startLine, endLine, ref),
    warning: permalinkWarning({
      ...info,
      useCommit,
      fileChanged: info.fileChanged || doc.isDirty,
    }),
  };
}

async function announceRemoteUrl(url: string, warning?: string): Promise<void> {
  const action = "Open in Browser";
  const answer = warning
    ? await vscode.window.showWarningMessage(
        `Copied permalink. ${warning} ${url}`,
        action,
      )
    : await vscode.window.showInformationMessage(`Copied: ${url}`, action);
  if (answer === action) {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }
}

async function copyReference(mode: Mode): Promise<void> {
  const result = resolveSelection(mode);
  if (typeof result === "string") {
    vscode.window.showWarningMessage(result);
    return;
  }

  const { path, startLine, endLine, fellBack } = result;

  const { config } = getFormat();
  const reference = buildReference({ path, startLine, endLine }, config);
  await vscode.env.clipboard.writeText(reference);

  const note = fellBack ? " (no workspace — used absolute)" : "";
  vscode.window.setStatusBarMessage(`Copied: ${reference}${note}`, 3000);
}

async function copyAs(): Promise<void> {
  const result = resolveSelection("relative");
  if (typeof result === "string") {
    vscode.window.showWarningMessage(result);
    return;
  }

  const { path, startLine, endLine } = result;
  const doc = vscode.window.activeTextEditor!.document;
  const { formatSetting, config } = getFormat();

  // no value marks the remote item
  type QuickPickItemEx = vscode.QuickPickItem & { value?: string };

  const codeRef = buildReference({ path, startLine, endLine }, config);
  const fileRef = buildReference({ path }, config);
  const remoteResult = await resolveRemoteUrl(doc, startLine, endLine);
  const items: QuickPickItemEx[] = [
    {
      label: "$(file-code) Code reference",
      description: codeRef,
      detail: `format: ${formatSetting}`,
      value: codeRef,
    },
    {
      label: "$(file) File only (no line numbers)",
      description: fileRef,
      value: fileRef,
    },
    remoteResult.kind === "ok"
      ? {
          label: "$(link) Remote Permalink",
          description: remoteResult.url,
          detail: remoteResult.warning,
        }
      : {
          label: "$(link) Remote Permalink",
          description: `(${remoteResult.message})`,
        },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: "Copy reference as…",
    matchOnDescription: true,
  });
  if (!picked) {
    return;
  }

  if (picked.value !== undefined) {
    await vscode.env.clipboard.writeText(picked.value);
    vscode.window.setStatusBarMessage(`Copied: ${picked.value}`, 3000);
  } else if (remoteResult.kind === "ok") {
    await vscode.env.clipboard.writeText(remoteResult.url);
    await announceRemoteUrl(remoteResult.url, remoteResult.warning);
  } else {
    vscode.window.showWarningMessage(
      `Copy Remote Reference: ${remoteResult.message}`,
    );
  }
}

async function copyRemoteReference(): Promise<void> {
  const result = resolveSelection("relative");
  if (typeof result === "string") {
    vscode.window.showWarningMessage(
      result.replace("Copy Code Reference", "Copy Remote Reference"),
    );
    return;
  }

  const { startLine, endLine } = result;
  const doc = vscode.window.activeTextEditor!.document;
  const remoteResult = await resolveRemoteUrl(doc, startLine, endLine);

  if (remoteResult.kind === "error") {
    vscode.window.showWarningMessage(
      `Copy Remote Reference: ${remoteResult.message}`,
    );
    return;
  }

  await vscode.env.clipboard.writeText(remoteResult.url);
  await announceRemoteUrl(remoteResult.url, remoteResult.warning);
}
