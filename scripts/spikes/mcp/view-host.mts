import {
  AppBridge,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

declare global {
  interface Window {
    mountFixtureView(html: string): Promise<void>;
    invokeFixtureTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown>;
  }
}

window.mountFixtureView = async (html) => {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.title = "Account preferences";
  document.body.append(iframe);
  const view = iframe.contentWindow;
  if (!view) throw new Error("Expected a sandboxed frame");
  const bridge = new AppBridge(
    null,
    { name: "Local SDK bridge fixture", version: "0.0.0" },
    { serverTools: {} },
  );
  bridge.oncalltool = ({ name, arguments: args }) =>
    window.invokeFixtureTool(name, args ?? {}) as ReturnType<
      NonNullable<typeof bridge.oncalltool>
    >;
  await bridge.connect(new PostMessageTransport(view, view));
  iframe.srcdoc = html;
};
