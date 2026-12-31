import * as vscode from "vscode";

/** Fills a webview with the bundled script and style sheet of one of our pages. */
export function loadPage(
  webview: vscode.Webview,
  extension: vscode.Uri,
  page: "graph" | "guide" | "agents",
  body = "",
): void {
  const root = vscode.Uri.joinPath(extension, "dist", "webview");
  webview.options = { enableScripts: true, localResourceRoots: [root] };
  const asset = (type: string) =>
    webview.asWebviewUri(vscode.Uri.joinPath(root, `${page}.${type}`));
  const source = webview.cspSource;
  // The graph and the guide position their content with inline styles.
  const csp = `default-src 'none'; script-src ${source}; style-src ${source} 'unsafe-inline'`;
  const translations = JSON.stringify(vscode.l10n.bundle ?? {})
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  webview.html = `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <link rel="stylesheet" href="${asset("css")}">
</head>
<body data-l10n="${translations}">
  ${body}
  <script src="${asset("js")}"></script>
</body>
</html>`;
}
