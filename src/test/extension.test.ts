import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

suite("Extension Test Suite", () => {
  let tempFile: string;

  setup(() => {
    tempFile = path.join(
      os.tmpdir(),
      `copy-code-ref-test-${Date.now()}-${Math.random().toString(36).slice(2)}.ts`,
    );
    fs.writeFileSync(tempFile, "line1\nline2\nline3\nline4\n");
  });

  teardown(() => {
    try {
      fs.unlinkSync(tempFile);
    } catch {
      // file may already be gone; ignore
    }
  });

  test("copyRelativeReference falls back to POSIX absolute for an out-of-workspace file", async () => {
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.file(tempFile),
    );
    const editor = await vscode.window.showTextDocument(doc);
    editor.selection = new vscode.Selection(
      new vscode.Position(1, 0),
      new vscode.Position(2, 5),
    );

    await vscode.env.clipboard.writeText("");
    await vscode.commands.executeCommand(
      "copyCodeRefForAi.copyRelativeReference",
    );
    const clipboard = await vscode.env.clipboard.readText();

    const expected = `@${tempFile.replace(/\\/g, "/")}#2-3`;
    assert.strictEqual(clipboard, expected);
  });

  test("copyAbsoluteReference writes a POSIX-normalized absolute reference", async () => {
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.file(tempFile),
    );
    const editor = await vscode.window.showTextDocument(doc);
    editor.selection = new vscode.Selection(
      new vscode.Position(0, 0),
      new vscode.Position(0, 5),
    );

    await vscode.env.clipboard.writeText("");
    await vscode.commands.executeCommand(
      "copyCodeRefForAi.copyAbsoluteReference",
    );
    const clipboard = await vscode.env.clipboard.readText();

    const expected = `@${tempFile.replace(/\\/g, "/")}#1`;
    assert.strictEqual(clipboard, expected);
  });

  suite("command wiring", () => {
    const pkg = vscode.extensions.getExtension(
      "jinhuanlei.copy-code-reference-for-ai",
    )?.packageJSON;

    test("extension manifest is loaded", () => {
      assert.ok(pkg, "extension manifest should be available");
    });

    test("copyAs has a keybinding on every platform", () => {
      const kb = (pkg.contributes?.keybindings ?? []).find(
        (k: { command: string }) => k.command === "copyCodeRefForAi.copyAs",
      );
      assert.ok(kb, "copyAs must be bound");
      assert.strictEqual(kb.key, "ctrl+alt+c");
      assert.strictEqual(kb.mac, "shift+alt+c");
    });

    test("no keybinding points at a command that is not contributed", () => {
      const ids: string[] = (pkg.contributes?.commands ?? []).map(
        (c: { command: string }) => c.command,
      );
      for (const k of pkg.contributes?.keybindings ?? []) {
        assert.ok(
          ids.includes(k.command),
          `keybinding for ${k.command} has no contributed command`,
        );
      }
    });
  });

  suite("failures are reported", () => {
    const original = {
      warn: vscode.window.showWarningMessage,
      error: vscode.window.showErrorMessage,
      pick: vscode.window.showQuickPick,
    };
    let messages: string[];

    setup(async () => {
      messages = [];
      const record = async (m: string) => void messages.push(m);
      vscode.window.showWarningMessage = record;
      vscode.window.showErrorMessage = record;
      const doc = await vscode.workspace.openTextDocument(
        vscode.Uri.file(tempFile),
      );
      await vscode.window.showTextDocument(doc);
    });

    teardown(() => {
      vscode.window.showWarningMessage = original.warn;
      vscode.window.showErrorMessage = original.error;
      vscode.window.showQuickPick = original.pick;
    });

    test("remote reference outside a repository", async () => {
      await vscode.commands.executeCommand(
        "copyCodeRefForAi.copyRemoteReference",
      );
      assert.match(messages.join(), /^Copy Remote Reference: /);
    });

    test("picking an unavailable permalink", async () => {
      vscode.window.showQuickPick = (async (items: vscode.QuickPickItem[]) =>
        items[2]) as unknown as typeof vscode.window.showQuickPick;
      await vscode.commands.executeCommand("copyCodeRefForAi.copyAs");
      assert.match(messages.join(), /^Copy Remote Reference: /);
    });

    test("unexpected exception", async () => {
      vscode.window.showQuickPick = (async () => {
        throw new Error("boom");
      }) as unknown as typeof vscode.window.showQuickPick;
      await vscode.commands.executeCommand("copyCodeRefForAi.copyAs");
      assert.deepStrictEqual(messages, ["Copy Code Reference failed: boom"]);
    });

    test("custom settings that have no effect", async () => {
      const cfg = vscode.workspace.getConfiguration("copyCodeRefForAi");
      const global = vscode.ConfigurationTarget.Global;
      await cfg.update("prefix", "#", global);
      try {
        await vscode.commands.executeCommand(
          "copyCodeRefForAi.copyRelativeReference",
        );
      } finally {
        await cfg.update("prefix", undefined, global);
      }
      assert.match(messages.join(), /ignored unless/);
    });
  });

  test("permalink from a real repository warns only until pushed", async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "copy-code-ref-repo-")),
    );
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root }).toString().trim();
    const file = path.join(root, "a b.ts");
    fs.writeFileSync(file, "line1\n");
    git("init", "-q");
    git("add", ".");
    const commit = (...args: string[]) =>
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.com",
        "commit",
        "--no-gpg-sign",
        "-qm",
        "c",
        ...args,
      );
    commit();
    git("remote", "add", "origin", "git@ssh.bitbucket.org:o/r.git");
    const url = `https://bitbucket.org/o/r/src/${git("rev-parse", "HEAD")}/a%20b.ts#lines-1`;

    const original = {
      warn: vscode.window.showWarningMessage,
      info: vscode.window.showInformationMessage,
    };
    const messages: string[] = [];
    const record = async (m: string) => void messages.push(m);
    vscode.window.showWarningMessage = record;
    vscode.window.showInformationMessage = record;
    try {
      const gitExt = vscode.extensions.getExtension("vscode.git")!;
      const api = (await gitExt.activate()).getAPI(1);
      const repo = await api.openRepository(vscode.Uri.file(root));
      await repo.status();
      await vscode.window.showTextDocument(vscode.Uri.file(file));

      await vscode.commands.executeCommand(
        "copyCodeRefForAi.copyRemoteReference",
      );
      assert.strictEqual(await vscode.env.clipboard.readText(), url);
      assert.deepStrictEqual(messages, [
        `Copied permalink. Commit is not pushed: the link may 404. ${url}`,
      ]);

      git("update-ref", "refs/remotes/origin/main", "HEAD");
      messages.length = 0;
      await vscode.commands.executeCommand(
        "copyCodeRefForAi.copyRemoteReference",
      );
      assert.deepStrictEqual(messages, [`Copied: ${url}`]);

      // a remote branch exists now, but it does not contain the new commit
      commit("--allow-empty");
      await repo.status();
      messages.length = 0;
      await vscode.commands.executeCommand(
        "copyCodeRefForAi.copyRemoteReference",
      );
      assert.match(messages.join(), /Commit is not pushed/);
    } finally {
      vscode.window.showWarningMessage = original.warn;
      vscode.window.showInformationMessage = original.info;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("encoded permalink survives Uri.parse for Open in Browser", () => {
    const encoded = "https://github.com/o/r/blob/abc/C%23/a%3F.ts#L1";
    const uri = vscode.Uri.parse(encoded);
    assert.strictEqual(uri.toString(), encoded);
    assert.strictEqual(uri.path, "/o/r/blob/abc/C#/a?.ts");
    assert.strictEqual(uri.fragment, "L1");
  });

  test("untitled document does not overwrite the clipboard", async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: "typescript",
      content: "scratch\n",
    });
    await vscode.window.showTextDocument(doc);

    const sentinel = "CLIPBOARD-SENTINEL-UNTOUCHED";
    await vscode.env.clipboard.writeText(sentinel);
    await vscode.commands.executeCommand(
      "copyCodeRefForAi.copyRelativeReference",
    );
    const clipboard = await vscode.env.clipboard.readText();

    assert.strictEqual(clipboard, sentinel);
  });
});
